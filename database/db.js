/**
 * database/db.js — Database JSON lokal (persisten, tulis atomik).
 *
 * Struktur data:
 *  users    : { [telegramId]: { id, name, username, balance, discount, joinedAt, banned } }
 *  products : { [productId]: { id, name, price, description, category, type: 'stock'|'link'|'file',
 *                              stock: [string], link?, fileId?, fileName? } }
 *  categories: [ { id, name, emoji, type: 'stock'|'link'|'file'|'panel', linkLabel?, tgacc? } ]  (kelola dari Control Admin;
 *              di-seed sekali dari config.categories saat database belum punya daftar kategori)
 *  promos   : { [CODE]: { code, type: 'saldo'|'discount', value, quota, used: [userId], createdAt } }
 *  trials   : { [userId]: { userId, username, status: 'creating'|'active'|'expired', serverId, panelUserId, claimedAt, expiresAt } }
 *  orders   : { [orderId]: { id, type: 'product'|'topup', userId, productId, qty, ... } }
 *  settings : { panel: { [profil]: { domain, plta, pltc, nestId, eggId, locationIds } } }  (menimpa config.panelStore)
 *  meta     : { orderCounter }
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');

const FILE = path.resolve(__dirname, '..', config.dbFile);

const EMPTY = () => ({
  users: {},
  products: {},
  staff: {}, // admin tambahan: { [telegramId]: { id, name, addedAt } }
  categories: null, // null = belum pernah di-seed dari config.categories
  promos: {},
  orders: {},
  broadcasts: {}, // broadcast terjadwal
  nokos: {}, // order nomor virtual: { [NKxxxxx]: { userId, status, price, cost, phone, otp, ... } }
  trials: {}, // free panel trial: { [userId]: { status, serverId, expiresAt, ... } } — 1 user 1 klaim
  settings: { panel: {} }, // pengaturan yang diubah lewat Control Admin (menimpa config.js)
  meta: { orderCounter: 0 },
  subdomains: {}, // record DNS Cloudflare yang dibuat user
  tgAccounts: {}, // akun Telegram untuk dijual (session, 2FA, status)
});

let data = EMPTY();
let saveTimer = null;

/** Kategori menu Produk dari config.menuCategories: dibuat bila belum ada & diurutkan sesuai config (tiap start). */
function syncMenuCategories(d) {
  const want = Array.isArray(config.menuCategories) ? config.menuCategories : [];
  if (!want.length) return;
  const byId = new Map(d.categories.map((c) => [c.id, c]));
  const top = want.map((w) => ({ ...(byId.get(w.id) || {}), ...w, unavailable: !!w.unavailable }));
  const ids = new Set(want.map((w) => w.id));
  d.categories = [...top, ...d.categories.filter((c) => !ids.has(c.id))];
}

/** Produk menu Produk dari config.menuProducts: dibuat/diperbarui tiap start. Stok & status hidden tetap. */
function syncMenuProducts(d) {
  for (const w of Array.isArray(config.menuProducts) ? config.menuProducts : []) {
    const prev = d.products[w.id] || {};
    d.products[w.id] = {
      ...prev,
      ...w,
      stock: Array.isArray(prev.stock) ? prev.stock : [],
      link: w.link || prev.link || '',
      instant: !!w.instant,
    };
  }
}

function load() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  if (fs.existsSync(FILE)) {
    try {
      data = Object.assign(EMPTY(), JSON.parse(fs.readFileSync(FILE, 'utf8')));
    } catch (err) {
      const backup = `${FILE}.corrupt-${Date.now()}`;
      fs.copyFileSync(FILE, backup);
      console.error(`[DB] File rusak, dibackup ke ${backup}. Membuat database baru.`);
      data = EMPTY();
    }
  }
  data.trials = data.trials || {};
  data.staff = data.staff || {};
  data.broadcasts = data.broadcasts || {};
  data.nokos = data.nokos || {};
  // Trial yang tertahan 'creating' (bot mati saat membuat panel) dilepas agar user bisa klaim ulang
  for (const [id, t] of Object.entries(data.trials)) if (t.status === 'creating') delete data.trials[id];
  data.meta = Object.assign({ orderCounter: 0, productCounter: 0, nokosCounter: 0 }, data.meta);
  data.settings = Object.assign({ panel: {} }, data.settings);
  // Notifikasi owner: laporan harian & peringatan stok menipis
  data.settings.notify = Object.assign({ daily: true, hour: 21, low: true, threshold: 3, lastDaily: '' }, data.settings.notify);
  data.settings.panel = data.settings.panel || {};
  // Kategori produk utama disimpan di database (bisa ditambah/diubah admin). Seed sekali dari config.js.
  if (!Array.isArray(data.categories)) data.categories = (config.categories || []).map((c) => ({ ...c }));
  syncMenuCategories(data);
  syncMenuProducts(data);
  // Seed produk default hanya jika database produk masih kosong
  if (Object.keys(data.products).length === 0) {
    for (const p of config.defaultProducts) {
      data.products[p.id] = { ...p, stock: [...(p.stock || [])] };
    }
  }
  // Migrasi: produk lama (sebelum ada kategori) masuk kategori 'lainnya' bertipe stok
  for (const p of Object.values(data.products)) {
    if (!p.category) p.category = 'lainnya';
    if (!p.type) p.type = 'stock';
    if (!Array.isArray(p.stock)) p.stock = [];
  }
  // Order yang tertahan 'provisioning' (bot mati saat membuat panel) -> kembali 'pending' agar owner bisa cek & setujui ulang
  for (const o of Object.values(data.orders)) if (o.status === 'provisioning') o.status = 'pending';
  flush();
}

/** Tulis ke disk sekarang (atomik: tulis file sementara lalu rename). */
function flush() {
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, FILE);
}

/** Jadwalkan penyimpanan (digabung agar tidak menulis disk berulang-ulang). */
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      flush();
    } catch (err) {
      console.error('[DB] Gagal menyimpan:', err.message);
    }
  }, 150);
}

// ---------- Helper ----------
function getUser(from) {
  const id = String(from.id);
  let u = data.users[id];
  if (!u) {
    u = data.users[id] = {
      id: from.id,
      name: '',
      username: '',
      balance: 0,
      discount: null, // { code, percent }
      joinedAt: Date.now(),
      banned: false,
    };
  }
  u.name = [from.first_name, from.last_name].filter(Boolean).join(' ') || u.name;
  u.username = from.username || '';
  save();
  return u;
}

function nextOrderId() {
  data.meta.orderCounter += 1;
  return `ORD${String(data.meta.orderCounter).padStart(5, '0')}`;
}

/** ID kategori dari nama (huruf kecil, a-z0-9_, maks 20 karakter agar muat di callback_data), dijamin unik. */
function nextCategoryId(name) {
  const base =
    String(name || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 16) || 'kategori';
  const taken = (id) => id === 'lainnya' || data.categories.some((c) => c.id === id);
  let id = base;
  for (let i = 2; taken(id); i++) id = `${base}_${i}`;
  return id;
}

/** ID produk otomatis (p1, p2, ...) — admin tidak perlu mengetik ID lagi. */
function nextProductId() {
  let id;
  do {
    data.meta.productCounter = (data.meta.productCounter || 0) + 1;
    id = `p${data.meta.productCounter}`;
  } while (data.products[id]);
  return id;
}

module.exports = {
  load,
  nextProductId,
  nextCategoryId,
  save,
  flush,
  getUser,
  nextOrderId,
  get data() {
    return data;
  },
};
