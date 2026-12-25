/**
 * handlers/toolsHandler.js — Menu Tools
 *  1. Auto Install Pterodactyl Panel (SSH)
 *  2. TikTok Downloader (no watermark video & audio)
 *  3. YouTube Downloader (MP4 / MP3)
 *  4. Instagram Downloader (Reels / Post)
 *  5. Info IP / Domain
 *  6. Cek Status Server
 */
const axios = require('axios');
const dns = require('dns').promises;
const net = require('net');
const crypto = require('crypto');
const config = require('../config');
const state = require('./state');
const rm = require('./richMessage');
const { e } = require('../emoji');

const { btn, kb } = rm;

// ============================================================
// Util umum
// ============================================================
const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const URL_RE = /https?:\/\/[^\s]+/i;

const randomStr = (len) =>
  crypto.randomBytes(len * 2).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, len);

const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const stripAnsi = (s) => String(s).replace(/\x1B\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r/g, '');

/** Blokir IP privat/loopback/link-local agar bot tidak dipakai memindai jaringan internal (SSRF). */
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) || a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:');
  }
  return true;
}

/** Resolve host -> IP publik; lempar error bila tidak valid / privat. */
async function resolvePublic(host) {
  const ip = net.isIP(host) ? host : (await dns.lookup(host)).address;
  if (isPrivateIp(ip)) throw new Error('Alamat privat/lokal tidak diizinkan.');
  return ip;
}

/** Normalisasi input "host", "host:port" atau URL menjadi { host, port, url } */
function parseTarget(input) {
  let text = input.trim();
  if (!/^https?:\/\//i.test(text)) text = 'http://' + text;
  const u = new URL(text);
  return { host: u.hostname, port: u.port ? Number(u.port) : null, protocol: u.protocol, url: u.toString() };
}

const pendingDl = new Map(); // id -> { url, kind, title, ... }
function putPending(data) {
  const id = randomStr(8);
  pendingDl.set(id, data);
  setTimeout(() => pendingDl.delete(id), 15 * 60 * 1000).unref?.();
  return id;
}

// ============================================================
// Kirim media (URL -> upload buffer -> tautan)
// ============================================================
async function sendMedia(ctx, url, kind, caption = '') {
  const extra = { caption: caption.slice(0, 900), parse_mode: 'HTML' };
  const fn = { video: 'replyWithVideo', audio: 'replyWithAudio', photo: 'replyWithPhoto', doc: 'replyWithDocument' }[kind];
  try {
    return await ctx[fn]({ url }, extra);
  } catch (_) {
    /* lanjut: coba unduh lalu upload */
  }
  try {
    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: config.api.timeoutMs * 2,
      maxContentLength: 50 * 1024 * 1024,
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    const ext = { video: 'mp4', audio: 'mp3', photo: 'jpg', doc: 'bin' }[kind];
    return await ctx[fn]({ source: Buffer.from(res.data), filename: `download.${ext}` }, extra);
  } catch (_) {
    /* lanjut: kirim tautan */
  }
  return rm.reply(
    ctx,
    `${e('warning')} File terlalu besar untuk dikirim lewat Telegram.\nUnduh langsung lewat tombol di bawah.`,
    kb([[btn('Download', { url, emoji: 'download', style: 'success' })]])
  );
}

// ============================================================
// Downloader
// ============================================================
async function tiktokInfo(url) {
  const { data } = await axios.get(config.api.tiktok, {
    params: { url, hd: 1 },
    timeout: config.api.timeoutMs,
  });
  if (!data || data.code !== 0 || !data.data) throw new Error(data?.msg || 'Video tidak ditemukan / link tidak valid.');
  const d = data.data;
  const abs = (u) => (u && u.startsWith('/') ? 'https://www.tikwm.com' + u : u);
  return {
    title: d.title || 'TikTok',
    author: d.author?.nickname || d.author?.unique_id || '-',
    video: abs(d.hdplay || d.play),
    audio: abs(d.music),
    images: (d.images || []).map(abs),
  };
}

async function cobalt(url, { audio = false } = {}) {
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
  if (config.api.cobalt.apiKey) headers.Authorization = `Api-Key ${config.api.cobalt.apiKey}`;
  const { data } = await axios.post(
    config.api.cobalt.apiUrl,
    {
      url,
      videoQuality: '720',
      downloadMode: audio ? 'audio' : 'auto',
      audioFormat: 'mp3',
      filenameStyle: 'basic',
    },
    { headers, timeout: config.api.timeoutMs, validateStatus: () => true }
  );
  if (data?.status === 'error') throw new Error(`API: ${data.error?.code || 'error'}`);
  if (['tunnel', 'redirect'].includes(data?.status)) return [{ type: audio ? 'audio' : 'video', url: data.url }];
  if (data?.status === 'picker') {
    return (data.picker || []).slice(0, 10).map((p) => ({ type: p.type === 'photo' ? 'photo' : 'video', url: p.url }));
  }
  throw new Error('Respons API tidak dikenali. Periksa pengaturan config.api.cobalt.');
}

async function handleTikTok(ctx, text) {
  const link = text.match(URL_RE)?.[0];
  if (!link || !/tiktok\.com/i.test(link)) return rm.reply(ctx, `${e('error')} Kirim link TikTok yang valid.`, rm.k.backAndCancel('menu:tools'));
  const wait = await rm.reply(ctx, `${e('loading')} Mengambil data TikTok...`);
  try {
    const info = await tiktokInfo(link);
    state.clear(ctx.from.id);
    await ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
    if (info.images.length) {
      for (const img of info.images.slice(0, 10)) await sendMedia(ctx, img, 'photo');
    }
    const id = putPending({ kind: 'tt', video: info.video, audio: info.audio, title: info.title });
    await rm.reply(
      ctx,
      `${e('success')} <b>${rm.esc(info.title).slice(0, 200)}</b>\n` + rm.bq(`${e('profile')} ${rm.esc(info.author)}`) + `\nPilih format:`,
      kb([
        [
          btn('Video (No WM)', { data: `dl:tt:v:${id}`, style: 'primary', emoji: 'video' }),
          btn('Audio (MP3)', { data: `dl:tt:a:${id}`, style: 'primary', emoji: 'audio' }),
        ],
        [btn('Menu Tools', { data: 'menu:tools', emoji: 'back' })],
      ])
    );
  } catch (err) {
    await rm.reply(ctx, `${e('error')} Gagal: ${rm.esc(err.message)}`, rm.k.backAndCancel('menu:tools'));
  }
}

async function handleYouTube(ctx, text) {
  const link = text.match(URL_RE)?.[0];
  if (!link || !/(youtube\.com|youtu\.be)/i.test(link)) return rm.reply(ctx, `${e('error')} Kirim link YouTube yang valid.`, rm.k.backAndCancel('menu:tools'));
  state.clear(ctx.from.id);
  const id = putPending({ kind: 'yt', url: link });
  await rm.reply(
    ctx,
    `${e('youtube')} <b>Pilih format unduhan</b>`,
    kb([
      [
        btn('MP4 (Video)', { data: `dl:yt:v:${id}`, style: 'primary', emoji: 'video' }),
        btn('MP3 (Audio)', { data: `dl:yt:a:${id}`, style: 'primary', emoji: 'audio' }),
      ],
      [btn('Menu Tools', { data: 'menu:tools', emoji: 'back' })],
    ])
  );
}

async function handleInstagram(ctx, text) {
  const link = text.match(URL_RE)?.[0];
  if (!link || !/instagram\.com/i.test(link)) return rm.reply(ctx, `${e('error')} Kirim link Instagram (Reels/Post) yang valid.`, rm.k.backAndCancel('menu:tools'));
  const wait = await rm.reply(ctx, `${e('loading')} Mengambil media Instagram...`);
  try {
    const items = await cobalt(link);
    state.clear(ctx.from.id);
    await ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
    for (const it of items) await sendMedia(ctx, it.url, it.type === 'photo' ? 'photo' : 'video');
    await rm.reply(ctx, `${e('success')} Selesai.`, rm.k.back('menu:tools', 'Menu Tools'));
  } catch (err) {
    await rm.reply(ctx, `${e('error')} Gagal: ${rm.esc(err.message)}`, rm.k.backAndCancel('menu:tools'));
  }
}

// ============================================================
// Info IP / Domain & Status Server
// ============================================================
async function handleIpInfo(ctx, text) {
  const wait = await rm.reply(ctx, `${e('loading')} Mencari informasi...`);
  try {
    const { host } = parseTarget(text);
    const ip = await resolvePublic(host);
    const { data } = await axios.get(config.api.ipInfo + ip, {
      params: { fields: 'status,message,country,regionName,city,isp,org,as,timezone,reverse,hosting,query' },
      timeout: config.api.timeoutMs,
    });
    if (data.status !== 'success') throw new Error(data.message || 'Data tidak ditemukan');
    state.clear(ctx.from.id);
    await ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
    await rm.reply(
      ctx,
      `${rm.title('globe', 'Info IP / Domain')}\n` +
        rm.bq(
          `${e('info')} Target: <b>${rm.esc(host)}</b>\n` +
            `${e('server')} IP: <code>${rm.esc(data.query)}</code>\n` +
            `${e('globe')} Lokasi: ${rm.esc(data.city)}, ${rm.esc(data.regionName)}, ${rm.esc(data.country)}\n` +
            `${e('info')} ISP: ${rm.esc(data.isp)}\n` +
            `${e('info')} Org: ${rm.esc(data.org || '-')}\n` +
            `${e('info')} ASN: ${rm.esc(data.as || '-')}\n` +
            `${e('info')} Reverse DNS: ${rm.esc(data.reverse || '-')}\n` +
            `${e('info')} Timezone: ${rm.esc(data.timezone)}\n` +
            `${e('server')} Hosting/Datacenter: <b>${data.hosting ? 'Ya' : 'Tidak'}</b>`
        ),
      rm.k.back('menu:tools', 'Menu Tools')
    );
  } catch (err) {
    await rm.reply(ctx, `${e('error')} Gagal: ${rm.esc(err.message)}`, rm.k.backAndCancel('menu:tools'));
  }
}

function tcpCheck(ip, port, timeout = 5000) {
  return new Promise((resolve) => {
    const start = Date.now();
    const s = net.connect({ host: ip, port, timeout });
    s.once('connect', () => { s.destroy(); resolve({ ok: true, ms: Date.now() - start }); });
    s.once('timeout', () => { s.destroy(); resolve({ ok: false }); });
    s.once('error', () => resolve({ ok: false }));
  });
}

async function handleStatus(ctx, text) {
  const wait = await rm.reply(ctx, `${e('loading')} Mengecek server...`);
  try {
    const t = parseTarget(text);
    const ip = await resolvePublic(t.host);
    const ports = t.port ? [t.port] : [80, 443, 22];
    const tcp = await Promise.all(ports.map((p) => tcpCheck(ip, p)));
    let httpLine = `${e('error')} HTTP: tidak merespons`;
    for (const proto of t.port ? [t.protocol] : ['https:', 'http:']) {
      try {
        const start = Date.now();
        const res = await axios.get(`${proto}//${t.host}${t.port ? ':' + t.port : ''}/`, {
          timeout: 10000,
          maxRedirects: 0,
          validateStatus: () => true,
          responseType: 'stream',
          headers: { 'User-Agent': 'Mozilla/5.0 (StatusCheck)' },
        });
        res.data.destroy();
        httpLine = `${e('success')} HTTP${proto === 'https:' ? 'S' : ''}: <b>${res.status}</b> • ${Date.now() - start} ms • Server: ${rm.esc(res.headers.server || '-')}`;
        break;
      } catch (_) {
        /* coba protokol berikutnya */
      }
    }
    state.clear(ctx.from.id);
    await ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
    const portLines = ports
      .map((p, i) => `${tcp[i].ok ? e('success') : e('error')} Port ${p}: ${tcp[i].ok ? `terbuka (${tcp[i].ms} ms)` : 'tertutup/timeout'}`)
      .join('\n');
    await rm.reply(
      ctx,
      `${rm.title('ping', 'Status Server')}\n` +
        rm.bq(`${e('info')} Host: <b>${rm.esc(t.host)}</b>\n${e('server')} IP: <code>${ip}</code>`) +
        `\n` + rm.bq(`${httpLine}\n${portLines}`),
      rm.k.back('menu:tools', 'Menu Tools')
    );
  } catch (err) {
    await rm.reply(ctx, `${e('error')} Gagal: ${rm.esc(err.message)}`, rm.k.backAndCancel('menu:tools'));
  }
}

// ============================================================
// Auto Install Pterodactyl (SSH)
// ============================================================
const activeInstalls = new Set();
const MAX_PARALLEL = 2;

function runSsh({ host, port, username, password }, command, { onData, timeoutMs }) {
  const { Client } = require('ssh2'); // dimuat saat dibutuhkan
  return new Promise((resolve, reject) => {
    const conn = new Client();
    let done = false;
    const finish = (fn, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      conn.end();
      fn(val);
    };
    const timer = setTimeout(() => finish(reject, new Error('Waktu instalasi habis.')), timeoutMs);

    conn
      .on('ready', () => {
        conn.exec(`bash -c ${shellQuote(command)}`, (err, stream) => {
          if (err) return finish(reject, err);
          stream
            .on('close', (code) => finish(resolve, { code }))
            .on('data', (d) => onData(stripAnsi(d.toString())))
            .stderr.on('data', (d) => onData(stripAnsi(d.toString())));
        });
      })
      .on('error', (err) => finish(reject, err))
      .connect({ host, port, username, password, readyTimeout: config.pterodactyl.readyTimeoutMs });
  });
}

const fillTemplate = (tpl, vars) =>
  Object.entries(vars).reduce((s, [k, v]) => s.split(`{${k}}`).join(v), tpl);

async function startPteroInstall(ctx) {
  const st = state.get(ctx.from.id);
  if (!st || st.type !== 'tool.ptero.confirm') return rm.toast(ctx, 'Sesi kedaluwarsa, mulai lagi.', true);
  const d = st.data;
  if (activeInstalls.has(ctx.from.id)) return rm.toast(ctx, 'Instalasi kamu sedang berjalan.', true);
  if (activeInstalls.size >= MAX_PARALLEL) return rm.toast(ctx, 'Server sibuk, coba beberapa menit lagi.', true);
  state.clear(ctx.from.id);
  activeInstalls.add(ctx.from.id);
  await ctx.answerCbQuery('Instalasi dimulai').catch(() => {});

  const adminUser = 'admin';
  const adminPass = randomStr(16);
  const dbPass = randomStr(20);
  const email = `admin@${d.panelDomain.split('.').slice(-2).join('.')}`;
  const cmd = fillTemplate(config.pterodactyl.panelCommand, {
    PANEL_DOMAIN: d.panelDomain,
    NODE_DOMAIN: d.nodeDomain || '',
    EMAIL: email,
    ADMIN_USER: adminUser,
    ADMIN_PASS: adminPass,
    DB_PASS: dbPass,
    TZ: config.pterodactyl.timezone,
  });

  const chatId = ctx.chat.id;
  const msg = await rm.show(ctx, `${e('loading')} <b>Instalasi Pterodactyl berjalan...</b>\nProses bisa memakan 5-15 menit. Jangan matikan VPS.`, null);
  const msgId = msg?.message_id || ctx.callbackQuery.message.message_id;
  let tail = '';
  let lastEdit = 0;
  const update = async (force = false) => {
    if (!force && Date.now() - lastEdit < 15000) return;
    lastEdit = Date.now();
    const lines = tail.split('\n').filter(Boolean).slice(-6).map((l) => l.slice(0, 80)).join('\n');
    await ctx.telegram
      .editMessageText(chatId, msgId, undefined,
        `${e('loading')} <b>Instalasi Pterodactyl berjalan...</b>\n<pre>${rm.esc(lines || 'Menghubungkan...')}</pre>`,
        { parse_mode: 'HTML' })
      .catch(() => {});
  };

  try {
    const conn = { host: d.ip, port: config.pterodactyl.sshPort, username: d.user, password: d.password };
    const res = await runSsh(conn, cmd, {
      timeoutMs: config.pterodactyl.maxRunMs,
      onData: (s) => { tail = (tail + s).slice(-3000); update(); },
    });
    if (res.code !== 0) throw new Error(`Installer berhenti dengan kode ${res.code}.\n${tail.split('\n').filter(Boolean).slice(-4).join('\n')}`);

    let nodeNote = '';
    if (d.nodeDomain && config.pterodactyl.wingsCommand) {
      const wcmd = fillTemplate(config.pterodactyl.wingsCommand, {
        PANEL_DOMAIN: d.panelDomain, NODE_DOMAIN: d.nodeDomain, EMAIL: email,
        ADMIN_USER: adminUser, ADMIN_PASS: adminPass, DB_PASS: dbPass, TZ: config.pterodactyl.timezone,
      });
      const wres = await runSsh(conn, wcmd, { timeoutMs: config.pterodactyl.maxRunMs, onData: (s) => { tail = (tail + s).slice(-3000); update(); } });
      nodeNote = wres.code === 0
        ? `\n${e('success')} Wings untuk node <b>${rm.esc(d.nodeDomain)}</b> terpasang.`
        : `\n${e('warning')} Wings gagal (kode ${wres.code}). Panel tetap terpasang.`;
    } else if (d.nodeDomain) {
      nodeNote = `\n${e('info')} Domain node <b>${rm.esc(d.nodeDomain)}</b> dicatat. Buat Location & Node di panel, lalu pasang Wings memakai perintah konfigurasi dari panel.`;
    }

    await update(true);
    await rm.reply(
      ctx,
      `${rm.title('success', 'Pterodactyl Terpasang')}\n` +
        rm.bq(
          `${e('globe')} URL: https://${rm.esc(d.panelDomain)}\n` +
            `${e('profile')} Username: <code>${adminUser}</code>\n` +
            `${e('lock')} Password: <code>${adminPass}</code>\n` +
            `${e('info')} Email: <code>${email}</code>\n` +
            `${e('server')} DB password: <code>${dbPass}</code>`
        ) +
        nodeNote +
        `\n${e('warning')} <b>Segera ganti password</b> & hapus pesan ini setelah disalin.`,
      rm.k.back('menu:tools', 'Menu Tools')
    );
  } catch (err) {
    await rm.reply(
      ctx,
      `${e('error')} <b>Instalasi gagal</b>\n<pre>${rm.esc(String(err.message).slice(0, 700))}</pre>\n` +
        `Pastikan: root/password benar, OS Ubuntu/Debian bersih, port 22 terbuka, dan A record domain sudah mengarah ke IP VPS.`,
      rm.k.back('menu:tools', 'Menu Tools')
    );
  } finally {
    activeInstalls.delete(ctx.from.id);
  }
}

async function handlePteroStep(ctx, st) {
  const text = ctx.message.text.trim();
  const d = st.data;
  const cancel = rm.k.backAndCancel('menu:tools');

  switch (st.type) {
    case 'tool.ptero.ip': {
      if (!net.isIP(text) || isPrivateIp(text)) return rm.reply(ctx, `${e('error')} Masukkan IP publik VPS yang valid:`, cancel);
      d.ip = text;
      state.set(ctx.from.id, 'tool.ptero.pass', d);
      return rm.reply(ctx, `${e('lock')} Kirim <b>password root</b> VPS.\nPesanmu akan otomatis dihapus bot setelah diterima.`, cancel);
    }
    case 'tool.ptero.pass': {
      d.user = 'root';
      d.password = ctx.message.text; // tanpa trim: password bisa mengandung spasi
      await ctx.deleteMessage().catch(() => {});
      state.set(ctx.from.id, 'tool.ptero.panel', d);
      return rm.reply(ctx, `${e('globe')} Kirim <b>domain panel</b> (contoh: <code>panel.domainmu.com</code>).\nA record harus sudah mengarah ke <code>${d.ip}</code>.`, cancel);
    }
    case 'tool.ptero.panel': {
      if (!DOMAIN_RE.test(text)) return rm.reply(ctx, `${e('error')} Domain tidak valid. Coba lagi:`, cancel);
      d.panelDomain = text.toLowerCase();
      state.set(ctx.from.id, 'tool.ptero.node', d);
      return rm.reply(ctx, `${e('server')} Kirim <b>domain node/wings</b> (contoh: <code>node1.domainmu.com</code>) atau ketik <code>-</code> untuk lewati.`, cancel);
    }
    case 'tool.ptero.node': {
      if (text !== '-' && !DOMAIN_RE.test(text)) return rm.reply(ctx, `${e('error')} Domain tidak valid. Coba lagi atau ketik <code>-</code>:`, cancel);
      d.nodeDomain = text === '-' ? '' : text.toLowerCase();
      state.set(ctx.from.id, 'tool.ptero.confirm', d);
      return rm.reply(
        ctx,
        `${rm.title('server', 'Konfirmasi Instalasi')}\n` +
          rm.bq(
            `${e('server')} IP VPS: <code>${d.ip}</code>\n` +
              `${e('profile')} User: <code>root</code>\n` +
              `${e('lock')} Password: ••••••••\n` +
              `${e('globe')} Panel: <b>${rm.esc(d.panelDomain)}</b>\n` +
              `${e('globe')} Node: <b>${rm.esc(d.nodeDomain || '-')}</b>`
          ) +
          `\n${e('warning')} VPS harus <b>bersih</b> (Ubuntu 20.04+/Debian 11+). Proses akan menginstal Nginx, PHP, MariaDB, dll.`,
        kb([
          [btn('Mulai Instalasi', { data: 'ptero:go', style: 'success', emoji: 'success' })],
          [btn('Batal', { data: 'state:cancel', style: 'danger', emoji: 'close' })],
        ])
      );
    }
    default:
      return null;
  }
}

// ============================================================
// Registrasi & dispatcher
// ============================================================
const PROMPTS = {
  tiktok: [`${e('tiktok')} <b>TikTok Downloader</b>\nKirim link video TikTok.`, 'tool.tiktok'],
  youtube: [`${e('youtube')} <b>YouTube Downloader</b>\nKirim link video YouTube (MP4 / MP3).`, 'tool.youtube'],
  instagram: [`${e('instagram')} <b>Instagram Downloader</b>\nKirim link Reels / Post Instagram (akun publik).`, 'tool.instagram'],
  ipinfo: [`${e('globe')} <b>Info IP / Domain</b>\nKirim IP atau domain.`, 'tool.ipinfo'],
  status: [`${e('ping')} <b>Cek Status Server</b>\nKirim IP, domain, atau URL (opsional :port).`, 'tool.status'],
};

function register(bot) {
  require('./subdomain').register(bot);
  bot.action('menu:tools', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    state.clear(ctx.from.id);
    await rm.show(ctx, rm.t.tools(), rm.k.tools());
  });

  bot.action(/^tool:(tiktok|youtube|instagram|ipinfo|status)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const [text, type] = PROMPTS[ctx.match[1]];
    state.set(ctx.from.id, type);
    await rm.show(ctx, text, rm.k.backAndCancel('menu:tools'));
  });

  bot.action('tool:ptero', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    state.set(ctx.from.id, 'tool.ptero.ip', {});
    await rm.show(
      ctx,
      `${rm.title('server', 'Auto Install Pterodactyl')}\n` +
        rm.bq(`Bot akan login SSH ke VPS-mu lalu memasang Pterodactyl Panel otomatis.\nGunakan VPS <b>baru & bersih</b>. Data login tidak disimpan.`) +
        `\n${e('server')} Kirim <b>IP VPS</b>:`,
      rm.k.backAndCancel('menu:tools')
    );
  });

  // Dijalankan "detached" (tanpa await) agar polling Telegraf tidak terblokir selama instalasi 5-45 menit.
  bot.action('ptero:go', (ctx) => {
    startPteroInstall(ctx).catch((err) => console.error('[Ptero] error tak terduga:', err.message));
  });

  // Unduhan TikTok
  bot.action(/^dl:tt:(v|a):(\w+)$/, async (ctx) => {
    const p = pendingDl.get(ctx.match[2]);
    if (!p) return rm.toast(ctx, 'Sesi kedaluwarsa, kirim ulang link.', true);
    await ctx.answerCbQuery('Mengirim...').catch(() => {});
    if (ctx.match[1] === 'v') await sendMedia(ctx, p.video, 'video', `${e('video')} ${rm.esc(p.title).slice(0, 300)}`);
    else await sendMedia(ctx, p.audio, 'audio', `${e('audio')} ${rm.esc(p.title).slice(0, 300)}`);
  });

  // Unduhan YouTube
  bot.action(/^dl:yt:(v|a):(\w+)$/, async (ctx) => {
    const p = pendingDl.get(ctx.match[2]);
    if (!p) return rm.toast(ctx, 'Sesi kedaluwarsa, kirim ulang link.', true);
    await ctx.answerCbQuery('Memproses...').catch(() => {});
    const wait = await rm.reply(ctx, `${e('loading')} Memproses YouTube...`);
    try {
      const audio = ctx.match[1] === 'a';
      const items = await cobalt(p.url, { audio });
      await ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
      for (const it of items) await sendMedia(ctx, it.url, audio ? 'audio' : 'video');
    } catch (err) {
      await ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
      await rm.reply(ctx, `${e('error')} Gagal: ${rm.esc(err.message)}`, rm.k.back('menu:tools', 'Menu Tools'));
    }
  });
}

/** Dipanggil index.js untuk state yang diawali 'tool.' */
async function onText(ctx, st) {
  const text = ctx.message.text;
  if (st.type.startsWith('tool.ptero.')) return handlePteroStep(ctx, st);
  if (st.type.startsWith('tool.sub.')) return require('./subdomain').onText(ctx, st);
  switch (st.type) {
    case 'tool.tiktok': return handleTikTok(ctx, text);
    case 'tool.youtube': return handleYouTube(ctx, text);
    case 'tool.instagram': return handleInstagram(ctx, text);
    case 'tool.ipinfo': return handleIpInfo(ctx, text);
    case 'tool.status': return handleStatus(ctx, text);
    default: return null;
  }
}

module.exports = { register, onText };
