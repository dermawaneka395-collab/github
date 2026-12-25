/**
 * handlers/digitalocean.js — Jual VPS otomatis lewat API DigitalOcean (Droplet).
 *
 *  - Paket dari config.vpsStore.plans otomatis menjadi produk kategori 'vps_do' (syncProducts).
 *  - Region / OS / buka-tutup penjualan disimpan di database (db.data.settings.vps) dan menimpa config.js.
 *  - provision(): buat Droplet + root password acak (cloud-init), tunggu IP publik, kembalikan kredensial.
 */
const axios = require('axios');
const crypto = require('crypto');
const config = require('../config');
const db = require('../database/db');

const BASE = 'https://api.digitalocean.com/v2';
const CAT_ID = 'vps_do';
const cfg = () => config.vpsStore || {};

// ---------- Pengaturan (database menimpa config.js) ----------
const S = () => {
  db.data.settings.vps = db.data.settings.vps || {};
  return db.data.settings.vps;
};
const region = () => S().region || cfg().defaultRegion || 'sgp1';
const image = () => S().image || cfg().defaultImage || 'ubuntu-24-04-x64';
const isActive = () => S().active !== false;
const setRegion = (v) => {
  S().region = v;
  db.save();
};
const setImage = (v) => {
  S().image = v;
  db.save();
};
const toggleActive = () => {
  S().active = !isActive();
  db.save();
  return isActive();
};

/** Token API terisi (bukan placeholder)? */
const enabled = () => {
  const t = String(cfg().apiToken || '');
  return !!t && !t.startsWith('ISI_');
};

/** Slug region / image hanya huruf kecil, angka, strip, titik, underscore. */
const validSlug = (s) => /^[a-z0-9][a-z0-9._-]{1,48}$/.test(String(s || ''));
/** Hostname Droplet: 3–32 karakter, huruf kecil/angka/strip, diawali & diakhiri huruf/angka. */
const validHostname = (s) => /^[a-z0-9](?:[a-z0-9-]{1,30})[a-z0-9]$/.test(String(s || ''));

const headers = () => ({ Authorization: `Bearer ${cfg().apiToken}`, 'Content-Type': 'application/json' });
const http = (extra = {}) => ({ headers: headers(), timeout: 30000, ...extra });
const errText = (err) => err.response?.data?.message || err.response?.data?.id || err.message;

/** Password root acak yang kuat (crypto, tanpa karakter ambigu / yang bermasalah di YAML & shell). */
function generatePassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let pass = 'Wins';
  for (let i = 0; i < 14; i++) pass += chars[crypto.randomInt(0, chars.length)];
  return pass + crypto.randomInt(10, 99);
}

// ---------- Sinkron paket -> produk ----------
/**
 * Pastikan kategori VPS & produk paket ada di database. Dipanggil saat bot start.
 * Harga/nama/hidden yang sudah diubah owner TIDAK ditimpa; slug & spesifikasi selalu mengikuti config.js.
 */
function syncProducts() {
  const plans = cfg().plans || [];
  if (!plans.length) return;
  if (!Array.isArray(db.data.categories)) db.data.categories = [];
  if (!db.data.categories.some((c) => c.id === CAT_ID)) {
    db.data.categories.push({ id: CAT_ID, name: 'VPS DigitalOcean', emoji: 'server', type: 'vps' });
  }
  let changed = false;
  for (const pl of plans) {
    const id = `vps_${pl.id}`;
    const cur = db.data.products[id];
    if (!cur) {
      db.data.products[id] = {
        id,
        name: pl.name,
        price: pl.price,
        description: pl.specs,
        category: CAT_ID,
        type: 'vps',
        stock: [],
        slug: pl.slug,
        specs: pl.specs,
      };
      changed = true;
    } else if (cur.slug !== pl.slug || cur.specs !== pl.specs || cur.type !== 'vps') {
      Object.assign(cur, { slug: pl.slug, specs: pl.specs, type: 'vps', category: cur.category || CAT_ID });
      changed = true;
    }
  }
  if (changed) db.save();
}

// ---------- API ----------
async function accountStatus() {
  if (!enabled()) return { ok: false, error: 'API token belum diisi di config.js (vpsStore.apiToken)' };
  try {
    const [acc, bal, drops] = await Promise.all([
      axios.get(`${BASE}/account`, http()),
      axios.get(`${BASE}/customers/my/balance`, http()).catch(() => ({ data: {} })),
      axios.get(`${BASE}/droplets?per_page=200`, http()),
    ]);
    return {
      ok: true,
      email: acc.data?.account?.email || '-',
      status: acc.data?.account?.status || 'unknown',
      dropletLimit: acc.data?.account?.droplet_limit || 0,
      activeDroplets: drops.data?.droplets?.length || 0,
      balance: bal.data?.account_balance || '0.00',
      monthToDate: bal.data?.month_to_date_usage || '0.00',
    };
  } catch (err) {
    return { ok: false, error: errText(err) };
  }
}

/** Daftar Droplet milik akun DO (hanya yang dibuat bot bila onlyBot = true). */
async function listDroplets(onlyBot = false) {
  const res = await axios.get(`${BASE}/droplets?per_page=200${onlyBot ? '&tag_name=auto-order-wins' : ''}`, http());
  return res.data?.droplets || [];
}

async function deleteDroplet(id) {
  await axios.delete(`${BASE}/droplets/${encodeURIComponent(id)}`, http());
}

/**
 * Buat Droplet untuk satu order VPS. Mengembalikan info kredensial untuk dikirim ke pembeli.
 * Dilempar error bila gagal (pemanggil yang menangani refund / tombol Setujui ulang).
 */
async function provision(p, order) {
  if (!enabled()) throw new Error('API token DigitalOcean belum diisi (config.js → vpsStore.apiToken)');
  if (!p?.slug) throw new Error('Slug paket VPS kosong');
  const hostname = order.vpsHostname;
  if (!validHostname(hostname)) throw new Error('Hostname VPS tidak valid');

  const password = generatePassword();
  const reg = region();
  const img = image();
  // cloud-init: aktifkan login root via password
  const userData = [
    '#cloud-config',
    'chpasswd:',
    '  list: |',
    `    root:${password}`,
    '  expire: False',
    'ssh_pwauth: True',
    'runcmd:',
    '  - sed -i "s/^#*PermitRootLogin.*/PermitRootLogin yes/" /etc/ssh/sshd_config',
    '  - sed -i "s/^#*PasswordAuthentication.*/PasswordAuthentication yes/" /etc/ssh/sshd_config',
    '  - systemctl restart ssh || systemctl restart sshd',
  ].join('\n');

  let dropletId = order.vpsDropletId; // sudah dibuat sebelumnya (mis. gagal saat menunggu IP) -> jangan buat ganda
  let pass = order.vpsPassword || password;
  if (!dropletId) {
    let res;
    try {
      res = await axios.post(
        `${BASE}/droplets`,
        { name: hostname, region: reg, size: p.slug, image: img, user_data: userData, tags: ['auto-order-wins', `buyer-${order.userId}`, `order-${order.id}`] },
        http()
      );
    } catch (err) {
      throw new Error(`DigitalOcean: ${errText(err)}`);
    }
    dropletId = res.data?.droplet?.id;
    if (!dropletId) throw new Error('DigitalOcean tidak mengembalikan ID Droplet');
    // Simpan segera: bila langkah berikutnya gagal, percobaan ulang tidak membuat Droplet kedua.
    order.vpsDropletId = dropletId;
    order.vpsPassword = pass = password;
    db.save();
  }

  // Tunggu IPv4 publik aktif
  let ipv4 = '';
  const tries = cfg().pollTries || 12;
  for (let i = 0; i < tries && !ipv4; i++) {
    await new Promise((r) => setTimeout(r, cfg().pollIntervalMs || 5000));
    try {
      const chk = await axios.get(`${BASE}/droplets/${dropletId}`, http());
      ipv4 = (chk.data?.droplet?.networks?.v4 || []).find((n) => n.type === 'public')?.ip_address || '';
    } catch (_) {
      /* coba lagi */
    }
  }

  return {
    dropletId,
    hostname,
    ipv4: ipv4 || 'Belum tersedia (cek di dashboard / hubungi owner)',
    ipReady: !!ipv4,
    username: 'root',
    password: pass,
    region: reg,
    image: img,
    slug: p.slug,
    specs: p.specs || p.description || '',
    planName: p.name,
  };
}

/** Baris teks (untuk order.items) — dipakai struk/riwayat. Password tidak ditaruh di struk channel. */
const lines = (i) => [`${i.hostname} | ${i.ipv4} | ${i.username} | ${i.password}`];

module.exports = {
  CAT_ID,
  enabled,
  region,
  image,
  isActive,
  setRegion,
  setImage,
  toggleActive,
  validSlug,
  validHostname,
  syncProducts,
  accountStatus,
  listDroplets,
  deleteDroplet,
  provision,
  lines,
};
