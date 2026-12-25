/**
 * handlers/vpsAdmin.js — Control Admin → Pengaturan Bot → VPS DigitalOcean (khusus Owner).
 * Cek status API & saldo, buka/tutup penjualan, ubah region / OS, daftar & hapus VPS yang dibuat bot.
 * Callback: adm:v:* (dijaga penjaga owner di adminHandler). Teks: state 'admin.v.*' (lihat index.js).
 */
const state = require('./state');
const rm = require('./richMessage');
const vps = require('./digitalocean');
const db = require('../database/db');
const config = require('../config');
const { e } = require('../emoji');

const { btn, kb } = rm;
const HOME = 'adm:v:home';

const planCount = () => (config.vpsStore?.plans || []).length;

async function showHome(ctx, info = null) {
  const apiLine = info
    ? info.ok
      ? `<b>Terhubung</b> (${rm.esc(info.email)})`
      : `<b>Error:</b> ${rm.esc(info.error)}`
    : vps.enabled()
      ? '<i>Tekan Cek Status untuk menguji</i>'
      : '<b>Token belum diisi</b> (config.js → vpsStore.apiToken)';
  const rows = [
    [`${e('server')} Status API`, apiLine],
    ...(info?.ok
      ? [
          [`${e('wallet')} Saldo Akun DO`, `<b>$${rm.esc(info.balance)}</b> (terpakai bulan ini: $${rm.esc(info.monthToDate)})`],
          [`${e('bolt')} Kuota Droplet`, `<b>${info.activeDroplets} / ${info.dropletLimit}</b>`],
        ]
      : []),
    [`${e('globe')} Region`, `<code>${rm.esc(vps.region())}</code>`],
    [`${e('tools')} OS Image`, `<code>${rm.esc(vps.image())}</code>`],
    [`${e('cart')} Penjualan VPS`, vps.isActive() ? '<b>Dibuka</b>' : '<b>Ditutup</b>'],
    [`${e('box')} Paket`, `<b>${planCount()}</b> paket (atur harga di Kelola Produk → ${rm.esc('VPS DigitalOcean')})`],
  ];
  await rm.show(
    ctx,
    `${rm.title('server', 'VPS DigitalOcean')}\n` + rm.table('server', 'Status &amp; Pengaturan', rows),
    kb([
      [btn('Cek Status & Saldo', { data: 'adm:v:chk', style: 'primary', emoji: 'refresh' }), btn('VPS Aktif', { data: 'adm:v:ls', style: 'primary', emoji: 'server' })],
      [btn(vps.isActive() ? 'Tutup Penjualan' : 'Buka Penjualan', { data: 'adm:v:tg', style: vps.isActive() ? 'danger' : 'success', emoji: vps.isActive() ? 'close' : 'check' })],
      [btn('Ubah Region', { data: 'adm:v:reg', emoji: 'globe' }), btn('Ubah OS', { data: 'adm:v:img', emoji: 'tools' })],
      [btn('Kelola Paket & Harga', { data: `adm:c:${vps.CAT_ID}`, style: 'success', emoji: 'box' })],
      [btn('Kembali', { data: 'admin:settings', emoji: 'back' })],
    ])
  );
}

async function showList(ctx) {
  let list;
  try {
    list = await vps.listDroplets(true);
  } catch (err) {
    return rm.show(ctx, `${rm.title('error', 'Gagal Memuat VPS')}\n${rm.bq(rm.esc(err.response?.data?.message || err.message))}`, rm.k.back(HOME, 'VPS DigitalOcean'));
  }
  if (!list.length) {
    return rm.show(ctx, `${rm.title('server', 'VPS Aktif')}\n${rm.bq('Belum ada VPS yang dibuat bot.')}`, rm.k.back(HOME, 'VPS DigitalOcean'));
  }
  const shown = list.slice(0, 10);
  const text =
    `${rm.title('server', `VPS Aktif (${list.length})`)}\n` +
    rm.table(
      'server',
      'Droplet buatan bot',
      shown.map((d) => [
        `<b>${rm.esc(d.name)}</b>\n<code>${rm.esc((d.networks?.v4 || []).find((n) => n.type === 'public')?.ip_address || '-')}</code>`,
        `${rm.esc(d.size_slug)} • ${rm.esc(d.status)}\nID <code>${d.id}</code>`,
      ]),
      { cols: ['VPS', 'Info'] }
    ) +
    (list.length > shown.length ? `\n<i>Menampilkan ${shown.length} dari ${list.length}.</i>` : '');
  const rows = shown.map((d) => [btn(`Hapus ${d.name}`.slice(0, 40), { data: `adm:v:del:${d.id}`, style: 'danger', emoji: 'trash' })]);
  rows.push([btn('Kembali', { data: HOME, emoji: 'back' })]);
  return rm.show(ctx, text, kb(rows));
}

function register(bot) {
  bot.action(HOME, async (ctx) => {
    state.clear(ctx.from.id);
    return showHome(ctx);
  });

  bot.action('adm:v:chk', async (ctx) => {
    await rm.toast(ctx, 'Mengecek API DigitalOcean...');
    return showHome(ctx, await vps.accountStatus());
  });

  bot.action('adm:v:tg', async (ctx) => {
    const on = vps.toggleActive();
    await rm.toast(ctx, `Penjualan VPS ${on ? 'DIBUKA' : 'DITUTUP'}`);
    return showHome(ctx);
  });

  bot.action('adm:v:ls', async (ctx) => {
    await rm.toast(ctx, 'Mengambil daftar VPS...');
    return showList(ctx);
  });

  bot.action('adm:v:reg', async (ctx) => {
    state.set(ctx.from.id, 'admin.v.region');
    return rm.reply(
      ctx,
      `${rm.title('globe', 'Ubah Region')}\nKirim slug region DigitalOcean, mis. <code>sgp1</code> (Singapore), <code>nyc1</code>, <code>lon1</code>, <code>fra1</code>, <code>blr1</code>.\nRegion saat ini: <code>${rm.esc(vps.region())}</code>\n<i>Berlaku untuk order berikutnya. Pastikan paket tersedia di region tsb.</i>`,
      rm.k.backAndCancel(HOME)
    );
  });

  bot.action('adm:v:img', async (ctx) => {
    state.set(ctx.from.id, 'admin.v.image');
    return rm.reply(
      ctx,
      `${rm.title('tools', 'Ubah OS Image')}\nKirim slug image, mis. <code>ubuntu-24-04-x64</code>, <code>ubuntu-22-04-x64</code>, <code>debian-12-x64</code>.\nOS saat ini: <code>${rm.esc(vps.image())}</code>`,
      rm.k.backAndCancel(HOME)
    );
  });

  // Hapus VPS: konfirmasi dulu (tindakan permanen)
  bot.action(/^adm:v:del:(\d+)$/, async (ctx) =>
    rm.show(
      ctx,
      `${rm.title('warning', 'Hapus VPS?')}\n${rm.bq(`Droplet ID <code>${ctx.match[1]}</code> akan di-destroy <b>permanen</b> beserta datanya. Tindakan ini tidak bisa dibatalkan.`)}`,
      kb([
        [btn('Ya, Hapus Permanen', { data: `adm:v:delok:${ctx.match[1]}`, style: 'danger', emoji: 'trash' })],
        [btn('Batal', { data: 'adm:v:ls', emoji: 'close' })],
      ])
    )
  );
  bot.action(/^adm:v:delok:(\d+)$/, async (ctx) => {
    try {
      await vps.deleteDroplet(ctx.match[1]);
      await rm.toast(ctx, 'VPS dihapus');
    } catch (err) {
      await rm.toast(ctx, `Gagal: ${String(err.response?.data?.message || err.message).slice(0, 150)}`, true);
    }
    return showList(ctx);
  });
}

/** Input teks owner: region / image. */
async function onText(ctx, st) {
  const v = String(ctx.message.text || '').trim().toLowerCase();
  if (!vps.validSlug(v)) {
    return rm.reply(ctx, `${e('error')} Slug tidak valid (huruf kecil, angka, strip). Coba lagi:`, rm.k.backAndCancel(HOME));
  }
  if (st.type === 'admin.v.region') vps.setRegion(v);
  else if (st.type === 'admin.v.image') vps.setImage(v);
  else return;
  state.clear(ctx.from.id);
  return rm.reply(ctx, `${e('success')} Tersimpan: <code>${rm.esc(v)}</code>`, rm.k.back(HOME, 'VPS DigitalOcean'));
}

module.exports = { register, onText };
