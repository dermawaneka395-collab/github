/**
 * handlers/settingsAdmin.js — Control Admin → Pengaturan Bot.
 * Semua pengaturan toko bisa diubah dari bot: nama toko, link, force join, rekening, QRIS,
 * batas top up, banner, mode konfirmasi saldo, dan (lewat adminHandler) panel Pterodactyl.
 * Nilai disimpan di database (menimpa config.js) — lihat handlers/settings.js.
 */
const state = require('./state');
const rm = require('./richMessage');
const settings = require('./settings');
const db = require('../database/db');
const receipt = require('./receipt');
const maintenance = require('./maintenance');
const features = require('./featureSettings');
const vpsDo = require('./digitalocean');
const { e } = require('../emoji');

const { btn, kb } = rm;
const BACK = 'admin:settings';
const CANCEL = rm.k.backAndCancel(BACK);

const ask = (ctx, type, data, text, cancel = CANCEL) => {
  state.set(ctx.from.id, type, data);
  return rm.reply(ctx, text, cancel);
};
const short = (s, n = 40) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));

// ============================================================
// Halaman
// ============================================================
async function showMain(ctx) {
  const pay = settings.payment();
  const b = settings.bannerOverride();
  const bannerText = b ? (b.fileId ? 'foto (dari admin)' : 'URL (dari admin)') : 'bawaan config.js';
  const rc = settings.receipt();
  const rcInfo = rc.channel ? `${rm.esc(rc.channel)} (${rc.enabled ? 'ON' : 'OFF'})` : 'belum diatur';
  await rm.show(
    ctx,
    `${rm.title('admin', 'Pengaturan Bot')}\n` +
      rm.bq(
        `${e('star')} Nama toko: <b>${rm.esc(settings.storeName())}</b>\n` +
          `${e('money')} Rekening: <b>${pay.methods.length}</b> • QRIS: <b>${settings.hasQris() ? 'ada' : 'belum diatur'}</b>\n` +
          `${e('lock')} Force join: <b>${settings.forceJoin().length}</b> channel\n` +
          `${e('info')} Banner: <b>${bannerText}</b>\n` +
          `${e('receipt')} Struk channel: <b>${rcInfo}</b>\n` +
          `${e('wallet')} Order saldo: <b>${settings.confirmSaldo() ? 'menunggu konfirmasi owner' : 'langsung terkirim otomatis'}</b>\n` +
          `${e('tools')} Maintenance: <b>${settings.maintenance().on ? 'AKTIF' : 'mati'}</b>\n` +
          `${e('server')} Jual VPS DO: <b>${!vpsDo.enabled() ? 'token belum diisi' : vpsDo.isActive() ? 'dibuka' : 'ditutup'}</b>`
      ) +
      `\nPilih yang ingin diubah:`,
    kb([
      [btn('Nama Toko', { data: 'adm:s:name', emoji: 'edit' }), btn('Link', { data: 'adm:s:links', emoji: 'channel' })],
      [btn('Force Join', { data: 'adm:s:fj', emoji: 'lock' }), btn('Banner', { data: 'adm:s:banner', emoji: 'info' })],
      [btn('Channel Struk', { data: 'adm:s:rcp', style: 'primary', emoji: 'receipt' })],
      [btn(`Konfirmasi Saldo: ${settings.confirmSaldo() ? 'ON' : 'OFF'}`, { data: 'adm:s:cs', style: settings.confirmSaldo() ? 'success' : 'danger', emoji: 'wallet' })],
      [btn(`Maintenance: ${settings.maintenance().on ? 'AKTIF' : 'mati'}`, { data: 'adm:s:mt', style: settings.maintenance().on ? 'danger' : 'primary', emoji: 'tools' })],
      [btn('Fitur & API (Nokos, Panel Gratis, Backup)', { data: 'adm:f:home', style: 'success', emoji: 'tools' })],
      [btn('Setting Panel', { data: 'admin:panelset', style: 'primary', emoji: 'server' }), btn('VPS DigitalOcean', { data: 'adm:v:home', style: 'primary', emoji: 'server' })],
      [btn('Kembali', { data: 'admin:panel', emoji: 'back' })],
    ])
  );
}

const durText = (ms) => (ms >= 86400e3 && ms % 86400e3 === 0 ? `${ms / 86400e3} hari` : ms >= 3600e3 && ms % 3600e3 === 0 ? `${ms / 3600e3} jam` : `${Math.round(ms / 60000)} menit`);

async function showMaintenance(ctx) {
  const m = settings.maintenance();
  await rm.show(
    ctx,
    `${rm.title('tools', 'Maintenance')}\n` +
      rm.bq(
        `${e('info')} Status: <b>${m.on ? 'AKTIF — user biasa tidak bisa memakai bot' : 'mati'}</b>\n` +
          `${e('edit')} Pesan: <b>${m.message ? rm.esc(short(m.message, 80)) : 'bawaan'}</b>\n` +
          `${e('loading')} Estimasi: <b>${m.durationMs ? `${durText(m.durationMs)} (mati otomatis)` : 'tanpa batas'}</b>` +
          (m.on && m.until ? `\n${e('loading')} Selesai: <b>${rm.dateID(m.until)}</b>` : '')
      ) +
      `\n${e('info')} Owner tetap bisa memakai bot. Order yang sudah dibuat tetap bisa kirim bukti / cek bayar, dan pembayaran Pakasir tetap diproses otomatis.`,
    kb([
      [btn(m.on ? 'Matikan Maintenance' : 'Aktifkan Maintenance', { data: 'adm:s:mtt', style: m.on ? 'success' : 'danger', emoji: m.on ? 'success' : 'tools' })],
      [btn('Ubah Pesan', { data: 'adm:s:mtm', emoji: 'edit' }), btn('Atur Estimasi', { data: 'adm:s:mte', emoji: 'loading' })],
      [btn('Lihat Tampilan User', { data: 'adm:s:mtv', style: 'primary', emoji: 'info' }), ...(m.durationMs ? [btn('Hapus Estimasi', { data: 'adm:s:mtx', style: 'danger', emoji: 'trash' })] : [])],
      [btn('Kembali', { data: BACK, emoji: 'back' })],
    ])
  );
}

async function showLinks(ctx) {
  const l = settings.links();
  await rm.show(
    ctx,
    `${rm.title('channel', 'Link')}\n` +
      rm.bq(
        `${e('testi')} Testimoni: ${rm.esc(l.testimoni || '-')}\n` +
          `${e('channel')} Channel Produk: ${rm.esc(l.produk || '-')}\n` +
          `${e('owner')} Owner Bot: ${rm.esc(l.owner || '-')}`
      ),
    kb([
      [btn('Ubah Testimoni', { data: 'adm:s:lk:testimoni', emoji: 'testi' })],
      [btn('Ubah Channel Produk', { data: 'adm:s:lk:produk', emoji: 'channel' })],
      [btn('Ubah Owner Bot', { data: 'adm:s:lk:owner', emoji: 'owner' })],
      [btn('Kembali', { data: BACK, emoji: 'back' })],
    ])
  );
}

async function showForceJoin(ctx) {
  const list = settings.forceJoin();
  const text = list.length
    ? list.map((c, i) => `<b>${i + 1}.</b> ${rm.esc(c.name)} (<code>${rm.esc(c.id)}</code>)`).join('\n')
    : 'Force join nonaktif (tidak ada channel).';
  const rows = list.map((c, i) => [btn(`Hapus ${c.name}`, { data: `adm:s:fjd:${i}`, style: 'danger', emoji: 'trash' })]);
  rows.push([btn('Tambah Channel', { data: 'adm:s:fja', style: 'success', emoji: 'plus' })]);
  rows.push([btn('Kembali', { data: BACK, emoji: 'back' })]);
  await rm.show(
    ctx,
    `${rm.title('lock', 'Force Join')}\n` + rm.bq(text) + `\n${e('info')} Bot harus <b>admin</b> di channel/grup tersebut agar bisa mengecek member.`,
    kb(rows)
  );
}

async function showPayment(ctx) {
  const pay = settings.payment();
  const text = pay.methods.length
    ? pay.methods.map((m, i) => `<b>${i + 1}.</b> ${rm.esc(m.name)}: <code>${rm.esc(m.number)}</code>${m.holder ? ` (${rm.esc(m.holder)})` : ''}`).join('\n')
    : 'Belum ada rekening / e-wallet.';
  const rows = pay.methods.map((m, i) => [btn(`Hapus ${m.name}`, { data: `adm:s:pmd:${i}`, style: 'danger', emoji: 'trash' })]);
  rows.push([btn('Tambah Rekening', { data: 'adm:s:pma', style: 'success', emoji: 'plus' })]);
  rows.push([btn(`Min Top Up: ${rm.rupiah(pay.minTopup)}`, { data: 'adm:s:pmin', emoji: 'edit' }), btn(`Max Top Up: ${rm.rupiah(pay.maxTopup)}`, { data: 'adm:s:pmax', emoji: 'edit' })]);
  rows.push([btn('Kembali', { data: BACK, emoji: 'back' })]);
  await rm.show(ctx, `${rm.title('money', 'Rekening / E-Wallet')}\n` + rm.bqx(text), kb(rows));
}

async function showQris(ctx) {
  const q = settings.qris();
  const status = q.fileId ? 'foto (upload admin)' : q.url ? `URL: ${short(q.url, 45)}` : 'belum diatur';
  const rows = [
    [btn('Kirim Foto QRIS', { data: 'adm:s:qf', style: 'success', emoji: 'proof' })],
    [btn('Pakai Link Gambar', { data: 'adm:s:qu', emoji: 'globe' })],
  ];
  if (settings.hasQris()) {
    rows.push([btn('Lihat QRIS Saat Ini', { data: 'adm:s:qv', emoji: 'info' }), btn('Hapus QRIS', { data: 'adm:s:qd', style: 'danger', emoji: 'trash' })]);
  }
  rows.push([btn('Kembali', { data: BACK, emoji: 'back' })]);
  await rm.show(
    ctx,
    `${rm.title('proof', 'QRIS')}\n` + rm.bq(`${e('info')} Status: <b>${rm.esc(status)}</b>`) +
      `\nTombol <b>Bayar QRIS</b> di checkout hanya muncul bila QRIS sudah diatur.`,
    kb(rows)
  );
}

async function showBanner(ctx) {
  const b = settings.bannerOverride();
  await rm.show(
    ctx,
    `${rm.title('info', 'Banner')}\n` +
      rm.bq(`${e('info')} Sumber: <b>${b ? (b.fileId ? 'foto dari admin' : 'URL dari admin') : 'bawaan config.js'}</b>`) +
      `\nBanner tampil di atas setiap halaman bot (disarankan rasio 16:9).`,
    kb([
      [btn('Kirim Foto Banner', { data: 'adm:s:bf', style: 'success', emoji: 'info' })],
      [btn('Pakai Link Gambar', { data: 'adm:s:bu', emoji: 'globe' })],
      ...(b ? [[btn('Reset ke config.js', { data: 'adm:s:br', style: 'danger', emoji: 'trash' })]] : []),
      [btn('Kembali', { data: BACK, emoji: 'back' })],
    ])
  );
}

const onOff = (v) => (v ? 'ON' : 'OFF');

async function showReceipt(ctx) {
  const c = settings.receipt();
  const rows = [
    [btn('Atur Channel Struk', { data: 'adm:s:rc', style: 'success', emoji: 'channel' })],
    [btn(`Struk Otomatis: ${onOff(c.enabled)}`, { data: 'adm:s:rct', style: c.enabled ? 'success' : 'danger', emoji: 'receipt' })],
    [
      btn(`Sensor Nama: ${onOff(c.maskBuyer)}`, { data: 'adm:s:rcm', style: c.maskBuyer ? 'success' : 'danger', emoji: 'lock' }),
      btn(`Foto Profil: ${onOff(c.showAvatar)}`, { data: 'adm:s:rca', style: c.showAvatar ? 'success' : 'danger', emoji: 'profile' }),
    ],
    [
      btn(`Struk Top Up: ${onOff(c.topup)}`, { data: 'adm:s:rcu', style: c.topup ? 'success' : 'danger', emoji: 'wallet' }),
      btn(`Gambar Kartu: ${onOff(c.cardImage)}`, { data: 'adm:s:rci', style: c.cardImage ? 'success' : 'danger', emoji: 'proof' }),
    ],
  ];
  if (c.channel) {
    rows.push([btn('Kirim Struk Tes', { data: 'adm:s:rcx', style: 'primary', emoji: 'proof' }), btn('Hapus Channel', { data: 'adm:s:rcd', style: 'danger', emoji: 'trash' })]);
  }
  rows.push([btn('Kembali', { data: BACK, emoji: 'back' })]);
  await rm.show(
    ctx,
    `${rm.title('receipt', 'Channel Struk')}\n` +
      rm.bq(
        `${e('channel')} Channel: <b>${c.channel ? rm.esc(c.channel) : 'belum diatur'}</b>\n` +
          `${e('info')} Struk otomatis: <b>${onOff(c.enabled)}</b> • Sensor nama: <b>${onOff(c.maskBuyer)}</b>\n` +
          `${e('info')} Foto profil: <b>${onOff(c.showAvatar)}</b> • Struk top up: <b>${onOff(c.topup)}</b>\n` +
          `${e('proof')} Gambar kartu: <b>${onOff(c.cardImage)}</b> ${c.cardImage ? '(foto + caption)' : '(teks saja)'}`
      ) +
      `\nSetiap order <b>lunas</b>, bot memposting struk ke channel ini (<b>teks biasa</b> ber-emoji premium; aktifkan Gambar Kartu bila mau foto). ` +
      `Bot harus <b>admin</b> di channel dengan izin <b>Kirim Pesan</b>.`,
    kb(rows)
  );
}

// ============================================================
// Registrasi aksi tombol (penjaga owner dipasang di adminHandler untuk prefix admin:/adm:)
// ============================================================
function register(bot) {
  features.register(bot); // Fitur & API: ubah config.js dari bot
  bot.action('admin:settings', async (ctx) => {
    state.clear(ctx.from.id);
    await showMain(ctx);
  });

  bot.action('adm:s:name', (ctx) => ask(ctx, 'admin.s.name', {}, `${e('edit')} Kirim <b>nama toko</b> baru (maks 40 karakter):`));
  bot.action('adm:s:cs', async (ctx) => {
    settings.set('confirmSaldoOrders', !settings.confirmSaldo());
    await rm.toast(ctx, `Konfirmasi saldo ${settings.confirmSaldo() ? 'ON' : 'OFF'}`);
    await showMain(ctx);
  });

  // Maintenance
  bot.action('adm:s:mt', async (ctx) => {
    state.clear(ctx.from.id);
    await showMaintenance(ctx);
  });
  bot.action('adm:s:mtt', async (ctx) => {
    if (settings.maintenance().on) {
      await ctx.answerCbQuery('Mematikan & memberi tahu user...').catch(() => {});
      const n = await maintenance.turnOff(ctx.telegram);
      await rm.toast(ctx, `Maintenance mati (${n} user dikabari)`);
    } else {
      maintenance.turnOn();
      await rm.toast(ctx, 'Maintenance AKTIF');
    }
    await showMaintenance(ctx);
  });
  bot.action('adm:s:mtm', (ctx) =>
    ask(ctx, 'admin.s.mtm', {}, `${e('edit')} Kirim <b>pesan maintenance</b> untuk user (maks 300 karakter), atau <code>-</code> untuk pesan bawaan:`, rm.k.backAndCancel('adm:s:mt')));
  bot.action('adm:s:mte', (ctx) =>
    ask(ctx, 'admin.s.mte', {}, `${e('loading')} Kirim <b>estimasi durasi</b>, contoh: <code>30</code> / <code>45 menit</code> / <code>2 jam</code> / <code>1 hari</code> (maks 7 hari).\nMaintenance <b>mati otomatis</b> saat waktunya habis.`, rm.k.backAndCancel('adm:s:mt')));
  bot.action('adm:s:mtx', async (ctx) => {
    settings.setMaintenance({ durationMs: 0, until: 0 });
    await rm.toast(ctx, 'Estimasi dihapus');
    await showMaintenance(ctx);
  });
  bot.action('adm:s:mtv', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const m = settings.maintenance();
    await rm.reply(ctx, rm.t.maintenance({ ...m, until: m.until || (m.durationMs ? Date.now() + m.durationMs : 0) }), rm.k.maintenance());
  });

  // Link
  bot.action('adm:s:links', showLinks);
  bot.action(/^adm:s:lk:(testimoni|produk|owner)$/, (ctx) =>
    ask(ctx, 'admin.s.link', { which: ctx.match[1] }, `${e('channel')} Kirim link <b>${ctx.match[1]}</b> (https://t.me/... atau @username):`, rm.k.backAndCancel('adm:s:links')));

  // Force join
  bot.action('adm:s:fj', showForceJoin);
  bot.action(/^adm:s:fjd:(\d+)$/, async (ctx) => {
    const list = [...settings.forceJoin()];
    list.splice(Number(ctx.match[1]), 1);
    settings.set('forceJoin', list);
    await rm.toast(ctx, 'Dihapus');
    await showForceJoin(ctx);
  });
  bot.action('adm:s:fja', (ctx) =>
    ask(ctx, 'admin.s.fj.id', {}, `${e('lock')} Kirim <b>@username</b> channel/grup (publik) atau <b>ID numerik</b> (<code>-100xxxxxxxxxx</code>) untuk yang privat:`, rm.k.backAndCancel('adm:s:fj')));

  // Rekening
  bot.action('adm:s:pay', showPayment);
  bot.action(/^adm:s:pmd:(\d+)$/, async (ctx) => {
    const methods = [...settings.payment().methods];
    methods.splice(Number(ctx.match[1]), 1);
    settings.set('payment', { ...(settingsPay()), methods });
    await rm.toast(ctx, 'Dihapus');
    await showPayment(ctx);
  });
  bot.action('adm:s:pma', (ctx) => ask(ctx, 'admin.s.pm.name', {}, `${e('money')} Kirim <b>nama metode</b> (mis. DANA, GOPAY, BCA):`, rm.k.backAndCancel('adm:s:pay')));
  bot.action('adm:s:pmin', (ctx) => ask(ctx, 'admin.s.pmin', {}, `${e('edit')} Kirim <b>minimal top up</b> (angka):`, rm.k.backAndCancel('adm:s:pay')));
  bot.action('adm:s:pmax', (ctx) => ask(ctx, 'admin.s.pmax', {}, `${e('edit')} Kirim <b>maksimal top up</b> (angka):`, rm.k.backAndCancel('adm:s:pay')));

  // QRIS
  bot.action('adm:s:qris', showQris);
  bot.action('adm:s:qf', (ctx) => ask(ctx, 'admin.s.qris', {}, `${e('proof')} Kirim <b>foto QRIS</b> (kirim sebagai foto, bukan file):`, rm.k.backAndCancel('adm:s:qris')));
  bot.action('adm:s:qu', (ctx) => ask(ctx, 'admin.s.qrisurl', {}, `${e('globe')} Kirim <b>link gambar QRIS</b> (https://...jpg/png):`, rm.k.backAndCancel('adm:s:qris')));
  bot.action('adm:s:qv', async (ctx) => {
    const q = settings.qris();
    await ctx.telegram.sendPhoto(ctx.chat.id, q.fileId || q.url, { caption: 'QRIS saat ini' }).catch((err) =>
      rm.reply(ctx, `${e('error')} Gagal menampilkan QRIS: ${rm.esc(err.description || err.message)}`, rm.k.back('adm:s:qris')));
  });
  bot.action('adm:s:qd', async (ctx) => {
    settings.set('qris', { fileId: '', url: '' });
    await rm.toast(ctx, 'QRIS dihapus');
    await showQris(ctx);
  });

  // Channel struk
  bot.action('adm:s:rcp', async (ctx) => {
    state.clear(ctx.from.id);
    await showReceipt(ctx);
  });
  bot.action('adm:s:rc', (ctx) =>
    ask(ctx, 'admin.s.rc', {}, `${e('channel')} Kirim <b>@username</b> channel (publik) atau <b>ID numerik</b> (<code>-100xxxxxxxxxx</code>) untuk channel privat.\nBot harus sudah menjadi <b>admin</b> di channel tersebut:`, rm.k.backAndCancel('adm:s:rcp')));
  for (const [data, key] of [['adm:s:rct', 'enabled'], ['adm:s:rcm', 'maskBuyer'], ['adm:s:rca', 'showAvatar'], ['adm:s:rcu', 'topup'], ['adm:s:rci', 'cardImage']]) {
    bot.action(data, async (ctx) => {
      settings.setReceipt({ [key]: !settings.receipt()[key] });
      await rm.toast(ctx, `${onOff(settings.receipt()[key])}`);
      await showReceipt(ctx);
    });
  }
  bot.action('adm:s:rcd', async (ctx) => {
    settings.setReceipt({ channel: '' });
    await rm.toast(ctx, 'Channel struk dihapus');
    await showReceipt(ctx);
  });
  bot.action('adm:s:rcx', async (ctx) => {
    await ctx.answerCbQuery('Mengirim struk tes...').catch(() => {});
    db.getUser(ctx.from); // pastikan data owner ada untuk contoh profil
    const res = await receipt.post(ctx.telegram, receipt.sampleOrder(ctx.from.id), { force: true });
    await rm.reply(
      ctx,
      res.ok
        ? `${e('success')} Struk tes terkirim ke <b>${rm.esc(settings.receipt().channel)}</b>${res.image || !settings.receipt().cardImage ? '' : ' (versi teks — library gambar belum terpasang, jalankan <code>npm install</code>)'}.`
        : `${e('error')} Gagal mengirim struk tes: ${rm.esc(res.error)}\nPastikan bot sudah <b>admin</b> di channel dan punya izin Kirim Pesan.`,
      rm.k.back('adm:s:rcp', 'Kembali')
    );
  });

  // Banner
  bot.action('adm:s:banner', showBanner);
  bot.action('adm:s:bf', (ctx) => ask(ctx, 'admin.s.banner', {}, `${e('info')} Kirim <b>foto banner</b> (sebagai foto, bukan file):`, rm.k.backAndCancel('adm:s:banner')));
  bot.action('adm:s:bu', (ctx) => ask(ctx, 'admin.s.bannerurl', {}, `${e('globe')} Kirim <b>link gambar banner</b> (https://...jpg/png):`, rm.k.backAndCancel('adm:s:banner')));
  bot.action('adm:s:br', async (ctx) => {
    settings.unset('banner');
    await rm.applyBanner(ctx.telegram);
    await rm.toast(ctx, 'Banner dikembalikan ke config.js');
    await showBanner(ctx);
  });
}

const settingsPay = () => ({ minTopup: settings.payment().minTopup, maxTopup: settings.payment().maxTopup });

// ============================================================
// Input teks / foto (state 'admin.s.*')
// ============================================================
const isUrl = (t) => /^https?:\/\/\S+$/i.test(t);

async function onText(ctx, st) {
  const text = ctx.message.text?.trim() ?? '';
  const d = st.data;
  const uid = ctx.from.id;
  const done = (msg, back) => {
    state.clear(uid);
    return rm.reply(ctx, `${e('success')} ${msg}`, rm.k.back(back, 'Kembali'));
  };

  switch (st.type) {
    case 'admin.s.feat':
      return features.onText(ctx, st);
    case 'admin.s.name': {
      if (!text || text.length > 40) return rm.reply(ctx, `${e('error')} Nama 1–40 karakter. Coba lagi:`, CANCEL);
      settings.set('storeName', text);
      return done(`Nama toko diubah ke <b>${rm.esc(text)}</b>.`, BACK);
    }
    case 'admin.s.link': {
      const url = settings.normalizeLink(text);
      if (!url) return rm.reply(ctx, `${e('error')} Link tidak valid. Contoh: <code>https://t.me/namachannel</code>. Coba lagi:`, rm.k.backAndCancel('adm:s:links'));
      settings.set('links', { ...(settings.links()), [d.which]: url });
      return done(`Link <b>${d.which}</b> diperbarui.`, 'adm:s:links');
    }

    case 'admin.s.mtm': {
      if (!text || text.length > 300) return rm.reply(ctx, `${e('error')} Pesan 1–300 karakter (atau <code>-</code> untuk bawaan). Coba lagi:`, rm.k.backAndCancel('adm:s:mt'));
      settings.setMaintenance({ message: text === '-' ? '' : text });
      return done(text === '-' ? 'Pesan maintenance dikembalikan ke bawaan.' : 'Pesan maintenance diperbarui.', 'adm:s:mt');
    }
    case 'admin.s.mte': {
      const ms = maintenance.parseDuration(text);
      if (!ms) return rm.reply(ctx, `${e('error')} Durasi tidak valid. Contoh: <code>30</code>, <code>2 jam</code>, <code>1 hari</code> (maks 7 hari). Coba lagi:`, rm.k.backAndCancel('adm:s:mt'));
      settings.setMaintenance({ durationMs: ms, ...(settings.maintenance().on ? { until: Date.now() + ms } : {}) });
      return done(`Estimasi diatur <b>${durText(ms)}</b>${settings.maintenance().on ? ' (dihitung mulai sekarang)' : ' — dihitung saat maintenance diaktifkan'}.`, 'adm:s:mt');
    }

    // Force join: id -> nama -> url
    case 'admin.s.fj.id': {
      if (!/^@[A-Za-z0-9_]{4,}$/.test(text) && !/^-100\d{5,}$/.test(text)) {
        return rm.reply(ctx, `${e('error')} Format salah. Kirim <code>@username</code> atau <code>-100xxxxxxxxxx</code>:`, rm.k.backAndCancel('adm:s:fj'));
      }
      return ask(ctx, 'admin.s.fj.name', { id: text }, `${e('edit')} Kirim <b>nama tampilan</b> (mis. Channel Utama):`, rm.k.backAndCancel('adm:s:fj'));
    }
    case 'admin.s.fj.name':
      return ask(ctx, 'admin.s.fj.url', { ...d, name: text.slice(0, 40) },
        `${e('channel')} Kirim <b>link join</b>${d.id.startsWith('@') ? ` atau <code>-</code> untuk otomatis (https://t.me/${rm.esc(d.id.slice(1))})` : ''}:`, rm.k.backAndCancel('adm:s:fj'));
    case 'admin.s.fj.url': {
      const url = text === '-' && d.id.startsWith('@') ? `https://t.me/${d.id.slice(1)}` : settings.normalizeLink(text);
      if (!url) return rm.reply(ctx, `${e('error')} Link tidak valid. Coba lagi:`, rm.k.backAndCancel('adm:s:fj'));
      settings.set('forceJoin', [...settings.forceJoin(), { id: d.id, name: d.name, url }]);
      return done(`<b>${rm.esc(d.name)}</b> ditambahkan ke force join. Pastikan bot sudah admin di sana (cek dengan /cekjoin).`, 'adm:s:fj');
    }

    // Rekening: nama -> nomor -> atas nama
    case 'admin.s.pm.name':
      return ask(ctx, 'admin.s.pm.number', { name: text.slice(0, 30).toUpperCase() }, `${e('money')} Kirim <b>nomor rekening / e-wallet</b>:`, rm.k.backAndCancel('adm:s:pay'));
    case 'admin.s.pm.number':
      if (!text) return rm.reply(ctx, `${e('error')} Nomor kosong. Coba lagi:`, rm.k.backAndCancel('adm:s:pay'));
      return ask(ctx, 'admin.s.pm.holder', { ...d, number: text.slice(0, 40) }, `${e('profile')} Kirim <b>atas nama</b> (mis. A/N BUDI) atau <code>-</code> untuk dikosongkan:`, rm.k.backAndCancel('adm:s:pay'));
    case 'admin.s.pm.holder': {
      const methods = [...settings.payment().methods, { name: d.name, number: d.number, holder: text === '-' ? '' : text.slice(0, 40) }];
      settings.set('payment', { ...settingsPay(), methods });
      return done(`Metode <b>${rm.esc(d.name)}</b> ditambahkan.`, 'adm:s:pay');
    }
    case 'admin.s.pmin':
    case 'admin.s.pmax': {
      const n = state.parseAmount(text);
      const cur = settings.payment();
      const isMin = st.type === 'admin.s.pmin';
      const [min, max] = isMin ? [n, cur.maxTopup] : [cur.minTopup, n];
      if (!(n > 0) || min > max) return rm.reply(ctx, `${e('error')} Nominal tidak valid (min harus ≤ max). Coba lagi:`, rm.k.backAndCancel('adm:s:pay'));
      settings.set('payment', { methods: cur.methods, minTopup: min, maxTopup: max });
      return done(`${isMin ? 'Minimal' : 'Maksimal'} top up: <b>${rm.rupiah(n)}</b>.`, 'adm:s:pay');
    }

    // Channel struk: validasi akses bot sebelum disimpan
    case 'admin.s.rc': {
      const back = rm.k.backAndCancel('adm:s:rcp');
      if (!/^@[A-Za-z0-9_]{4,}$/.test(text) && !/^-100\d{5,}$/.test(text)) {
        return rm.reply(ctx, `${e('error')} Format salah. Kirim <code>@username</code> atau <code>-100xxxxxxxxxx</code>:`, back);
      }
      let chat;
      let member;
      try {
        const me = await ctx.telegram.getMe();
        chat = await ctx.telegram.getChat(text);
        member = await ctx.telegram.getChatMember(text, me.id);
      } catch (err) {
        return rm.reply(ctx, `${e('error')} Bot tidak bisa mengakses <code>${rm.esc(text)}</code>: ${rm.esc(err.description || err.message)}\nPeriksa username/ID, pastikan bot sudah admin, lalu kirim ulang:`, back);
      }
      const isAdmin = ['creator', 'administrator'].includes(member.status);
      if (!isAdmin || member.can_post_messages === false) {
        return rm.reply(ctx, `${e('error')} Bot belum jadi <b>admin</b> di <b>${rm.esc(chat.title || text)}</b> atau tidak punya izin <b>Kirim Pesan</b>. Perbaiki dulu, lalu kirim ulang:`, back);
      }
      settings.setReceipt({ channel: text, enabled: true });
      return done(`Channel struk diatur ke <b>${rm.esc(chat.title || text)}</b> (<code>${rm.esc(text)}</code>). Tekan <b>Kirim Struk Tes</b> untuk mencoba.`, 'adm:s:rcp');
    }

    // URL gambar
    case 'admin.s.qrisurl': {
      if (!isUrl(text)) return rm.reply(ctx, `${e('error')} Link tidak valid. Coba lagi:`, rm.k.backAndCancel('adm:s:qris'));
      settings.set('qris', { fileId: '', url: text });
      return done('QRIS diatur dari link gambar.', 'adm:s:qris');
    }
    case 'admin.s.bannerurl': {
      if (!isUrl(text)) return rm.reply(ctx, `${e('error')} Link tidak valid. Coba lagi:`, rm.k.backAndCancel('adm:s:banner'));
      settings.set('banner', { url: text, fileId: '' });
      await rm.applyBanner(ctx.telegram);
      return done('Banner diatur dari link gambar.', 'adm:s:banner');
    }

    case 'admin.s.qris':
    case 'admin.s.banner':
      return rm.reply(ctx, `${e('error')} Kirim sebagai <b>foto</b> (bukan teks).`, CANCEL);
    default:
      return null;
  }
}

async function onPhoto(ctx, st) {
  const photo = ctx.message.photo[ctx.message.photo.length - 1];
  const uid = ctx.from.id;
  if (st.type === 'admin.s.qris') {
    settings.set('qris', { fileId: photo.file_id, url: '' });
    state.clear(uid);
    return rm.reply(ctx, `${e('success')} QRIS diperbarui. Tombol <b>Bayar QRIS</b> kini memakai foto ini.`, rm.k.back('adm:s:qris', 'Kembali'));
  }
  if (st.type === 'admin.s.banner') {
    settings.set('banner', { fileId: photo.file_id, url: '' });
    await rm.applyBanner(ctx.telegram);
    state.clear(uid);
    return rm.reply(ctx, `${e('success')} Banner diperbarui.`, rm.k.back('adm:s:banner', 'Kembali'));
  }
}

module.exports = { register, onText, onPhoto };
