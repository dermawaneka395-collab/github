/**
 * handlers/nokosHandler.js — Nokos Otomatis (nomor virtual untuk OTP).
 *
 * Alur: pilih layanan → konfirmasi harga → saldo dipotong → nomor dibeli dari provider → bot memantau OTP
 * dan mengirimkannya otomatis. OTP tidak masuk dalam `otpTimeoutMin` / dibatalkan → dibatalkan di provider
 * & saldo dikembalikan otomatis. Gagal membeli di provider → saldo langsung dikembalikan.
 * Owner: /nokos (saldo provider, order aktif, ringkasan untung).
 */
const config = require('../config');
const db = require('../database/db');
const rm = require('./richMessage');
const state = require('./state');
const provider = require('../providers/nokosProvider');
const { e } = require('../emoji');

const { btn, kb } = rm;
const settings = require('./settings');
const cfg = () => settings.feature('nokos');
const MIN = 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const orders = () => db.data.nokos;
const available = () => !!cfg().enabled && provider.isConfigured();
const row = (k, label, value) => `${e(k)} ${label}  ➜  ${value}`;
const rows = (...r) => r.filter(Boolean).join('\n');
const hint = (text) => `\n${e('info')} <i>${text}</i>`;

// ---------- Harga ----------
const costRp = (s) => Math.ceil(Number(s.price) * (Number(cfg().currencyRate) || 1));
function sellPrice(cost) {
  const withPct = cost * (1 + (Number(cfg().marginPercent) || 0) / 100);
  const raw = Math.max(withPct, cost + (Number(cfg().marginMin) || 0));
  const step = Math.max(1, Number(cfg().roundTo) || 1);
  return Math.ceil(raw / step) * step;
}

// ---------- Cache daftar layanan ----------
let cache = { at: 0, list: [] };
async function services(force = false) {
  if (!force && Date.now() - cache.at < 60 * 1000 && cache.list.length) return cache.list;
  const list = (await provider.listServices())
    .filter((s) => s.stock === null || s.stock > 0)
    .map((s) => ({ ...s, cost: costRp(s), price: sellPrice(costRp(s)) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  cache = { at: Date.now(), list };
  return list;
}

// ---------- Utilitas order ----------
const activeOf = (uid) => Object.values(orders()).filter((o) => o.userId === uid && o.status === 'waiting');
const todayCount = (uid) => Object.values(orders()).filter((o) => o.userId === uid && Date.now() - o.createdAt < 24 * 60 * MIN).length;
const nextId = () => `NK${String(++db.data.meta.nokosCounter).padStart(5, '0')}`;
const busy = new Set(); // id order / user yang sedang diproses (anti dobel klik & dobel refund)
const lastWarn = { at: 0 };

async function notifyOwners(telegram, text) {
  for (const id of config.ownerIds) await rm.send(telegram, id, text).catch(() => {});
}
function warnOwners(telegram, text) {
  if (Date.now() - lastWarn.at < 30 * MIN) return;
  lastWarn.at = Date.now();
  notifyOwners(telegram, `${e('warning')} <b>Nokos</b>: ${rm.esc(text)}`);
}

/** Kembalikan saldo SEKALI (status diubah sebelum saldo ditambah). */
function refund(o, status, reason) {
  if (o.status !== 'waiting' && o.status !== 'creating') return false;
  o.status = status;
  o.reason = reason;
  o.finishedAt = Date.now();
  const u = db.data.users[o.userId];
  if (u) u.balance += o.price;
  db.save();
  return true;
}

// ---------- Tampilan ----------
const T = {
  list(items, page, total, balance) {
    return (
      `${rm.title('proof', 'Menu Nokos')}\n${e('info')} Nomor virtual untuk verifikasi OTP. Pilih layanan:\n` +
      rm.bq(row('wallet', 'Saldo kamu', `<b>${rm.rupiah(balance)}</b>`)) +
      (items.length ? '' : rm.bq('Layanan belum tersedia / stok kosong.')) +
      hint(`Halaman ${page + 1}/${total}. Nomor sekali pakai; OTP tidak masuk = saldo kembali otomatis.`)
    );
  },
  detail(s, balance) {
    return (
      `${rm.title('proof', 'Konfirmasi Order')}\n` +
      rm.bq(rows(row('box', 'Layanan', `<b>${rm.esc(s.name)}</b>`), row('money', 'Harga', `<b>${rm.rupiah(s.price)}</b>`), row('wallet', 'Saldo kamu', rm.rupiah(balance)), row('history', 'Batas tunggu OTP', `${cfg().otpTimeoutMin} menit`))) +
      hint('Nomor sekali pakai. Gunakan untuk keperluan yang sah — spam/penipuan dilarang & akun bisa diblokir. OTP tidak masuk = saldo kembali otomatis.')
    );
  },
  waiting(o) {
    return (
      `${rm.title('loading', 'Menunggu OTP')}\n${e('loading')} <b>Nomor siap dipakai</b>\n` +
      rm.bq(rows(row('receipt', 'ID', `<code>${o.id}</code>`), row('box', 'Layanan', `<b>${rm.esc(o.serviceName)}</b>`), row('profile', 'Nomor', `<code>${rm.esc(o.phone)}</code>`), row('history', 'Batas', `${rm.dateID(o.expiresAt)} WIB`))) +
      hint('Masukkan nomor di aplikasi tujuan lalu minta kode. OTP akan dikirim otomatis ke sini.')
    );
  },
  done(o) {
    return (
      `${rm.title('success', 'OTP Diterima')}\n${e('success')} <b>Kode OTP kamu</b>\n` +
      rm.bq(rows(row('lock', 'OTP', `<code>${rm.esc(o.otp)}</code>`), row('profile', 'Nomor', `<code>${rm.esc(o.phone)}</code>`), row('box', 'Layanan', rm.esc(o.serviceName)), row('receipt', 'ID', `<code>${o.id}</code>`)))
    );
  },
  refunded(o) {
    return (
      `${rm.title('info', 'Order Dibatalkan')}\n${e('warning')} <b>${rm.esc(o.reason || 'Order dibatalkan')}</b>\n` +
      rm.bq(rows(row('receipt', 'ID', `<code>${o.id}</code>`), row('box', 'Layanan', rm.esc(o.serviceName)), row('wallet', 'Saldo dikembalikan', `<b>${rm.rupiah(o.price)}</b>`)))
    );
  },
};

const K = {
  list(items, page, pages) {
    const r = items.map((s) => [btn(`${s.name} • ${rm.rupiah(s.price)}`, { data: `nk:s:${s.id}`, style: 'primary', emoji: 'proof' })]);
    const nav = [];
    if (page > 0) nav.push(btn('Sebelumnya', { data: `nk:p:${page - 1}`, emoji: 'back' }));
    if (page < pages - 1) nav.push(btn('Berikutnya', { data: `nk:p:${page + 1}`, emoji: 'next' }));
    if (nav.length) r.push(nav);
    r.push([btn('Order Aktif', { data: 'nk:mine', emoji: 'history' }), btn('Menu Utama', { data: 'menu:main', emoji: 'home' })]);
    return kb(r);
  },
  detail: (s) => kb([[btn(`Beli ${rm.rupiah(s.price)}`, { data: `nk:buy:${s.id}`, style: 'success', emoji: 'cart' })], [btn('Kembali', { data: 'nk:p:0', emoji: 'back' })]]),
  waiting: (o) =>
    kb([
      [btn('Cek OTP', { data: `nk:chk:${o.id}`, style: 'primary', emoji: 'refresh' }), btn('Batalkan', { data: `nk:x:${o.id}`, style: 'danger', emoji: 'close' })],
    ]),
  back: kb([[btn('Menu Nokos', { data: 'menu:nokos', emoji: 'proof' }), btn('Menu Utama', { data: 'menu:main', emoji: 'home' })]]),
};

// ---------- Aksi inti ----------
async function showList(ctx, page = 0) {
  const user = db.getUser(ctx.from);
  if (!available()) return rm.show(ctx, `${rm.title('proof', 'Menu Nokos')}\n${e('warning')} Layanan nokos sedang tidak tersedia.`, K.back);
  let all;
  try {
    all = await services();
  } catch (err) {
    console.error('[Nokos] daftar layanan:', err.message);
    return rm.show(ctx, `${rm.title('proof', 'Menu Nokos')}\n${e('error')} Gagal memuat layanan, coba lagi sebentar lagi.`, K.back);
  }
  const per = Number(cfg().perPage) || 8;
  const pages = Math.max(1, Math.ceil(all.length / per));
  page = Math.min(Math.max(0, page), pages - 1);
  const items = all.slice(page * per, page * per + per);
  return rm.show(ctx, T.list(items, page, pages, user.balance), K.list(items, page, pages));
}

async function buy(ctx, serviceId) {
  const user = db.getUser(ctx.from);
  if (!available()) return rm.toast(ctx, 'Layanan sedang tidak tersedia', true);
  if (busy.has(`u${user.id}`)) return rm.toast(ctx, 'Order sebelumnya masih diproses', true);
  if (activeOf(user.id).length >= (cfg().maxActivePerUser || 3)) return rm.toast(ctx, `Maksimal ${cfg().maxActivePerUser || 3} order aktif. Selesaikan/batalkan dulu.`, true);
  if (todayCount(user.id) >= (cfg().dailyLimitPerUser || 30)) return rm.toast(ctx, 'Batas order harian tercapai', true);
  const s = (await services().catch(() => [])).find((x) => x.id === serviceId);
  if (!s) return rm.toast(ctx, 'Layanan tidak tersedia / stok habis', true);
  if (user.balance < s.price) return rm.toast(ctx, `Saldo kurang. Butuh ${rm.rupiah(s.price)}`, true);

  busy.add(`u${user.id}`);
  const id = nextId();
  const order = (orders()[id] = { id, userId: user.id, serviceId: s.id, serviceName: s.name, price: s.price, cost: s.cost, status: 'creating', createdAt: Date.now() });
  user.balance -= s.price; // potong dulu; dikembalikan bila gagal
  db.save();
  try {
    await rm.show(ctx, `${rm.title('loading', 'Membeli Nomor')}\n${e('loading')} Mengambil nomor, mohon tunggu...`, null).catch(() => {});
    const r = await provider.createOrder(s.id);
    if (Number.isFinite(r.price) && r.price > 0) order.cost = Math.ceil(r.price * (Number(cfg().currencyRate) || 1));
    Object.assign(order, { providerOrderId: r.orderId, phone: r.phone, status: 'waiting', expiresAt: Date.now() + (cfg().otpTimeoutMin || 20) * MIN, nextPoll: Date.now() + 5000 });
    db.save();
    cache.at = 0; // stok berubah
    return rm.show(ctx, T.waiting(order), K.waiting(order));
  } catch (err) {
    console.error('[Nokos] gagal membeli:', err.message);
    refund(order, 'failed', 'Gagal membeli nomor');
    if (/saldo|balance|insufficient|fund/i.test(err.message)) warnOwners(ctx.telegram, `saldo provider kemungkinan habis (${err.message})`);
    else warnOwners(ctx.telegram, `gagal membeli nomor: ${err.message}`);
    return rm.show(ctx, `${rm.title('error', 'Gagal')}\n${e('error')} Nomor belum tersedia saat ini. <b>Saldo kamu tidak terpotong</b> (${rm.rupiah(s.price)} dikembalikan). Coba layanan/waktu lain.`, K.back);
  } finally {
    busy.delete(`u${user.id}`);
  }
}

/** Satu siklus penanganan order: cek OTP / kedaluwarsa. Aman dipanggil dari timer maupun tombol. */
async function process(telegram, o) {
  if (o.status !== 'waiting' || busy.has(o.id)) return;
  busy.add(o.id);
  try {
    const expired = Date.now() >= o.expiresAt;
    let r = { state: 'waiting' };
    try {
      r = await provider.getOtp(o.providerOrderId);
    } catch (err) {
      if (!expired) {
        console.error(`[Nokos] cek OTP ${o.id}:`, err.message);
        return;
      }
    }
    if (o.status !== 'waiting') return;
    if (r.state === 'done') {
      o.status = 'done';
      o.otp = r.otp;
      o.finishedAt = Date.now();
      db.save();
      return rm.send(telegram, o.userId, T.done(o), K.back).catch(() => {});
    }
    if (r.state === 'failed') {
      if (refund(o, 'refunded', 'Provider membatalkan nomor / OTP tidak masuk')) rm.send(telegram, o.userId, T.refunded(o), K.back).catch(() => {});
      return;
    }
    if (expired) {
      let cancelled = false;
      try {
        cancelled = await provider.cancelOrder(o.providerOrderId);
      } catch (err) {
        o.cancelTries = (o.cancelTries || 0) + 1;
        console.error(`[Nokos] batal ${o.id} gagal (${o.cancelTries}x):`, err.message);
        if (o.cancelTries < 3) return; // coba lagi di putaran berikut
        warnOwners(telegram, `order ${o.id} gagal dibatalkan di provider setelah 3x, saldo user tetap dikembalikan. Cek manual.`);
        cancelled = true;
      }
      if (cancelled && refund(o, 'refunded', 'OTP tidak masuk dalam batas waktu')) rm.send(telegram, o.userId, T.refunded(o), K.back).catch(() => {});
    }
  } finally {
    busy.delete(o.id);
  }
}

let timer = null;
function start(bot) {
  // Order yang tertahan 'creating' (bot mati saat membeli) -> saldo dikembalikan; kemungkinan nomor terbeli di provider, owner dikabari
  for (const o of Object.values(orders())) {
    if (o.status === 'creating') {
      refund(o, 'failed', 'Proses terputus');
      notifyOwners(bot.telegram, `${e('warning')} Order nokos <code>${o.id}</code> terputus saat dibeli; saldo user dikembalikan. Cek manual di dashboard provider.`).catch(() => {});
    }
  }
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const due = Object.values(orders()).filter((o) => o.status === 'waiting' && (o.nextPoll || 0) <= Date.now()).slice(0, 25);
      for (const o of due) {
        o.nextPoll = Date.now() + (Number(cfg().pollSeconds) || 6) * 1000;
        await process(bot.telegram, o).catch((err) => console.error('[Nokos] timer:', err.message));
        await sleep(120);
      }
    } finally {
      running = false;
    }
  };
  timer = setInterval(tick, 3000);
  timer.unref?.();
}

// ---------- Handler ----------
function register(bot) {
  bot.action('menu:nokos', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    return showList(ctx, 0);
  });
  bot.action(/^nk:p:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    return showList(ctx, Number(ctx.match[1]));
  });
  bot.action(/^nk:s:([\w.-]{1,40})$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    if (!available()) return showList(ctx, 0);
    const s = (await services().catch(() => [])).find((x) => x.id === ctx.match[1]);
    if (!s) return rm.toast(ctx, 'Layanan tidak tersedia / stok habis', true);
    const user = db.getUser(ctx.from);
    return rm.show(ctx, T.detail(s, user.balance), K.detail(s));
  });
  bot.action(/^nk:buy:([\w.-]{1,40})$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    return buy(ctx, ctx.match[1]);
  });
  bot.action(/^nk:chk:(NK\d+)$/, async (ctx) => {
    const o = orders()[ctx.match[1]];
    if (!o || o.userId !== ctx.from.id) return rm.toast(ctx, 'Order tidak ditemukan', true);
    if (o.status === 'done') return rm.toast(ctx, 'OTP sudah dikirim, lihat pesan di atas', true);
    if (o.status !== 'waiting') return rm.toast(ctx, 'Order sudah selesai / dibatalkan', true);
    await process(ctx.telegram, o);
    return rm.toast(ctx, o.status === 'waiting' ? 'OTP belum masuk, tunggu sebentar' : 'Diperbarui');
  });
  bot.action(/^nk:x:(NK\d+)$/, async (ctx) => {
    const o = orders()[ctx.match[1]];
    if (!o || o.userId !== ctx.from.id) return rm.toast(ctx, 'Order tidak ditemukan', true);
    if (o.status !== 'waiting') return rm.toast(ctx, 'Order sudah selesai / dibatalkan', true);
    if (busy.has(o.id)) return rm.toast(ctx, 'Sedang diproses, coba lagi', true);
    busy.add(o.id);
    try {
      // OTP mungkin sudah masuk tepat sebelum dibatalkan -> jangan refund
      const r = await provider.getOtp(o.providerOrderId).catch(() => ({ state: 'waiting' }));
      if (r.state === 'done') {
        busy.delete(o.id);
        await process(ctx.telegram, o);
        return rm.toast(ctx, 'OTP ternyata sudah masuk', true);
      }
      if (r.state !== 'failed') await provider.cancelOrder(o.providerOrderId);
      if (refund(o, 'refunded', 'Dibatalkan oleh kamu')) {
        await ctx.answerCbQuery('Dibatalkan, saldo dikembalikan').catch(() => {});
        return rm.show(ctx, T.refunded(o), K.back);
      }
    } catch (err) {
      console.error(`[Nokos] batal ${o.id}:`, err.message);
      return rm.toast(ctx, 'Belum bisa dibatalkan (provider menolak). Coba lagi beberapa saat.', true);
    } finally {
      busy.delete(o.id);
    }
  });
  bot.action('nk:mine', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const act = activeOf(ctx.from.id);
    const text = `${rm.title('history', 'Order Aktif')}\n` + (act.length ? rm.bq(act.map((o) => `<code>${o.id}</code> • ${rm.esc(o.serviceName)} • <code>${rm.esc(o.phone)}</code>`).join('\n')) : rm.bq('Tidak ada order aktif.'));
    const r = act.map((o) => [btn(`Cek ${o.id}`, { data: `nk:chk:${o.id}`, style: 'primary', emoji: 'refresh' }), btn('Batalkan', { data: `nk:x:${o.id}`, style: 'danger', emoji: 'close' })]);
    r.push([btn('Menu Nokos', { data: 'menu:nokos', emoji: 'back' })]);
    return rm.show(ctx, text, kb(r));
  });

  bot.command('nokos', async (ctx) => {
    if (!state.isOwner(ctx.from.id)) return;
    const all = Object.values(orders());
    const done = all.filter((o) => o.status === 'done');
    const profit = done.reduce((a, o) => a + (o.price - (o.cost || 0)), 0);
    const omzet = done.reduce((a, o) => a + o.price, 0);
    let bal = 'n/a';
    if (provider.isConfigured()) bal = await provider.getBalance().then((n) => (Number.isFinite(n) ? n.toLocaleString('id-ID') : 'n/a')).catch((err) => `error: ${err.message}`);
    return ctx.reply(
      `<b>Nokos</b>\nStatus: <b>${available() ? 'ON' : 'OFF / belum dikonfigurasi'}</b>\nSaldo provider: <b>${rm.esc(bal)}</b>\n` +
        `Order: ${all.length} • Sukses: ${done.length} • Menunggu: ${all.filter((o) => o.status === 'waiting').length} • Refund: ${all.filter((o) => o.status === 'refunded' || o.status === 'failed').length}\n` +
        `Omzet: <b>${rm.rupiah(omzet)}</b> • Estimasi untung: <b>${rm.rupiah(profit)}</b>`,
      { parse_mode: 'HTML' }
    );
  });
}

const resetCache = () => (cache = { at: 0, list: [] });

module.exports = { register, start, sellPrice, resetCache };
