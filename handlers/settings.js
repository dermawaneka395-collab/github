/**
 * handlers/settings.js — Pengaturan yang bisa diubah lewat Control Admin (disimpan di database).
 * config.js = nilai awal/cadangan; nilai dari Control Admin MENIMPA config.js.
 * Semua file lain membaca pengaturan lewat modul ini (bukan langsung dari config.js).
 */
const config = require('../config');
const db = require('../database/db');

const S = () => db.data.settings;

const storeName = () => S().storeName || config.storeName;
const links = () => ({ ...config.links, ...(S().links || {}) });
const forceJoin = () => (Array.isArray(S().forceJoin) ? S().forceJoin : config.forceJoin || []);

function payment() {
  const p = config.payment || {};
  return {
    methods: Array.isArray(p.methods) ? p.methods : [],
    minTopup: p.minTopup,
    maxTopup: p.maxTopup,
  };
}


/** QRIS: foto upload (fileId) atau URL gambar. Default: config.payment.qrisImageUrl. */
function qris() {
  const o = S().qris || {};
  if (o.fileId) return { fileId: o.fileId, path: '' };
  const file = require('path').join(__dirname, '..', 'assets', 'qris.jpg');
  return { fileId: '', path: require('fs').existsSync(file) ? file : '' };
}

const hasQris = () => {
  const q = qris();
  return !!(q.fileId || q.path);
};

/** Override banner dari admin (atau null bila memakai config.js). */
const bannerOverride = () => S().banner || null;
function banner() {
  const o = bannerOverride();
  return o ? { url: o.url || '', file: '' } : config.banner || {};
}

/** Pengaturan struk channel: nilai Control Admin menimpa config.receipt. */
function receipt() {
  const c = config.receipt || {};
  const o = S().receipt || {};
  const pick = (k, d) => (o[k] !== undefined ? o[k] : c[k] !== undefined ? c[k] : d);
  return {
    enabled: pick('enabled', true) !== false,
    channel: String(pick('channel', '') || '').trim(),
    maskBuyer: pick('maskBuyer', true) !== false,
    showAvatar: pick('showAvatar', true) !== false,
    topup: pick('topup', false) === true,
    cardImage: pick('cardImage', false) === true, // false = log channel teks saja (default); true = foto kartu + caption
    footer: String(pick('footer', 'Terima kasih sudah berbelanja') || ''),
  };
}
function setReceipt(patch) {
  S().receipt = { ...(S().receipt || {}), ...patch };
  db.save();
}

const confirmSaldo = () => (typeof S().confirmSaldoOrders === 'boolean' ? S().confirmSaldoOrders : config.confirmSaldoOrders !== false);

/** Maintenance: on otomatis dianggap mati bila estimasi (until) sudah lewat. */
const maintenanceRaw = () => S().maintenance || {};
function maintenance() {
  const m = maintenanceRaw();
  const expired = m.until && Date.now() >= m.until;
  return { on: !!m.on && !expired, message: String(m.message || ''), until: expired ? 0 : Number(m.until) || 0, since: m.since || 0, durationMs: Number(m.durationMs) || 0 };
}
function setMaintenance(patch) {
  S().maintenance = { ...maintenanceRaw(), ...patch };
  db.save();
}
const maintenanceWaiters = () => (Array.isArray(maintenanceRaw().waiters) ? maintenanceRaw().waiters : []);
/** Catat user yang menekan bot saat maintenance (maks 2000) untuk diberi tahu saat bot aktif lagi. */
function addMaintenanceWaiter(id) {
  const w = maintenanceWaiters();
  if (w.includes(id) || w.length >= 2000) return;
  S().maintenance = { ...maintenanceRaw(), waiters: [...w, id] };
  db.save();
}


// ---------- Pengaturan fitur (Control Admin → Pengaturan Bot → Fitur & API) ----------
// Nilai awal dari config.js[name]; nilai yang diubah dari bot disimpan di db.settings.features[name] (kunci bertitik, mis. 'paths.otp').
function feature(name) {
  const base = JSON.parse(JSON.stringify(config[name] || {}));
  for (const [path, val] of Object.entries(S().features?.[name] || {})) {
    const ks = path.split('.');
    let t = base;
    for (const k of ks.slice(0, -1)) {
      if (typeof t[k] !== 'object' || !t[k]) t[k] = {};
      t = t[k];
    }
    t[ks[ks.length - 1]] = val;
  }
  return base;
}
const featureOverrides = (name) => S().features?.[name] || {};
function setFeature(name, path, val) {
  S().features = S().features || {};
  S().features[name] = { ...(S().features[name] || {}), [path]: val };
  db.save();
}
function clearFeature(name, path) {
  const f = S().features?.[name];
  if (!f) return;
  if (path) delete f[path];
  else delete S().features[name];
  if (S().features[name] && !Object.keys(S().features[name]).length) delete S().features[name];
  db.save();
}

function set(key, value) {
  S()[key] = value;
  db.save();
}
function unset(key) {
  delete S()[key];
  db.save();
}

/** Terima @username / t.me/... / http(s)://...  -> URL lengkap, atau null bila tidak valid. */
function normalizeLink(text) {
  const t = String(text || '').trim();
  if (/^@[A-Za-z0-9_]{4,}$/.test(t)) return `https://t.me/${t.slice(1)}`;
  if (/^(t\.me|telegram\.me)\//i.test(t)) return `https://${t}`;
  if (/^https?:\/\/\S+$/i.test(t)) return t;
  return null;
}

module.exports = {
  storeName, links, forceJoin, payment, qris, hasQris, banner, bannerOverride, confirmSaldo, receipt, setReceipt,
  maintenance, maintenanceRaw, setMaintenance, maintenanceWaiters, addMaintenanceWaiter,
  feature, featureOverrides, setFeature, clearFeature,
  set, unset, normalizeLink,
};
