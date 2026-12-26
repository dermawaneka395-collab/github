/**
 * handlers/orderHandler.js — Auto Order, pembayaran, pengiriman otomatis, notifikasi Owner.
 *
 * Alur:
 *  Menu Produk -> Kategori -> Produk -> (jumlah, khusus tipe stok) -> Checkout (diskon promo otomatis)
 *   ├─ Bayar Saldo  : saldo dipotong -> notif ke Owner (Setujui/Tolak) -> produk terkirim otomatis
 *   │                 (config.confirmSaldoOrders=false: langsung terkirim tanpa konfirmasi)
 *   └─ Bayar Manual : instruksi transfer -> user kirim foto bukti -> Owner tekan Setujui/Tolak
 *                      -> Setujui: produk terkirim otomatis (atau saldo ditambah untuk top up)
 *
 *  Jenis produk (lihat catalog.js): stock = data per baris, link = link channel/grup, file = dokumen.
 */
const db = require('../database/db');
const config = require('../config');
const state = require('./state');
const rm = require('./richMessage');
const cat = require('./catalog');
const panel = require('./panelProvisioner');
const vps = require('./digitalocean');
const settings = require('./settings');
const receipt = require('./receipt');
const pakasir = require('./pakasir');
const { e } = require('../emoji');
const axios = require('axios');

const { btn, kb } = rm;

// ---------- Helper ----------
function calc(user, product, qty) {
  const subtotal = product.price * qty;
  const discount = user.discount ? Math.floor((subtotal * user.discount.percent) / 100) : 0;
  return { subtotal, discount, total: subtotal - discount };
}

// ---------- Username panel (diminta SEBELUM pembayaran) ----------
const PENDING_TTL = 30 * 60 * 1000; // username pilihan berlaku 30 menit untuk checkout

/** Username sudah dipakai order lain (menunggu / diproses / lunas) pada profil panel yang sama? */
function nameReserved(profile, username) {
  return Object.values(db.data.orders).some(
    (o) =>
      o.ptype === 'panel' &&
      ['pending', 'provisioning', 'paid'].includes(o.status) &&
      (o.panelProfile || db.data.products[o.productId]?.profile) === profile &&
      String(o.panelUsername || o.panel?.username || '').toLowerCase() === username
  );
}

/** Username pilihan user untuk produk ini (null bila belum diisi / kedaluwarsa / sudah diambil orang lain). */
function pendingName(user, p) {
  const pp = user.pendingPanel;
  if (!pp || pp.productId !== p.id || Date.now() - pp.at > PENDING_TTL) return null;
  return nameReserved(p.profile, pp.username) ? null : pp.username;
}

/** Kunci username ke order & bersihkan pilihan sementara. */
function attachPanel(order, user, p, username) {
  order.panelUsername = username;
  order.panelProfile = p.profile;
  const m = panel.modeOf(p.profile, user.pendingPanel?.mode);
  if (m) {
    order.panelMode = m.id;
    order.panelModeLabel = m.label;
  }
  user.pendingPanel = null;
}

/** Mode panel (Node.js / Python / ...) pilihan user untuk produk ini. null = belum memilih / mode sudah tidak tersedia. */
function pendingMode(user, p) {
  const pp = user.pendingPanel;
  if (!pp || pp.productId !== p.id) return null;
  return panel.modeOf(p.profile, pp.mode)?.id || null;
}

/** Perlu memilih mode? (profil punya mode tapi user belum memilih) */
const needsMode = (user, p) => panel.hasModes(p.profile) && !pendingMode(user, p);

/** Tampilkan pilihan mode panel. */
function askPanelMode(ctx, p) {
  return rm.show(ctx, rm.t.panelModePrompt(p, panel.modesOf(p.profile)), rm.k.panelModes(p, panel.modesOf(p.profile)));
}

/** Tampilkan permintaan username panel. */
function askPanelUsername(ctx, p) {
  state.set(ctx.from.id, 'order.panelUser', { productId: p.id });
  return rm.show(ctx, rm.t.panelUsernamePrompt(p), kb([[btn('Batal', { data: `pu:x:${p.id}`, style: 'danger', emoji: 'close' })]]));
}

// ---------- Hostname VPS (diminta SEBELUM pembayaran) ----------
const isVps = (p) => cat.typeOf(p) === 'vps';

/** Hostname pilihan user untuk produk VPS ini (null bila belum diisi / kedaluwarsa). */
function pendingHost(user, p) {
  const pv = user.pendingVps;
  if (!pv || pv.productId !== p.id || Date.now() - pv.at > PENDING_TTL) return null;
  return vps.validHostname(pv.hostname) ? pv.hostname : null;
}

/** Kunci hostname ke order & bersihkan pilihan sementara. */
function attachVps(order, user, hostname) {
  order.vpsHostname = hostname;
  user.pendingVps = null;
}

/** Tampilkan permintaan hostname VPS. */
function askVpsHostname(ctx, p) {
  state.set(ctx.from.id, 'order.vpsHost', { productId: p.id });
  return rm.show(ctx, rm.t.vpsHostnamePrompt(p), kb([[btn('Batal', { data: `vh:x:${p.id}`, style: 'danger', emoji: 'close' })]]));
}

/**
 * Kode unik pembayaran (transfer/QRIS): nominal yang HARUS dibayar = total + kode unik (1–99),
 * dipilih supaya tidak sama dengan order pending lain. Owner mencocokkan angka ini dengan mutasi.
 */
function assignPayCode(order) {
  if (order.method === 'saldo' || order.method === 'pakasir') return order;
  const used = new Set(
    Object.values(db.data.orders)
      .filter((o) => o.status === 'pending' && o.id !== order.id && o.payAmount)
      .map((o) => o.payAmount)
  );
  let code = 0;
  for (let i = 0; i < 200 && !code; i++) {
    const c = 1 + Math.floor(Math.random() * 99);
    if (!used.has(order.total + c)) code = c;
  }
  order.uniqueCode = code || 1;
  order.payAmount = order.total + order.uniqueCode;
  return order;
}

/** Buat objek order produk (dipakai bayar saldo & bayar manual). */
function makeOrder(user, p, qty, c, method, status) {
  return assignPayCode({
    id: db.nextOrderId(),
    type: 'product',
    userId: user.id,
    productId: p.id,
    productName: p.name,
    category: p.category || 'lainnya',
    ptype: cat.typeOf(p),
    qty,
    subtotal: c.subtotal,
    discount: c.discount,
    discountCode: user.discount?.code || null,
    discountPercent: user.discount?.percent || 0,
    total: c.total,
    method,
    status,
    createdAt: Date.now(),
    items: [],
  });
}

/**
 * Tandai order lunas & ambil isi produk (SINKRON, tanpa await -> aman dari race condition).
 * stock: ambil baris stok • link: simpan link • file: simpan file_id.
 */
function fulfill(order, p) {
  if (cat.typeOf(p) === 'stock') order.items = p.stock.splice(0, order.qty);
  else if (cat.typeOf(p) === 'link') order.items = [p.link];
  else if (cat.isProvisioned(p)) throw new Error('Produk otomatis (panel/VPS) dibuat lewat provisionOrder()');
  else {
    order.fileId = p.fileId;
    order.fileName = p.fileName || p.name;
  }
  order.status = 'paid';
  require('./logger').log.order(order, 'paid');
  order.paidAt = Date.now();
}

/** Kirim isi produk ke pembeli sesuai jenisnya (tanpa struk). */
async function sendItems(telegram, order) {
  require('./referral').reward(telegram, order); // bonus referral untuk pengundang (idempoten)
  const back = rm.k.back('menu:main', 'Menu Utama');
  if (order.ptype === 'panel') {
    const i = order.panel;
    return rm.send(
      telegram,
      order.userId,
      rm.t.deliveryPanel(i),
      kb([[btn('Buka Panel', { url: i.domain, style: 'success', emoji: 'server' })], [btn('Menu Utama', { data: 'menu:main', emoji: 'back' })]])
    );
  }
  if (order.ptype === 'vps') {
    return rm.send(telegram, order.userId, rm.t.deliveryVps(order.vps), kb([[btn('Menu Utama', { data: 'menu:main', emoji: 'back' })]]));
  }
  if (order.ptype === 'file') {
    return telegram.sendDocument(order.userId, order.fileId, {
      caption: rm.t.deliveryFile(order.productName),
      parse_mode: 'HTML',
      reply_markup: back,
    });
  }
  if (order.ptype === 'link') {
    const link = order.items[0];
    return rm.send(
      telegram,
      order.userId,
      rm.t.deliveryLink(link, order.productName),
      kb([
        [btn('Buka Link', { url: link, style: 'success', emoji: 'channel' })],
        [btn('Chat Owner untuk Konfirmasi', { url: settings.links().owner, style: 'primary', emoji: 'owner' })],
        [btn('Menu Utama', { data: 'menu:main', emoji: 'back' })],
      ])
    );
  }
  if (order.items.some((x) => require('./tgAccounts').isLine(x))) return require('./tgAccounts').deliver(telegram, order); // akun Telegram + OTP otomatis
  return rm.send(telegram, order.userId, rm.t.delivery(order.items), back);
}

/** Kirim notifikasi ke semua owner. Bila photoId ada, kirim sebagai foto (bukti transfer). */
async function notifyOwners(telegram, text, keyboard, photoId) {
  for (const ownerId of state.notifyIds()) {
    try {
      if (photoId) {
        await telegram.sendPhoto(ownerId, photoId, {
          caption: text,
          parse_mode: 'HTML',
          ...(keyboard ? { reply_markup: keyboard } : {}),
        });
      } else {
        await telegram.sendMessage(ownerId, text, {
          parse_mode: 'HTML',
          ...(keyboard ? { reply_markup: keyboard } : {}),
        });
      }
    } catch (err) {
      console.error(`[Owner ${ownerId}] gagal kirim notifikasi:`, err.message);
    }
  }
}

function restoreDiscount(order) {
  const user = db.data.users[order.userId];
  if (user && order.discountCode && !user.discount) {
    user.discount = { code: order.discountCode, percent: order.discountPercent };
  }
}

async function sendDelivery(telegram, order) {
  receipt.post(telegram, order); // struk ke channel (tidak menunda pengiriman ke pembeli)
  await rm.send(telegram, order.userId, rm.t.receipt(order, true), rm.k.back('menu:main', 'Menu Utama'));
  await sendItems(telegram, order);
}

// ---------- Halaman pembayaran (transfer / QRIS) ----------
const payKb = (order) => {
  const rows = [];
  if (order.method === 'pakasir') {
    rows.push([btn('Cek Pembayaran', { data: `ord:chk:${order.id}`, style: 'success', emoji: 'refresh' })]);
    rows.push([btn('Buka Halaman Bayar', { url: pakasir.payUrl(order), emoji: 'globe' })]);
    rows.push([btn(order.type === 'topup' ? 'Batalkan' : 'Batalkan Order', { data: `ord:cancel:${order.id}`, style: 'danger', emoji: 'close' })]);
    return kb(rows);
  }
  if (pakasir.enabled()) rows.push([btn('Bayar Otomatis (QRIS)', { data: `ord:auto:${order.id}`, style: 'success', emoji: 'money' })]);
  if (order.method === 'qris') {
    if (settings.payment().methods.length) rows.push([btn('Transfer / E-Wallet', { data: `ord:manual:${order.id}`, style: 'primary', emoji: 'money' })]);
  } else if (settings.hasQris()) {
    rows.push([btn('Bayar QRIS', { data: `ord:qris:${order.id}`, style: 'success', emoji: 'proof' })]);
  }
  rows.push([btn(order.type === 'topup' ? 'Batalkan' : 'Batalkan Order', { data: `ord:cancel:${order.id}`, style: 'danger', emoji: 'close' })]);
  return kb(rows);
};

/** Tampilkan instruksi bayar sesuai metode order: 'manual' = daftar rekening, 'qris' = foto QRIS + caption. */
async function showPay(ctx, order) {
  if (order.method === 'pakasir') return showPakasir(ctx, order);
  const label = order.type === 'topup' ? 'Nominal Top Up' : 'Total Bayar';
  if (order.method === 'qris') {
    const q = settings.qris();
    try {
      let photo = q.fileId;
      if (!photo) {
        const res = await axios.get(q.url, { responseType: 'arraybuffer', timeout: 20000, maxContentLength: 10 * 1024 * 1024 });
        photo = { source: Buffer.from(res.data), filename: 'qris.jpg' };
      }
      await ctx.telegram.sendPhoto(ctx.chat.id, photo, {
        caption: rm.t.qrisInfo(order.payAmount || order.total, order.id, label, order.uniqueCode),
        parse_mode: 'HTML',
        reply_markup: payKb(order),
      });
      if (ctx.callbackQuery) await ctx.deleteMessage().catch(() => {});
      return;
    } catch (err) {
      console.error('[QRIS] gagal kirim foto:', err.description || err.message);
      order.method = 'manual'; // QRIS bermasalah -> tampilkan rekening transfer
      db.save();
    }
  }
  return rm.show(ctx, rm.t.paymentInfo(order.payAmount || order.total, order.id, label, order.uniqueCode), payKb(order));
}

// ---------- Pembayaran otomatis Pakasir ----------
const busy = new Set(); // order yang sedang dicek/diproses (cegah proses ganda)

/** Tampilkan QR Pakasir (foto) + tombol; bila library qrcode belum terpasang -> teks + link halaman bayar. */
async function showPakasir(ctx, order) {
  const caption = rm.t.pakasirInfo(order);
  const markup = payKb(order);
  let img = null;
  try {
    img = await pakasir.qrImage(order.pakasir.qr);
  } catch (err) {
    console.error('[Pakasir] gagal membuat gambar QR:', err.message);
  }
  if (img) {
    try {
      await ctx.telegram.sendPhoto(ctx.chat.id, { source: img }, { caption, parse_mode: 'HTML', reply_markup: markup });
      if (ctx.callbackQuery) await ctx.deleteMessage().catch(() => {});
      return;
    } catch (err) {
      console.error('[Pakasir] gagal kirim QR:', err.description || err.message);
    }
  }
  return rm.show(ctx, caption + `\n${e('info')} <i>Tekan <b>Buka Halaman Bayar</b> untuk memunculkan QR.</i>`, markup);
}

/** Buat transaksi Pakasir untuk order & simpan datanya. Melempar Error bila gagal. */
async function applyPakasir(order) {
  const r = await pakasir.create(order);
  order.method = 'pakasir';
  order.uniqueCode = 0;
  order.payAmount = r.totalPayment;
  order.pakasir = { qr: r.qrString, fee: r.fee, expiredAt: r.expiredAt };
}

/**
 * Order sudah dibayar (terdeteksi Pakasir) -> proses seperti Owner menyetujui: top up = saldo masuk,
 * panel = dibuat via API, lainnya = produk dikirim. Gagal di tengah jalan -> tertahan & owner diberi tombol Setujui.
 */
async function finalizeAuto(telegram, order) {
  if (order.status !== 'pending' || order.gatewayPaid) return;
  const buyer = db.data.users[order.userId] || { id: order.userId, name: String(order.userId) };
  const back = rm.k.back('menu:main', 'Menu Utama');
  const hold = async (why) => {
    order.status = 'pending';
    order.gatewayPaid = true; // berhenti dicek otomatis; owner yang menuntaskan
    db.save();
    await rm.send(telegram, order.userId, `${rm.title('success', 'Pembayaran Diterima')}\n` + rm.bq(`${e('receipt')} ID Order  ➜  <code>${order.id}</code>`) + `\n${e('loading')} <i>Pesanan sedang diproses owner, mohon tunggu sebentar.</i>`, back).catch(() => {});
    await notifyOwners(
      telegram,
      `${e('warning')} Order <code>${order.id}</code> <b>SUDAH DIBAYAR</b> (Pakasir, ${rm.rupiah(order.payAmount || order.total)}) tapi belum bisa diproses otomatis: ${rm.esc(why)}\nPerbaiki, lalu tekan <b>Setujui</b>.`,
      approveKb(order.id)
    );
  };

  if (order.type === 'topup') {
    buyer.balance += order.total;
    order.status = 'paid';
    require('./logger').log.order(order, 'paid');
    order.paidAt = Date.now();
    db.save();
    receipt.post(telegram, order);
    await rm
      .send(telegram, order.userId, `${rm.title('success', 'Top Up Berhasil')}\n` + rm.bq(`${e('wallet')} Ditambahkan  ➜  <b>${rm.rupiah(order.total)}</b>\n${e('star')} Saldo sekarang  ➜  <b>${rm.rupiah(buyer.balance)}</b>`), back)
      .catch(() => {});
    return notifyOwners(telegram, rm.t.ownerOrderNotif(order, buyer, true));
  }

  const p = db.data.products[order.productId];
  if (!p || !cat.isReady(p, order.qty)) return hold('produk belum siap / stok habis');
  if (cat.isProvisioned(p)) {
    order.status = 'provisioning';
    db.save();
    try {
      await provisionOrder(order, p);
    } catch (err) {
      return hold(`gagal membuat ${kindOf(p)} (${err.message})`);
    }
  } else {
    fulfill(order, p);
    db.save();
  }
  try {
    await sendDelivery(telegram, order);
  } catch (err) {
    await notifyOwners(
      telegram,
      `${e('warning')} Gagal mengirim produk <code>${order.id}</code> ke user <code>${order.userId}</code>: ${rm.esc(err.message)}\n` +
        (order.items.length ? rm.bqx(order.items.map((x) => `<code>${rm.esc(require('./tgAccounts').text(x))}</code>`).join('\n')) : `File: ${rm.esc(order.fileName || '-')}`)
    );
  }
  await notifyOwners(telegram, rm.t.ownerOrderNotif(order, buyer, true));
}

/** Cek satu order Pakasir: lunas -> proses; kedaluwarsa/dibatalkan -> tutup. Mengembalikan status teks. */
async function checkPakasir(telegram, order) {
  const r = await pakasir.status(order);
  if (r.status === 'completed' && (!r.amount || r.amount === order.total)) {
    await finalizeAuto(telegram, order);
    return 'completed';
  }
  const dead = ['expired', 'canceled', 'cancelled'].includes(r.status);
  const late = order.pakasir?.expiredAt && Date.now() > order.pakasir.expiredAt + 120000;
  if ((dead || late) && order.status === 'pending') {
    if (!dead) await pakasir.cancel(order).catch(() => {});
    order.status = 'cancelled';
    require('./logger').log.order(order, 'cancelled');
    restoreDiscount(order);
    db.save();
    await telegram.sendMessage(order.userId, `${e('close')} Order <code>${order.id}</code> dibatalkan karena pembayaran kedaluwarsa.`, { parse_mode: 'HTML', reply_markup: rm.k.back('menu:main', 'Menu Utama') }).catch(() => {});
    return 'expired';
  }
  return r.status;
}

/** Latar belakang: periksa semua order Pakasir yang menunggu. */
async function pollPakasir(telegram) {
  if (!pakasir.enabled()) return;
  for (const order of Object.values(db.data.orders)) {
    if (order.method !== 'pakasir' || order.status !== 'pending' || order.gatewayPaid || busy.has(order.id)) continue;
    busy.add(order.id);
    try {
      await checkPakasir(telegram, order);
    } catch (err) {
      console.error(`[Pakasir] cek ${order.id}:`, err.message);
    } finally {
      busy.delete(order.id);
    }
  }
}

/**
 * Buat panel untuk order (ASYNC, memanggil API Pterodactyl). Status sementara 'provisioning'
 * mencegah klik ganda; bila gagal status dikembalikan oleh pemanggil.
 */
async function provisionPanel(order, p) {
  const buyer = db.data.users[order.userId];
  const info = await panel.provision(p, buyer, order);
  order.panel = info;
  order.items = panel.lines(info);
  order.status = 'paid';
  require('./logger').log.order(order, 'paid');
  order.paidAt = Date.now();
  db.save();
}

/** Buat VPS DigitalOcean untuk order (ASYNC). Idempoten: Droplet yang sudah dibuat tidak dibuat ulang saat dicoba lagi. */
async function provisionVps(order, p) {
  const info = await vps.provision(p, order);
  order.vps = info;
  order.items = vps.lines(info);
  order.status = 'paid';
  require('./logger').log.order(order, 'paid');
  order.paidAt = Date.now();
  db.save();
}

/** Buat produk otomatis sesuai jenisnya: panel Pterodactyl atau VPS DigitalOcean. */
const provisionOrder = (order, p) => (isVps(p) ? provisionVps(order, p) : provisionPanel(order, p));

/** Nama jenis produk otomatis untuk pesan ke user/owner. */
const kindOf = (p) => (isVps(p) ? 'VPS' : 'panel');

const approveKb = (id) =>
  kb([
    [
      btn('Setujui', { data: `ord:ok:${id}`, style: 'success', emoji: 'success' }),
      btn('Tolak', { data: `ord:no:${id}`, style: 'danger', emoji: 'error' }),
    ],
  ]);

/** Tandai pesan owner sebagai sudah diproses (pesan foto -> caption, pesan teks -> text). */
async function markOwnerMessage(ctx, suffix) {
  const msg = ctx.callbackQuery.message;
  const base = msg.caption || msg.text || '';
  const text = `${base}\n\n${suffix}`.slice(0, 1000);
  try {
    if (msg.photo) await ctx.editMessageCaption(text, { reply_markup: { inline_keyboard: [] } });
    else await ctx.editMessageText(text, { reply_markup: { inline_keyboard: [] } });
  } catch (_) {
    /* abaikan */
  }
}

// ---------- Registrasi ----------
function register(bot) {
  // Pantau pembayaran Pakasir di latar belakang (aktif hanya bila config.pakasir diisi)
  const timer = setInterval(() => pollPakasir(bot.telegram).catch((err) => console.error('[Pakasir]', err.message)), pakasir.pollMs());
  if (timer.unref) timer.unref();

  // ===== Menu Produk: pilih kategori =====
  bot.action('menu:products', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    state.clear(ctx.from.id);
    await rm.show(ctx, rm.t.categoryList(), rm.k.categoryList());
  });

  // ===== Daftar produk dalam satu kategori =====
  bot.action(/^cat:(\w+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    state.clear(ctx.from.id);
    const category = cat.getCategory(ctx.match[1]);
    if (!category || category.hidden) return rm.toast(ctx, 'Kategori tidak ditemukan', true);
    if (category.unavailable) return rm.toast(ctx, 'Produk ini sedang tidak tersedia', true);
    if (category.type === 'panel') return rm.show(ctx, rm.t.panelProfiles(category), rm.k.panelProfiles(category));
    const products = cat.visibleProductsOf(category.id);
    await rm.show(ctx, rm.t.productList(products, category), rm.k.productList(products));
  });

  // ===== Kategori panel: daftar produk per jenis (Legal / Ilegal) =====
  bot.action(/^catp:(\w+):(\w+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    state.clear(ctx.from.id);
    const category = cat.getCategory(ctx.match[1]);
    const key = ctx.match[2];
    if (!category || category.type !== 'panel' || !panel.profileOf(key)) return rm.toast(ctx, 'Jenis panel tidak ditemukan', true);
    const products = cat.visibleProductsOf(category.id).filter((p) => p.profile === key);
    const shown = { ...category, name: `${category.name} — ${panel.label(key)}`, emoji: rm.profileLook(key).emoji };
    await rm.show(ctx, rm.t.productList(products, shown), rm.k.productList(products, `cat:${category.id}`));
  });

  // ===== Panel: ganti / batalkan pengisian username =====
  bot.action(/^pu:(ask|x):([^:]+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const p = db.data.products[ctx.match[2]];
    if (!p) return rm.toast(ctx, 'Produk tidak ditemukan', true);
    if (ctx.match[1] === 'ask') return askPanelUsername(ctx, p);
    state.clear(ctx.from.id);
    return rm.show(ctx, rm.t.productDetail(p, 1), rm.k.productDetail(p, 1));
  });

  // ===== VPS: ganti / batalkan pengisian hostname =====
  bot.action(/^vh:(ask|x):([^:]+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const p = db.data.products[ctx.match[2]];
    if (!p || !isVps(p)) return rm.toast(ctx, 'Produk tidak ditemukan', true);
    if (ctx.match[1] === 'ask') return askVpsHostname(ctx, p);
    state.clear(ctx.from.id);
    return rm.show(ctx, rm.t.productDetail(p, 1), rm.k.productDetail(p, 1));
  });

  // ===== Panel: pilih / ganti mode (Node.js, Python, dst) =====
  bot.action(/^pm:([^:]+):(\w+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const p = db.data.products[ctx.match[1]];
    if (!p || cat.typeOf(p) !== 'panel') return rm.toast(ctx, 'Produk tidak ditemukan', true);
    const user = db.getUser(ctx.from);
    if (ctx.match[2] === 'ask') return askPanelMode(ctx, p);
    const m = panel.modeOf(p.profile, ctx.match[2]);
    if (!m) return rm.toast(ctx, 'Mode tidak tersedia', true);
    if (!pendingName(user, p)) return askPanelUsername(ctx, p); // username kedaluwarsa / diambil orang lain
    user.pendingPanel.mode = m.id;
    db.save();
    return rm.show(ctx, rm.t.checkout(p, 1, calc(user, p, 1), user), rm.k.checkout(p, 1));
  });

  // ===== Detail produk (+ pilih jumlah untuk tipe stok) =====
  bot.action(/^prod:([^:]+):(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const p = db.data.products[ctx.match[1]];
    if (!p || p.hidden) return rm.toast(ctx, 'Produk tidak ditemukan', true);
    const qty = Math.min(Math.max(1, Number(ctx.match[2])), cat.maxQty(p));
    await rm.show(ctx, rm.t.productDetail(p, qty), rm.k.productDetail(p, qty));
  });

  // ===== Checkout =====
  bot.action(/^co:([^:]+):(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const p = db.data.products[ctx.match[1]];
    if (!p) return rm.toast(ctx, 'Produk tidak ditemukan', true);
    const qty = cat.typeOf(p) === 'stock' ? Number(ctx.match[2]) : 1;
    if (!cat.isReady(p, qty)) return rm.toast(ctx, 'Produk belum tersedia / stok tidak mencukupi', true);
    if (cat.typeOf(p) === 'panel') return askPanelUsername(ctx, p); // username dulu, baru checkout
    if (isVps(p)) return askVpsHostname(ctx, p); // hostname dulu, baru checkout
    const user = db.getUser(ctx.from);
    await rm.show(ctx, rm.t.checkout(p, qty, calc(user, p, qty), user), rm.k.checkout(p, qty));
  });

  // ===== Bayar dengan saldo =====
  bot.action(/^pay:saldo:([^:]+):(\d+)$/, async (ctx) => {
    const p = db.data.products[ctx.match[1]];
    const user = db.getUser(ctx.from);
    if (!p) return rm.toast(ctx, 'Produk tidak ditemukan', true);
    const qty = cat.typeOf(p) === 'stock' ? Number(ctx.match[2]) : 1;
    if (!cat.isReady(p, qty)) return rm.toast(ctx, 'Produk belum tersedia / stok tidak mencukupi', true);
    let panelName = null;
    if (cat.typeOf(p) === 'panel') {
      panelName = pendingName(user, p);
      if (!panelName) {
        await ctx.answerCbQuery().catch(() => {});
        return askPanelUsername(ctx, p);
      }
      if (needsMode(user, p)) {
        await ctx.answerCbQuery().catch(() => {});
        return askPanelMode(ctx, p);
      }
    }
    let vpsHost = null;
    if (isVps(p)) {
      vpsHost = pendingHost(user, p);
      if (!vpsHost) {
        await ctx.answerCbQuery().catch(() => {});
        return askVpsHostname(ctx, p);
      }
    }
    const c = calc(user, p, qty);
    if (user.balance < c.total) {
      return rm.toast(ctx, `Saldo kurang. Butuh ${rm.rupiah(c.total)}, saldo ${rm.rupiah(user.balance)}`, true);
    }
    await ctx.answerCbQuery('Memproses...').catch(() => {});

    const needConfirm = settings.confirmSaldo() && !p.instant; // produk instant: langsung terkirim
    // Semua langkah di bawah sinkron (tanpa await) sehingga aman dari race condition.
    user.balance -= c.total;
    const isPanel = cat.isProvisioned(p);
    const order = makeOrder(user, p, qty, c, 'saldo', needConfirm ? 'pending' : isPanel ? 'provisioning' : 'paid');
    if (panelName) attachPanel(order, user, p, panelName);
    if (vpsHost) attachVps(order, user, vpsHost);
    if (!needConfirm && !isPanel) fulfill(order, p);
    user.discount = null;
    db.data.orders[order.id] = order;
    db.save();

    if (needConfirm) {
      await rm.show(ctx, rm.t.orderWaiting(order), rm.k.back('menu:main', 'Menu Utama'));
      return notifyOwners(ctx.telegram, rm.t.ownerOrderNotif(order, user, false), approveKb(order.id));
    }
    if (isPanel) {
      // Tanpa konfirmasi owner: buat panel di latar belakang (detached agar polling tidak terblokir)
      await rm.show(ctx, `${rm.title('loading', isVps(p) ? 'Membuat VPS' : 'Membuat Panel')}\n${e('loading')} Sedang menyiapkan ${isVps(p) ? 'server VPS' : 'server panel'} kamu, mohon tunggu sebentar${isVps(p) ? ' (±30–90 detik)' : ''}...`, null);
      (async () => {
        try {
          await provisionOrder(order, p);
          receipt.post(ctx.telegram, order);
          await rm.send(ctx.telegram, order.userId, rm.t.receipt(order, true), rm.NOKB);
          await sendItems(ctx.telegram, order);
          await notifyOwners(ctx.telegram, rm.t.ownerOrderNotif(order, user, true));
        } catch (err) {
          order.status = 'failed';
          require('./logger').log.order(order, 'failed');
          user.balance += order.total; // kembalikan saldo
          restoreDiscount(order);
          db.save();
          await rm.send(ctx.telegram, order.userId, `${e('error')} ${isVps(p) ? 'VPS' : 'Panel'} gagal dibuat, saldo <b>${rm.rupiah(order.total)}</b> dikembalikan. Hubungi owner.`, rm.k.back('menu:main', 'Menu Utama')).catch(() => {});
          await notifyOwners(ctx.telegram, `${e('warning')} Gagal membuat ${kindOf(p)} <code>${order.id}</code> (saldo user dikembalikan): ${rm.esc(err.message)}`);
        }
      })();
      return;
    }
    receipt.post(ctx.telegram, order);
    await rm.show(ctx, rm.t.receipt(order, true), rm.NOKB);
    await sendItems(ctx.telegram, order).catch((err) =>
      notifyOwners(ctx.telegram, `${e('warning')} Gagal mengirim produk <code>${order.id}</code> ke user <code>${order.userId}</code>: ${rm.esc(err.message)}`)
    );
    await notifyOwners(
      ctx.telegram,
      rm.t.ownerOrderNotif(order, user, true),
      kb([[btn('Chat Pembeli', { url: `tg://user?id=${user.id}`, style: 'primary', emoji: 'profile' })]])
    );
  });

  // ===== Bayar manual (transfer) / QRIS =====
  bot.action(/^pay:(manual|qris|pakasir):([^:]+):(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const method = ctx.match[1];
    const p = db.data.products[ctx.match[2]];
    const user = db.getUser(ctx.from);
    if (!p) return rm.toast(ctx, 'Produk tidak ditemukan', true);
    const qty = cat.typeOf(p) === 'stock' ? Number(ctx.match[3]) : 1;
    if (!cat.isReady(p, qty)) return rm.toast(ctx, 'Produk belum tersedia / stok tidak mencukupi', true);
    if (method === 'qris' && !settings.hasQris()) return rm.toast(ctx, 'QRIS belum diatur owner', true);
    if (method === 'pakasir' && !pakasir.enabled()) return rm.toast(ctx, 'Pembayaran otomatis belum aktif', true);
    let panelName = null;
    if (cat.typeOf(p) === 'panel') {
      panelName = pendingName(user, p);
      if (!panelName) return askPanelUsername(ctx, p);
      if (needsMode(user, p)) return askPanelMode(ctx, p);
    }
    let vpsHost = null;
    if (isVps(p)) {
      vpsHost = pendingHost(user, p);
      if (!vpsHost) return askVpsHostname(ctx, p);
    }
    const order = makeOrder(user, p, qty, calc(user, p, qty), method, 'pending');
    if (method === 'pakasir') {
      try {
        await applyPakasir(order); // sebelum username/diskon dikunci: bila gagal, pembeli tinggal coba lagi
      } catch (err) {
        console.error('[Pakasir] create:', err.message);
        return rm.toast(ctx, 'Gagal membuat pembayaran otomatis. Coba lagi / pakai metode lain.', true);
      }
    }
    if (panelName) attachPanel(order, user, p, panelName);
    if (vpsHost) attachVps(order, user, vpsHost);
    user.discount = null;
    db.data.orders[order.id] = order;
    db.save();
    if (method !== 'pakasir') state.set(user.id, 'order.proof', { orderId: order.id });
    await showPay(ctx, order);
  });

  // ===== Ganti metode pada order pending: QRIS <-> transfer =====
  bot.action(/^ord:(qris|manual):(\w+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const order = db.data.orders[ctx.match[2]];
    if (!order || order.userId !== ctx.from.id || order.status !== 'pending' || order.method === 'saldo' || order.method === 'pakasir') {
      return rm.toast(ctx, 'Order tidak bisa diubah', true);
    }
    if (ctx.match[1] === 'qris' && !settings.hasQris()) return rm.toast(ctx, 'QRIS belum diatur owner', true);
    order.method = ctx.match[1];
    db.save();
    state.set(order.userId, 'order.proof', { orderId: order.id });
    await showPay(ctx, order);
  });

  // ===== Ubah order pending (transfer/QRIS manual) menjadi pembayaran otomatis Pakasir =====
  bot.action(/^ord:auto:(\w+)$/, async (ctx) => {
    const order = db.data.orders[ctx.match[1]];
    if (!order || order.userId !== ctx.from.id || order.status !== 'pending' || !['manual', 'qris'].includes(order.method)) {
      return rm.toast(ctx, 'Order tidak bisa diubah', true);
    }
    if (!pakasir.enabled()) return rm.toast(ctx, 'Pembayaran otomatis belum aktif', true);
    await ctx.answerCbQuery('Membuat QRIS...').catch(() => {});
    try {
      await applyPakasir(order);
    } catch (err) {
      console.error('[Pakasir] create:', err.message);
      return rm.toast(ctx, 'Gagal membuat pembayaran otomatis. Coba lagi.', true);
    }
    state.clear(ctx.from.id); // tidak perlu bukti transfer lagi
    db.save();
    await showPay(ctx, order);
  });

  // ===== Cek pembayaran Pakasir sekarang (tombol "Cek Pembayaran") =====
  bot.action(/^ord:chk:(\w+)$/, async (ctx) => {
    const order = db.data.orders[ctx.match[1]];
    if (!order || order.userId !== ctx.from.id || order.method !== 'pakasir') return rm.toast(ctx, 'Order tidak ditemukan', true);
    if (order.status === 'paid') return rm.toast(ctx, 'Pembayaran sudah diterima', true);
    if (order.status !== 'pending' || order.gatewayPaid) return rm.toast(ctx, 'Pembayaran diterima, pesanan sedang diproses', true);
    if (busy.has(order.id)) return rm.toast(ctx, 'Sedang diproses, tunggu sebentar...', true);
    busy.add(order.id);
    try {
      const st = await checkPakasir(ctx.telegram, order);
      if (st === 'pending') return rm.toast(ctx, 'Belum ada pembayaran terdeteksi. Coba lagi setelah bayar.', true);
      await ctx.answerCbQuery(st === 'completed' ? 'Pembayaran diterima!' : 'Order ditutup').catch(() => {});
    } catch (err) {
      console.error('[Pakasir] cek:', err.message);
      return rm.toast(ctx, 'Gagal mengecek pembayaran. Coba lagi.', true);
    } finally {
      busy.delete(order.id);
    }
  });

  // ===== Batalkan order pending (oleh user) =====
  bot.action(/^ord:cancel:(\w+)$/, async (ctx) => {
    const order = db.data.orders[ctx.match[1]];
    if (!order || order.userId !== ctx.from.id || order.status !== 'pending' || order.method === 'saldo' || order.gatewayPaid || busy.has(order.id)) {
      return rm.toast(ctx, 'Order tidak bisa dibatalkan', true);
    }
    if (order.method === 'pakasir') {
      // pastikan belum dibayar sebelum membatalkan
      const st = await pakasir.status(order).catch(() => null);
      if (st?.status === 'completed') {
        busy.add(order.id);
        try {
          await ctx.answerCbQuery('Pembayaran sudah diterima!').catch(() => {});
          return await finalizeAuto(ctx.telegram, order);
        } finally {
          busy.delete(order.id);
        }
      }
      await pakasir.cancel(order).catch(() => {});
    }
    order.status = 'cancelled';
    require('./logger').log.order(order, 'cancelled');
    restoreDiscount(order);
    state.clear(ctx.from.id);
    db.save();
    await ctx.answerCbQuery('Order dibatalkan').catch(() => {});
    await rm.show(ctx, `${rm.title('close', 'Order Dibatalkan')}\n` + rm.bq(`${e('receipt')} ID Order  ➜  <code>${order.id}</code>`), rm.k.back('menu:main', 'Menu Utama'));
  });

  // ===== Saldo, Top Up, Riwayat, Profil =====
  bot.action('menu:wallet', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    await rm.show(ctx, rm.t.wallet(db.getUser(ctx.from)), rm.k.wallet());
  });

  bot.action('topup:start', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    state.set(ctx.from.id, 'topup.amount');
    const { minTopup, maxTopup } = settings.payment();
    await rm.show(
      ctx,
      `${rm.title('wallet', 'Top Up Saldo')}\n${e('edit')} Ketik <b>nominal top up</b> (angka saja):\n` +
        rm.bq(`${e('info')} Minimal  ➜  <b>${rm.rupiah(minTopup)}</b>\n${e('info')} Maksimal  ➜  <b>${rm.rupiah(maxTopup)}</b>\n\n${e('check')} Contoh: <code>50000</code>`),
      rm.k.backAndCancel()
    );
  });

  bot.action('menu:history', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const mine = Object.values(db.data.orders)
      .filter((o) => o.userId === ctx.from.id)
      .slice(-10)
      .reverse();
    await rm.show(ctx, rm.t.history(mine), rm.k.back());
  });

  bot.action('menu:profile', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const user = db.getUser(ctx.from);
    const count = Object.values(db.data.orders).filter((o) => o.userId === user.id && o.status === 'paid').length;
    await rm.show(ctx, rm.t.profile(user, count), rm.k.back());
  });

  // ===== Owner: setujui / tolak pembayaran manual =====
  // Batal dari konfirmasi -> kembalikan tombol Setujui/Tolak
  bot.action(/^ord:back:(\w+)$/, async (ctx) => {
    if (!state.isAdmin(ctx.from.id)) return rm.toast(ctx, 'Khusus admin', true);
    await ctx.answerCbQuery().catch(() => {});
    await ctx.editMessageReplyMarkup(approveKb(ctx.match[1])).catch(() => {});
  });

  bot.action(/^ord:(ok|go|no):(\w+)$/, async (ctx) => {
    if (!state.isAdmin(ctx.from.id)) return rm.toast(ctx, 'Khusus admin', true);
    const order = db.data.orders[ctx.match[2]];
    if (!order) return rm.toast(ctx, 'Order tidak ditemukan', true);
    if (order.status !== 'pending') return rm.toast(ctx, `Order sudah diproses (${order.status})`, true);
    const buyer = db.data.users[order.userId];
    const by = `oleh ${ctx.from.first_name || 'owner'}`;

    if (ctx.match[1] === 'no') {
      order.status = 'rejected';
      require('./logger').log.order(order, 'rejected');
      restoreDiscount(order);
      if (order.method === 'saldo' && buyer) buyer.balance += order.total; // kembalikan saldo yang sudah dipotong
      db.save();
      await rm.toast(ctx, 'Order ditolak');
      await markOwnerMessage(ctx, `❌ DITOLAK ${by}`);
      await ctx.telegram
        .sendMessage(
          order.userId,
          `${rm.title('error', 'Order Ditolak')}\n` +
            rm.bq(`${e('receipt')} ID Order  ➜  <code>${order.id}</code>` + (order.method === 'saldo' ? `\n${e('wallet')} Saldo  ➜  <b>${rm.rupiah(order.total)}</b> sudah dikembalikan` : '')) +
            `\n${e('info')} <i>Hubungi owner bila ada kesalahan.</i>`,
          { parse_mode: 'HTML' }
        )
        .catch(() => {});
      return;
    }

    // ----- Setujui -----
    // Transfer/QRIS: minta konfirmasi kedua supaya tidak salah acc (cek nominal di mutasi dulu).
    if (ctx.match[1] === 'ok' && order.method !== 'saldo') {
      await ctx.answerCbQuery().catch(() => {});
      return ctx
        .editMessageReplyMarkup(
          kb([
            [btn(`Ya, ${rm.rupiah(order.payAmount || order.total)} SUDAH MASUK`, { data: `ord:go:${order.id}`, style: 'success', emoji: 'success' })],
            [btn('Batal, cek lagi', { data: `ord:back:${order.id}`, style: 'danger', emoji: 'close' })],
          ])
        )
        .catch(() => {});
    }
    if (order.type === 'topup') {
      buyer.balance += order.total;
      order.status = 'paid';
      require('./logger').log.order(order, 'paid');
      order.paidAt = Date.now();
      db.save();
      receipt.post(ctx.telegram, order); // hanya diposting bila config.receipt.topup = true
      await rm.toast(ctx, 'Top up disetujui');
      await markOwnerMessage(ctx, `✅ DISETUJUI ${by}`);
      await ctx.telegram
        .sendMessage(
          order.userId,
          `${rm.title('success', 'Top Up Berhasil')}\n` +
            rm.bq(
              `${e('wallet')} Ditambahkan  ➜  <b>${rm.rupiah(order.total)}</b>\n` +
                `${e('star')} Saldo sekarang  ➜  <b>${rm.rupiah(buyer.balance)}</b>`
            ),
          { parse_mode: 'HTML', reply_markup: rm.k.back('menu:main', 'Menu Utama') }
        )
        .catch(() => {});
      return;
    }

    const p = db.data.products[order.productId];
    if (!p || !cat.isReady(p, order.qty)) {
      return rm.toast(
        ctx,
        'Produk belum siap (stok kosong / link / file belum diisi). Lengkapi dulu di Kelola Produk lalu tekan Setujui lagi.',
        true
      );
    }
    if (cat.isProvisioned(p)) {
      // Panel / VPS dibuat via API (butuh beberapa detik) -> jalan di latar belakang agar bot tetap responsif.
      order.status = 'provisioning'; // sinkron: klik Setujui kedua akan ditolak
      db.save();
      await rm.toast(ctx, `Membuat ${kindOf(p)}, mohon tunggu...`);
      (async () => {
        try {
          await provisionOrder(order, p);
        } catch (err) {
          order.status = 'pending'; // owner bisa menekan Setujui lagi setelah masalahnya diperbaiki
          db.save();
          return notifyOwners(
            ctx.telegram,
            `${e('warning')} Gagal membuat ${kindOf(p)} untuk <code>${order.id}</code>: ${rm.esc(err.message)}\n` +
              (isVps(p)
                ? `Periksa <code>config.js</code> (vpsStore.apiToken) / menu VPS DigitalOcean di Pengaturan Bot, lalu tekan <b>Setujui</b> lagi pada pesan order.`
                : `Periksa <code>config.js</code> (panelStore) / jalankan /cekpanel, lalu tekan <b>Setujui</b> lagi pada pesan order.`)
          );
        }
        await markOwnerMessage(ctx, `✅ DISETUJUI ${by} — ${kindOf(p)} dibuat & terkirim otomatis`);
        try {
          await sendDelivery(ctx.telegram, order);
        } catch (err) {
          await notifyOwners(
            ctx.telegram,
            `${e('warning')} ${isVps(p) ? 'VPS' : 'Panel'} <code>${order.id}</code> sudah dibuat tapi gagal dikirim ke user <code>${order.userId}</code>: ${rm.esc(err.message)}\n` +
              rm.bqx(order.items.map((x) => `<code>${rm.esc(require('./tgAccounts').text(x))}</code>`).join('\n'))
          );
        }
      })();
      return;
    }
    fulfill(order, p);
    db.save();
    await rm.toast(ctx, 'Order disetujui & produk dikirim');
    await markOwnerMessage(ctx, `✅ DISETUJUI ${by} — produk terkirim otomatis`);
    try {
      await sendDelivery(ctx.telegram, order);
    } catch (err) {
      await notifyOwners(
        ctx.telegram,
        `${e('warning')} Gagal mengirim produk ke user <code>${order.userId}</code> untuk <code>${order.id}</code>: ${rm.esc(err.message)}\n` +
          (order.items.length ? rm.bqx(order.items.map((x) => `<code>${rm.esc(require('./tgAccounts').text(x))}</code>`).join('\n')) : `File: ${rm.esc(order.fileName || '-')}`)
      );
    }
  });
}

// ---------- Dipanggil index.js ----------
/** Teks saat state 'topup.amount' */
async function onTopupAmount(ctx) {
  const amount = state.parseAmount(ctx.message.text);
  const { minTopup, maxTopup } = settings.payment();
  if (!(amount >= minTopup && amount <= maxTopup)) {
    return rm.reply(
      ctx,
      `${e('error')} Nominal harus antara ${rm.rupiah(minTopup)} - ${rm.rupiah(maxTopup)}. Coba lagi:`,
      rm.k.backAndCancel()
    );
  }
  const user = db.getUser(ctx.from);
  const order = {
    id: db.nextOrderId(),
    type: 'topup',
    userId: user.id,
    productName: 'Top Up Saldo',
    qty: 1,
    subtotal: amount,
    discount: 0,
    total: amount,
    method: 'manual',
    status: 'pending',
    createdAt: Date.now(),
    items: [],
  };
  assignPayCode(order);
  db.data.orders[order.id] = order;
  db.save();
  state.set(user.id, 'order.proof', { orderId: order.id });
  await showPay(ctx, order);
}

/** Teks saat state 'order.panelUser': validasi username panel, cek ketersediaan, lalu lanjut ke checkout. */
async function onPanelUsername(ctx, st) {
  const p = db.data.products[st.data?.productId];
  if (!p || cat.typeOf(p) !== 'panel' || !cat.isReady(p)) {
    state.clear(ctx.from.id);
    return rm.reply(ctx, `${e('warning')} Produk panel tidak tersedia.`, rm.k.back('menu:products', 'Menu Produk'));
  }
  const cancel = kb([[btn('Batal', { data: `pu:x:${p.id}`, style: 'danger', emoji: 'close' })]]);
  const name = String(ctx.message.text || '').trim().toLowerCase();
  if (!panel.validUsername(name)) {
    return rm.reply(
      ctx,
      `${e('error')} Username tidak valid. Pakai <b>3–20 karakter</b>: huruf kecil, angka, titik, strip, atau underscore (diawali &amp; diakhiri huruf/angka). Kata <code>admin</code>/<code>root</code> dll tidak boleh. Coba lagi:`,
      cancel
    );
  }
  const taken = nameReserved(p.profile, name) || (await panel.usernameTaken(p.profile, name)) === true;
  if (taken) {
    return rm.reply(ctx, `${e('error')} Username <code>${rm.esc(name)}</code> sudah dipakai. Coba username lain:`, cancel);
  }
  const user = db.getUser(ctx.from);
  const keepMode = user.pendingPanel?.productId === p.id ? user.pendingPanel.mode : undefined; // ganti username tidak mengulang pilih mode
  user.pendingPanel = { productId: p.id, username: name, at: Date.now(), ...(keepMode ? { mode: keepMode } : {}) };
  db.save();
  state.clear(ctx.from.id);
  if (needsMode(user, p)) return askPanelMode(ctx, p); // pilih mode (Node.js / Python / ...) dulu, baru checkout
  return rm.show(ctx, rm.t.checkout(p, 1, calc(user, p, 1), user), rm.k.checkout(p, 1));
}

/** Teks saat state 'order.vpsHost': validasi hostname VPS lalu lanjut ke checkout. */
async function onVpsHostname(ctx, st) {
  const p = db.data.products[st.data?.productId];
  if (!p || !isVps(p) || !cat.isReady(p)) {
    state.clear(ctx.from.id);
    return rm.reply(ctx, `${e('warning')} Produk VPS tidak tersedia.`, rm.k.back('menu:products', 'Menu Produk'));
  }
  const name = String(ctx.message.text || '').trim().toLowerCase();
  if (!vps.validHostname(name)) {
    return rm.reply(
      ctx,
      `${e('error')} Hostname tidak valid. Pakai <b>3–32 karakter</b>: huruf kecil, angka, atau strip (-), diawali &amp; diakhiri huruf/angka. Contoh: <code>wins-server01</code>. Coba lagi:`,
      kb([[btn('Batal', { data: `vh:x:${p.id}`, style: 'danger', emoji: 'close' })]])
    );
  }
  const user = db.getUser(ctx.from);
  user.pendingVps = { productId: p.id, hostname: name, at: Date.now() };
  db.save();
  state.clear(ctx.from.id);
  return rm.show(ctx, rm.t.checkout(p, 1, calc(user, p, 1), user), rm.k.checkout(p, 1));
}

/** Foto bukti transfer saat state 'order.proof' */
async function onProofPhoto(ctx) {
  const st = state.get(ctx.from.id);
  const order = db.data.orders[st?.data?.orderId];
  if (!order || order.status !== 'pending') {
    state.clear(ctx.from.id);
    return rm.reply(ctx, `${e('warning')} Tidak ada order yang menunggu bukti pembayaran.`, rm.k.back('menu:main', 'Menu Utama'));
  }
  const user = db.getUser(ctx.from);
  const photo = ctx.message.photo[ctx.message.photo.length - 1];
  order.proofFileId = photo.file_id;
  db.save();
  state.clear(ctx.from.id);

  await notifyOwners(
    ctx.telegram,
    rm.t.ownerOrderNotif(order, user, false),
    approveKb(order.id),
    photo.file_id
  );
  await rm.reply(
    ctx,
    `${rm.title('success', 'Bukti Terkirim')}\n` + rm.bq(`${e('receipt')} ID Order  ➜  <code>${order.id}</code>`) + `\n${e('loading')} <i>Menunggu konfirmasi Owner — produk/saldo masuk otomatis setelah disetujui.</i>`,
    rm.k.back('menu:main', 'Menu Utama')
  );
}

module.exports = { register, onTopupAmount, onPanelUsername, onVpsHostname, onProofPhoto, notifyOwners };
