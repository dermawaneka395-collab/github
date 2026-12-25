const config = require('../config');
/**
 * handlers/logger.js — Tampilan log konsol (panel hosting) yang rapi & berwarna.
 *
 * Format tiap baris:   10:32:05 │ INFO │ Order     │ #ORD-12 LUNAS • Panel 1GB • Rp25.000
 *  - Semua console.log / info / warn / error / debug otomatis dirapikan (awalan "[Tag]" jadi kolom Tag).
 *  - Warna ANSI (didukung konsol Pterodactyl). Matikan: env LOG_COLOR=0 atau NO_COLOR=1.
 *  - Tidak mencatat isi pesan user (privasi) — hanya jenis aksi.
 *  - Sembunyikan log aktivitas user: env LOG_ACTIVITY=0.
 */
const util = require('util');

const COLOR = config.log?.color !== false;
const paint = (code, s) => (COLOR ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const C = { dim: 2, red: 31, green: 32, yellow: 33, blue: 34, magenta: 35, cyan: 36, gray: 90, bold: 1 };
const LEVELS = {
  log: ['INFO ', C.cyan],
  info: ['INFO ', C.cyan],
  debug: ['DEBUG', C.gray],
  warn: ['WARN ', C.yellow],
  error: ['ERROR', C.red],
};
const TAG_W = 11;

const time = () => new Date().toLocaleTimeString('id-ID', { hour12: false, timeZone: config.log?.timezone || 'Asia/Jakarta' }).replace(/\./g, ':');
const pad = (s, n) => (s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length));
const raw = {};

function line(level, tag, msg) {
  const [name, col] = LEVELS[level];
  const out = [paint(C.gray, time()), paint(col, name), paint(C.magenta, pad(tag || 'Bot', TAG_W)), level === 'error' ? paint(C.red, msg) : level === 'warn' ? paint(C.yellow, msg) : msg].join(paint(C.gray, ' │ '));
  (level === 'error' || level === 'warn' ? raw.error : raw.log)(out);
}

function format(args) {
  let text = util.format(...args);
  let tag = '';
  const m = text.match(/^\[([^\]]{1,16})\]\s*(.*)$/s);
  if (m) {
    tag = m[1];
    text = m[2];
  }
  return [tag, text.replace(/\n\s*/g, '\n' + ' '.repeat(8 + 3 + 5 + 3 + TAG_W + 3))];
}

let installed = false;
function install() {
  if (installed) return;
  installed = true;
  raw.log = console.log.bind(console);
  raw.error = console.error.bind(console);
  for (const lv of Object.keys(LEVELS)) {
    console[lv] = (...args) => {
      const [tag, msg] = format(args);
      line(lv, tag, msg);
    };
  }
}

/** Log dengan tag eksplisit: log.info('Order', 'teks'), log.warn(...), log.error(...) */
const make = (lv) => (tag, ...args) => {
  if (!installed) install();
  line(lv, tag, util.format(...args));
};
const log = { info: make('info'), warn: make('warn'), error: make('error'), debug: make('debug') };

const rupiah = (n) => 'Rp' + Number(n || 0).toLocaleString('id-ID');
const STATUS_LABEL = { paid: ['LUNAS', C.green], failed: ['GAGAL', C.red], cancelled: ['BATAL', C.yellow], rejected: ['DITOLAK', C.red] };

/** Catat perubahan status order dalam satu baris ringkas. */
log.order = (order, status) => {
  const [label, col] = STATUS_LABEL[status] || [String(status).toUpperCase(), C.cyan];
  const parts = [
    paint(col + ';' + C.bold, label),
    `#${order.id}`,
    String(order.productName || order.type || '-').slice(0, 28) + (order.qty > 1 ? ` x${order.qty}` : ''),
    rupiah(order.total),
    order.method ? String(order.method) : '',
    order.userId ? `user ${order.userId}` : '',
  ].filter(Boolean);
  log.info('Order', parts.join(paint(C.gray, ' • ')));
};

/** Aktivitas user (tombol / perintah / teks) — tanpa isi teks. */
log.activity = (ctx) => {
  if (config.log?.activity === false) return;
  const u = ctx.from;
  if (!u) return;
  let what;
  if (ctx.callbackQuery) what = `tombol  ${String(ctx.callbackQuery.data || '').slice(0, 40)}`;
  else if (ctx.message?.text?.startsWith('/')) what = `perintah ${ctx.message.text.split(/\s/)[0].slice(0, 30)}`;
  else if (ctx.message?.text) what = `teks (${ctx.message.text.length} karakter)`;
  else if (ctx.message?.photo) what = 'foto';
  else if (ctx.message?.document) what = 'dokumen';
  else return;
  log.info('User', `${paint(C.cyan, String(u.id))} ${u.username ? '@' + u.username : paint(C.gray, '-')}  ${paint(C.gray, '›')} ${what}`);
};

/** Banner awal + ringkasan fitur aktif. items: [[nama, aktif(bool), keterangan?]] */
log.banner = ({ name, version, bot, items }) => {
  const w = 46;
  const bar = '═'.repeat(w);
  const center = (s) => {
    const left = Math.max(0, Math.floor((w - s.length) / 2));
    return ' '.repeat(left) + s;
  };
  raw.log('');
  raw.log(paint(C.cyan, `╔${bar}╗`));
  raw.log(paint(C.cyan, '║') + paint(C.bold, pad(center(name), w)) + paint(C.cyan, '║'));
  raw.log(paint(C.cyan, '║') + paint(C.gray, pad(center(`v${version} • Node ${process.version}`), w)) + paint(C.cyan, '║'));
  raw.log(paint(C.cyan, `╚${bar}╝`));
  if (bot) raw.log(`  ${paint(C.green, '●')} Bot       ${paint(C.bold, '@' + bot)}`);
  for (const [label, on, note] of items || []) {
    raw.log(`  ${on ? paint(C.green, '●') : paint(C.gray, '○')} ${pad(label, 12)}${on ? paint(C.green, 'aktif') : paint(C.gray, 'nonaktif')}${note ? paint(C.gray, '  ' + note) : ''}`);
  }
  raw.log('');
};

module.exports = { install, log, paint, C };
