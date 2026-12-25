/**
 * handlers/promoHandler.js — Klaim & manajemen Code Promo.
 *
 * Tipe promo:
 *   saldo    : user langsung mendapat saldo sebesar `value` (Rupiah)
 *   discount : user mendapat diskon `value` persen untuk 1x pembelian berikutnya
 * Setiap kode punya kuota; 1 user hanya bisa klaim 1x per kode.
 */
const db = require('../database/db');
const state = require('./state');
const rm = require('./richMessage');
const { e } = require('../emoji');

function register(bot) {
  bot.action('menu:promo', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    state.set(ctx.from.id, 'promo.claim');
    await rm.show(ctx, rm.t.promoPrompt(), rm.k.backAndCancel());
  });
}

/** Dipanggil index.js saat user mengirim teks dengan state 'promo.claim'. */
async function onText(ctx) {
  state.clear(ctx.from.id);
  const user = db.getUser(ctx.from);
  const code = ctx.message.text.trim().toUpperCase();
  const promo = db.data.promos[code];

  let msg;
  if (!promo) {
    msg = `${e('error')} Kode promo <b>${rm.esc(code)}</b> tidak ditemukan.`;
  } else if (promo.used.includes(user.id)) {
    msg = `${e('warning')} Kamu sudah pernah mengklaim kode ini.`;
  } else if (promo.used.length >= promo.quota) {
    msg = `${e('error')} Kuota kode <b>${promo.code}</b> sudah habis.`;
  } else if (promo.type === 'saldo') {
    user.balance += promo.value;
    promo.used.push(user.id);
    msg =
      `${e('success')} <b>Promo berhasil diklaim!</b>\n` +
      rm.bq(
        `${e('gift')} Kode: <b>${promo.code}</b>\n` +
          `${e('wallet')} Saldo masuk: <b>${rm.rupiah(promo.value)}</b>\n` +
          `${e('wallet')} Saldo sekarang: <b>${rm.rupiah(user.balance)}</b>`
      );
  } else {
    if (user.discount) {
      msg = `${e('warning')} Kamu masih punya diskon aktif (<b>${rm.esc(user.discount.code)}</b>). Pakai dulu sebelum klaim diskon lain.`;
    } else {
      user.discount = { code: promo.code, percent: promo.value };
      promo.used.push(user.id);
      msg =
        `${e('success')} <b>Promo berhasil diklaim!</b>\n` +
        rm.bq(
          `${e('gift')} Kode: <b>${promo.code}</b>\n` +
            `${e('promo')} Diskon: <b>${promo.value}%</b> untuk pembelian berikutnya`
        );
    }
  }
  db.save();
  await rm.reply(ctx, msg, rm.k.back());
}

// ---------- Fungsi untuk Admin ----------
function createPromo({ code, type, value, quota }) {
  code = String(code).trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,20}$/.test(code)) throw new Error('Kode harus 3-20 karakter (A-Z, 0-9, _ atau -).');
  if (db.data.promos[code]) throw new Error('Kode sudah ada.');
  if (!['saldo', 'discount'].includes(type)) throw new Error('Tipe tidak valid.');
  if (!(value > 0)) throw new Error('Nilai harus lebih dari 0.');
  if (type === 'discount' && value > 100) throw new Error('Diskon maksimal 100%.');
  if (!(quota > 0)) throw new Error('Kuota harus lebih dari 0.');
  const promo = { code, type, value, quota, used: [], createdAt: Date.now() };
  db.data.promos[code] = promo;
  db.save();
  return promo;
}

function deletePromo(code) {
  code = String(code).trim().toUpperCase();
  if (!db.data.promos[code]) return false;
  delete db.data.promos[code];
  db.save();
  return true;
}

const listPromos = () => Object.values(db.data.promos);

module.exports = { register, onText, createPromo, deletePromo, listPromos };
