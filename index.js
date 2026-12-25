/**
 * index.js — Entry point Bot Telegram Auto Order & Multi-Tools
 * Jalankan: npm install && npm start
 */
const { Telegraf } = require('telegraf');
require('./handlers/logger').install(); // rapikan semua log konsol
const { log } = require('./handlers/logger');
const config = require('./config');
const db = require('./database/db');
const state = require('./handlers/state');
const rm = require('./handlers/richMessage');
const { e } = require('./emoji');

const orderHandler = require('./handlers/orderHandler');
const promoHandler = require('./handlers/promoHandler');
const toolsHandler = require('./handlers/toolsHandler');
const adminHandler = require('./handlers/adminHandler');
const adminExtra = require('./handlers/adminExtra');
const ownerNotify = require('./handlers/ownerNotify');
const settingsAdmin = require('./handlers/settingsAdmin');
const settings = require('./handlers/settings');
const maintenance = require('./handlers/maintenance');
const trialHandler = require('./handlers/trialHandler');
const backup = require('./handlers/backup');
const nokosHandler = require('./handlers/nokosHandler');
const tgAccounts = require('./handlers/tgAccounts');
const referral = require('./handlers/referral');
const scheduledBroadcast = require('./handlers/scheduledBroadcast');
const digitalocean = require('./handlers/digitalocean');
const catalog = require('./handlers/catalog');
const vpsAdmin = require('./handlers/vpsAdmin');

if (!config.botToken || config.botToken.startsWith('ISI_')) {
  console.error('❌ Isi botToken di config.js (atau environment BOT_TOKEN) terlebih dahulu.');
  process.exit(1);
}

db.load();
digitalocean.syncProducts(); // kategori & produk paket VPS DigitalOcean (config.vpsStore)

// handlerTimeout panjang: instalasi Pterodactyl & broadcast butuh waktu lama
const bot = new Telegraf(config.botToken, { handlerTimeout: 60 * 60 * 1000 });

// ============================================================
// Force Join
// ============================================================
const joinCache = new Map(); // userId -> expiresAt
const warnedAt = new Map(); // channelId -> waktu terakhir owner diberi peringatan

/**
 * Cek keanggotaan user di semua channel wajib.
 * return { ok, missing: [channel yang belum di-join], broken: [{ ch, reason }] (channel yang tidak bisa dicek) }
 */
async function checkJoin(ctx) {
  const res = { ok: true, missing: [], broken: [] };
  if (!settings.forceJoin().length || state.isOwner(ctx.from.id)) return res;
  if ((joinCache.get(ctx.from.id) || 0) > Date.now()) return res;
  for (const ch of settings.forceJoin()) {
    try {
      const m = await ctx.telegram.getChatMember(ch.id, ctx.from.id);
      const ok = ['creator', 'administrator', 'member'].includes(m.status) || (m.status === 'restricted' && m.is_member);
      if (!ok) res.missing.push(ch);
    } catch (err) {
      // Biasanya: bot belum jadi admin di channel / id channel salah. User tetap dianggap belum lolos.
      const reason = err.description || err.message;
      console.error(`[ForceJoin] gagal cek ${ch.id}: ${reason}`);
      res.broken.push({ ch, reason });
      res.missing.push(ch);
    }
  }
  res.ok = res.missing.length === 0;
  if (res.ok) joinCache.set(ctx.from.id, Date.now() + config.joinCacheSeconds * 1000);
  return res;
}

const isJoinedAll = async (ctx) => (await checkJoin(ctx)).ok;

/** Beri tahu owner (maks 1x per 30 menit per channel) bila channel wajib join tidak bisa dicek. */
async function warnOwners(ctx, broken) {
  for (const { ch, reason } of broken) {
    if (Date.now() - (warnedAt.get(ch.id) || 0) < 30 * 60 * 1000) continue;
    warnedAt.set(ch.id, Date.now());
    const text =
      `${rm.title('warning', 'Force Join Bermasalah')}\n` +
      rm.table('warning', 'Detail Pengecekan Channel', [
        [`${e('channel')} Channel`, `<b>${rm.esc(ch.name)}</b> (<code>${rm.esc(ch.id)}</code>)`],
        [`${e('error')} Alasan`, rm.esc(reason)],
        [`${e('info')} Solusi`, 'Jadikan bot <b>Admin</b> di channel &amp; cek <code>/cekjoin</code>'],
      ]);
    for (const id of config.ownerIds) rm.send(ctx.telegram, id, text, rm.NOKB).catch(() => {});
  }
}

/** Tampilkan halaman "Akses Dikunci". `missing` (opsional) menandai channel yang belum di-join. */
const sendForceJoin = (ctx, missing) =>
  rm.show(ctx, rm.t.forceJoin(settings.forceJoin(), missing), rm.k.forceJoin(settings.forceJoin()));

const sendMainMenu = (ctx) => {
  const user = db.getUser(ctx.from);
  return rm.show(ctx, rm.t.welcome(user), rm.k.mainMenu(state.isAdmin(ctx.from.id)));
};

// ============================================================
// Animasi /start (step by step, Rich Message). Satu urutan per user pada satu waktu.
// ============================================================
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const startRunning = new Set();

async function runStartSequence(ctx) {
  const cfg = config.startSequence;
  if (!cfg?.enabled || !cfg.steps?.length) return sendMainMenu(ctx);
  if (startRunning.has(ctx.from.id)) return; // abaikan spam /start saat animasi berjalan
  startRunning.add(ctx.from.id);
  const user = db.getUser(ctx.from);
  try {
    const live = await rm.live(ctx, rm.t.startStep(0, user));
    for (let done = 1; done <= cfg.steps.length; done++) {
      await sleep(cfg.delayMs || 800);
      await live.update(rm.t.startStep(done, user));
    }
    await sleep(cfg.delayMs || 800);
    await live.update(rm.t.welcome(user), rm.k.mainMenu(state.isAdmin(ctx.from.id))); // jadi Home Menu
  } catch (err) {
    console.error('[Start] animasi gagal, langsung ke Home Menu:', err.description || err.message);
    await sendMainMenu(ctx).catch(() => {});
  } finally {
    startRunning.delete(ctx.from.id);
  }
}

// ============================================================
// Middleware: ban + force join (semua update kecuali verifikasi & /start)
// ============================================================
bot.use(async (ctx, next) => {
  if (ctx.chat?.type === 'private') log.activity(ctx);
  return next();
});

bot.use(async (ctx, next) => {
  if (!ctx.from || ctx.chat?.type !== 'private') return next();
  const user = db.getUser(ctx.from);
  if (user.banned && !state.isOwner(ctx.from.id)) {
    if (ctx.callbackQuery) return rm.toast(ctx, 'Akun diblokir', true);
    return rm.reply(ctx, rm.t.banned());
  }
  if (await maintenance.guard(ctx)) return; // mode maintenance: user biasa hanya melihat halaman maintenance
  const isStart = ctx.message?.text?.startsWith('/start');
  const isVerify = ctx.callbackQuery?.data === 'join:verify';
  if (isStart || isVerify) return next();
  const j = await checkJoin(ctx);
  if (!j.ok) {
    if (j.broken.length) warnOwners(ctx, j.broken);
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => {});
    return sendForceJoin(ctx);
  }
  return next();
});

// ============================================================
// Perintah & navigasi dasar
// ============================================================
bot.start(async (ctx) => {
  state.clear(ctx.from.id);
  await referral.bind(ctx); // /start ref_<id> -> ikat ke pengundang (user baru saja)
  const j = await checkJoin(ctx);
  if (!j.ok) {
    if (j.broken.length) warnOwners(ctx, j.broken);
    return sendForceJoin(ctx);
  }
  return runStartSequence(ctx);
});

bot.command(['menu', 'commander'], async (ctx) => {
  state.clear(ctx.from.id);
  return sendMainMenu(ctx);
});

bot.action('join:verify', async (ctx) => {
  joinCache.delete(ctx.from.id);
  const j = await checkJoin(ctx);
  if (j.ok) {
    await ctx.answerCbQuery('Verifikasi berhasil ✅').catch(() => {});
    return runStartSequence(ctx);
  }
  if (j.broken.length) warnOwners(ctx, j.broken);
  const names = j.missing.map((c) => c.name).join(', ');
  await ctx.answerCbQuery(`Kamu belum join: ${names}`.slice(0, 190), { show_alert: true }).catch(() => {});
  return sendForceJoin(ctx, j.missing); // tandai ❌ / ✅ per channel
});

// Diagnostik owner: cek apakah bot bisa membaca member tiap channel wajib join.
bot.command('cekjoin', async (ctx) => {
  if (!state.isOwner(ctx.from.id)) return;
  if (!settings.forceJoin().length) return ctx.reply('Force join masih kosong. Atur lewat Control Admin → Pengaturan Bot → Force Join.');
  const me = await ctx.telegram.getMe();
  const lines = [];
  for (const ch of settings.forceJoin()) {
    try {
      const chat = await ctx.telegram.getChat(ch.id);
      const bm = await ctx.telegram.getChatMember(ch.id, me.id);
      const isAdmin = ['creator', 'administrator'].includes(bm.status);
      lines.push(
        `${isAdmin ? '✅' : '❌'} <b>${rm.esc(ch.name)}</b> (<code>${rm.esc(ch.id)}</code>) — ${rm.esc(chat.title || '')}\n` +
          `   status bot: <b>${bm.status}</b>${isAdmin ? '' : ' → jadikan bot ADMIN di channel ini'}`
      );
    } catch (err) {
      lines.push(`❌ <b>${rm.esc(ch.name)}</b> (<code>${rm.esc(ch.id)}</code>)\n   ${rm.esc(err.description || err.message)}`);
    }
  }
  return ctx.reply(`<b>Cek Force Join</b>\n\n${lines.join('\n\n')}`, { parse_mode: 'HTML' });
});

// Owner: tampilkan IP publik (IPv4) tempat bot berjalan — untuk whitelist IP di API provider (mis. NOKOS.ID).
const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
bot.command('myip', async (ctx) => {
  if (!state.isOwner(ctx.from.id)) return;
  for (const url of ['https://api4.ipify.org', 'https://ipv4.icanhazip.com', 'https://ifconfig.me/ip']) {
    try {
      const ip = (await (await fetch(url, { signal: AbortSignal.timeout(8000) })).text()).trim();
      if (IPV4_RE.test(ip)) {
        const [a, b, c] = ip.split('.');
        return ctx.reply(
          `🌐 <b>IP publik bot</b>\n<code>${ip}</code>\n\nPakai ini di kolom <b>IP Server</b> saat membuat API key provider.\n` +
            `Untuk CIDR /24: <code>${a}.${b}.${c}.0/24</code>\n\n<i>Bila bot dipindah server / IP berubah, buat API key baru.</i>`,
          { parse_mode: 'HTML' }
        );
      }
    } catch (_) {
      /* coba layanan berikutnya */
    }
  }
  return ctx.reply('❌ Gagal mendapatkan IP publik. Jalankan <code>curl -4 ifconfig.me</code> di server bot.', { parse_mode: 'HTML' });
});

// /vps: pintasan ke katalog VPS DigitalOcean
bot.command('vps', async (ctx) => {
  state.clear(ctx.from.id);
  const c = catalog.getCategory(digitalocean.CAT_ID);
  if (!c || c.hidden) return sendMainMenu(ctx);
  const products = catalog.visibleProductsOf(c.id);
  return rm.show(ctx, rm.t.productList(products, c), rm.k.productList(products, 'menu:products', 'Menu Produk'));
});

bot.action('menu:main', async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  state.clear(ctx.from.id);
  return sendMainMenu(ctx);
});

bot.action('menu:prices', async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  state.clear(ctx.from.id);
  return rm.show(ctx, rm.t.priceList(), rm.k.priceList());
});

bot.action('state:cancel', async (ctx) => {
  await ctx.answerCbQuery('Dibatalkan').catch(() => {});
  state.clear(ctx.from.id);
  return sendMainMenu(ctx);
});

bot.action('noop', (ctx) => ctx.answerCbQuery().catch(() => {}));

// ============================================================
// Handler per modul
// ============================================================
adminHandler.register(bot); // dipasang pertama: penjaga owner untuk aksi admin:/adm:
require('./handlers/ownerMenu').register(bot); // Menu Owner / Developer (broadcast, maintenance, dll)
adminExtra.register(bot); // fitur kontrol tambahan (adx:): tambah cepat, pindah/duplikat, harga massal, staff, notifikasi
settingsAdmin.register(bot); // Pengaturan Bot (nama toko, link, rekening, QRIS, force join, banner)
vpsAdmin.register(bot); // Pengaturan Bot -> VPS DigitalOcean (cek API, region, OS, daftar VPS)
orderHandler.register(bot);
maintenance.start(bot); // timer: matikan maintenance otomatis saat estimasi habis
promoHandler.register(bot);
nokosHandler.register(bot); // Nokos otomatis (nomor virtual OTP)
nokosHandler.start(bot);
referral.register(bot); // Ajak Teman, Dapat Saldo
tgAccounts.register(bot); // jual akun Telegram + OTP otomatis
tgAccounts.start(bot);
trialHandler.register(bot); // Free Panel Trial (1 user 1x klaim, auto-hapus setelah masa habis)
trialHandler.start(bot);
scheduledBroadcast.start(bot); // Broadcast terjadwal
backup.start(bot); // Auto backup database ke owner + folder backups/
ownerNotify.start(bot); // Laporan harian & peringatan stok menipis
toolsHandler.register(bot);

// ============================================================
// Router input teks / foto sesuai state
// ============================================================
bot.on('text', async (ctx, next) => {
  if (ctx.chat.type !== 'private' || ctx.message.text.startsWith('/')) return next();
  const st = state.get(ctx.from.id);
  if (!st) return next();

  if (st.type === 'promo.claim') return promoHandler.onText(ctx);
  if (st.type === 'topup.amount') return orderHandler.onTopupAmount(ctx);
  if (st.type === 'trial.user') return trialHandler.onUsername(ctx, st);
  if (st.type === 'order.panelUser') return orderHandler.onPanelUsername(ctx, st);
  if (st.type === 'order.vpsHost') return orderHandler.onVpsHostname(ctx, st);
  if (st.type.startsWith('tool.')) {
    // detached untuk proses panjang agar tidak memblokir polling
    toolsHandler.onText(ctx, st).catch((err) => {
      console.error('[Tools]', err.message);
      rm.reply(ctx, `${e('error')} Terjadi kesalahan: ${rm.esc(err.message)}`).catch(() => {});
    });
    return;
  }
  if (st.type.startsWith('admin.tg.') && state.isOwner(ctx.from.id)) return tgAccounts.onText(ctx, st);
  if (st.type.startsWith('admin.s.') && state.isOwner(ctx.from.id)) return settingsAdmin.onText(ctx, st);
  if (st.type.startsWith('admin.v.') && state.isOwner(ctx.from.id)) return vpsAdmin.onText(ctx, st);
  if (st.type.startsWith('admin.x.') && state.isAdmin(ctx.from.id)) return adminExtra.onText(ctx, st);
  if (st.type.startsWith('admin.') && state.isAdmin(ctx.from.id)) return adminHandler.onText(ctx, st); // staff dibatasi di dalam onText
  return next();
});

// File produk dari owner (tambah / ganti file produk bertipe file)
bot.on('document', async (ctx, next) => {
  if (ctx.chat.type !== 'private') return next();
  const st = state.get(ctx.from.id);
  if (st && (st.type === 'admin.padd.file' || st.type === 'admin.file') && state.isAdmin(ctx.from.id)) {
    return adminHandler.onDocument(ctx, st);
  }
  if (st?.type === 'admin.x.stockfile' && state.isAdmin(ctx.from.id)) return adminExtra.onDocument(ctx, st);
  return next();
});

bot.on('photo', async (ctx, next) => {
  if (ctx.chat.type !== 'private') return next();
  const st = state.get(ctx.from.id);
  if (st?.type === 'order.proof') return orderHandler.onProofPhoto(ctx);
  if ((st?.type === 'admin.s.qris' || st?.type === 'admin.s.banner') && state.isOwner(ctx.from.id)) return settingsAdmin.onPhoto(ctx, st);
  return next();
});

// Fallback: pesan lain -> tampilkan menu
bot.on('message', async (ctx) => {
  if (ctx.chat.type !== 'private') return;
  return sendMainMenu(ctx);
});

// ============================================================
// Error handling & start
// ============================================================
bot.catch((err, ctx) => {
  console.error(`[Error] update ${ctx.update?.update_id}:`, err.message);
  const send = ctx.callbackQuery ? rm.toast(ctx, 'Terjadi kesalahan, coba lagi.', true) : null;
  Promise.resolve(send).catch(() => {});
});

bot.launch({ dropPendingUpdates: true }).catch((err) => console.error('[Bot] gagal start:', err.message));
bot.telegram
  .getMe()
  .then((me) => {
    const pkg = require('./package.json');
    const filled = (v) => !!v && !String(v).startsWith('ISI_');
    const m = settings.maintenance();
    log.banner({
      name: String(settings.storeName()).toUpperCase() + ' — AUTO ORDER',
      version: pkg.version,
      bot: me.username,
      items: [
        ['Pakasir', require('./handlers/pakasir').enabled(), 'QRIS otomatis'],
        ['Cloudflare', require('./handlers/cloudflare').enabled(), 'subdomain'],
        ['Struk', !!(settings.receipt().enabled && settings.receipt().channel), String(settings.receipt().channel || '')],
        ['Panel', Object.keys(config.panelStore?.profiles || {}).some((k) => filled(config.panelStore.profiles[k].domain)), 'Pterodactyl / Reviactyl'],
        ['VPS DigitalOcean', digitalocean.enabled() && digitalocean.isActive(), 'jual VPS otomatis'],
        ['Maintenance', !!m.on, m.on ? 'bot sedang ditutup' : ''],
      ],
    });
    console.log('[Bot] siap menerima pesan');
  })
  .catch(() => {});
rm.initBanner(bot.telegram).catch(() => {});
// Cek force join saat start: beri peringatan di log bila bot belum admin di channel wajib join.
(async () => {
  try {
    const me = await bot.telegram.getMe();
    for (const ch of settings.forceJoin()) {
      try {
        const bm = await bot.telegram.getChatMember(ch.id, me.id);
        if (!['creator', 'administrator'].includes(bm.status)) console.warn(`[ForceJoin] ⚠️ bot BUKAN admin di ${ch.id} — verifikasi member tidak akan jalan.`);
      } catch (err) {
        console.warn(`[ForceJoin] ⚠️ tidak bisa mengakses ${ch.id}: ${err.description || err.message}`);
      }
    }
  } catch (_) { /* abaikan */ }
})();

const stop = (sig) => {
  db.flush();
  bot.stop(sig);
};
process.once('SIGINT', () => stop('SIGINT'));
process.once('SIGTERM', () => stop('SIGTERM'));
