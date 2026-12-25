/**
 * handlers/pakasir.js — Klien payment gateway Pakasir (QRIS otomatis).
 *
 * Alur: bot membuat transaksi QRIS (transactioncreate) -> pembeli scan & bayar -> bot memeriksa status
 * (transactiondetail) secara berkala sampai 'completed' -> order lunas & produk terkirim otomatis.
 * Tanpa webhook, jadi cocok untuk bot polling biasa (tidak perlu domain/port publik).
 *
 * Pengaturan: config.pakasir (atau env PAKASIR_PROJECT & PAKASIR_API_KEY). Kosong = fitur tidak tampil.
 * Butuh Node.js >= 18 (fetch bawaan).
 */
const config = require('../config');

const cfg = () => config.payment?.pakasir || {};
const filled = (v) => !!v && !String(v).startsWith('ISI_');
const enabled = () => cfg().enabled !== false && filled(cfg().project) && filled(cfg().apiKey);
const base = () => String(cfg().baseUrl || 'https://app.pakasir.com').replace(/\/+$/, '');

async function call(method, path, { body, query } = {}) {
  const qs = query ? '?' + new URLSearchParams(query).toString() : '';
  const res = await fetch(base() + path + qs, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(cfg().timeoutMs || 20000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (_) {
    /* bukan JSON */
  }
  if (!res.ok) throw new Error(`Pakasir HTTP ${res.status}: ${(json?.message || json?.error || text || res.statusText).toString().slice(0, 200)}`);
  return json;
}

const ident = (order) => ({ project: cfg().project, order_id: String(order.id), amount: Number(order.total), api_key: cfg().apiKey });

/** Buat transaksi QRIS. Mengembalikan { qrString, totalPayment, fee, expiredAt (ms) }. */
async function create(order) {
  const r = await call('POST', `/api/transactioncreate/${cfg().method || 'qris'}`, { body: ident(order) });
  const p = r?.payment;
  if (!p?.payment_number) throw new Error('Pakasir tidak mengembalikan data pembayaran');
  return {
    qrString: String(p.payment_number),
    totalPayment: Number(p.total_payment) || Number(order.total),
    fee: Number(p.fee) || 0,
    expiredAt: p.expired_at ? Date.parse(p.expired_at) || 0 : 0,
  };
}

/** Status transaksi: 'completed' | 'pending' | 'expired' | 'canceled' | ... (lowercase). amount harus sama dengan saat create. */
async function status(order) {
  const i = ident(order);
  const r = await call('GET', '/api/transactiondetail', { query: { project: i.project, amount: i.amount, order_id: i.order_id, api_key: i.api_key } });
  const t = r?.transaction;
  if (!t) return { status: 'unknown', amount: 0 };
  return { status: String(t.status || 'unknown').toLowerCase(), amount: Number(t.amount) || 0 };
}

const cancel = (order) => call('POST', '/api/transactioncancel', { body: ident(order) });

/** Link halaman bayar hosted Pakasir (cadangan bila QR tidak bisa dibuat). */
const payUrl = (order) => `${base()}/pay/${encodeURIComponent(cfg().project)}/${Number(order.total)}?order_id=${encodeURIComponent(order.id)}&qris_only=1`;

/** Gambar QR (Buffer PNG) dari string QRIS; null bila library `qrcode` belum terpasang. */
async function qrImage(qrString) {
  let QR;
  try {
    QR = require('qrcode');
  } catch (_) {
    return null;
  }
  return QR.toBuffer(qrString, { width: 640, margin: 2, errorCorrectionLevel: 'M' });
}

module.exports = { enabled, create, status, cancel, payUrl, qrImage, pollMs: () => Math.max(4000, Number(cfg().pollMs) || 8000) };
