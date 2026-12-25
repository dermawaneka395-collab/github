/**
 * providers/nokosProvider.js — Klien API provider nomor virtual (nokos/OTP).
 *
 * Satu-satunya file yang tahu bentuk API provider. Handler bot hanya memakai 5 fungsi di bawah:
 *   listServices() -> [{ id, name, price, stock }]      price = harga modal (mata uang provider)
 *   createOrder(serviceId) -> { orderId, phone, price }
 *   getOtp(orderId) -> { state: 'waiting'|'done'|'failed', otp, phone }
 *   cancelOrder(orderId) -> true
 *   getBalance() -> number
 *
 * Path & nama header diatur di config.nokos (paths, authHeader, authPrefix). Pembacaan respons dibuat toleran terhadap
 * beberapa nama field umum. Hanya endpoint OTP (GET /api/orders/{id}/otp) yang terbukti dari situs NOKOS.ID —
 * path lain WAJIB dicocokkan dengan dokumentasi provider (nokos.id/api-docs) sebelum dipakai produksi.
 */
const config = require('../config');

const settings = require('../handlers/settings');
const cfg = () => settings.feature('nokos');
const pick = (o, keys) => {
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};
const num = (v) => {
  const n = Number(String(v ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};
const unwrap = (j) => (j && typeof j === 'object' && j.data !== undefined && !Array.isArray(j) && j.data !== null && typeof j.data === 'object' ? j.data : j);

async function call(method, pathKey, { id, body, query } = {}) {
  const c = cfg();
  let path = String(c.paths?.[pathKey] || '').replace('{id}', encodeURIComponent(id ?? ''));
  if (!path) throw new Error(`path "${pathKey}" belum diatur di config.nokos.paths`);
  if (query) path += (path.includes('?') ? '&' : '?') + new URLSearchParams(query).toString();
  const res = await fetch(String(c.baseUrl).replace(/\/+$/, '') + path, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      [c.authHeader || 'X-API-Key']: `${c.authPrefix || ''}${c.apiKey}`,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(c.timeoutMs || 20000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (_) {
    /* bukan JSON */
  }
  if (!res.ok || json?.success === false) {
    const err = new Error(`${res.status}: ${json?.message || json?.error || text.slice(0, 160) || res.statusText}`);
    err.status = res.status;
    err.body = json;
    throw err;
  }
  return json;
}

const isConfigured = () => !!cfg().apiKey && !String(cfg().apiKey).startsWith('ISI_') && !!cfg().baseUrl;

async function listServices() {
  const j = await call('GET', 'services');
  const raw = Array.isArray(j) ? j : pick(j, ['data', 'services', 'result']) || pick(unwrap(j), ['services', 'items', 'list']) || [];
  return (Array.isArray(raw) ? raw : [])
    .map((s) => ({
      id: String(pick(s, ['id', 'serviceId', 'service_id', 'code']) ?? ''),
      name: String(pick(s, ['name', 'title', 'service', 'serviceName']) ?? ''),
      price: num(pick(s, ['price', 'cost', 'harga', 'amount'])),
      stock: pick(s, ['stock', 'available', 'count', 'qty', 'stok']) === undefined ? null : num(pick(s, ['stock', 'available', 'count', 'qty', 'stok'])),
    }))
    .filter((s) => s.id && /^[\w.-]{1,40}$/.test(s.id) && s.name && s.price > 0);
}

async function createOrder(serviceId) {
  const j = await call('POST', 'createOrder', { body: { [cfg().bodyKey || 'serviceId']: serviceId } });
  const d = unwrap(j) || {};
  const orderId = pick(d, ['id', 'orderId', 'order_id']);
  const phone = pick(d, ['phoneNumber', 'phone', 'number', 'nomor']);
  if (orderId === undefined || !phone) throw new Error('respons createOrder tidak berisi id/nomor — cocokkan dengan dokumentasi provider');
  return { orderId: String(orderId), phone: String(phone), price: num(pick(d, ['price', 'cost', 'harga'])) };
}

async function getOtp(orderId) {
  const d = unwrap(await call('GET', 'otp', { id: orderId })) || {};
  const status = String(pick(d, ['status', 'state']) ?? '').toUpperCase();
  const otp = pick(d, ['otpCode', 'otp', 'code', 'sms']);
  if (otp && String(otp).trim() && !/CANCEL|EXPIRE|FAIL|REFUND/.test(status)) return { state: 'done', otp: String(otp), phone: pick(d, ['phoneNumber', 'phone']) };
  if (/SUCCESS|COMPLETE|DONE|RECEIVED/.test(status)) return { state: 'done', otp: String(otp || ''), phone: pick(d, ['phoneNumber', 'phone']) };
  if (/CANCEL|EXPIRE|FAIL|REFUND|TIMEOUT/.test(status)) return { state: 'failed', status };
  return { state: 'waiting', status };
}

async function cancelOrder(orderId) {
  const method = cfg().cancelMethod || 'POST';
  await call(method, 'cancel', { id: orderId });
  return true;
}

async function getBalance() {
  const d = unwrap(await call('GET', 'balance')) || {};
  return num(pick(d, ['balance', 'saldo', 'amount']));
}

module.exports = { isConfigured, listServices, createOrder, getOtp, cancelOrder, getBalance };
