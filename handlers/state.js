/**
 * handlers/state.js — State percakapan sementara (menunggu input user) + util kecil.
 * State disimpan di memori; hilang saat bot restart (aman, user tinggal mengulang).
 */
const config = require('../config');

const states = new Map(); // userId -> { type, step?, data? }

const set = (userId, type, data = {}) => states.set(userId, { type, data });
const get = (userId) => states.get(userId);
const clear = (userId) => states.delete(userId);

const isOwner = (userId) => config.ownerIds.includes(Number(userId));
/** Staff = admin tambahan (hak terbatas: kelola produk & setujui order). Disimpan di database. */
const isStaff = (userId) => !!require('../database/db').data.staff?.[String(userId)];
/** Owner atau staff. */
const isAdmin = (userId) => isOwner(userId) || isStaff(userId);
/** Penerima notifikasi order: semua owner + staff. */
const notifyIds = () => [...new Set([...config.ownerIds, ...Object.values(require('../database/db').data.staff || {}).map((s) => s.id)])];

/** Ambil nominal angka dari teks (mis. "Rp 25.000" -> 25000). NaN bila tidak valid. */
const parseAmount = (text) => {
  const digits = String(text || '').replace(/[^\d]/g, '');
  return digits ? Number(digits) : NaN;
};

module.exports = { set, get, clear, isOwner, isStaff, isAdmin, notifyIds, parseAmount };
