/**
 * handlers/ownerNotify.js — Notifikasi otomatis untuk owner:
 *  1) Laporan harian (jam & on/off diatur di Control Admin → Notifikasi & Laporan), waktu WIB.
 *  2) Peringatan stok menipis / habis (dikirim sekali per produk, direset saat stok diisi lagi).
 * Pengaturan disimpan di db.data.settings.notify = { daily, hour, low, threshold, lastDaily }.
 */
const db = require('../database/db');
const state = require('./state');
const rm = require('./richMessage');
const cat = require('./catalog');
const config = require('../config');
const { e } = require('../emoji');

const WIB_MS = 7 * 3600 * 1000;
const wib = (ts = Date.now()) => new Date(ts + WIB_MS);
const dayKey = (ts = Date.now()) => wib(ts).toISOString().slice(0, 10);
const cfg = () => db.data.settings.notify;

/** Produk bertipe stok yang stoknya <= batas (produk tersembunyi diabaikan). */
function lowList(threshold = cfg().threshold) {
  return Object.values(db.data.products).filter((p) => cat.typeOf(p) === 'stock' && !p.hidden && p.stock.length <= threshold);
}

/** Teks laporan untuk hari ini (WIB). */
function buildReport() {
  const today = dayKey();
  const orders = Object.values(db.data.orders).filter((o) => o.status === 'paid' && dayKey(o.paidAt || o.createdAt) === today);
  const sales = orders.filter((o) => o.type === 'product');
  const topups = orders.filter((o) => o.type === 'topup');
  const revenue = sales.reduce((a, o) => a + (o.total || 0), 0);
  const topupSum = topups.reduce((a, o) => a + (o.total || 0), 0);
  const newUsers = Object.values(db.data.users).filter((u) => dayKey(u.joinedAt) === today).length;
  const pending = Object.values(db.data.orders).filter((o) => o.status === 'pending').length;

  const byName = {};
  for (const o of sales) {
    const n = o.productName || db.data.products[o.productId]?.name || '-';
    byName[n] = (byName[n] || 0) + (o.qty || 1);
  }
  const top = Object.entries(byName).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const low = lowList();

  return (
    `${rm.title('stats', 'Laporan Harian')}\n` +
    rm.bq(
      `${e('info')} Tanggal: <b>${today}</b> (WIB)\n` +
        `${e('receipt')} Order lunas: <b>${sales.length}</b>\n` +
        `${e('money')} Omzet produk: <b>${rm.rupiah(revenue)}</b>\n` +
        `${e('wallet')} Top up masuk: <b>${rm.rupiah(topupSum)}</b>\n` +
        `${e('users')} User baru: <b>${newUsers}</b>\n` +
        `${e('loading')} Order menunggu: <b>${pending}</b>`
    ) +
    (top.length ? `\n${e('fire')} <b>Terlaris hari ini</b>\n` + rm.bq(top.map(([n, q], i) => `${i + 1}. ${rm.esc(n)} — ${q}x`).join('\n')) : '') +
    (low.length ? `\n${e('warning')} <b>Stok menipis</b>\n` + rm.bq(low.slice(0, 10).map((p) => `${rm.esc(p.name)} — ${p.stock.length ? p.stock.length : 'HABIS'}`).join('\n')) : '')
  );
}

async function sendTo(telegram, ids, text) {
  for (const id of ids) await rm.send(telegram, id, text).catch(() => {});
}

async function tick(telegram) {
  const n = cfg();

  // Laporan harian
  if (n.daily && wib().getUTCHours() >= n.hour && n.lastDaily !== dayKey()) {
    n.lastDaily = dayKey();
    db.save();
    await sendTo(telegram, config.ownerIds, buildReport());
  }

  // Stok menipis (sekali per produk sampai stok terisi lagi)
  let changed = false;
  const fresh = [];
  for (const p of Object.values(db.data.products)) {
    if (cat.typeOf(p) !== 'stock') continue;
    const low = p.stock.length <= n.threshold;
    if (low && !p.lowNotified) {
      p.lowNotified = true;
      changed = true;
      if (n.low && !p.hidden) fresh.push(p);
    } else if (!low && p.lowNotified) {
      p.lowNotified = false;
      changed = true;
    }
  }
  if (changed) db.save();
  if (fresh.length) {
    const lines = fresh.map((p) => `• <b>${rm.esc(p.name)}</b> — ${p.stock.length ? `sisa ${p.stock.length}` : 'HABIS'}`).join('\n');
    await sendTo(telegram, state.notifyIds(), `${e('warning')} <b>Stok menipis</b>\n${rm.bq(lines)}\nIsi stok lewat Control Admin → Kelola Produk.`);
  }
}

function start(bot) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await tick(bot.telegram);
    } catch (err) {
      console.error('[Notify]', err.message);
    }
    busy = false;
  }, 60 * 1000);
  if (timer.unref) timer.unref();
}

module.exports = { start, tick, buildReport, lowList };
