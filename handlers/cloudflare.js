/**
 * handlers/cloudflare.js — Klien Cloudflare DNS (untuk fitur "Buat Subdomain").
 *
 * Butuh API Token Cloudflare dengan izin  Zone → DNS → Edit  (cukup untuk zone domain yang dipakai).
 * Pengaturan: config.cloudflare (atau env CF_API_TOKEN, CF_DOMAINS="domain1.com,domain2.com").
 * Node.js >= 18 (fetch bawaan).
 */
const config = require('../config');

const cfg = () => config.cloudflare || {};
const filled = (v) => !!v && !String(v).startsWith('ISI_');
const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

/** Daftar domain induk yang valid: [{ name, zoneId? }] */
const domains = () =>
  (Array.isArray(cfg().domains) ? cfg().domains : [])
    .map((d) => (typeof d === 'string' ? { name: d } : d))
    .filter((d) => d && DOMAIN_RE.test(String(d.name || '')))
    .map((d) => ({ ...d, name: String(d.name).toLowerCase() }));

const enabled = () => cfg().enabled !== false && filled(cfg().apiToken) && domains().length > 0;

async function api(method, path, body) {
  const res = await fetch('https://api.cloudflare.com/client/v4' + path, {
    method,
    headers: { Authorization: `Bearer ${cfg().apiToken}`, 'Content-Type': 'application/json' },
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
  if (!res.ok || json?.success === false) {
    const msg = json?.errors?.map((x) => `${x.message}${x.code ? ` (${x.code})` : ''}`).join('; ') || text.slice(0, 200) || res.statusText;
    const err = new Error(`Cloudflare HTTP ${res.status}: ${msg}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

const zoneCache = new Map();
/** ID zone untuk domain: dari config (zoneId) atau dicari otomatis lewat nama domain. */
async function zoneId(d) {
  if (d.zoneId) return d.zoneId;
  if (zoneCache.has(d.name)) return zoneCache.get(d.name);
  const r = await api('GET', `/zones?name=${encodeURIComponent(d.name)}&per_page=1`);
  const id = r?.result?.[0]?.id;
  if (!id) throw new Error(`Zone untuk ${d.name} tidak ditemukan di akun Cloudflare (cek token / nama domain)`);
  zoneCache.set(d.name, id);
  return id;
}

/** Sudah ada record DNS (tipe apa pun) dengan nama lengkap ini? */
async function exists(d, fqdn) {
  const z = await zoneId(d);
  const r = await api('GET', `/zones/${z}/dns_records?name=${encodeURIComponent(fqdn)}&per_page=1`);
  return (r?.result?.length || 0) > 0;
}

/** Buat record. type: A | AAAA | CNAME. Mengembalikan id record. */
async function create(d, { fqdn, type, content, comment }) {
  const z = await zoneId(d);
  const r = await api('POST', `/zones/${z}/dns_records`, {
    type,
    name: fqdn,
    content,
    ttl: Number(cfg().ttl) || 1, // 1 = otomatis
    proxied: cfg().proxied === true,
    comment: String(comment || '').slice(0, 100),
  });
  return r.result.id;
}

const update = async (d, id, content) => api('PATCH', `/zones/${await zoneId(d)}/dns_records/${id}`, { content });
const remove = async (d, id) => api('DELETE', `/zones/${await zoneId(d)}/dns_records/${id}`);

/** Untuk /cekcf: validasi token + akses ke tiap zone. */
async function diagnose() {
  const out = [];
  try {
    const r = await api('GET', '/user/tokens/verify');
    out.push(`✅ Token valid (status: ${r?.result?.status || '-'})`);
  } catch (err) {
    out.push(`❌ Token: ${err.message}`);
    return out;
  }
  for (const d of domains()) {
    try {
      const z = await zoneId(d);
      await api('GET', `/zones/${z}/dns_records?per_page=1`);
      out.push(`✅ ${d.name} — zone ${z.slice(0, 8)}…, bisa membaca DNS`);
    } catch (err) {
      out.push(`❌ ${d.name}: ${err.message}`);
    }
  }
  return out;
}

module.exports = { enabled, domains, exists, create, update, remove, diagnose };
