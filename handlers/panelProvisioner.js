/**
 * handlers/panelProvisioner.js — Pembuat panel Pterodactyl otomatis (user + server) lewat API.
 *
 * Pengaturan (domain, PLTA, PLTC, egg, lokasi) ada di config.panelStore.profiles — satu blok per
 * profil ('legal' & 'ilegal'), jadi tiap profil boleh memakai panel/domain/key yang berbeda.
 *
 *  PLTA = Application API key (ptla_... atau rtla_...)  : membuat user & server, wajib.
 *  PLTC = Client API key      (ptlc_... atau rtlc_...)  : menyalakan server otomatis setelah instalasi selesai (opsional).
 *
 * Butuh Node.js >= 18 (memakai fetch bawaan).
 */
const crypto = require('crypto');
const config = require('../config');
const db = require('../database/db');

const cfg = () => config.panelStore || { profiles: {} };
/** Profil = config.js sebagai dasar, ditimpa pengaturan dari Control Admin (database) bila ada. */
const profileOf = (key) => {
  const base = cfg().profiles?.[key];
  if (!base) return null;
  return { ...base, ...(db.data.settings?.panel?.[key] || {}) };
};
const profileKeys = () => Object.keys(cfg().profiles || {});

/** Simpan/hapus pengaturan profil dari Control Admin. */
function setOverride(key, patch) {
  if (!cfg().profiles?.[key]) return;
  const cur = db.data.settings.panel[key] || {};
  db.data.settings.panel[key] = { ...cur, ...patch };
  db.save();
}
function clearOverride(key) {
  delete db.data.settings.panel[key];
  db.save();
}
const hasOverride = (key) => !!db.data.settings?.panel?.[key] && Object.keys(db.data.settings.panel[key]).length > 0;

/** Sensor nilai rahasia untuk ditampilkan: ptla_ab…wxyz */
const mask = (v) => (!filled(v) ? '(belum diisi)' : String(v).length <= 10 ? '••••' : `${String(v).slice(0, 7)}…${String(v).slice(-4)}`);
const filled = (v) => !!v && !String(v).startsWith('ISI_');

/** Profil siap dipakai bila domain & PLTA sudah diisi (bukan placeholder ISI_...). */
const isConfigured = (key) => {
  const p = profileOf(key);
  return !!p && filled(p.domain) && filled(p.plta) && Number(p.eggId) > 0 && Number(p.nestId) > 0;
};

const label = (key) => profileOf(key)?.label || key;

/**
 * MODE panel (Node.js / Python / ...) = pilihan egg yang dipilih pembeli. Diatur di profile.modes (config.js).
 * Hanya mode dengan eggId > 0 yang dianggap siap & ditampilkan. Tanpa `modes` -> tidak ada pilihan (perilaku lama).
 */
const modesOf = (key) => {
  const p = profileOf(key);
  const raw = p?.modes && typeof p.modes === 'object' ? p.modes : {};
  return Object.entries(raw)
    .filter(([id, m]) => /^\w+$/.test(id) && m && Number(m.eggId) > 0)
    .map(([id, m]) => ({ id, label: m.label || id, emoji: m.emoji || 'server', ...m, nestId: Number(m.nestId) || Number(p.nestId), eggId: Number(m.eggId) }));
};
const modeOf = (key, id) => modesOf(key).find((m) => m.id === id) || null;
const hasModes = (key) => modesOf(key).length > 0;

/** Profil efektif untuk satu mode: egg/nest/docker/startup/environment milik mode, sisanya ikut profil. */
const withMode = (p, m) =>
  m ? { ...p, nestId: m.nestId, eggId: m.eggId, dockerImage: m.dockerImage || '', startup: m.startup || '', environment: { ...(p.environment || {}), ...(m.environment || {}) } } : p;
const baseUrl = (p) => {
  const d = String(p.domain).trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(d) ? d : `https://${d}`;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Jenis panel: 'reviactyl' (fork Pterodactyl; API key rtla_/rtlc_) atau 'pterodactyl' (ptla_/ptlc_).
 * Otomatis dari awalan PLTA; bisa dipaksa lewat profile.type di config.js. Keduanya memakai API Application/Client yang sama.
 */
const panelType = (p) => {
  const t = String(p.type || '').toLowerCase();
  if (t === 'reviactyl' || t === 'pterodactyl') return t;
  return /^rtl[ac]_/i.test(String(p.plta || '')) ? 'reviactyl' : 'pterodactyl';
};
const typeName = (p) => (panelType(p) === 'reviactyl' ? 'Reviactyl' : 'Pterodactyl');

/** Port `n` termasuk portRange profil? (portRange kosong = semua port boleh). Format: ['25000-26000', 27000]. */
const portAllowed = (p, n) => {
  const r = Array.isArray(p.portRange) ? p.portRange : [];
  if (!r.length) return true;
  return r.some((x) => {
    const [a, b] = String(x).split('-').map(Number);
    return b ? n >= a && n <= b : n === a;
  });
};

/**
 * Cari 1 alokasi (IP:port) bebas di node pada lokasi profil. Dipakai sebagai cadangan bila auto-deploy panel
 * (deploy.locations) ditolak — mis. varian panel/fork yang perilaku deploy-nya berbeda. null = tidak ada.
 */
async function freeAllocation(p) {
  const locs = (p.locationIds || [1]).map(Number);
  const nodes = await api(p, 'GET', '/api/application/nodes?per_page=100');
  for (const n of (nodes?.data || []).map((x) => x.attributes).filter((n) => locs.includes(Number(n.location_id)) && !n.maintenance_mode)) {
    for (let page = 1; page <= 5; page++) {
      const r = await api(p, 'GET', `/api/application/nodes/${n.id}/allocations?per_page=100&page=${page}`);
      const free = (r?.data || []).map((x) => x.attributes).find((a) => !a.assigned && portAllowed(p, Number(a.port)));
      if (free) return { nodeId: n.id, allocationId: free.id };
      if (!r?.meta?.pagination || page >= (r.meta.pagination.total_pages || 1)) break;
    }
  }
  return null;
}

async function api(p, method, path, body, token = p.plta) {
  const res = await fetch(baseUrl(p) + path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.pterodactyl.v1+json',
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(cfg().timeoutMs || 30000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (_) {
    /* bukan JSON */
  }
  if (!res.ok) {
    const detail = json?.errors?.map((x) => x.detail).join('; ') || text.slice(0, 200) || res.statusText;
    const err = new Error(`HTTP ${res.status}: ${detail}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

const randomPassword = (len = 12) => {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) out += chars[crypto.randomInt(chars.length)];
  return out;
};

/** Aturan username panel (kompatibel dengan Pterodactyl): 3-20 karakter, huruf kecil/angka/. _ -, awal & akhir huruf/angka. */
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,18}[a-z0-9]$/;
const RESERVED = ['admin', 'administrator', 'root', 'owner', 'support', 'system', 'panel'];
const validUsername = (u) => USERNAME_RE.test(u) && !RESERVED.includes(u);

/**
 * Cek apakah username sudah dipakai di panel profil tsb.
 * true = sudah dipakai, false = tersedia, null = tidak bisa dicek (API bermasalah) -> dianggap tersedia, dicek ulang saat membuat panel.
 */
async function usernameTaken(key, username) {
  const p = profileOf(key);
  if (!p || !isConfigured(key)) return null;
  try {
    const r = await api(p, 'GET', `/api/application/users?filter[username]=${encodeURIComponent(username)}&per_page=50`);
    return (r?.data || []).some((u) => String(u.attributes?.username).toLowerCase() === username.toLowerCase());
  } catch (_) {
    return null;
  }
}

const makeUsername = (buyer) => {
  const base = String(buyer?.username || buyer?.name || 'user').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'user';
  return `${base}${crypto.randomBytes(2).toString('hex')}`;
};

/** Ambil docker image, startup & variabel default dari egg supaya tidak perlu diisi manual di config. */
async function eggDefaults(p) {
  const r = await api(p, 'GET', `/api/application/nests/${p.nestId}/eggs/${p.eggId}?include=variables`);
  const a = r.attributes;
  const environment = {};
  for (const v of r.attributes.relationships?.variables?.data || []) {
    environment[v.attributes.env_variable] = v.attributes.default_value ?? '';
  }
  return { dockerImage: a.docker_image, startup: a.startup, environment };
}

/**
 * Buat user + server untuk pembeli. Mengembalikan data login/spesifikasi. Melempar Error bila gagal
 * (user yang sempat dibuat otomatis dihapus kembali agar tidak ada sisa).
 * @param product  { profile, ram, disk, cpu, name }  (ram/disk MB, cpu %, 0 = unlimited)
 * @param buyer    { username, name }
 * @param order    { id }
 */
async function provision(product, buyer, order) {
  const p = profileOf(product.profile);
  if (!isConfigured(product.profile)) throw new Error(`Profil panel "${product.profile}" belum diisi di config.js (panelStore)`);

  // 0) mode (egg) pilihan pembeli. Order lama tanpa mode -> pakai egg profil. Mode sudah dihapus/nonaktif -> gagal jelas.
  const modeId = order?.panelMode || '';
  const mode = modeId ? modeOf(product.profile, modeId) : null;
  if (modeId && !mode) throw new Error(`Mode panel "${modeId}" tidak tersedia lagi di config.js (modes) pada profil "${product.profile}"`);
  const ep = withMode(p, mode);

  // 1) user panel
  const emailDomain = cfg().emailDomain || 'panel.local';
  const password = randomPassword();
  let user = null;
  let username = '';
  const wanted = order?.panelUsername || ''; // username pilihan pembeli (diminta sebelum bayar)
  for (let i = 0; i < 4 && !user; i++) {
    username = wanted || makeUsername(buyer);
    try {
      const r = await api(p, 'POST', '/api/application/users', {
        email: `${username}@${emailDomain}`,
        username,
        first_name: username,
        last_name: 'Panel',
        password,
      });
      user = r.attributes;
    } catch (err) {
      if (wanted && err.status === 422) throw new Error(`Username \"${wanted}\" sudah dipakai di panel (${err.message})`);
      if (err.status !== 422 || i === 3) throw err; // 422 = username/email bentrok -> coba nama lain
    }
  }

  // 2) server
  try {
    const egg = await eggDefaults(ep);
    const environment = { ...egg.environment, ...(ep.environment || {}) };
    const serverBody = {
      name: `${username}-${order?.id || 'order'}`.slice(0, 80),
      description: `Order ${order?.id || ''} • ${product.name}`.slice(0, 200),
      user: user.id,
      egg: Number(ep.eggId),
      docker_image: ep.dockerImage || egg.dockerImage,
      startup: ep.startup || egg.startup,
      environment,
      limits: {
        memory: Number(product.ram) || 0,
        swap: 0,
        disk: Number(product.disk) || 0,
        io: 500,
        cpu: Number(product.cpu) || 0,
      },
      feature_limits: { databases: 1, backups: 1, allocations: 1, ...(p.featureLimits || {}) },
      deploy: {
        locations: (p.locationIds || [1]).map(Number),
        dedicated_ip: false,
        port_range: p.portRange || [],
      },
      start_on_completion: false,
    };
    let s;
    try {
      s = await api(p, 'POST', '/api/application/servers', serverBody);
    } catch (err) {
      // Auto-deploy ditolak (alokasi/node) -> pilih alokasi bebas sendiri lalu coba sekali lagi. Error lain dilempar apa adanya.
      if (!(err.status === 422 || err.status === 400) || !/deploy|allocation|node|port/i.test(err.message)) throw err;
      const a = await freeAllocation(p).catch(() => null);
      if (!a) throw new Error(`${err.message} — dan tidak ada alokasi bebas di lokasi ${(p.locationIds || [1]).join(', ')} (tambah alokasi di Node)`);
      const { deploy, ...rest } = serverBody;
      s = await api(p, 'POST', '/api/application/servers', { ...rest, allocation: { default: a.allocationId } });
    }
    const server = s.attributes;
    const info = {
      profile: product.profile,
      profileLabel: label(product.profile),
      mode: mode?.id || '',
      modeLabel: mode?.label || '',
      domain: baseUrl(p),
      username,
      password,
      userId: user.id,
      serverId: server.id,
      identifier: server.identifier,
      ram: Number(product.ram) || 0,
      disk: Number(product.disk) || 0,
      cpu: Number(product.cpu) || 0,
    };
    if (cfg().autoStart !== false && filled(p.pltc)) autoStart(p, info).catch(() => {});
    return info;
  } catch (err) {
    await api(p, 'DELETE', `/api/application/users/${user.id}`).catch(() => {}); // bersihkan user yatim
    throw err;
  }
}

/** Latar belakang: tunggu instalasi selesai (maks ±5 menit) lalu nyalakan server lewat PLTC. */
async function autoStart(p, info) {
  for (let i = 0; i < 30; i++) {
    await sleep(10000);
    try {
      const r = await api(p, 'GET', `/api/application/servers/${info.serverId}`);
      const inst = r.attributes.container?.installed;
      if (inst === 1 || inst === true) {
        await api(p, 'POST', `/api/client/servers/${info.identifier}/power`, { signal: 'start' }, p.pltc);
        return;
      }
    } catch (_) {
      /* coba lagi di putaran berikut */
    }
  }
}

/**
 * Hapus server + user panel (dipakai saat trial habis). 404 dianggap sudah terhapus.
 * Melempar Error bila API gagal selain 404 supaya pemanggil bisa mencoba lagi nanti.
 */
async function destroy(profileKey, { serverId, userId }) {
  const p = profileOf(profileKey);
  if (!p || !isConfigured(profileKey)) throw new Error(`Profil panel "${profileKey}" belum diisi`);
  const del = async (path) => {
    try {
      await api(p, 'DELETE', path);
    } catch (err) {
      if (err.status !== 404) throw err;
    }
  };
  if (serverId) await del(`/api/application/servers/${serverId}/force`);
  if (userId) await del(`/api/application/users/${userId}`);
}

/** Baris teks untuk disimpan di order.items (dan dikirim ke owner bila pengiriman ke user gagal). */
const lines = (i) => [`Login: ${i.domain}`, `Username: ${i.username}`, `Password: ${i.password}`];

/** Cek koneksi profil (untuk /cekpanel & tombol Cek Koneksi). onlyKey = satu profil saja. */
async function diagnose(onlyKey) {
  const out = [];
  for (const key of onlyKey ? [onlyKey] : profileKeys()) {
    const p = profileOf(key);
    if (!isConfigured(key)) {
      out.push({ key, ok: false, text: 'belum diisi di config.js (domain / PLTA / nestId / eggId)' });
      continue;
    }
    const checks = [];
    const run = async (name, fn) => {
      try {
        await fn();
        checks.push(`✅ ${name}`);
      } catch (err) {
        checks.push(`❌ ${name}: ${err.message}`);
      }
    };
    checks.push(`ℹ️ Jenis panel: ${typeName(p)}${p.type ? '' : ' (dari awalan API key)'}`);
    await run('PLTA (application API)', () => api(p, 'GET', '/api/application/users?per_page=1'));
    await run(`Egg ${p.eggId} / Nest ${p.nestId}`, () => api(p, 'GET', `/api/application/nests/${p.nestId}/eggs/${p.eggId}`));
    await run('Lokasi', () => api(p, 'GET', '/api/application/locations'));
    await run('Alokasi bebas (IP:port) di lokasi', async () => {
      if (!(await freeAllocation(p))) throw new Error(`tidak ada alokasi bebas di lokasi ${(p.locationIds || [1]).join(', ')} / node maintenance — tambah alokasi di Node`);
    });
    for (const m of modesOf(key)) await run(`Mode ${m.label} (Nest ${m.nestId} / Egg ${m.eggId})`, () => api(p, 'GET', `/api/application/nests/${m.nestId}/eggs/${m.eggId}`));
    if (filled(p.pltc)) await run('PLTC (client API)', () => api(p, 'GET', '/api/client', null, p.pltc));
    else checks.push('➖ PLTC kosong (auto-start dimatikan)');
    out.push({ key, ok: checks.every((c) => !c.startsWith('❌')), text: checks.join('\n') });
  }
  return out;
}

/** Daftar egg (ID & nama) di nest profil — untuk mencari eggId Python/Node.js/dll. Perintah /cekegg (owner). */
async function listEggs(key) {
  const p = profileOf(key);
  if (!isConfigured(key)) throw new Error('profil belum diisi di config.js (domain / PLTA / nestId / eggId)');
  const nests = await api(p, 'GET', '/api/application/nests?include=eggs');
  return (nests?.data || []).map((n) => ({
    nestId: n.attributes.id,
    nest: n.attributes.name,
    eggs: (n.attributes.relationships?.eggs?.data || []).map((x) => ({ id: x.attributes.id, name: x.attributes.name })),
  }));
}

module.exports = { panelType, typeName, modesOf, modeOf, hasModes, listEggs,  validUsername, usernameTaken, isConfigured, label, provision, destroy, lines, diagnose, profileOf, profileKeys, setOverride, clearOverride, hasOverride, mask };
