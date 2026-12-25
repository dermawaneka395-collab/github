/**
 * handlers/backup.js — Auto backup database bot.
 *
 * Berkala (config.autoBackup.intervalHours): salin file database ke folder backups/ (simpan `keepLocal` terbaru)
 * lalu kirim ke semua owner sebagai file Telegram. config.js TIDAK ikut dikirim (berisi token & API key).
 * Owner: /backup = backup manual sekarang.  Restore: hentikan bot, ganti file database dengan file backup, jalankan lagi.
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');
const db = require('../database/db');
const state = require('./state');

const settings = require('./settings');
const cfg = () => settings.feature('autoBackup');
const DIR = path.resolve(__dirname, '..', 'backups');
const DB_FILE = path.resolve(__dirname, '..', config.dbFile);
const pad = (n) => String(n).padStart(2, '0');
const stamp = (d = new Date()) => {
  const w = new Date(d.getTime() + 7 * 3600 * 1000); // WIB
  return `${w.getUTCFullYear()}${pad(w.getUTCMonth() + 1)}${pad(w.getUTCDate())}-${pad(w.getUTCHours())}${pad(w.getUTCMinutes())}${pad(w.getUTCSeconds())}`;
};

/** Buat salinan lokal + buang yang lama. Return { file, size }. */
function makeLocal() {
  db.flush();
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, `backup-${stamp()}.json`);
  fs.copyFileSync(DB_FILE, file);
  const keep = Math.max(1, Number(cfg().keepLocal) || 10);
  const old = fs.readdirSync(DIR).filter((f) => /^backup-.*\.json$/.test(f)).sort().reverse().slice(keep);
  for (const f of old) fs.rmSync(path.join(DIR, f), { force: true });
  return { file, size: fs.statSync(file).size };
}

/** Backup + kirim ke owner. Return jumlah owner yang berhasil menerima. */
async function run(telegram, reason = 'otomatis') {
  const { file, size } = makeLocal();
  let ok = 0;
  if (cfg().sendToOwners !== false) {
    const d = db.data;
    const caption =
      `💾 Backup database (${reason})\n${stamp()} WIB • ${(size / 1024).toFixed(1)} KB\n` +
      `User: ${Object.keys(d.users).length} • Order: ${Object.keys(d.orders).length} • Produk: ${Object.keys(d.products).length}`;
    for (const id of config.ownerIds) {
      try {
        await telegram.sendDocument(id, { source: file, filename: path.basename(file) }, { caption });
        ok++;
      } catch (err) {
        console.error(`[Backup] gagal kirim ke ${id}:`, err.description || err.message);
      }
    }
  }
  return ok;
}

function start(bot) {
  bot.command('backup', async (ctx) => {
    if (!state.isOwner(ctx.from.id)) return;
    const ok = await run(ctx.telegram, 'manual').catch((err) => {
      ctx.reply(`❌ Backup gagal: ${err.message}`);
      return -1;
    });
    if (ok >= 0 && !(ok > 0 && ctx.chat.type === 'private')) await ctx.reply(ok ? `✅ Backup terkirim ke ${ok} owner.` : '✅ Backup lokal dibuat (tidak terkirim ke owner).');
  });

  // Interval & status dibaca ulang tiap menit, jadi perubahan dari Control Admin langsung berlaku tanpa restart
  let last = cfg().onStart !== false ? 0 : Date.now();
  let busy = false;
  const tick = async () => {
    if (busy || !cfg().enabled) return;
    const every = Math.max(0.05, Number(cfg().intervalHours) || 6) * 3600 * 1000;
    if (Date.now() - last < every) return;
    busy = true;
    last = Date.now();
    try {
      await run(bot.telegram);
    } catch (err) {
      console.error('[Backup] gagal:', err.message);
    } finally {
      busy = false;
    }
  };
  setInterval(tick, 60 * 1000).unref?.();
  setTimeout(tick, 15000); // backup sekali tak lama setelah bot menyala
}

module.exports = { start, run };
