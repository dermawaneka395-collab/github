/**
 * handlers/featureSettings.js — Control Admin → Pengaturan Bot → Fitur & API.
 *
 * Mengubah isi config.js (Nokos, Panel Gratis, Auto Backup, Broadcast Terjadwal) langsung dari bot, tanpa edit file.
 * Nilai disimpan di database dan MENIMPA config.js (lihat settings.feature). Berlaku langsung tanpa restart.
 * Kirim "-" saat mengubah sebuah nilai untuk mengembalikannya ke nilai config.js.
 * Token bot & daftar owner sengaja tidak bisa diubah dari sini (tetap di config.js demi keamanan).
 */
const state = require('./state');
const rm = require('./richMessage');
const settings = require('./settings');
const panel = require('./panelProvisioner');
const provider = require('../providers/nokosProvider');
const { e } = require('../emoji');

const { btn, kb } = rm;
const BACK = 'adm:f:home';

// ---------- Skema field ----------
const bool = (k, label) => ({ k, label, type: 'bool' });
const num = (k, label, min, max, unit = '') => ({ k, label, type: 'num', min, max, unit });
const txt = (k, label, extra = {}) => ({ k, label, type: 'text', ...extra });

const FEATURES = {
  nokos: {
    title: 'Nokos / OTP',
    emoji: 'proof',
    note: 'Nomor virtual otomatis. Cocokkan Path & Header dengan dokumentasi API provider.',
    fields: [
      bool('enabled', 'Status'),
      { k: 'apiKey', label: 'API Key', type: 'secret' },
      { k: 'baseUrl', label: 'Base URL', type: 'url' },
      txt('authHeader', 'Header API Key'),
      txt('authPrefix', 'Prefix Auth', { empty: true }),
      txt('bodyKey', 'Field ID layanan'),
      { k: 'cancelMethod', label: 'Method batal', type: 'enum', options: ['POST', 'DELETE', 'PUT', 'GET'] },
      { k: 'paths.services', label: 'Path layanan', type: 'path' },
      { k: 'paths.balance', label: 'Path saldo', type: 'path' },
      { k: 'paths.createOrder', label: 'Path beli', type: 'path' },
      { k: 'paths.otp', label: 'Path OTP', type: 'path' },
      { k: 'paths.cancel', label: 'Path batal', type: 'path' },
      num('currencyRate', 'Kurs harga modal', 0.0001, 1e6),
      num('marginPercent', 'Margin %', 0, 1000, '%'),
      num('marginMin', 'Untung minimum', 0, 1e7, 'Rp'),
      num('roundTo', 'Pembulatan', 1, 1e5, 'Rp'),
      num('otpTimeoutMin', 'Batas tunggu OTP', 1, 120, 'menit'),
      num('pollSeconds', 'Interval cek OTP', 3, 60, 'detik'),
      num('maxActivePerUser', 'Maks order aktif/user', 1, 20),
      num('dailyLimitPerUser', 'Maks order harian/user', 1, 500),
    ],
    actions: [{ id: 'test', label: 'Tes Koneksi', emoji: 'refresh', style: 'primary' }],
  },
  freeTrial: {
    title: 'Panel Gratis',
    emoji: 'gift',
    note: 'Trial panel 1 user 1x klaim. RAM/Disk/CPU 0 = unlimited.',
    fields: [
      bool('enabled', 'Status'),
      { k: 'profile', label: 'Profil panel', type: 'enum', options: () => panel.profileKeys() },
      txt('name', 'Nama paket'),
      num('days', 'Durasi', 1, 30, 'hari'),
      num('ram', 'RAM', 0, 1e6, 'MB'),
      num('disk', 'Disk', 0, 1e7, 'MB'),
      num('cpu', 'CPU', 0, 10000, '%'),
      num('maxActive', 'Maks trial aktif', 0, 1e5),
      num('remindHoursBefore', 'Pengingat sebelum habis', 0, 72, 'jam'),
    ],
  },
  referral: {
    title: 'Kode Referral',
    emoji: 'gift',
    note: 'Kode Referral: bonus saldo untuk pengundang saat teman baru belanja.',
    fields: [
      bool('enabled', 'Status'),
      num('bonusPercent', 'Bonus persen', 0, 100, '%'),
      num('bonusFixed', 'Bonus tetap', 0, 1e6, 'Rp'),
      num('maxBonusPerOrder', 'Batas bonus/order', 0, 1e7, 'Rp'),
      num('minOrder', 'Minimal order', 0, 1e7, 'Rp'),
      num('rewardOrders', 'Berlaku N order pertama', 0, 100),
      num('inviteeBonus', 'Bonus sambutan teman', 0, 1e6, 'Rp'),
    ],
  },
  autoBackup: {
    title: 'Auto Backup',
    emoji: 'box',
    note: 'Backup database ke folder backups/ dan dikirim ke owner.',
    fields: [bool('enabled', 'Status'), num('intervalHours', 'Interval', 0.1, 168, 'jam'), num('keepLocal', 'Salinan lokal', 1, 100), bool('sendToOwners', 'Kirim ke owner'), bool('onStart', 'Backup saat bot menyala')],
    actions: [{ id: 'backup', label: 'Backup Sekarang', emoji: 'download', style: 'success' }],
  },
  scheduledBroadcast: {
    title: 'Broadcast Terjadwal',
    emoji: 'broadcast',
    note: 'Jadwal dibuat lewat Broadcast → Jadwalkan.',
    fields: [bool('enabled', 'Status'), num('graceHours', 'Toleransi terlambat', 1, 48, 'jam')],
  },
};

const optionsOf = (f) => (typeof f.options === 'function' ? f.options() : f.options);
const getAt = (o, path) => path.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
const mask = (v) => (!v || String(v).startsWith('ISI_') ? '(belum diisi)' : String(v).length <= 8 ? '••••' : `${String(v).slice(0, 4)}…${String(v).slice(-3)}`);

function show(f, v) {
  if (v === undefined || v === null || v === '') return '<i>(kosong)</i>';
  if (f.type === 'bool') return v ? '<b>ON</b>' : '<b>OFF</b>';
  if (f.type === 'secret') return `<code>${rm.esc(mask(v))}</code>`;
  return `<code>${rm.esc(String(v))}</code>${f.unit ? ` ${f.unit}` : ''}`;
}

// ---------- Halaman ----------
function home() {
  const rows = Object.entries(FEATURES).map(([name, ft]) => {
    const on = settings.feature(name).enabled;
    return [btn(`${ft.title}: ${on ? 'ON' : 'OFF'}`, { data: `adm:f:o:${name}`, style: on ? 'success' : 'primary', emoji: ft.emoji })];
  });
  rows.push([btn('Kembali', { data: 'admin:settings', emoji: 'back' })]);
  return {
    text:
      `${rm.title('tools', 'Fitur & API')}\n` +
      `${e('info')} Ubah isi <code>config.js</code> langsung dari bot — berlaku seketika, tanpa edit file / restart.\n` +
      rm.bq(Object.entries(FEATURES).map(([n, ft]) => `${e(ft.emoji)} <b>${ft.title}</b>  ➜  ${settings.feature(n).enabled ? 'ON' : 'OFF'}`).join('\n')) +
      `\n<i>Token bot &amp; daftar owner hanya bisa diubah di config.js.</i>`,
    keyboard: kb(rows),
  };
}

function page(name) {
  const ft = FEATURES[name];
  const cur = settings.feature(name);
  const ov = settings.featureOverrides(name);
  const lines = ft.fields.map((f) => `${ov[f.k] !== undefined ? '✏️' : '▫️'} ${f.label}  ➜  ${show(f, getAt(cur, f.k))}`);
  const rows = [];
  let pair = [];
  ft.fields.forEach((f, i) => {
    const v = getAt(cur, f.k);
    const b = f.type === 'bool' ? btn(`${f.label}: ${v ? 'ON' : 'OFF'}`, { data: `adm:f:t:${name}:${i}`, style: v ? 'success' : 'danger', emoji: v ? 'check' : 'close' }) : btn(f.label, { data: `adm:f:e:${name}:${i}`, emoji: 'edit' });
    pair.push(b);
    if (pair.length === 2) {
      rows.push(pair);
      pair = [];
    }
  });
  if (pair.length) rows.push(pair);
  for (const a of ft.actions || []) rows.push([btn(a.label, { data: `adm:f:a:${name}:${a.id}`, style: a.style, emoji: a.emoji })]);
  if (Object.keys(ov).length) rows.push([btn('Reset ke config.js', { data: `adm:f:r:${name}`, style: 'danger', emoji: 'trash' })]);
  rows.push([btn('Kembali', { data: BACK, emoji: 'back' })]);
  return {
    text: `${rm.title(ft.emoji === 'proof' ? 'proof' : 'tools', ft.title)}\n${e('info')} ${rm.esc(ft.note)}\n` + rm.bqx(lines.join('\n')) + `\n<i>✏️ = diubah dari bot • ▫️ = nilai config.js</i>`,
    keyboard: kb(rows),
  };
}

const showHome = (ctx) => {
  const h = home();
  return rm.show(ctx, h.text, h.keyboard);
};
const showPage = (ctx, name, viaReply = false) => {
  const p = page(name);
  return viaReply ? rm.reply(ctx, p.text, p.keyboard) : rm.show(ctx, p.text, p.keyboard);
};

// ---------- Validasi nilai ----------
function parse(f, raw) {
  const t = String(raw).trim();
  switch (f.type) {
    case 'num': {
      const n = Number(t.replace(',', '.'));
      if (!Number.isFinite(n) || n < f.min || n > f.max) throw new Error(`Angka harus ${f.min}–${f.max}${f.unit ? ' ' + f.unit : ''}.`);
      return n;
    }
    case 'url':
      if (!/^https?:\/\/[^\s/]+\S*$/i.test(t)) throw new Error('Harus berupa URL lengkap (https://...).');
      return t.replace(/\/+$/, '');
    case 'path':
      if (!/^\/[\w\-./{}?=&%]*$/.test(t)) throw new Error('Path harus diawali / (mis. /api/orders/{id}/otp).');
      return t;
    case 'secret':
      if (t.length < 8 || /\s/.test(t)) throw new Error('API key tidak valid (minimal 8 karakter, tanpa spasi).');
      return t;
    default:
      if (!t && !f.empty) throw new Error('Nilai tidak boleh kosong.');
      return t.slice(0, 120);
  }
}

const afterChange = (name) => {
  if (name === 'nokos') require('./nokosHandler').resetCache();
};

// ---------- Handler ----------
function register(bot) {
  bot.action('adm:f:home', async (ctx) => {
    state.clear(ctx.from.id);
    return showHome(ctx);
  });
  bot.action(/^adm:f:o:(\w+)$/, async (ctx) => {
    if (!FEATURES[ctx.match[1]]) return;
    state.clear(ctx.from.id);
    return showPage(ctx, ctx.match[1]);
  });

  // Toggle ON/OFF
  bot.action(/^adm:f:t:(\w+):(\d+)$/, async (ctx) => {
    const [, name, i] = ctx.match;
    const f = FEATURES[name]?.fields[+i];
    if (!f || f.type !== 'bool') return;
    const next = !getAt(settings.feature(name), f.k);
    if (next && f.k === 'enabled') {
      if (name === 'nokos' && !provider.isConfigured()) return rm.toast(ctx, 'Isi API Key dulu sebelum mengaktifkan Nokos', true);
      if (name === 'freeTrial' && !panel.isConfigured(settings.feature('freeTrial').profile)) return rm.toast(ctx, 'Profil panel untuk trial belum siap (cek Setting Panel)', true);
    }
    settings.setFeature(name, f.k, next);
    afterChange(name);
    return showPage(ctx, name);
  });

  // Ubah nilai
  bot.action(/^adm:f:e:(\w+):(\d+)$/, async (ctx) => {
    const [, name, i] = ctx.match;
    const f = FEATURES[name]?.fields[+i];
    if (!f) return;
    const cancel = kb([[btn('Batal', { data: `adm:f:o:${name}`, style: 'danger', emoji: 'close' })]]);
    if (f.type === 'enum') {
      const opts = optionsOf(f) || [];
      const cur = getAt(settings.feature(name), f.k);
      const rows = opts.map((o, oi) => [btn(`${o === cur ? '✅ ' : ''}${o}`, { data: `adm:f:v:${name}:${i}:${oi}`, style: o === cur ? 'success' : 'primary' })]);
      rows.push([btn('Batal', { data: `adm:f:o:${name}`, style: 'danger', emoji: 'close' })]);
      return rm.show(ctx, `${rm.title('tools', f.label)}\nPilih nilai untuk <b>${rm.esc(f.label)}</b>:`, kb(rows));
    }
    state.set(ctx.from.id, 'admin.s.feat', { name, i: +i });
    const cur = getAt(settings.feature(name), f.k);
    const hintRange = f.type === 'num' ? `\nRentang: <code>${f.min}–${f.max}</code>${f.unit ? ' ' + f.unit : ''}` : '';
    return rm.show(
      ctx,
      `${rm.title('tools', f.label)}\nSaat ini: ${show(f, cur)}${hintRange}\n\nKirim nilai baru, atau <code>-</code> untuk kembali ke nilai config.js.` +
        (f.type === 'secret' ? `\n${e('lock')} <i>Pesan berisi key akan dihapus otomatis dari chat.</i>` : ''),
      cancel
    );
  });
  bot.action(/^adm:f:v:(\w+):(\d+):(\d+)$/, async (ctx) => {
    const [, name, i, oi] = ctx.match;
    const f = FEATURES[name]?.fields[+i];
    const val = f && optionsOf(f)?.[+oi];
    if (!val) return;
    settings.setFeature(name, f.k, val);
    afterChange(name);
    return showPage(ctx, name);
  });

  // Reset semua override fitur
  bot.action(/^adm:f:r:(\w+)$/, async (ctx) => {
    if (!FEATURES[ctx.match[1]]) return;
    settings.clearFeature(ctx.match[1]);
    afterChange(ctx.match[1]);
    await rm.toast(ctx, 'Dikembalikan ke config.js');
    return showPage(ctx, ctx.match[1]);
  });

  // Aksi khusus
  bot.action(/^adm:f:a:(\w+):(\w+)$/, async (ctx) => {
    const [, name, act] = ctx.match;
    if (name === 'nokos' && act === 'test') {
      if (!provider.isConfigured()) return rm.toast(ctx, 'API Key belum diisi', true);
      await rm.toast(ctx, 'Menguji koneksi...');
      const out = [];
      for (const [label, fn] of [
        ['Saldo', async () => `${(await provider.getBalance()).toLocaleString('id-ID')}`],
        ['Daftar layanan', async () => `${(await provider.listServices()).length} layanan`],
      ]) {
        try {
          out.push(`✅ ${label}: <b>${rm.esc(await fn())}</b>`);
        } catch (err) {
          out.push(`❌ ${label}: ${rm.esc(err.message)}`);
        }
      }
      const p = page(name);
      return rm.show(ctx, `${p.text}\n\n<b>Hasil tes koneksi</b>\n${out.join('\n')}${out.some((x) => x.startsWith('❌')) ? '\n<i>Cek Base URL, API Key, IP whitelist, dan Path sesuai dokumentasi provider.</i>' : ''}`, p.keyboard);
    }
    if (name === 'autoBackup' && act === 'backup') {
      await rm.toast(ctx, 'Membuat backup...');
      const n = await require('./backup').run(ctx.telegram, 'manual').catch(() => -1);
      return rm.toast(ctx, n < 0 ? 'Backup gagal' : n ? `Backup terkirim ke ${n} owner` : 'Backup lokal dibuat', true);
    }
  });
}

/** Input teks untuk state 'admin.s.feat'. */
async function onText(ctx, st) {
  const { name, i } = st.data;
  const f = FEATURES[name]?.fields[i];
  if (!f) return state.clear(ctx.from.id);
  const raw = ctx.message.text || '';
  if (f.type === 'secret') ctx.deleteMessage().catch(() => {}); // jangan biarkan API key tertinggal di chat
  const cancel = kb([[btn('Batal', { data: `adm:f:o:${name}`, style: 'danger', emoji: 'close' })]]);
  if (raw.trim() === '-') {
    settings.clearFeature(name, f.k);
  } else {
    try {
      settings.setFeature(name, f.k, parse(f, raw));
    } catch (err) {
      return rm.reply(ctx, `${e('error')} ${rm.esc(err.message)} Coba lagi:`, cancel);
    }
  }
  afterChange(name);
  state.clear(ctx.from.id);
  return showPage(ctx, name, true);
}

module.exports = { register, onText, FEATURES };
