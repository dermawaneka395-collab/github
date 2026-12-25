/**
 * handlers/scheduledBroadcast.js — Broadcast terjadwal (sekali / harian / mingguan), waktu WIB.
 *
 * Dibuat dari Control Admin → Broadcast → Jadwalkan. Data di db.data.broadcasts.
 * Pesan dikirim dengan copyMessage dari pesan asli owner (jangan hapus pesan itu), jadi format/entitas terjaga.
 * Bot mati saat jadwal lewat: tetap dikirim bila terlambat <= config.scheduledBroadcast.graceHours (default 6 jam),
 * selebihnya dilewati (tercatat 'missed'; yang berulang maju ke jadwal berikutnya).
 */
const config = require('../config');
const db = require('../database/db');
const rm = require('./richMessage');
const { e } = require('../emoji');

const settings = require('./settings');
const cfg = () => settings.feature('scheduledBroadcast');
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const WIB = 7 * HOUR;
const REPEAT = { once: 'Sekali', day: 'Setiap hari', week: 'Setiap minggu' };
const STEP = { day: DAY, week: 7 * DAY };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const store = () => (db.data.broadcasts = db.data.broadcasts || {});

/**
 * Baca waktu dari teks owner (WIB). Format: "20:30", "25/12 20:30", "25/12/2026 20:30", "+30m", "+2j", "+1d".
 * Return timestamp (ms) atau lempar Error berisi alasan.
 */
function parseTime(input, now = Date.now()) {
  const s = String(input || '').trim().toLowerCase();
  let ts;
  let m;
  if ((m = s.match(/^\+(\d{1,4})\s*(m|menit|j|jam|h|d|hari)$/))) {
    ts = now + Number(m[1]) * ({ m: MIN, menit: MIN, j: HOUR, jam: HOUR, h: HOUR, d: DAY, hari: DAY }[m[2]]);
  } else {
    const w = new Date(now + WIB); // "jam dinding" WIB dibaca lewat getUTC*
    let y = w.getUTCFullYear();
    let mo = w.getUTCMonth() + 1;
    let d = w.getUTCDate();
    let hh;
    let mi;
    let dated = false;
    if ((m = s.match(/^(\d{1,2})[:.](\d{2})$/))) {
      [hh, mi] = [+m[1], +m[2]];
    } else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\s+(\d{1,2})[:.](\d{2})$/))) {
      [d, mo, hh, mi] = [+m[1], +m[2], +m[4], +m[5]];
      if (m[3]) y = +m[3];
      dated = true;
    } else throw new Error('Format waktu tidak dikenali.');
    ts = Date.UTC(y, mo - 1, d, hh, mi) - WIB;
    const back = new Date(ts + WIB);
    if (hh > 23 || mi > 59 || back.getUTCDate() !== d || back.getUTCMonth() !== mo - 1) throw new Error('Tanggal/jam tidak valid.');
    if (!dated && ts <= now + 30 * 1000) ts += DAY; // jam sudah lewat -> besok
  }
  if (!Number.isFinite(ts) || ts <= now + 30 * 1000) throw new Error('Waktu harus di masa depan.');
  return ts;
}

function add({ chatId, messageId, preview, at, repeat }, by) {
  const id = 'B' + Date.now().toString(36).toUpperCase();
  store()[id] = { id, chatId, messageId, preview: String(preview || '').slice(0, 60), at, repeat: REPEAT[repeat] ? repeat : 'once', status: 'scheduled', by, createdAt: Date.now(), runs: 0 };
  db.save();
  return store()[id];
}

const list = () => Object.values(store()).filter((b) => b.status === 'scheduled').sort((a, b) => a.at - b.at);

function cancel(id) {
  const b = store()[id];
  if (!b || b.status !== 'scheduled') return false;
  b.status = 'cancelled';
  db.save();
  return true;
}

const label = (b) => `${rm.dateID(b.at)} WIB • ${REPEAT[b.repeat]}`;

/** Kirim ke semua user (tidak banned). Return { ok, fail }. */
async function sendAll(telegram, chatId, messageId) {
  let ok = 0;
  let fail = 0;
  for (const u of Object.values(db.data.users).filter((u) => !u.banned)) {
    try {
      await telegram.copyMessage(u.id, chatId, messageId);
      ok++;
    } catch (_) {
      fail++;
    }
    await sleep(60);
  }
  return { ok, fail };
}

const notify = async (telegram, text) => {
  for (const id of config.ownerIds) await rm.send(telegram, id, text).catch(() => {});
};

async function execute(telegram, b, late) {
  b.status = 'running';
  db.save();
  const r = await sendAll(telegram, b.chatId, b.messageId).catch((err) => ({ ok: 0, fail: 0, err: err.message }));
  b.runs++;
  b.lastRun = { at: Date.now(), ...r };
  if (b.repeat !== 'once') {
    do b.at += STEP[b.repeat]; while (b.at <= Date.now());
    b.status = 'scheduled';
  } else b.status = 'done';
  db.save();
  await notify(
    telegram,
    `${e('success')} <b>Broadcast terjadwal terkirim</b>${late ? ' (terlambat)' : ''}\n` +
      rm.bq(`${e('broadcast')} ${rm.esc(b.preview || '(pesan)')}\nBerhasil: <b>${r.ok}</b> • Gagal: <b>${r.fail}</b>${r.err ? `\nError: ${rm.esc(r.err)}` : ''}${b.status === 'scheduled' ? `\nBerikutnya: <b>${rm.dateID(b.at)}</b> WIB` : ''}`)
  );
}

async function tick(telegram) {
  if (cfg().enabled === false) return;
  const grace = (Number(cfg().graceHours) || 6) * HOUR;
  for (const b of list()) {
    if (b.at > Date.now()) continue;
    const late = Date.now() - b.at;
    if (late > grace) {
      const was = b.at;
      if (b.repeat !== 'once') {
        do b.at += STEP[b.repeat]; while (b.at <= Date.now());
      } else b.status = 'missed';
      db.save();
      await notify(telegram, `${e('warning')} Broadcast terjadwal <b>${rm.esc(b.preview || b.id)}</b> (${rm.dateID(was)} WIB) terlewat karena bot mati, dilewati.${b.status === 'scheduled' ? ` Berikutnya ${rm.dateID(b.at)} WIB.` : ''}`);
      continue;
    }
    await execute(telegram, b, late > 2 * MIN);
  }
}

function start(bot) {
  // Jadwal yang tertahan 'running' (bot mati saat mengirim) -> jangan kirim ulang, anggap selesai/dijadwalkan ulang
  for (const b of Object.values(store())) if (b.status === 'running') b.status = b.repeat === 'once' ? 'done' : 'scheduled';
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      await tick(bot.telegram);
    } catch (err) {
      console.error('[ScheduledBroadcast]', err.message);
    } finally {
      busy = false;
    }
  };
  setInterval(run, Number(cfg().checkIntervalMs) || 30000).unref?.();
  setTimeout(run, 8000);
}

module.exports = { parseTime, add, list, cancel, label, start, REPEAT };
