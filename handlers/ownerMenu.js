/**
 * handlers/ownerMenu.js — Menu Owner / Developer (khusus config.ownerIds).
 * Pintasan ke: Broadcast, Broadcast Terjadwal, Maintenance, Statistik, Saldo, Produk, Promo, Ban, Backup, Control Admin.
 */
const state = require('./state');
const settings = require('./settings');
const rm = require('./richMessage');
const { e } = require('../emoji');
const { btn, kb, title, footer } = rm;

function ownerText() {
  const m = settings.maintenance();
  return (
    `${title('admin', 'Owner / Developer Menu')}\n` +
    `${e('tools')} Maintenance: <b>${m.on ? 'AKTIF' : 'mati'}</b>\n` +
    `${e('broadcast')} Broadcast ke semua user\n` +
    `${e('stats')} Statistik & saldo user\n` +
    footer('Pilih menu di bawah untuk melanjutkan')
  );
}

function ownerKb() {
  const m = settings.maintenance();
  return kb([
    [btn('Broadcast', { data: 'admin:broadcast', style: 'primary', emoji: 'broadcast' }), btn('Broadcast Terjadwal', { data: 'admin:bcsched', style: 'primary', emoji: 'history' })],
    [btn(`Maintenance: ${m.on ? 'AKTIF' : 'mati'}`, { data: 'adm:s:mt', style: m.on ? 'success' : 'danger', emoji: 'tools' })],
    [btn('Statistik', { data: 'admin:stats', style: 'primary', emoji: 'stats' }), btn('Atur Saldo', { data: 'admin:saldo', style: 'primary', emoji: 'wallet' })],
    [btn('Kelola Produk', { data: 'admin:products', style: 'success', emoji: 'cart' }), btn('Promo', { data: 'admin:promos', style: 'success', emoji: 'gift' })],
    [btn('Ban User', { data: 'admin:ban', style: 'danger', emoji: 'lock' }), btn('Fitur & Backup', { data: 'adm:f:home', emoji: 'box' })],
    [btn('Control Admin', { data: 'admin:panel', style: 'danger', emoji: 'admin' })],
    [btn('Menu Utama', { data: 'menu:main', emoji: 'back' })],
  ]);
}

function register(bot) {
  bot.action('owner:menu', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    if (!state.isOwner(ctx.from.id)) return rm.toast(ctx, 'Khusus owner', true);
    state.clear(ctx.from.id);
    return rm.show(ctx, ownerText(), ownerKb());
  });
}

module.exports = { register };
