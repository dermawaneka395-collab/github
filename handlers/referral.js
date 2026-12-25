/**
 * handlers/referral.js — Program Kode Referral.
 *
 * Tiap user punya link  https://t.me/<bot>?start=ref_<id>. Teman BARU yang masuk lewat link itu terikat ke pengundang.
 * Saat teman itu belanja (produk terkirim & lunas), pengundang mendapat bonus SALDO (persen dari nilai order
 * + opsional nominal tetap), teman juga bisa dapat bonus sambutan. Pengaturan: config.referral
 * (juga bisa diubah dari bot: Control Admin → Pengaturan Bot → Fitur & API → Referral).
 *
 * Anti-curang: hanya user baru (belum pernah order) yang bisa terikat, sekali saja, tidak bisa ke diri sendiri;
 * bonus hanya dari pembayaran yang benar-benar lunas, minimal nilai order, dan dibatasi jumlah order pertama.
 */
const db = require('../database/db');
const state = require('./state');
const settings = require('./settings');
const rm = require('./richMessage');
const { e } = require('../emoji');

const { btn, kb, esc } = rm;
const row = (k, label, value) => `${e(k)} ${label}  ➜  ${value}`;
const rows = (...r) => r.filter(Boolean).join('\n');
const hint = (text) => `\n${e('info')} <i>${text}</i>`;

const cfg = () => settings.feature('referral');
const enabled = () => !!cfg().enabled;
const users = () => Object.values(db.data.users);
const invitees = (uid) => users().filter((u) => u.referredBy === uid);
const mask = (name) => {
  const n = String(name || 'User').trim();
  return esc(n.length <= 2 ? n + '***' : n.slice(0, 2) + '***');
};
let botName = null;
async function link(telegram, uid) {
  if (!botName) botName = (await telegram.getMe()).username;
  return `https://t.me/${botName}?start=ref_${uid}`;
}

// ---------- Skema hadiah ----------
function schemeText() {
  const c = cfg();
  const parts = [];
  if (Number(c.bonusPercent) > 0) parts.push(`<b>${c.bonusPercent}%</b>`);
  if (Number(c.bonusFixed) > 0) parts.push(`<b>${rm.rupiah(c.bonusFixed)}</b>`);
  const base = 'bonus saldo ' + (parts.join(' + ') || '');
  const limit = Number(c.rewardOrders) > 0 ? `dari nilai <b>${c.rewardOrders === 1 ? 'order pertama' : c.rewardOrders + ' order pertama'}</b> temanmu` : 'dari nilai setiap order temanmu';
  return { base, limit };
}
function rewardAmount(total) {
  const c = cfg();
  let amt = Math.floor((total * (Number(c.bonusPercent) || 0)) / 100) + (Number(c.bonusFixed) || 0);
  if (Number(c.maxBonusPerOrder) > 0) amt = Math.min(amt, Number(c.maxBonusPerOrder));
  return Math.max(0, amt);
}

// ---------- Ikat pengundang saat /start ref_<id> ----------
async function bind(ctx) {
  try {
    if (!enabled()) return;
    const m = String(ctx.startPayload || '').match(/^ref_(\d{4,15})$/);
    if (!m) return;
    const me = db.getUser(ctx.from);
    const refId = Number(m[1]);
    const ref = db.data.users[String(refId)];
    if (!ref || refId === me.id || ref.banned) return;
    if (me.referredBy || Date.now() - (me.joinedAt || 0) > 10 * 60 * 1000) return; // hanya user baru, sekali saja
    if (Object.values(db.data.orders).some((o) => o.userId === me.id)) return;
    me.referredBy = refId;
    db.save();
    rm.send(ctx.telegram, refId, `${rm.title('users', 'Teman Baru!')}\n${e('success')} <b>${mask(me.name)}</b> bergabung lewat link kamu.` + hint('Kamu dapat bonus saat dia belanja pertama kali.'), rm.k.back('menu:referral', 'Lihat Kode Referral')).catch(() => {});
  } catch (err) {
    console.error('[Referral] bind:', err.message);
  }
}

// ---------- Bonus saat order teman terkirim (dipanggil orderHandler.sendItems; idempoten per order) ----------
async function reward(telegram, order) {
  try {
    if (!enabled() || order.refDone || order.type !== 'product' || order.status !== 'paid') return;
    const buyer = db.data.users[String(order.userId)];
    const ref = buyer?.referredBy ? db.data.users[String(buyer.referredBy)] : null;
    if (!ref) return;
    const c = cfg();
    if (order.total < (Number(c.minOrder) || 0)) return;
    const limit = Number(c.rewardOrders) || 0;
    if (limit > 0 && (buyer.refRewards || 0) >= limit) return;
    const amt = rewardAmount(order.total);
    if (amt <= 0) return;
    order.refDone = true; // tandai dulu (anti dobel)
    order.refBonus = amt;
    buyer.refRewards = (buyer.refRewards || 0) + 1;
    ref.balance += amt;
    ref.refEarned = (ref.refEarned || 0) + amt;
    const welcome = buyer.refRewards === 1 ? Number(c.inviteeBonus) || 0 : 0;
    if (welcome > 0) buyer.balance += welcome;
    db.save();
    require('./logger').log.info('Referral', `${ref.id} +${rm.rupiah(amt)} dari order ${order.id} (teman ${buyer.id})`);
    rm.send(
      telegram,
      ref.id,
      `${rm.title('gift', 'Bonus Referral Masuk')}\n` + rm.bq(rows(row('users', 'Dari', `<b>${mask(buyer.name)}</b>`), row('money', 'Bonus', `<b>+${rm.rupiah(amt)}</b>`), row('wallet', 'Saldo kamu', `<b>${rm.rupiah(ref.balance)}</b>`))) + hint('Terima kasih sudah mengajak teman!'),
      rm.k.back('menu:referral', 'Lihat Kode Referral')
    ).catch(() => {});
    if (welcome > 0) rm.send(telegram, buyer.id, `${e('gift')} <b>Bonus sambutan</b> ${rm.rupiah(welcome)} masuk ke saldomu karena bergabung lewat undangan teman.`, rm.k.back('menu:main', 'Menu Utama')).catch(() => {});
  } catch (err) {
    console.error('[Referral] reward:', err.message);
  }
}

// ---------- Tampilan ----------
async function home(ctx) {
  const me = db.getUser(ctx.from);
  const list = invitees(me.id);
  const bought = list.filter((u) => (u.refRewards || 0) > 0).length;
  const url = await link(ctx.telegram, me.id);
  const s = schemeText();
  const c = cfg();
  const share = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent('Yuk belanja di ' + settings.storeName() + ' — gabung lewat link ini!')}`;
  await rm.show(
    ctx,
    `${rm.title('gift', 'Kode Referral')}\n${e('fire')} Bagikan kode referralmu. Tiap teman baru belanja, kamu dapat ${s.base} ${s.limit}.\n` +
      rm.bq(`${e('broadcast')} <b>Kode Referral kamu</b>\n<code>${esc(url)}</code>`) +
      rm.bq(rows(row('users', 'Teman diundang', `<b>${list.length}</b>`), row('check', 'Sudah belanja', `<b>${bought}</b>`), row('wallet', 'Total bonus', `<b>${rm.rupiah(me.refEarned || 0)}</b>`))) +
      (Number(c.inviteeBonus) > 0 ? hint(`Temanmu juga dapat bonus sambutan ${rm.rupiah(c.inviteeBonus)} saat belanja pertama.`) : hint('Bonus masuk otomatis ke saldo, bisa dipakai belanja apa saja.')),
    kb([[btn('Bagikan Kode', { url: share, style: 'success', emoji: 'broadcast' })], [btn('Daftar Teman', { data: 'ref:list', style: 'primary', emoji: 'users' })], [btn('Menu Utama', { data: 'menu:main', emoji: 'home' })]])
  );
}

function register(bot) {
  bot.action('menu:referral', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    state.clear(ctx.from.id);
    if (!enabled()) return rm.toast(ctx, 'Program referral sedang nonaktif', true);
    return home(ctx);
  });
  bot.command('referral', async (ctx) => {
    if (ctx.chat.type !== 'private' || !enabled()) return;
    const me = db.getUser(ctx.from);
    const url = await link(ctx.telegram, me.id);
    return rm.reply(ctx, `${rm.title('gift', 'Kode Referral')}\n<code>${esc(url)}</code>`, kb([[btn('Buka Kode Referral', { data: 'menu:referral', style: 'success', emoji: 'gift' })]]));
  });
  bot.action('ref:list', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const list = invitees(ctx.from.id).sort((a, b) => b.joinedAt - a.joinedAt).slice(0, 15);
    const body = list.length ? list.map((u) => `${(u.refRewards || 0) > 0 ? e('success') : e('loading')} <b>${mask(u.name)}</b> • ${(u.refRewards || 0) > 0 ? 'sudah belanja' : 'belum belanja'}`).join('\n') : 'Belum ada teman yang bergabung. Bagikan linkmu!';
    await rm.show(ctx, `${rm.title('users', 'Daftar Teman')}\n` + rm.bqx(body) + (list.length ? hint('15 teman terbaru. Nama disamarkan demi privasi.') : ''), rm.k.back('menu:referral', 'Kembali'));
  });
  bot.command('topref', async (ctx) => {
    if (!state.isOwner(ctx.from.id)) return;
    const stat = users().map((u) => ({ u, n: invitees(u.id).length })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || (b.u.refEarned || 0) - (a.u.refEarned || 0)).slice(0, 10);
    const paid = users().reduce((a, u) => a + (u.refEarned || 0), 0);
    const total = users().filter((u) => u.referredBy).length;
    const body = stat.length ? stat.map((x, i) => `<b>${i + 1}.</b> ${esc(x.u.name || x.u.id)} <code>${x.u.id}</code> • ${x.n} teman • ${rm.rupiah(x.u.refEarned || 0)}`).join('\n') : 'Belum ada data referral.';
    return rm.reply(ctx, `${rm.title('users', 'Top Referral')}\n` + rm.bq(rows(row('users', 'User dari referral', `<b>${total}</b>`), row('wallet', 'Total bonus dibayar', `<b>${rm.rupiah(paid)}</b>`))) + rm.bqx(body), rm.k.back('admin:panel', 'Control Admin'));
  });
}

module.exports = { register, bind, reward, enabled };
