/**
 * handlers/trialHandler.js — Free Panel Trial.
 *
 * Aturan:
 *  - 1 user Telegram = 1x klaim selamanya (riwayat disimpan di db.data.trials, tidak dihapus saat expired).
 *  - Spesifikasi dari config.freeTrial (ram/disk/cpu 0 = unlimited), durasi `days` hari.
 *  - Setelah habis, server + user panel dihapus otomatis (timer), user diberi tahu & diarahkan ke pembelian.
 *  - Pengingat dikirim `remindHoursBefore` jam sebelum habis.
 *
 * Alur user: menu:trial -> (pilih mode bila ada) -> ketik username -> panel dibuat -> kredensial dikirim.
 * Owner: /trial (statistik & daftar aktif), /resettrial <userId> (hapus panel aktif & izinkan klaim ulang).
 */
const config = require('../config');
const db = require('../database/db');
const state = require('./state');
const rm = require('./richMessage');
const panel = require('./panelProvisioner');
const { e } = require('../emoji');

const { btn, kb } = rm;
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

const settings = require('./settings');
const cfg = () => settings.feature('freeTrial');
const trials = () => db.data.trials;
const row = (k, label, value) => `${e(k)} ${label}  ➜  ${value}`;
const rows = (...r) => r.filter(Boolean).join('\n');
const hint = (text) => `\n${e('info')} <i>${text}</i>`;
const mem = (n) => (Number(n) > 0 ? `${n} MB` : 'Unlimited');
const specLine = () => `RAM ${mem(cfg().ram)} • Disk ${mem(cfg().disk)} • CPU ${cfg().cpu ? cfg().cpu + '%' : 'Unlimited'}`;
const activeCount = () => Object.values(trials()).filter((t) => t.status === 'active' || t.status === 'creating').length;
const available = () => !!cfg().enabled && panel.isConfigured(cfg().profile);

const claiming = new Set(); // anti double-tap: userId yang sedang diproses

// ============================================================
// Tampilan
// ============================================================
const T = {
  intro(user) {
    const t = trials()[user.id];
    const head = `${rm.title('gift', 'Free Panel')}\n${e('gift')} <b>Coba panel gratis ${cfg().days} hari!</b>\n`;
    const info = rm.bq(
      rows(
        row('server', 'Paket', `<b>${rm.esc(cfg().name || 'Free Trial')}</b>`),
        row('stats', 'Spesifikasi', rm.esc(specLine())),
        row('history', 'Durasi', `<b>${cfg().days} hari</b>`),
        row('check', 'Kuota klaim', '<b>1x per akun</b>')
      )
    );
    if (!available()) return `${head}${info}${hint('Free panel sedang tidak tersedia. Silakan coba lagi nanti.')}`;
    if (t?.status === 'active') {
      return (
        `${head}${info}\n${e('success')} <b>Kamu sedang memakai free panel.</b>\n` +
        rm.bq(rows(row('profile', 'Username', `<code>${rm.esc(t.username)}</code>`), row('history', 'Berakhir', `<b>${rm.dateID(t.expiresAt)}</b> WIB`), row('globe', 'Login', rm.esc(t.domain))))
      );
    }
    if (t) return `${head}${info}\n${e('warning')} <b>Free panel sudah pernah kamu klaim.</b>${hint('Setiap akun hanya mendapat 1x trial. Untuk lanjut, silakan beli panel di Menu Produk.')}`;
    if (cfg().maxActive > 0 && activeCount() >= cfg().maxActive) return `${head}${info}${hint('Kuota trial hari ini penuh. Coba lagi nanti.')}`;
    return `${head}${info}${hint('Tekan Klaim Sekarang, lalu pilih username panel kamu.')}`;
  },
  modePrompt(modes) {
    return `${rm.title('server', 'Pilih Mode')}\nPilih jenis panel untuk trial kamu:\n` + rm.bq(modes.map((m) => `${e(m.emoji)} <b>${rm.esc(m.label)}</b>`).join('\n'));
  },
  usernamePrompt() {
    return (
      `${rm.title('profile', 'Username Panel')}\nKirim <b>username</b> untuk akun panel kamu:\n` +
      rm.bq('3–20 karakter: huruf kecil, angka, titik, strip, atau underscore (diawali &amp; diakhiri huruf/angka).') +
      hint('Password dibuat otomatis oleh sistem.')
    );
  },
  delivery(t, pass) {
    return (
      `${rm.title('success', 'Free Panel Aktif')}\n${e('gift')} <b>Free panel kamu sudah siap!</b>\n` +
      rm.bq(rows(row('server', 'Paket', `<b>${rm.esc(cfg().name || 'Free Trial')}</b>${t.modeLabel ? ` • <b>${rm.esc(t.modeLabel)}</b>` : ''}`), row('stats', 'Spesifikasi', rm.esc(specLine())))) +
      rm.bq(rows(row('globe', 'Login', rm.esc(t.domain)), row('profile', 'Username', `<code>${rm.esc(t.username)}</code>`), row('lock', 'Password', `<code>${rm.esc(pass)}</code>`))) +
      rm.bq(row('history', 'Berakhir', `<b>${rm.dateID(t.expiresAt)}</b> WIB (${cfg().days} hari)`)) +
      hint('Segera ganti password setelah login. Server menyala otomatis ±1–5 menit. Setelah masa trial habis, panel dihapus otomatis — backup datamu sebelum itu.')
    );
  },
  reminder(t) {
    return (
      `${rm.title('warning', 'Trial Segera Habis')}\n${e('bell')} <b>Free panel kamu akan berakhir segera.</b>\n` +
      rm.bq(rows(row('profile', 'Username', `<code>${rm.esc(t.username)}</code>`), row('history', 'Berakhir', `<b>${rm.dateID(t.expiresAt)}</b> WIB`))) +
      hint('Backup file pentingmu sekarang. Mau lanjut tanpa putus? Beli panel di Menu Produk.')
    );
  },
  expired(t) {
    return (
      `${rm.title('info', 'Trial Berakhir')}\n${e('history')} <b>Masa free panel kamu sudah habis.</b>\n` +
      rm.bq(row('profile', 'Username', `<code>${rm.esc(t.username)}</code>`)) +
      hint('Panel trial sudah dihapus. Terima kasih sudah mencoba! Lanjutkan dengan paket panel berbayar di Menu Produk.')
    );
  },
};

const K = {
  intro(user) {
    const t = trials()[user.id];
    const rowsKb = [];
    if (available() && !t && !(cfg().maxActive > 0 && activeCount() >= cfg().maxActive)) rowsKb.push([btn('Klaim Sekarang', { data: 'trial:claim', style: 'success', emoji: 'gift' })]);
    if (t?.status === 'active') rowsKb.push([btn('Buka Panel', { url: t.domain, style: 'success', emoji: 'server' })]);
    else if (t) rowsKb.push([btn('Beli Panel', { data: 'menu:products', style: 'primary', emoji: 'cart' })]);
    rowsKb.push([btn('Menu Utama', { data: 'menu:main', emoji: 'home' })]);
    return kb(rowsKb);
  },
  modes(modes) {
    const r = modes.map((m) => [btn(m.label, { data: `trial:mode:${m.id}`, style: 'primary', emoji: m.emoji })]);
    r.push([btn('Batal', { data: 'trial:menu', style: 'danger', emoji: 'close' })]);
    return kb(r);
  },
  cancel: () => kb([[btn('Batal', { data: 'trial:menu', style: 'danger', emoji: 'close' })]]),
};

// ============================================================
// Logika klaim
// ============================================================
/** Cek syarat klaim. Return string alasan penolakan, atau '' bila boleh. */
function whyNot(userId) {
  if (!available()) return 'Free panel sedang tidak tersedia.';
  if (trials()[userId]) return 'Kamu sudah pernah klaim free panel (1x per akun).';
  if (cfg().maxActive > 0 && activeCount() >= cfg().maxActive) return 'Kuota trial sedang penuh, coba lagi nanti.';
  if (claiming.has(userId)) return 'Klaim kamu sedang diproses.';
  return '';
}

async function finishClaim(ctx, username, modeId) {
  const user = db.getUser(ctx.from);
  const reason = whyNot(user.id);
  if (reason) return rm.reply(ctx, `${e('warning')} ${reason}`, K.intro(user));
  claiming.add(user.id);
  // Reservasi dulu (disimpan) agar tidak bisa klaim ganda walau bot restart di tengah proses
  const rec = (trials()[user.id] = { userId: user.id, tgUsername: user.username || '', username, status: 'creating', claimedAt: Date.now(), profile: cfg().profile });
  db.save();
  const wait = await rm.reply(ctx, `${rm.title('loading', 'Membuat Panel')}\n${e('loading')} Sedang menyiapkan free panel kamu, mohon tunggu sebentar...`).catch(() => null);
  try {
    const m = modeId ? panel.modeOf(cfg().profile, modeId) : null;
    const info = await panel.provision(
      { profile: cfg().profile, name: cfg().name || 'Free Trial', ram: cfg().ram, disk: cfg().disk, cpu: cfg().cpu },
      { username: user.username, name: user.name },
      { id: `TRIAL${user.id}`, panelUsername: username, panelMode: m?.id || '' }
    );
    Object.assign(rec, {
      status: 'active',
      username: info.username,
      panelUserId: info.userId,
      serverId: info.serverId,
      identifier: info.identifier,
      domain: info.domain,
      mode: info.mode,
      modeLabel: info.modeLabel,
      claimedAt: Date.now(),
      expiresAt: Date.now() + cfg().days * DAY,
      reminded: false,
    });
    db.save();
    if (wait?.message_id) ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
    await rm.reply(ctx, T.delivery(rec, info.password), K.intro(user));
    notifyOwners(ctx.telegram, `${e('gift')} <b>Free panel diklaim</b>\n` + rm.bq(rows(row('profile', 'User', `${rm.esc(user.name)} (<code>${user.id}</code>)`), row('server', 'Panel', `<code>${rm.esc(info.username)}</code>`), row('history', 'Berakhir', rm.dateID(rec.expiresAt))))).catch(() => {});
  } catch (err) {
    delete trials()[user.id]; // gagal -> user boleh coba lagi (klaim tidak terpakai)
    db.save();
    console.error('[Trial] gagal membuat panel:', err.message);
    if (wait?.message_id) ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
    await rm.reply(ctx, `${e('error')} Free panel gagal dibuat, klaim kamu <b>tidak terpakai</b>. Coba lagi beberapa saat lagi atau hubungi owner.`, K.intro(user));
    notifyOwners(ctx.telegram, `${e('warning')} Gagal membuat free panel untuk <code>${user.id}</code>: ${rm.esc(err.message)}`).catch(() => {});
  } finally {
    claiming.delete(user.id);
    state.clear(user.id);
  }
}

async function notifyOwners(telegram, text) {
  for (const id of config.ownerIds) await rm.send(telegram, id, text).catch(() => {});
}

// ============================================================
// Timer kedaluwarsa & pengingat
// ============================================================
let timer = null;
async function tick(telegram) {
  const now = Date.now();
  for (const t of Object.values(trials())) {
    if (t.status !== 'active') continue;
    if (now >= t.expiresAt) {
      try {
        await panel.destroy(t.profile, { serverId: t.serverId, userId: t.panelUserId });
      } catch (err) {
        console.error(`[Trial] gagal menghapus panel ${t.username}, dicoba lagi:`, err.message);
        continue; // coba lagi di putaran berikut
      }
      t.status = 'expired';
      t.expiredAt = now;
      db.save();
      rm.send(telegram, t.userId, T.expired(t), K.intro({ id: t.userId })).catch(() => {});
    } else if (!t.reminded && cfg().remindHoursBefore > 0 && t.expiresAt - now <= cfg().remindHoursBefore * HOUR) {
      t.reminded = true;
      db.save();
      rm.send(telegram, t.userId, T.reminder(t), K.intro({ id: t.userId })).catch(() => {});
    }
  }
}

function start(bot) {
  if (timer) clearInterval(timer);
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      await tick(bot.telegram);
    } catch (err) {
      console.error('[Trial] timer:', err.message);
    } finally {
      busy = false;
    }
  };
  timer = setInterval(run, cfg().checkIntervalMs || 60000);
  timer.unref?.();
  setTimeout(run, 5000); // langsung periksa sisa trial saat bot baru menyala
}

// ============================================================
// Handler
// ============================================================
function register(bot) {
  const showIntro = async (ctx) => {
    const user = db.getUser(ctx.from);
    state.clear(ctx.from.id);
    return rm.show(ctx, T.intro(user), K.intro(user));
  };
  bot.action('menu:trial', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    return showIntro(ctx);
  });
  bot.action('trial:menu', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    return showIntro(ctx);
  });

  bot.action('trial:claim', async (ctx) => {
    const user = db.getUser(ctx.from);
    const reason = whyNot(user.id);
    if (reason) return rm.toast(ctx, reason, true);
    await ctx.answerCbQuery().catch(() => {});
    const modes = panel.modesOf(cfg().profile);
    if (modes.length) return rm.show(ctx, T.modePrompt(modes), K.modes(modes));
    state.set(user.id, 'trial.user', { mode: '' });
    return rm.show(ctx, T.usernamePrompt(), K.cancel());
  });

  bot.action(/^trial:mode:(\w+)$/, async (ctx) => {
    const user = db.getUser(ctx.from);
    const reason = whyNot(user.id);
    if (reason) return rm.toast(ctx, reason, true);
    const m = panel.modeOf(cfg().profile, ctx.match[1]);
    if (!m) return rm.toast(ctx, 'Mode tidak tersedia', true);
    await ctx.answerCbQuery().catch(() => {});
    state.set(user.id, 'trial.user', { mode: m.id });
    return rm.show(ctx, T.usernamePrompt(), K.cancel());
  });

  // ----- Owner -----
  bot.command('trial', async (ctx) => {
    if (!state.isOwner(ctx.from.id)) return;
    const all = Object.values(trials());
    const act = all.filter((t) => t.status === 'active');
    const list = act
      .sort((a, b) => a.expiresAt - b.expiresAt)
      .slice(0, 30)
      .map((t) => `• <code>${t.userId}</code> ${rm.esc(t.username)} — s/d ${rm.dateID(t.expiresAt)}`)
      .join('\n');
    return ctx.reply(
      `<b>Free Panel Trial</b>\nTotal klaim: <b>${all.length}</b> • Aktif: <b>${act.length}</b> • Selesai: <b>${all.filter((t) => t.status === 'expired').length}</b>\n` +
        `Status fitur: <b>${available() ? 'ON' : 'OFF / profil belum siap'}</b>\n\n${list || '(tidak ada trial aktif)'}\n\n` +
        `Reset klaim user: <code>/resettrial ID_USER</code>`,
      { parse_mode: 'HTML' }
    );
  });

  bot.command('resettrial', async (ctx) => {
    if (!state.isOwner(ctx.from.id)) return;
    const id = (ctx.message.text.split(/\s+/)[1] || '').trim();
    const t = trials()[id];
    if (!t) return ctx.reply('Usage: /resettrial ID_USER (user belum pernah klaim / ID salah).');
    if (t.status === 'active') {
      try {
        await panel.destroy(t.profile, { serverId: t.serverId, userId: t.panelUserId });
      } catch (err) {
        return ctx.reply(`Gagal menghapus panel aktif: ${err.message}\nKlaim tidak direset.`);
      }
    }
    delete trials()[id];
    db.save();
    return ctx.reply(`✅ Klaim user ${id} direset. Panel trial lamanya dihapus; user bisa klaim lagi.`);
  });
}

/** Dipanggil index.js saat user mengirim teks dengan state 'trial.user'. */
async function onUsername(ctx, st) {
  const user = db.getUser(ctx.from);
  const name = String(ctx.message.text || '').trim().toLowerCase();
  const reason = whyNot(user.id);
  if (reason) {
    state.clear(user.id);
    return rm.reply(ctx, `${e('warning')} ${reason}`, K.intro(user));
  }
  if (!panel.validUsername(name)) {
    return rm.reply(ctx, `${e('error')} Username tidak valid. Pakai <b>3–20 karakter</b>: huruf kecil, angka, titik, strip, atau underscore (diawali &amp; diakhiri huruf/angka). Coba lagi:`, K.cancel());
  }
  if ((await panel.usernameTaken(cfg().profile, name)) === true) {
    return rm.reply(ctx, `${e('error')} Username <code>${rm.esc(name)}</code> sudah dipakai. Coba username lain:`, K.cancel());
  }
  state.clear(user.id);
  return finishClaim(ctx, name, st.data?.mode || '');
}

module.exports = { register, start, onUsername };
