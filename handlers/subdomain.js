/**
 * handlers/subdomain.js — Tools "Buat Subdomain" (Cloudflare DNS).
 *
 * Alur user: Menu Tools → Buat Subdomain → pilih domain → ketik nama → pilih jenis record (A / AAAA / CNAME)
 *            → kirim target (IP / domain) → konfirmasi → record dibuat di Cloudflare.
 * Kelola: Subdomain Saya → ubah target / hapus.
 * Owner: /cekcf (tes token & zone), /delsub nama.domain (hapus subdomain siapa pun).
 *
 * Pengaturan di config.cloudflare: domain, batas per user, harga (saldo), daftar nama terlarang.
 */
const net = require('net');
const config = require('../config');
const db = require('../database/db');
const state = require('./state');
const rm = require('./richMessage');
const cf = require('./cloudflare');
const { e } = require('../emoji');

const { btn, kb, esc } = rm;
const row = (k, label, value) => `${e(k)} ${label}  ➜  ${value}`;
const rows = (...r) => r.filter(Boolean).join('\n');
const hint = (text) => `\n${e('info')} <i>${text}</i>`;

const cfg = () => config.cloudflare || {};
const maxPerUser = () => Number(cfg().maxPerUser) || 3;
const price = () => Math.max(0, Number(cfg().price) || 0);
const TOOLS = 'menu:tools';
const HOME = 'tool:subdomain';

const store = () => (db.data.subdomains ||= {});
const mine = (uid) => Object.values(store()).filter((s) => s.userId === uid);

// ============================================================
// Validasi
// ============================================================
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/; // 3–30 karakter
const RESERVED = new Set([
  'www', 'mail', 'ftp', 'smtp', 'imap', 'pop', 'pop3', 'webmail', 'ns', 'ns1', 'ns2', 'ns3', 'admin', 'administrator', 'root', 'api', 'cpanel',
  'whm', 'panel', 'dashboard', 'login', 'secure', 'support', 'billing', 'status', 'dev', 'test', 'staging', 'autodiscover', 'autoconfig', 'owner',
  'official', 'store', 'shop', 'pay', 'payment', 'wings', 'node', 'vpn', 'cdn', 'static', 'assets',
]);
// kata yang sering dipakai phishing/peniruan merek: terlarang bila terkandung di nama; tambah/ubah di config.cloudflare.blocked
const BLOCKED = ['paypal', 'google', 'facebook', 'instagram', 'whatsapp', 'telegram', 'tokopedia', 'shopee', 'mandiri', 'gopay', 'verify', 'account'];
const BLOCKED_EXACT = ['bca', 'bni', 'bri', 'dana', 'ovo', 'bank'];

function checkLabel(label) {
  if (!LABEL_RE.test(label)) return 'Nama 3–30 karakter: huruf kecil, angka, strip (-); tidak boleh diawali/diakhiri strip.';
  if (label.includes('--')) return 'Nama tidak boleh memuat dua strip berurutan.';
  if (RESERVED.has(label) || (cfg().reserved || []).includes(label)) return 'Nama ini dicadangkan sistem. Pilih nama lain.';
  if ([...BLOCKED, ...(cfg().blocked || [])].some((w) => label.includes(String(w).toLowerCase())) || BLOCKED_EXACT.includes(label)) {
    return 'Nama ini tidak diizinkan (menyerupai merek/layanan lain). Pilih nama lain.';
  }
  return null;
}

function isPrivateV4(ip) {
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}
const isPrivateV6 = (ip) => {
  const l = ip.toLowerCase();
  return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:');
};
const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Validasi target sesuai jenis record. Mengembalikan { value } atau { error }. */
function checkTarget(type, input, fqdn) {
  const t = String(input || '').trim().toLowerCase();
  if (type === 'A') {
    if (!net.isIPv4(t)) return { error: 'Kirim alamat <b>IPv4</b> yang valid, mis. <code>203.0.113.10</code>.' };
    if (isPrivateV4(t)) return { error: 'IP privat / lokal tidak diizinkan. Pakai IP publik server kamu.' };
  } else if (type === 'AAAA') {
    if (!net.isIPv6(t)) return { error: 'Kirim alamat <b>IPv6</b> yang valid.' };
    if (isPrivateV6(t)) return { error: 'IPv6 privat / lokal tidak diizinkan.' };
  } else {
    if (!HOST_RE.test(t)) return { error: 'Kirim <b>nama domain</b> tujuan yang valid, mis. <code>server.contoh.com</code>.' };
    if (t === fqdn) return { error: 'CNAME tidak boleh menunjuk ke dirinya sendiri.' };
  }
  return { value: t };
}

const TYPE_INFO = {
  A: ['IPv4', 'arahkan ke alamat IPv4 server (paling umum: VPS, panel, bot)'],
  AAAA: ['IPv6', 'arahkan ke alamat IPv6 server'],
  CNAME: ['Domain', 'arahkan ke domain lain (mis. hosting / layanan pihak ketiga)'],
};

// ============================================================
// Halaman
// ============================================================
const feeText = () => (price() > 0 ? `<b>${rm.rupiah(price())}</b> per subdomain (dipotong dari saldo)` : '<b>Gratis</b>');

async function showHome(ctx) {
  state.clear(ctx.from.id);
  const list = mine(ctx.from.id);
  const domainList = cf.domains().map((d) => `.${esc(d.name)}`).join(', ');
  await rm.show(
    ctx,
    `${rm.title('globe', 'Buat Subdomain')}\n${e('fire')} Punya server, bot, atau website? Buat subdomain-nya sendiri dalam hitungan detik.\n` +
      rm.bq(rows(row('globe', 'Domain', `<b>${domainList}</b>`), row('star', 'Biaya', feeText()), row('box', 'Subdomain kamu', `<b>${list.length}/${maxPerUser()}</b>`))) +
      hint('Pilih jenis record A (IPv4), AAAA (IPv6), atau CNAME. Perubahan aktif hampir seketika.'),
    kb([
      [btn('Buat Subdomain', { data: 'sub:new', style: 'success', emoji: 'plus' })],
      [btn(`Subdomain Saya (${list.length})`, { data: 'sub:list', style: 'primary', emoji: 'globe' })],
      [btn('Kembali', { data: TOOLS, emoji: 'back' })],
    ])
  );
}

async function showList(ctx) {
  state.clear(ctx.from.id);
  const list = mine(ctx.from.id).sort((a, b) => b.createdAt - a.createdAt);
  if (!list.length) {
    return rm.show(
      ctx,
      `${rm.title('globe', 'Subdomain Saya')}\n${e('info')} Kamu belum punya subdomain.`,
      kb([[btn('Buat Subdomain', { data: 'sub:new', style: 'success', emoji: 'plus' })], [btn('Kembali', { data: HOME, emoji: 'back' })]])
    );
  }
  await rm.show(
    ctx,
    `${rm.title('globe', 'Subdomain Saya')}\n` +
      rm.bq(list.map((s) => `${e('globe')} <b>${esc(s.fqdn)}</b>  ➜  <code>${esc(s.content)}</code> <i>(${s.type})</i>`).join('\n')) +
      hint('Pilih subdomain untuk mengubah target atau menghapusnya.'),
    kb([...list.map((s) => [btn(s.fqdn, { data: `sub:m:${s.id}`, style: 'primary', emoji: 'globe' })]), [btn('Kembali', { data: HOME, emoji: 'back' })]])
  );
}

async function showDetail(ctx, s) {
  state.clear(ctx.from.id);
  await rm.show(
    ctx,
    `${rm.title('globe', 'Detail Subdomain')}\n` +
      rm.bq(
        rows(
          row('globe', 'Subdomain', `<code>${esc(s.fqdn)}</code>`),
          row('info', 'Jenis', `<b>${s.type}</b>`),
          row('server', 'Target', `<code>${esc(s.content)}</code>`),
          row('loading', 'Dibuat', rm.dateID(s.createdAt))
        )
      ),
    kb([
      [btn('Ubah Target', { data: `sub:e:${s.id}`, style: 'primary', emoji: 'edit' }), btn('Hapus', { data: `sub:x:${s.id}`, style: 'danger', emoji: 'trash' })],
      [btn('Kembali', { data: 'sub:list', emoji: 'back' })],
    ])
  );
}

// ============================================================
// Registrasi tombol
// ============================================================
function ownedRecord(ctx) {
  const s = store()[ctx.match[1]];
  return s && s.userId === ctx.from.id ? s : null;
}

const domainOf = (name) => cf.domains().find((d) => d.name === name);

function register(bot) {
  bot.action(HOME, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    if (!cf.enabled()) return rm.toast(ctx, 'Fitur subdomain belum aktif', true);
    return showHome(ctx);
  });
  bot.action('sub:list', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    return showList(ctx);
  });

  // ----- Buat: pilih domain -----
  bot.action('sub:new', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    if (!cf.enabled()) return rm.toast(ctx, 'Fitur subdomain belum aktif', true);
    if (mine(ctx.from.id).length >= maxPerUser()) return rm.toast(ctx, `Batas ${maxPerUser()} subdomain per user. Hapus yang lama dulu.`, true);
    const ds = cf.domains();
    if (ds.length === 1) return askName(ctx, ds[0].name);
    await rm.show(
      ctx,
      `${rm.title('globe', 'Pilih Domain')}\nSubdomain akan dibuat di domain mana?`,
      kb([...ds.map((d, i) => [btn(`.${d.name}`, { data: `sub:d:${i}`, style: 'primary', emoji: 'globe' })]), [btn('Batal', { data: HOME, style: 'danger', emoji: 'close' })]])
    );
  });
  bot.action(/^sub:d:(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const d = cf.domains()[Number(ctx.match[1])];
    if (!d) return rm.toast(ctx, 'Domain tidak ditemukan', true);
    return askName(ctx, d.name);
  });

  // ----- Buat: pilih jenis record -----
  bot.action(/^sub:t:(A|AAAA|CNAME)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const st = state.get(ctx.from.id);
    if (st?.type !== 'tool.sub.type') return rm.toast(ctx, 'Sesi kedaluwarsa, mulai lagi.', true);
    const type = ctx.match[1];
    state.set(ctx.from.id, 'tool.sub.target', { ...st.data, type });
    const fqdn = `${st.data.label}.${st.data.domain}`;
    await rm.show(
      ctx,
      `${rm.title('server', 'Target Subdomain')}\n` +
        rm.bq(rows(row('globe', 'Subdomain', `<code>${esc(fqdn)}</code>`), row('info', 'Jenis', `<b>${type}</b> (${TYPE_INFO[type][0]})`))) +
        `\n${e('edit')} Kirim ${type === 'CNAME' ? '<b>nama domain tujuan</b> (mis. <code>server.contoh.com</code>)' : type === 'A' ? '<b>IPv4 server</b> (mis. <code>203.0.113.10</code>)' : '<b>IPv6 server</b>'}:`,
      rm.k.backAndCancel(HOME)
    );
  });

  // ----- Buat: konfirmasi -----
  bot.action('sub:ok', async (ctx) => {
    const st = state.get(ctx.from.id);
    if (st?.type !== 'tool.sub.confirm') return rm.toast(ctx, 'Sesi kedaluwarsa, mulai lagi.', true);
    await ctx.answerCbQuery('Membuat subdomain...').catch(() => {});
    state.clear(ctx.from.id);
    return createRecord(ctx, st.data);
  });

  // ----- Kelola -----
  bot.action(/^sub:m:(\w+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const s = ownedRecord(ctx);
    return s ? showDetail(ctx, s) : rm.toast(ctx, 'Subdomain tidak ditemukan', true);
  });
  bot.action(/^sub:e:(\w+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const s = ownedRecord(ctx);
    if (!s) return rm.toast(ctx, 'Subdomain tidak ditemukan', true);
    state.set(ctx.from.id, 'tool.sub.edit', { id: s.id });
    await rm.show(
      ctx,
      `${rm.title('edit', 'Ubah Target')}\n` + rm.bq(rows(row('globe', 'Subdomain', `<code>${esc(s.fqdn)}</code>`), row('server', 'Target sekarang', `<code>${esc(s.content)}</code> <i>(${s.type})</i>`))) +
        `\n${e('edit')} Kirim target baru (${s.type === 'CNAME' ? 'nama domain' : s.type === 'A' ? 'IPv4' : 'IPv6'}):`,
      rm.k.backAndCancel(`sub:m:${s.id}`)
    );
  });
  bot.action(/^sub:x:(\w+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const s = ownedRecord(ctx);
    if (!s) return rm.toast(ctx, 'Subdomain tidak ditemukan', true);
    await rm.show(
      ctx,
      `${rm.title('trash', 'Hapus Subdomain')}\n${e('warning')} Yakin hapus <b>${esc(s.fqdn)}</b>? Subdomain akan langsung tidak aktif.` + (price() > 0 ? hint('Biaya pembuatan tidak dikembalikan.') : ''),
      kb([[btn('Ya, Hapus', { data: `sub:xy:${s.id}`, style: 'danger', emoji: 'trash' }), btn('Batal', { data: `sub:m:${s.id}`, emoji: 'close' })]])
    );
  });
  bot.action(/^sub:xy:(\w+)$/, async (ctx) => {
    const s = ownedRecord(ctx);
    if (!s) return rm.toast(ctx, 'Subdomain tidak ditemukan', true);
    await ctx.answerCbQuery('Menghapus...').catch(() => {});
    try {
      await removeRecord(s);
    } catch (err) {
      console.error('[Subdomain] hapus:', err.message);
      return rm.show(ctx, `${e('error')} Gagal menghapus: ${esc(err.message)}`, rm.k.back(`sub:m:${s.id}`, 'Kembali'));
    }
    await rm.show(ctx, `${rm.title('success', 'Subdomain Dihapus')}\n${e('success')} <b>${esc(s.fqdn)}</b> sudah dihapus.`, rm.k.back('sub:list', 'Subdomain Saya'));
  });

  // ----- Owner -----
  bot.command('cekcf', async (ctx) => {
    if (!state.isOwner(ctx.from.id)) return;
    if (!cf.enabled()) return ctx.reply('Cloudflare belum diatur. Isi config.cloudflare (apiToken + domains) atau env CF_API_TOKEN & CF_DOMAINS.');
    const lines = await cf.diagnose();
    return ctx.reply(`<b>Cek Cloudflare</b>\n\n${lines.map(esc).join('\n')}`, { parse_mode: 'HTML' });
  });
  bot.command('delsub', async (ctx) => {
    if (!state.isOwner(ctx.from.id)) return;
    const fqdn = (ctx.message.text.split(/\s+/)[1] || '').toLowerCase();
    const s = Object.values(store()).find((x) => x.fqdn === fqdn);
    if (!s) return ctx.reply('Pemakaian: /delsub nama.domain.com (hanya subdomain yang dibuat lewat bot).');
    try {
      await removeRecord(s);
      ctx.telegram.sendMessage(s.userId, `${e('warning')} Subdomain <b>${esc(s.fqdn)}</b> dihapus oleh admin.`, { parse_mode: 'HTML' }).catch(() => {});
      return ctx.reply(`✅ ${fqdn} dihapus (user ${s.userId}).`);
    } catch (err) {
      return ctx.reply(`❌ Gagal: ${err.message}`);
    }
  });
}

// ============================================================
// Alur input teks (state 'tool.sub.*')
// ============================================================
async function askName(ctx, domain) {
  state.set(ctx.from.id, 'tool.sub.name', { domain });
  await rm.show(
    ctx,
    `${rm.title('edit', 'Nama Subdomain')}\n` +
      rm.bq(`${row('globe', 'Domain', `<b>.${esc(domain)}</b>`)}\n\n• 3–30 karakter\n• huruf kecil, angka, strip (-)\n${e('check')} Contoh: <code>budi</code> → <code>budi.${esc(domain)}</code>`) +
      `\n${e('edit')} Kirim <b>nama subdomain</b> yang kamu inginkan:`,
    rm.k.backAndCancel(HOME)
  );
}

async function onText(ctx, st) {
  const text = String(ctx.message.text || '').trim();
  const uid = ctx.from.id;
  const d = st.data;
  const back = rm.k.backAndCancel(HOME);

  switch (st.type) {
    case 'tool.sub.name': {
      const label = text.toLowerCase();
      const bad = checkLabel(label);
      if (bad) return rm.reply(ctx, `${e('error')} ${bad}\nCoba nama lain:`, back);
      const dom = domainOf(d.domain);
      if (!dom) return rm.reply(ctx, `${e('error')} Domain tidak tersedia lagi.`, back);
      const fqdn = `${label}.${dom.name}`;
      let taken;
      try {
        taken = await cf.exists(dom, fqdn);
      } catch (err) {
        console.error('[Subdomain] cek:', err.message);
        return rm.reply(ctx, `${e('error')} Gagal memeriksa ketersediaan. Coba lagi sebentar lagi.`, back);
      }
      if (taken) return rm.reply(ctx, `${e('error')} <code>${esc(fqdn)}</code> sudah dipakai. Coba nama lain:`, back);
      state.set(uid, 'tool.sub.type', { domain: dom.name, label });
      return rm.reply(
        ctx,
        `${rm.title('globe', 'Jenis Record')}\n${e('success')} <code>${esc(fqdn)}</code> tersedia!\n` +
          rm.bq(Object.entries(TYPE_INFO).map(([k, [n, desc]]) => `<b>${k}</b> (${n}) — ${desc}`).join('\n')) +
          `\nPilih jenis record:`,
        kb([
          [btn('A (IPv4)', { data: 'sub:t:A', style: 'success', emoji: 'server' }), btn('AAAA (IPv6)', { data: 'sub:t:AAAA', style: 'primary', emoji: 'server' })],
          [btn('CNAME (Domain)', { data: 'sub:t:CNAME', style: 'primary', emoji: 'globe' })],
          [btn('Batal', { data: HOME, style: 'danger', emoji: 'close' })],
        ])
      );
    }

    case 'tool.sub.target': {
      const fqdn = `${d.label}.${d.domain}`;
      const r = checkTarget(d.type, text, fqdn);
      if (r.error) return rm.reply(ctx, `${e('error')} ${r.error}\nCoba lagi:`, back);
      state.set(uid, 'tool.sub.confirm', { ...d, content: r.value });
      const user = db.getUser(ctx.from);
      return rm.reply(
        ctx,
        `${rm.title('receipt', 'Konfirmasi Subdomain')}\n` +
          rm.bq(
            rows(
              row('globe', 'Subdomain', `<code>${esc(fqdn)}</code>`),
              row('info', 'Jenis', `<b>${d.type}</b>`),
              row('server', 'Target', `<code>${esc(r.value)}</code>`),
              row('star', 'Biaya', price() > 0 ? `<b>${rm.rupiah(price())}</b>` : '<b>Gratis</b>'),
              price() > 0 ? row('wallet', 'Saldo kamu', `<b>${rm.rupiah(user.balance)}</b>`) : ''
            )
          ) +
          hint('Pastikan target sudah benar. Kamu bisa mengubahnya kapan saja di Subdomain Saya.'),
        kb([[btn('Buat Sekarang', { data: 'sub:ok', style: 'success', emoji: 'success' })], [btn('Batal', { data: HOME, style: 'danger', emoji: 'close' })]])
      );
    }

    case 'tool.sub.edit': {
      const s = store()[d.id];
      if (!s || s.userId !== uid) return rm.reply(ctx, `${e('error')} Subdomain tidak ditemukan.`, rm.k.back('sub:list', 'Subdomain Saya'));
      const r = checkTarget(s.type, text, s.fqdn);
      if (r.error) return rm.reply(ctx, `${e('error')} ${r.error}\nCoba lagi:`, rm.k.backAndCancel(`sub:m:${s.id}`));
      const dom = domainOf(s.domain);
      try {
        await cf.update(dom, s.id, r.value);
      } catch (err) {
        console.error('[Subdomain] ubah:', err.message);
        return rm.reply(ctx, `${e('error')} Gagal mengubah: ${esc(err.message)}`, rm.k.backAndCancel(`sub:m:${s.id}`));
      }
      s.content = r.value;
      db.save();
      state.clear(uid);
      return rm.reply(ctx, `${rm.title('success', 'Target Diubah')}\n` + rm.bq(rows(row('globe', 'Subdomain', `<code>${esc(s.fqdn)}</code>`), row('server', 'Target baru', `<code>${esc(r.value)}</code>`))), rm.k.back(`sub:m:${s.id}`, 'Detail Subdomain'));
    }

    default:
      return null;
  }
}

// ============================================================
// Operasi inti
// ============================================================
async function removeRecord(s) {
  const dom = domainOf(s.domain);
  if (dom) {
    try {
      await cf.remove(dom, s.id);
    } catch (err) {
      if (err.status !== 404) throw err; // 404 = sudah tidak ada di Cloudflare -> cukup hapus catatan lokal
    }
  }
  delete store()[s.id];
  db.save();
}

async function createRecord(ctx, d) {
  const uid = ctx.from.id;
  const user = db.getUser(ctx.from);
  const fqdn = `${d.label}.${d.domain}`;
  const dom = domainOf(d.domain);
  const fail = (msg) => rm.show(ctx, `${rm.title('error', 'Gagal Membuat')}\n${e('error')} ${msg}`, rm.k.back(HOME, 'Kembali'));
  if (!dom) return fail('Domain tidak tersedia lagi.');
  if (mine(uid).length >= maxPerUser()) return fail(`Batas ${maxPerUser()} subdomain per user tercapai.`);
  const fee = price();
  if (fee > 0 && user.balance < fee) return fail(`Saldo kurang. Biaya ${rm.rupiah(fee)}, saldo kamu ${rm.rupiah(user.balance)}. Top up dulu di menu Saldo.`);

  if (fee > 0) {
    user.balance -= fee; // potong dulu; kembalikan bila gagal
    db.save();
  }
  try {
    if (await cf.exists(dom, fqdn)) throw Object.assign(new Error('Nama sudah dipakai orang lain'), { friendly: true });
    const id = await cf.create(dom, { fqdn, type: d.type, content: d.content, comment: `bot user ${uid}` });
    store()[id] = { id, userId: uid, domain: dom.name, label: d.label, fqdn, type: d.type, content: d.content, createdAt: Date.now(), paid: fee };
    db.save();
  } catch (err) {
    if (fee > 0) {
      user.balance += fee;
      db.save();
    }
    console.error('[Subdomain] buat:', err.message);
    return fail(err.friendly ? `${esc(err.message)}. Coba nama lain.` : `${esc(err.message.replace(/^Cloudflare HTTP \d+: /, ''))}${fee > 0 ? '\nSaldo sudah dikembalikan.' : ''}`);
  }
  await rm.show(
    ctx,
    `${rm.title('success', 'Subdomain Aktif')}\n${e('success')} <b>Subdomain kamu sudah dibuat!</b>\n` +
      rm.bq(rows(row('globe', 'Subdomain', `<code>${esc(fqdn)}</code>`), row('info', 'Jenis', `<b>${d.type}</b>`), row('server', 'Target', `<code>${esc(d.content)}</code>`), fee > 0 ? row('star', 'Biaya', `<b>${rm.rupiah(fee)}</b>`) : '')) +
      hint('Biasanya aktif dalam hitungan detik. Ubah target kapan saja di Subdomain Saya.'),
    kb([[btn('Subdomain Saya', { data: 'sub:list', style: 'primary', emoji: 'globe' })], [btn('Menu Tools', { data: TOOLS, emoji: 'back' })]])
  );
}

module.exports = { register, onText };
