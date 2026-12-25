/**
 * handlers/tgAccounts.js — Jual akun Telegram (Nokos Telegram) dengan OTP otomatis lewat bot.
 *
 * Alur owner : Kelola Produk → kategori Nokos Telegram → produk → "Login Akun TG" (login nomor lewat bot,
 *              kirim kode OTP + password 2FA bila ada) atau "Impor Session" (tempel StringSession). Akun masuk stok.
 * Alur pembeli: beli produk → bot kirim nomor (+ 2FA) → pembeli login di aplikasi Telegram-nya → tekan
 *              "Ambil OTP" → bot membaca kode login dari akun (chat resmi Telegram 777000) & mengirimkannya.
 *              Setelah "Selesai" / batas waktu habis, sesi bot di akun itu ditutup (LogOut) agar tidak ada akses tersisa.
 *
 * Butuh: npm i telegram (GramJS) + API ID & API HASH dari https://my.telegram.org  (config.tgAccounts / env TG_API_ID, TG_API_HASH).
 * Baris stok produk berformat  TGACC:<id>  → logika stok/qty/pembayaran bawaan bot tetap dipakai.
 */
const crypto = require('crypto');
const config = require('../config');
const db = require('../database/db');
const state = require('./state');
const rm = require('./richMessage');
const { e } = require('../emoji');

const { btn, kb, esc } = rm;
const row = (k, label, value) => `${e(k)} ${label}  ➜  ${value}`;
const rows = (...r) => r.filter(Boolean).join('\n');
const hint = (text) => `\n${e('info')} <i>${text}</i>`;
const MIN = 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cfg = () => config.tgAccounts || {};
const filled = (v) => !!v && !String(v).startsWith('ISI_');
const configured = () => cfg().enabled !== false && filled(cfg().apiId) && filled(cfg().apiHash);
const windowMin = () => Number(cfg().otpWindowMin) || 30;
const maxOtp = () => Number(cfg().maxOtpPerAccount) || 10;
const waitSec = () => Number(cfg().waitSec) || 120;

const PREFIX = 'TGACC:';
const store = () => (db.data.tgAccounts ||= {});
const isLine = (x) => typeof x === 'string' && x.startsWith(PREFIX);
const accOf = (x) => store()[String(x).slice(PREFIX.length)];
/** Teks aman untuk ditampilkan di notifikasi (tanpa session/password). */
const text = (x) => (isLine(x) ? `${accOf(x)?.phone || x} (akun Telegram)` : x);

// ============================================================
// Enkripsi session/2FA saat disimpan (opsional: env TG_SECRET)
// ============================================================
const secretKey = () => (config.tgSecret || cfg().secret ? crypto.createHash('sha256').update(String(config.tgSecret || cfg().secret)).digest() : null);
function seal(plain) {
  const key = secretKey();
  if (!key || !plain) return plain || '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return 'enc:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function open(v) {
  if (!v || !String(v).startsWith('enc:')) return v || '';
  const key = secretKey();
  if (!key) throw new Error('Data akun terenkripsi tetapi TG_SECRET belum diisi');
  const buf = Buffer.from(String(v).slice(4), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
}

// ============================================================
// Klien Telegram (GramJS)
// ============================================================
function gram() {
  try {
    return { TelegramClient: require('telegram').TelegramClient, Api: require('telegram').Api, StringSession: require('telegram/sessions').StringSession };
  } catch (_) {
    throw new Error('Library "telegram" belum terpasang. Jalankan: npm install telegram');
  }
}
async function connect(session = '') {
  const { TelegramClient, StringSession } = gram();
  if (!configured()) throw new Error('API ID / API HASH belum diisi (config.tgAccounts atau env TG_API_ID & TG_API_HASH)');
  const client = new TelegramClient(new StringSession(session), Number(cfg().apiId), String(cfg().apiHash), { connectionRetries: 3, autoReconnect: false });
  try {
    client.setLogLevel('none');
  } catch (_) { /* versi lama */ }
  await client.connect();
  return client;
}
const close = async (client) => {
  try {
    await (client.destroy ? client.destroy() : client.disconnect());
  } catch (_) { /* abaikan */ }
};

/** Ambil kode login terbaru dari chat Telegram (777000). Mengembalikan { code, msgId } atau null. */
async function readOtp(acc, since, waitMs) {
  const client = await connect(open(acc.session));
  try {
    const deadline = Date.now() + waitMs;
    let primed = false;
    do {
      let msgs;
      try {
        msgs = await client.getMessages(777000, { limit: 6 });
      } catch (err) {
        if (primed) throw err;
        primed = true;
        await client.getDialogs({ limit: 10 }).catch(() => {}); // isi cache entity lalu coba lagi
        continue;
      }
      for (const m of msgs) {
        if (m.id <= (acc.lastMsgId || 0)) continue;
        if (m.date * 1000 < since) continue;
        const code = parseCode(m.message || '');
        if (code) return { code, msgId: m.id };
      }
      if (Date.now() + 3000 < deadline) await sleep(3000);
      else break;
    } while (Date.now() < deadline);
    return null;
  } finally {
    await close(client);
  }
}
function parseCode(t) {
  const m = String(t).match(/(?:code|kode)\D{0,25}(\d{5,6})/i) || String(t).match(/\b(\d{5,6})\b/);
  return m ? m[1] : null;
}

async function logoutAccount(acc) {
  let ok = true;
  try {
    const client = await connect(open(acc.session));
    try {
      await client.invoke(new (gram().Api.auth.LogOut)());
    } finally {
      await close(client);
    }
  } catch (err) {
    ok = false; // sesi memang sudah mati / tidak bisa dihubungi
    console.warn(`[TGAkun] logout ${acc.id}: ${err.message}`);
  }
  return ok;
}

// ============================================================
// Data akun
// ============================================================
const nextId = () => `TG${String((db.data.meta.tgCounter = (db.data.meta.tgCounter || 0) + 1)).padStart(5, '0')}`;
const accountsOf = (pid) => Object.values(store()).filter((a) => a.productId === pid);
function addToStock(productId, { phone, session, password }) {
  const p = db.data.products[productId];
  if (!p) throw new Error('Produk tidak ditemukan');
  if (Object.values(store()).some((a) => a.phone === phone && a.status !== 'released' && a.status !== 'removed')) throw new Error(`Nomor ${phone} sudah ada di sistem`);
  const id = nextId();
  store()[id] = { id, phone, session: seal(session), password: seal(password || ''), productId, status: 'stock', addedAt: Date.now(), otpCount: 0, lastMsgId: 0 };
  p.stock.push(PREFIX + id);
  db.save();
  return store()[id];
}

/** Dipanggil saat produk dibayar: tandai akun terjual ke pembeli (idempoten). */
function markSold(order) {
  for (const line of order.items || []) {
    const a = isLine(line) ? accOf(line) : null;
    if (a && a.status === 'stock') Object.assign(a, { status: 'sold', userId: order.userId, orderId: order.id, soldAt: Date.now() });
  }
  db.save();
}

// ============================================================
// Tampilan pembeli
// ============================================================
const leftMin = (a) => Math.max(0, Math.ceil((a.soldAt + windowMin() * MIN - Date.now()) / MIN));

function accPage(a, note) {
  const active = a.status === 'sold' && leftMin(a) > 0;
  const pass = a.password ? open(a.password) : '';
  return (
    `${rm.title('proof', 'Akun Telegram')}\n` +
    rm.bq(
      rows(
        row('profile', 'Nomor', `<code>${esc(a.phone)}</code>`),
        pass ? row('lock', 'Password 2FA', `<code>${esc(pass)}</code>`) : row('lock', 'Password 2FA', '<i>tidak ada</i>'),
        row('check', 'Status', a.status === 'sold' ? (active ? `<b>Aktif</b> • sisa ${leftMin(a)} menit` : '<b>Waktu ambil OTP habis</b>') : '<b>Selesai</b> (sesi bot ditutup)'),
        active ? row('bell', 'OTP', `<b>${a.otpCount || 0}/${maxOtp()}</b> dipakai`) : ''
      )
    ) +
    (note || '') +
    (active
      ? `${e('info')} <b>Cara login</b>\n` +
        rm.bq(rows('1. Buka aplikasi Telegram → <b>Tambah akun</b> → masukkan nomor di atas', '2. Setelah Telegram meminta kode, tekan <b>Ambil OTP</b> di bawah', '3. Masukkan kode &amp; password 2FA (jika ada)', '4. Berhasil masuk? Tekan <b>Selesai</b>'))
      : '')
  );
}
const accKb = (a) => {
  const active = a.status === 'sold' && leftMin(a) > 0;
  return kb([
    ...(active ? [[btn('Ambil OTP', { data: `tg:otp:${a.id}`, style: 'success', emoji: 'bell' })], [btn('Selesai (Sudah Login)', { data: `tg:done:${a.id}`, style: 'primary', emoji: 'check' })]] : []),
    [btn('Menu Utama', { data: 'menu:main', emoji: 'home' })],
  ]);
};

/** Kirim akun ke pembeli (dipanggil orderHandler.sendItems). */
async function deliver(telegram, order) {
  markSold(order);
  for (const line of order.items) {
    const a = isLine(line) ? accOf(line) : null;
    if (a) await rm.send(telegram, order.userId, accPage(a, `${e('warning')} <i>Jangan tutup chat ini. Simpan nomor &amp; password. Ketik /akunku untuk membuka lagi.</i>\n`), accKb(a));
  }
}

const busy = new Set();
const owns = (ctx, a) => a && a.userId === ctx.from.id;

async function otpFlow(ctx, a) {
  const since = Math.max(a.soldAt, Date.now() - 3 * MIN);
  await rm.show(
    ctx,
    `${rm.title('loading', 'Menunggu Kode OTP')}\n` +
      rm.bq(rows(row('profile', 'Nomor', `<code>${esc(a.phone)}</code>`), row('loading', 'Menunggu', `sampai <b>${waitSec()} detik</b>`))) +
      hint('Pastikan kamu sudah meminta kode login di aplikasi Telegram (masukkan nomor di atas), lalu tunggu sebentar.'),
    kb([[btn('Menu Utama', { data: 'menu:main', emoji: 'home' })]])
  ).catch(() => {});
  try {
    const r = await readOtp(a, since, waitSec() * 1000);
    if (r) {
      a.lastMsgId = r.msgId;
      a.otpCount = (a.otpCount || 0) + 1;
      db.save();
      return rm.show(ctx, accPage(a, `${e('success')} <b>Kode OTP kamu</b>\n` + rm.bq(`${e('bell')} <b>OTP</b>  ➜  <code>${esc(r.code)}</code>`) + hint('Masukkan sekarang — kode cepat kedaluwarsa.') + '\n'), accKb(a));
    }
    return rm.show(ctx, accPage(a, `${e('warning')} <b>Kode belum masuk.</b> Minta kode di aplikasi Telegram lalu tekan <b>Ambil OTP</b> lagi.\n`), accKb(a));
  } catch (err) {
    console.error(`[TGAkun] OTP ${a.id}:`, err.message);
    notifyOwners(ctx.telegram, `${e('warning')} <b>OTP gagal</b> • akun <code>${esc(a.phone)}</code> • order ${esc(a.orderId)}\n${esc(err.message)}\nCek apakah sesi akun masih hidup.`);
    return rm.show(ctx, accPage(a, `${e('error')} Gagal membaca OTP. Admin sudah diberi tahu — coba lagi sebentar lagi atau hubungi admin.\n`), accKb(a));
  } finally {
    busy.delete(a.id);
  }
}

async function release(telegram, a, why) {
  if (a.status !== 'sold') return;
  a.status = 'released'; // ubah dulu (anti dobel)
  a.releasedAt = Date.now();
  db.save();
  await logoutAccount(a);
  if (why && a.userId) rm.send(telegram, a.userId, `${e('check')} ${why} <code>${esc(a.phone)}</code>`, rm.k.back('menu:main', 'Menu Utama')).catch(() => {});
}

async function notifyOwners(telegram, msg) {
  for (const id of config.ownerIds) await rm.send(telegram, id, msg).catch(() => {});
}

// ============================================================
// Alur owner: login akun lewat bot / impor session
// ============================================================
const waiters = new Map(); // ownerId -> { resolve, reject, timer }
const awaitInput = (uid) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      waiters.delete(uid);
      reject(new Error('Waktu input habis (3 menit)'));
    }, 3 * MIN);
    waiters.set(uid, { resolve, reject, timer });
  });
const CANCEL = kb([[btn('Batal', { data: 'state:cancel', style: 'danger', emoji: 'close' })]]);

async function loginFlow(ctx, productId, phone) {
  const uid = ctx.from.id;
  const t = ctx.telegram;
  const say = (m) => rm.send(t, uid, m, CANCEL).catch(() => {});
  let client;
  let tries = 0;
  let password = '';
  try {
    client = await connect('');
    await client.start({
      phoneNumber: async () => phone,
      phoneCode: async () => {
        state.set(uid, 'admin.tg.input', { productId });
        await say(`${e('bell')} <b>Kode login terkirim</b> ke Telegram nomor <code>${esc(phone)}</code> (cek aplikasi Telegram / SMS).\nKirim <b>kodenya</b> di sini:`);
        return (await awaitInput(uid)).replace(/\D/g, '');
      },
      password: async () => {
        state.set(uid, 'admin.tg.input', { productId });
        await say(`${e('lock')} Akun ini memakai <b>password 2FA</b>. Kirim passwordnya:`);
        password = await awaitInput(uid);
        return password;
      },
      onError: async (err) => {
        await say(`${e('error')} ${esc(err.message)}`);
        return !(/PHONE_CODE_INVALID|PASSWORD_HASH_INVALID/.test(err.message) && ++tries < 3);
      },
    });
    const me = await client.getMe();
    const acc = addToStock(productId, { phone: me.phone ? `+${me.phone}` : phone, session: client.session.save(), password });
    state.clear(uid);
    await rm.send(t, uid, `${rm.title('success', 'Akun Ditambahkan')}\n` + rm.bq(rows(row('profile', 'Nomor', `<code>${esc(acc.phone)}</code>`), row('box', 'Stok produk', `<b>${db.data.products[productId].stock.length}</b>`))), kb([[btn('Tambah Lagi', { data: `adm:tgl:${productId}`, style: 'success', emoji: 'plus' })], [btn('Kembali', { data: `adm:p:${productId}`, emoji: 'back' })]]));
  } catch (err) {
    state.clear(uid);
    console.error('[TGAkun] login:', err.message);
    await rm.send(t, uid, `${e('error')} <b>Login dibatalkan / gagal</b>\n${esc(err.message)}`, rm.k.back(`adm:p:${productId}`, 'Kembali'));
  } finally {
    waiters.delete(uid);
    if (client) await close(client);
  }
}

/** Baris impor: [+nomor|]SESSION[|2FA] — session = token terpanjang. */
function parseImport(line) {
  const parts = line.split('|').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  const session = parts.reduce((a, b) => (b.length > a.length ? b : a), '');
  if (session.length < 100) return null;
  const rest = parts.filter((x) => x !== session);
  const phone = rest.find((x) => /^\+?\d{7,15}$/.test(x));
  const password = rest.find((x) => x !== phone) || '';
  return { session, phone, password };
}

async function importFlow(ctx, productId, textIn) {
  const lines = textIn.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 20);
  const res = [];
  for (const l of lines) {
    const it = parseImport(l);
    if (!it) {
      res.push(`${e('error')} Baris tidak valid (session tidak ditemukan)`);
      continue;
    }
    let client;
    try {
      client = await connect(it.session);
      const me = await client.getMe();
      if (!me) throw new Error('sesi tidak aktif');
      const acc = addToStock(productId, { phone: me.phone ? `+${me.phone}` : it.phone || '?', session: it.session, password: it.password });
      res.push(`${e('success')} <code>${esc(acc.phone)}</code> ditambahkan`);
    } catch (err) {
      res.push(`${e('error')} ${esc(err.message)}`);
    } finally {
      if (client) await close(client);
    }
  }
  state.clear(ctx.from.id);
  await rm.send(ctx.telegram, ctx.from.id, `${rm.title('proof', 'Hasil Impor')}\n` + rm.bq(res.join('\n')) + hint(`Stok sekarang: ${db.data.products[productId]?.stock.length ?? 0}`), rm.k.back(`adm:p:${productId}`, 'Kembali'));
}

/** Dipanggil index.js untuk state 'admin.tg.*' */
async function onText(ctx, st) {
  const t = String(ctx.message.text || '').trim();
  const uid = ctx.from.id;
  try {
    ctx.deleteMessage().catch(() => {}); // hapus pesan berisi kode / password / session dari chat
  } catch (_) { /* abaikan */ }
  if (st.type === 'admin.tg.input') {
    const w = waiters.get(uid);
    if (w) {
      clearTimeout(w.timer);
      waiters.delete(uid);
      w.resolve(t);
    }
    return;
  }
  if (st.type === 'admin.tg.phone') {
    const phone = '+' + t.replace(/\D/g, '');
    if (phone.length < 8) return rm.reply(ctx, `${e('error')} Nomor tidak valid. Kirim dengan kode negara, mis. <code>+62812xxxxxxx</code>:`, CANCEL);
    state.set(uid, 'admin.tg.input', st.data);
    rm.reply(ctx, `${e('loading')} Menghubungi Telegram untuk <code>${esc(phone)}</code>...`, CANCEL).catch(() => {});
    loginFlow(ctx, st.data.productId, phone); // sengaja tanpa await (proses panjang)
    return;
  }
  if (st.type === 'admin.tg.session') {
    rm.reply(ctx, `${e('loading')} Memeriksa session...`, CANCEL).catch(() => {});
    importFlow(ctx, st.data.productId, t);
  }
}

// ============================================================
// Registrasi
// ============================================================
const isOwner = (ctx) => state.isOwner(ctx.from.id);
const needCfg = (ctx) => {
  if (configured()) return false;
  rm.toast(ctx, 'Isi API ID & API HASH dulu (config.tgAccounts / env TG_API_ID, TG_API_HASH)', true);
  return true;
};

function listPage(pid) {
  const p = db.data.products[pid];
  const list = accountsOf(pid).sort((a, b) => b.addedAt - a.addedAt).slice(0, 25);
  const label = { stock: 'Stok', sold: 'Terjual', released: 'Selesai', removed: 'Dihapus' };
  const body = list.length ? list.map((a) => `${a.status === 'stock' ? e('success') : e('loading')} <code>${esc(a.phone)}</code> • ${label[a.status]}${a.orderId ? ` • ${esc(a.orderId)}` : ''}`).join('\n') : 'Belum ada akun.';
  return {
    text: `${rm.title('proof', 'Daftar Akun TG')}\n${e('box')} <b>${esc(p?.name || '-')}</b>\n` + rm.bqx(body) + hint('Akun berstatus Stok bisa dihapus (sesi bot ditutup).'),
    markup: kb([...list.filter((a) => a.status === 'stock').slice(0, 10).map((a) => [btn(`Hapus ${a.phone}`, { data: `adm:tgd:${a.id}`, style: 'danger', emoji: 'trash' })]), [btn('Kembali', { data: `adm:p:${pid}`, emoji: 'back' })]]),
  };
}

function register(bot) {
  // ----- Pembeli -----
  bot.action(/^tg:otp:(\w+)$/, async (ctx) => {
    const a = store()[ctx.match[1]];
    if (!owns(ctx, a)) return rm.toast(ctx, 'Akun tidak ditemukan', true);
    if (a.status !== 'sold' || leftMin(a) <= 0) return rm.toast(ctx, 'Waktu ambil OTP sudah habis', true);
    if ((a.otpCount || 0) >= maxOtp()) return rm.toast(ctx, 'Batas pengambilan OTP tercapai. Hubungi admin.', true);
    if (busy.has(a.id)) return rm.toast(ctx, 'Sedang menunggu kode...');
    busy.add(a.id);
    await ctx.answerCbQuery('Menunggu kode OTP...').catch(() => {});
    otpFlow(ctx, a); // tanpa await: bisa berjalan > 90 detik
  });
  bot.action(/^tg:done:(\w+)$/, async (ctx) => {
    const a = store()[ctx.match[1]];
    if (!owns(ctx, a) || a.status !== 'sold') return rm.toast(ctx, 'Akun tidak ditemukan', true);
    await ctx.answerCbQuery().catch(() => {});
    await rm.show(ctx, `${rm.title('check', 'Selesai?')}\n${e('warning')} Pastikan kamu <b>sudah berhasil login</b> di Telegram-mu. Setelah ini bot keluar dari akun <code>${esc(a.phone)}</code> dan <b>tidak bisa lagi mengambil OTP</b>.`, kb([[btn('Ya, Sudah Login', { data: `tg:donex:${a.id}`, style: 'success', emoji: 'check' }), btn('Belum', { data: `tg:open:${a.id}`, emoji: 'back' })]]));
  });
  bot.action(/^tg:open:(\w+)$/, async (ctx) => {
    const a = store()[ctx.match[1]];
    if (!owns(ctx, a)) return rm.toast(ctx, 'Akun tidak ditemukan', true);
    await ctx.answerCbQuery().catch(() => {});
    await rm.show(ctx, accPage(a), accKb(a));
  });
  bot.action(/^tg:donex:(\w+)$/, async (ctx) => {
    const a = store()[ctx.match[1]];
    if (!owns(ctx, a) || a.status !== 'sold') return rm.toast(ctx, 'Akun tidak ditemukan', true);
    await ctx.answerCbQuery('Menutup sesi bot...').catch(() => {});
    await release(ctx.telegram, a);
    await rm.show(ctx, accPage(a, `${e('success')} <b>Selesai!</b> Sesi bot sudah ditutup. Selamat memakai akunmu.\n`), accKb(a));
  });
  bot.command('akunku', async (ctx) => {
    const mine = Object.values(store()).filter((a) => a.userId === ctx.from.id && a.status === 'sold' && leftMin(a) > 0);
    if (!mine.length) return rm.reply(ctx, `${e('info')} Kamu tidak punya akun Telegram aktif.`, rm.k.back('menu:main', 'Menu Utama'));
    for (const a of mine) await rm.reply(ctx, accPage(a), accKb(a));
  });

  // ----- Owner -----
  const guard = (fn) => async (ctx) => {
    if (!isOwner(ctx)) return rm.toast(ctx, 'Akses ditolak', true);
    await ctx.answerCbQuery().catch(() => {});
    return fn(ctx);
  };
  bot.action(/^adm:tgl:(\w+)$/, guard(async (ctx) => {
    if (needCfg(ctx)) return;
    state.set(ctx.from.id, 'admin.tg.phone', { productId: ctx.match[1] });
    await rm.reply(ctx, `${rm.title('proof', 'Login Akun TG')}\n${e('edit')} Kirim <b>nomor</b> akun Telegram (dengan kode negara), mis. <code>+62812xxxxxxx</code>.\n${e('info')} <i>Kode login akan dikirim Telegram ke nomor itu; kamu cukup meneruskannya ke sini.</i>`, CANCEL);
  }));
  bot.action(/^adm:tgi:(\w+)$/, guard(async (ctx) => {
    if (needCfg(ctx)) return;
    state.set(ctx.from.id, 'admin.tg.session', { productId: ctx.match[1] });
    await rm.reply(ctx, `${rm.title('proof', 'Impor Session')}\nKirim StringSession (GramJS), satu akun per baris (maks 20):\n` + rm.bq('<code>SESSION</code>\n<code>+62812xxx|SESSION|PASSWORD2FA</code>') + hint('Nomor &amp; 2FA opsional. Pesan akan dihapus otomatis setelah diproses.'), CANCEL);
  }));
  bot.action(/^adm:tgs:(\w+)$/, guard(async (ctx) => {
    const l = listPage(ctx.match[1]);
    await rm.show(ctx, l.text, l.markup);
  }));
  bot.action(/^adm:tgd:(\w+)$/, guard(async (ctx) => {
    const a = store()[ctx.match[1]];
    if (!a || a.status !== 'stock') return rm.toast(ctx, 'Hanya akun berstatus Stok yang bisa dihapus', true);
    const p = db.data.products[a.productId];
    if (p) p.stock = p.stock.filter((x) => x !== PREFIX + a.id);
    a.status = 'removed';
    db.save();
    logoutAccount(a);
    const l = listPage(a.productId);
    await rm.show(ctx, l.text, l.markup);
  }));
  bot.command('tgakun', async (ctx) => {
    if (!isOwner(ctx)) return;
    const all = Object.values(store());
    const n = (s) => all.filter((a) => a.status === s).length;
    await rm.reply(
      ctx,
      `${rm.title('proof', 'Akun Telegram')}\n` +
        rm.bq(rows(row('box', 'Stok', `<b>${n('stock')}</b>`), row('loading', 'Terjual (aktif)', `<b>${n('sold')}</b>`), row('check', 'Selesai', `<b>${n('released')}</b>`), row('info', 'API', configured() ? '<b>terisi</b>' : '<b>belum diisi</b>'), row('lock', 'Enkripsi', secretKey() ? '<b>aktif</b>' : '<b>nonaktif</b> (isi env TG_SECRET)'))),
      rm.k.back('admin:panel', 'Control Admin')
    );
  });
}

/** Timer: tutup sesi bot pada akun yang waktu ambil OTP-nya sudah habis. */
function start(bot) {
  setInterval(async () => {
    for (const a of Object.values(store())) {
      if (a.status === 'sold' && a.soldAt + windowMin() * MIN < Date.now() && !busy.has(a.id)) {
        await release(bot.telegram, a, 'Waktu ambil OTP habis, sesi bot ditutup untuk akun').catch((err) => console.error('[TGAkun] release:', err.message));
      }
    }
  }, MIN).unref?.();
}

module.exports = { register, start, onText, deliver, markSold, text, isLine, PREFIX, parseCode, parseImport, seal, open };
