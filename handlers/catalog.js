/**
 * handlers/catalog.js — Kategori & jenis produk (stock / link / file).
 * Satu tempat untuk semua aturan "apakah produk siap dijual" supaya konsisten di menu user, admin, dan order.
 */
const db = require('../database/db');
const panel = require('./panelProvisioner');
const vps = require('./digitalocean');

// Kategori cadangan untuk produk lama (tampil hanya bila ada isinya)
const LAINNYA = { id: 'lainnya', name: 'Lainnya', emoji: 'box', type: 'stock' };

const typeOf = (p) => p.type || 'stock';
const productsOf = (catId) => Object.values(db.data.products).filter((p) => (p.category || 'lainnya') === catId);
/** Produk yang tampil ke user (tidak disembunyikan). */
const visibleProductsOf = (catId) => productsOf(catId).filter((p) => !p.hidden);

/** Daftar kategori utama = database (dikelola admin lewat Control Admin). */
const list = () => db.data.categories || [];

const getCategory = (id) => list().find((c) => c.id === id) || (id === 'lainnya' ? LAINNYA : null);

/** Daftar kategori untuk ditampilkan (+ 'Lainnya' hanya jika ada produk lama). */
function categories() {
  return productsOf('lainnya').length ? [...list(), LAINNYA] : [...list()];
}

/** Kategori yang tampil ke user (tidak disembunyikan). */
const visibleCategories = () => categories().filter((c) => !c.hidden);

/** Produk siap dibeli sebanyak qty? (stok cukup / link sudah diisi / file sudah diupload) */
function isReady(p, qty = 1) {
  if (p.hidden) return false; // produk disembunyikan admin -> tidak bisa dibeli
  const t = typeOf(p);
  if (t === 'link') return !!p.link && p.price > 0; // belum ada link/harga -> tidak bisa dibeli
  if (t === 'file') return !!p.fileId;
  if (t === 'panel') return panel.isConfigured(p.profile);
  if (t === 'vps') return vps.enabled() && vps.isActive() && !!p.slug;
  return p.stock.length >= qty;
}

/** Jumlah maksimum yang boleh dipilih user (link/file selalu 1). */
const maxQty = (p) => (typeOf(p) === 'stock' ? Math.max(1, p.stock.length) : 1);

/** Teks status ketersediaan untuk user. */
function availText(p) {
  const t = typeOf(p);
  if (t === 'stock') return p.stock.length > 0 ? `stok ${p.stock.length}` : 'HABIS';
  return isReady(p) ? 'tersedia' : 'belum siap';
}

const typeLabel = (t) => ({ stock: 'Stok (per baris)', link: 'Link', file: 'File', panel: 'Panel otomatis', vps: 'VPS otomatis' })[t] || t;

/** Format spesifikasi panel: RAM/Disk dalam MB (0 = Unlimited), CPU dalam %. */
const mem = (mb) => (!mb ? 'Unlimited' : mb >= 1024 ? `${+(mb / 1024).toFixed(2)} GB` : `${mb} MB`);
const specText = (p) => `RAM ${mem(p.ram)} • Disk ${mem(p.disk)} • CPU ${p.cpu ? p.cpu + '%' : 'Unlimited'}`;

/** Produk yang dibuat otomatis lewat API setelah lunas (panel Pterodactyl / VPS DigitalOcean). */
const isProvisioned = (p) => ['panel', 'vps'].includes(typeOf(p));

module.exports = { isProvisioned, visibleProductsOf, visibleCategories, list, specText, typeOf, productsOf, getCategory, categories, isReady, maxQty, availText, typeLabel };
