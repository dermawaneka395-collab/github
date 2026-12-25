/**
 * handlers/maintenance.js — Mode Maintenance.
 *
 * Saat ON: semua user (kecuali owner) hanya melihat halaman maintenance. Yang tetap diizinkan supaya
 * pembeli tidak dirugikan: kirim bukti transfer untuk order yang sudah dibuat, Cek Pembayaran & Batalkan order.
 * Pembayaran Pakasir tetap dipantau & diproses otomatis di latar belakang.
 * Opsional: estimasi durasi -> mati otomatis. Saat mati, user yang sempat menekan bot diberi tahu "sudah aktif lagi".
 */
const settings = require('./settings');
const state = require('./state');
const rm = require('./richMessage');
const { e } = require('../emoji');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Update yang tetap boleh lewat saat maintenance (urusan order yang sudah berjalan). */
function allowed(ctx) {
  if (ctx.callbackQuery) return /^ord:(chk|cancel):/.test(ctx.callbackQuery.data || '');
  return !!ctx.message?.photo && state.get(ctx.from.id)?.type === 'order.proof';
}

/** Middleware: true = update dihentikan (user diberi halaman maintenance). Owner tidak pernah diblokir. */
async function guard(ctx) {
  const m = settings.maintenance();
  if (!m.on || state.isOwner(ctx.from.id) || allowed(ctx)) return false;
  settings.addMaintenanceWaiter(ctx.from.id);
  if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => {});
  await rm.show(ctx, rm.t.maintenance(m), rm.k.maintenance()).catch(() => {});
  return true;
}

/** Matikan maintenance & kabari user yang sempat menunggu. */
async function turnOff(telegram) {
  const waiters = settings.maintenanceWaiters();
  settings.setMaintenance({ on: false, until: 0, waiters: [] });
  const text = `${e('success')} <b>Bot sudah aktif kembali!</b>\nMaintenance selesai, kamu bisa belanja lagi seperti biasa.`;
  const kb = rm.kb([[rm.btn('Buka Menu', { data: 'menu:main', style: 'success', emoji: 'home' })]]);
  for (const id of waiters) {
    await telegram.sendMessage(id, text, { parse_mode: 'HTML', reply_markup: kb }).catch(() => {});
    await sleep(60); // ±16 pesan/detik, aman dari limit
  }
  return waiters.length;
}

/** Aktifkan. duration (ms) opsional -> mati otomatis. */
function turnOn(durationMs) {
  const d = Number(durationMs ?? settings.maintenanceRaw().durationMs) || 0;
  settings.setMaintenance({ on: true, since: Date.now(), until: d ? Date.now() + d : 0, waiters: [] });
}

/** Timer: matikan otomatis saat estimasi habis. */
function start(bot) {
  const timer = setInterval(async () => {
    const raw = settings.maintenanceRaw();
    if (raw.on && raw.until && Date.now() >= raw.until) {
      const n = await turnOff(bot.telegram).catch(() => 0);
      console.log(`[Maintenance] estimasi habis, mode dimatikan otomatis (${n} user dikabari).`);
      const text = `${e('success')} Maintenance <b>dimatikan otomatis</b> (estimasi selesai).`;
      for (const id of require('../config').ownerIds) bot.telegram.sendMessage(id, text, { parse_mode: 'HTML' }).catch(() => {});
    }
  }, 30000);
  if (timer.unref) timer.unref();
}

/** "30", "30m", "45 menit", "2j", "2 jam", "1h", "1d", "1 hari" -> ms (maks 7 hari); null bila tidak valid. */
function parseDuration(text) {
  const m = String(text || '').trim().toLowerCase().match(/^(\d+)\s*(m|mnt|menit|j|jam|h|hr|hari|d)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] || 'm';
  const ms = n * (['j', 'jam', 'h'].includes(unit) ? 3600e3 : ['hr', 'hari', 'd'].includes(unit) ? 86400e3 : 60e3);
  return n > 0 && ms <= 7 * 86400e3 ? ms : null;
}

module.exports = { guard, turnOff, turnOn, start, parseDuration };
