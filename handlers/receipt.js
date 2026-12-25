/**
 * handlers/receipt.js — Struk belanja bergambar (kartu ala profil) yang diposting otomatis ke channel.
 *
 * Dipanggil dari orderHandler setiap order LUNAS:  receipt.post(telegram, order)
 *  - Tidak pernah melempar error & tidak menunda pengiriman produk ke pembeli (fire-and-forget).
 *  - Satu order hanya diposting sekali (order.receiptPosted).
 *  - Bila library gambar (@napi-rs/canvas) belum terpasang / gagal, channel tetap dapat struk versi teks.
 *
 * Pengaturan: config.receipt (nilai awal) atau Control Admin → Pengaturan Bot → Channel Struk.
 * Font Poppins dibundel di assets/fonts agar tampilan sama di server mana pun (tanpa font sistem).
 */
const path = require('path');
const axios = require('axios');
const db = require('../database/db');
const settings = require('./settings');
const rm = require('./richMessage');
const cat = require('./catalog');
const { e } = require('../emoji');

// ============================================================
// Library gambar (dimuat sekali, aman bila belum terpasang)
// ============================================================
let cv = null;
let cvError = null;
function canvasLib() {
  if (cv || cvError) return cv;
  try {
    cv = require('@napi-rs/canvas');
    const dir = path.join(__dirname, '..', 'assets', 'fonts');
    cv.GlobalFonts.registerFromPath(path.join(dir, 'Poppins-Regular.ttf'), 'PopR');
    cv.GlobalFonts.registerFromPath(path.join(dir, 'Poppins-Medium.ttf'), 'PopM');
    cv.GlobalFonts.registerFromPath(path.join(dir, 'Poppins-Bold.ttf'), 'PopB');
  } catch (err) {
    cvError = err;
    cv = null;
    console.error('[Struk] library gambar tidak tersedia, struk dikirim sebagai teks:', err.message);
  }
  return cv;
}

// ============================================================
// Helper teks
// ============================================================
/** Buang karakter yang tidak ada di font (emoji, aksara lain) agar tidak tampil kotak kosong. */
const safe = (s) =>
  String(s ?? '')
    .replace(/[^\u0020-\u007E\u00A0-\u024F\u2013\u2014\u2018-\u201D\u2022\u2026]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function maskWord(w) {
  if (w.length <= 1) return w;
  if (w.length <= 3) return w[0] + '*'.repeat(w.length - 1);
  return w.slice(0, 2) + '*'.repeat(Math.min(w.length - 2, 6));
}
const maskName = (n) => n.split(' ').map(maskWord).join(' ');
function maskUser(u) {
  if (!u) return '';
  if (u.length <= 4) return u[0] + '***';
  return u.slice(0, 2) + '*'.repeat(Math.min(u.length - 3, 6)) + u.slice(-1);
}

const METHOD = { saldo: 'SALDO', manual: 'TRANSFER', qris: 'QRIS', pakasir: 'QRIS OTOMATIS' };

function wibParts(ts) {
  const p = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(ts));
  const g = (t) => p.find((x) => x.type === t)?.value || '';
  return { date: `${g('day')} ${g('month')} ${g('year')}`, time: `${g('hour')}:${g('minute')} WIB` };
}

// ============================================================
// Helper gambar
// ============================================================
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Kecilkan font sampai muat; bila masih panjang, potong dengan "…". Mengembalikan teks akhir. */
function fit(ctx, text, family, maxW, size, min = 20) {
  let s = size;
  ctx.font = `${s}px ${family}`;
  while (ctx.measureText(text).width > maxW && s > min) {
    s -= 2;
    ctx.font = `${s}px ${family}`;
  }
  let t = text;
  while (ctx.measureText(t).width > maxW && t.length > 1) t = t.slice(0, -1);
  return t === text ? t : t.replace(/\s+$/, '') + '…';
}

function hash(str) {
  let h = 2166136261;
  for (const c of String(str)) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

function bolt(ctx, cx, cy, size, fill) {
  const pts = [[0.58, 0], [0.18, 0.56], [0.46, 0.56], [0.38, 1], [0.82, 0.4], [0.54, 0.4]];
  ctx.beginPath();
  pts.forEach(([px, py], i) => {
    const x = cx + (px - 0.5) * size;
    const y = cy + (py - 0.5) * size;
    if (i) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  });
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function check(ctx, cx, cy, size, color, width) {
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.5, cy + size * 0.02);
  ctx.lineTo(cx - size * 0.12, cy + size * 0.38);
  ctx.lineTo(cx + size * 0.52, cy - size * 0.34);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

function spaced(ctx, px) {
  try { ctx.letterSpacing = `${px}px`; } catch (_) { /* versi lama: abaikan */ }
}

// ============================================================
// Render kartu
// ============================================================
/**
 * @param {object} o
 *  storeName, buyerName, buyerUser, avatar (Buffer|null), totalOrders, footer,
 *  order: { id, productName, categoryName, qty, method, discount, discountPercent, total, createdAt }
 * @returns {Promise<Buffer>} JPEG
 */
async function renderCard(o) {
  const lib = canvasLib();
  if (!lib) throw new Error('library gambar tidak tersedia');
  const { createCanvas, loadImage } = lib;

  const od = o.order;
  const rows = [
    ['ID ORDER', od.id],
    ['PRODUK', safe(od.productName) || '-'],
    ['KATEGORI', safe(od.categoryName) || '-'],
    ['JUMLAH', `${od.qty} item`],
    ['METODE', METHOD[od.method] || 'TRANSFER'],
  ];
  if (od.discount > 0) rows.push(['DISKON', `-${rm.rupiah(od.discount)}${od.discountPercent ? ` (${od.discountPercent}%)` : ''}`, 'green']);

  // ---------- Tata letak vertikal ----------
  const W = 1080;
  const M = 48; // margin kartu
  const IN = 84; // margin isi
  const ROW_H = 84;
  const yProfile = 242;
  const yStatus = yProfile + 270 + 36;
  const yDiv1 = yStatus + 76 + 50;
  const yRows = yDiv1 + 36;
  const yDiv2 = yRows + rows.length * ROW_H + 10;
  const yTotal = yDiv2 + 40;
  const yBar = yTotal + 180 + 56;
  const yFoot = yBar + 100 + 66;
  const cardBottom = yFoot + 78;
  const H = cardBottom + M;

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // ---------- Latar ----------
  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, '#0a2a6e');
  bg.addColorStop(0.5, '#061a45');
  bg.addColorStop(1, '#030c26');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = (x, y, r, c) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, c);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  };
  glow(140, 120, 520, 'rgba(41,160,255,0.38)');
  glow(W - 100, H - 160, 560, 'rgba(30,110,255,0.30)');
  ctx.strokeStyle = 'rgba(120,190,255,0.06)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 54) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 54) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  const rnd = rng(hash(od.id));
  for (let i = 0; i < 70; i++) {
    ctx.fillStyle = `rgba(150,215,255,${0.1 + rnd() * 0.35})`;
    ctx.beginPath();
    ctx.arc(rnd() * W, rnd() * H, 1 + rnd() * 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // ---------- Kartu (layer terpisah agar bisa dilubangi di sisi tiket) ----------
  const layer = createCanvas(W, H);
  const lc = layer.getContext('2d');
  rr(lc, M, M, W - M * 2, H - M * 2, 44);
  const cardFill = lc.createLinearGradient(0, M, 0, H - M);
  cardFill.addColorStop(0, 'rgba(14,44,110,0.93)');
  cardFill.addColorStop(1, 'rgba(7,24,66,0.95)');
  lc.fillStyle = cardFill;
  lc.fill();
  lc.lineWidth = 3;
  lc.strokeStyle = 'rgba(90,190,255,0.85)';
  lc.stroke();
  const notchR = 26;
  lc.globalCompositeOperation = 'destination-out';
  for (const y of [yDiv1, yDiv2]) {
    for (const x of [M, W - M]) {
      lc.beginPath();
      lc.arc(x, y, notchR, 0, Math.PI * 2);
      lc.fill();
    }
  }
  lc.globalCompositeOperation = 'source-over';
  lc.strokeStyle = 'rgba(90,190,255,0.85)';
  lc.lineWidth = 3;
  for (const y of [yDiv1, yDiv2]) {
    lc.beginPath();
    lc.arc(M, y, notchR, -Math.PI / 2, Math.PI / 2);
    lc.stroke();
    lc.beginPath();
    lc.arc(W - M, y, notchR, Math.PI / 2, Math.PI * 1.5);
    lc.stroke();
  }
  ctx.save();
  ctx.shadowColor = 'rgba(60,170,255,0.65)';
  ctx.shadowBlur = 46;
  ctx.drawImage(layer, 0, 0);
  ctx.restore();

  // ---------- Header ----------
  const hy = 132;
  const logo = ctx.createLinearGradient(IN, hy - 40, IN + 80, hy + 40);
  logo.addColorStop(0, '#2f7bff');
  logo.addColorStop(1, '#27c6ff');
  ctx.beginPath();
  ctx.arc(IN + 40, hy, 40, 0, Math.PI * 2);
  ctx.fillStyle = logo;
  ctx.shadowColor = 'rgba(60,180,255,0.8)';
  ctx.shadowBlur = 22;
  ctx.fill();
  ctx.shadowBlur = 0;
  bolt(ctx, IN + 40, hy, 40, '#ffffff');

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  spaced(ctx, 0);
  const store = fit(ctx, safe(o.storeName).toUpperCase() || 'STORE', 'PopB', 500, 40, 26);
  ctx.fillText(store, IN + 100, hy + 2);
  ctx.fillStyle = '#4fc3ff';
  ctx.font = '22px PopM';
  spaced(ctx, 4);
  ctx.fillText(od.type === 'topup' ? 'STRUK TOP UP' : 'STRUK PEMBELIAN', IN + 100, hy + 34);
  spaced(ctx, 0);

  const t = wibParts(od.createdAt);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = '28px PopB';
  ctx.fillText(t.date, W - IN, hy + 2);
  ctx.fillStyle = '#8fb6f2';
  ctx.font = '23px PopM';
  ctx.fillText(t.time, W - IN, hy + 34);

  // ---------- Kartu profil ----------
  const px = IN;
  const pw = W - IN * 2;
  rr(ctx, px, yProfile, pw, 270, 34);
  const pf = ctx.createLinearGradient(px, yProfile, px + pw, yProfile + 270);
  pf.addColorStop(0, 'rgba(60,150,255,0.20)');
  pf.addColorStop(1, 'rgba(20,70,170,0.14)');
  ctx.fillStyle = pf;
  ctx.fill();
  ctx.strokeStyle = 'rgba(100,200,255,0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();

  const ac = { x: px + 150, y: yProfile + 135, r: 100 };
  // cincin glow
  const ring = ctx.createLinearGradient(ac.x - ac.r, ac.y - ac.r, ac.x + ac.r, ac.y + ac.r);
  ring.addColorStop(0, '#27c6ff');
  ring.addColorStop(1, '#2f6bff');
  ctx.beginPath();
  ctx.arc(ac.x, ac.y, ac.r + 12, 0, Math.PI * 2);
  ctx.strokeStyle = ring;
  ctx.lineWidth = 8;
  ctx.shadowColor = 'rgba(60,190,255,0.9)';
  ctx.shadowBlur = 26;
  ctx.stroke();
  ctx.shadowBlur = 0;

  let drewAvatar = false;
  if (o.avatar) {
    try {
      const img = await loadImage(o.avatar);
      ctx.save();
      ctx.beginPath();
      ctx.arc(ac.x, ac.y, ac.r, 0, Math.PI * 2);
      ctx.clip();
      const sc = Math.max((ac.r * 2) / img.width, (ac.r * 2) / img.height);
      const dw = img.width * sc;
      const dh = img.height * sc;
      ctx.drawImage(img, ac.x - dw / 2, ac.y - dh / 2, dw, dh);
      ctx.restore();
      drewAvatar = true;
    } catch (_) { /* pakai inisial */ }
  }
  if (!drewAvatar) {
    const fb = ctx.createLinearGradient(ac.x - ac.r, ac.y - ac.r, ac.x + ac.r, ac.y + ac.r);
    fb.addColorStop(0, '#2f7bff');
    fb.addColorStop(1, '#1ab3ff');
    ctx.beginPath();
    ctx.arc(ac.x, ac.y, ac.r, 0, Math.PI * 2);
    ctx.fillStyle = fb;
    ctx.fill();
    const initial = (safe(o.buyerName)[0] || 'P').toUpperCase();
    ctx.fillStyle = '#ffffff';
    ctx.font = '104px PopB';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initial, ac.x, ac.y + 8);
    ctx.textBaseline = 'alphabetic';
  }
  // lencana centang
  const bx = ac.x + ac.r * 0.72;
  const by = ac.y + ac.r * 0.72;
  ctx.beginPath();
  ctx.arc(bx, by, 32, 0, Math.PI * 2);
  ctx.fillStyle = '#12c37a';
  ctx.strokeStyle = '#082455';
  ctx.lineWidth = 7;
  ctx.fill();
  ctx.stroke();
  check(ctx, bx, by, 26, '#ffffff', 6);

  // teks profil
  const tx = px + 300;
  const tw = pw - 300 - 36;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#4fc3ff';
  ctx.font = '22px PopM';
  spaced(ctx, 4);
  ctx.fillText('PEMBELI', tx, yProfile + 78);
  spaced(ctx, 0);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(fit(ctx, safe(o.buyerName) || 'Pelanggan', 'PopB', tw, 52, 30), tx, yProfile + 140);
  if (o.buyerUser) {
    ctx.fillStyle = '#8fd4ff';
    ctx.fillText(fit(ctx, '@' + o.buyerUser, 'PopM', tw, 30, 20), tx, yProfile + 184);
  }
  // pill total order
  const pillText = `TOTAL ORDER  ${o.totalOrders}`;
  ctx.font = '22px PopB';
  spaced(ctx, 2);
  const pwid = ctx.measureText(pillText).width + 48;
  rr(ctx, tx, yProfile + 206, pwid, 44, 22);
  ctx.fillStyle = 'rgba(39,198,255,0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(79,195,255,0.7)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#bfe8ff';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillText, tx + 24, yProfile + 229);
  ctx.textBaseline = 'alphabetic';
  spaced(ctx, 0);

  // ---------- Status ----------
  rr(ctx, IN, yStatus, W - IN * 2, 76, 38);
  const st = ctx.createLinearGradient(IN, 0, W - IN, 0);
  st.addColorStop(0, '#0fb872');
  st.addColorStop(1, '#17d68c');
  ctx.fillStyle = st;
  ctx.shadowColor = 'rgba(23,214,140,0.55)';
  ctx.shadowBlur = 24;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#ffffff';
  ctx.font = '30px PopB';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  spaced(ctx, 4);
  const label = 'PEMBAYARAN BERHASIL';
  ctx.fillText(label, W / 2 + 26, yStatus + 40);
  const lw = ctx.measureText(label).width;
  spaced(ctx, 0);
  check(ctx, W / 2 - lw / 2 - 22, yStatus + 39, 28, '#ffffff', 6);
  ctx.textBaseline = 'alphabetic';

  // ---------- Garis putus (sisi tiket) ----------
  const dashed = (y) => {
    ctx.setLineDash([14, 12]);
    ctx.strokeStyle = 'rgba(140,200,255,0.45)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(M + notchR + 14, y);
    ctx.lineTo(W - M - notchR - 14, y);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  dashed(yDiv1);
  dashed(yDiv2);

  // ---------- Baris detail ----------
  rows.forEach(([k, v, tone], i) => {
    const cy = yRows + i * ROW_H + ROW_H / 2;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#7fa6e6';
    ctx.font = '22px PopM';
    spaced(ctx, 3);
    ctx.fillText(k, IN, cy);
    spaced(ctx, 0);
    ctx.textAlign = 'right';
    ctx.fillStyle = tone === 'green' ? '#27e0a0' : '#ffffff';
    ctx.fillText(fit(ctx, v, 'PopB', 740, 32, 22), W - IN, cy);
    if (i < rows.length - 1) {
      ctx.strokeStyle = 'rgba(140,190,255,0.10)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(IN, yRows + (i + 1) * ROW_H);
      ctx.lineTo(W - IN, yRows + (i + 1) * ROW_H);
      ctx.stroke();
    }
  });
  ctx.textBaseline = 'alphabetic';

  // ---------- Total ----------
  rr(ctx, IN, yTotal, W - IN * 2, 180, 36);
  const tg = ctx.createLinearGradient(IN, yTotal, W - IN, yTotal + 180);
  tg.addColorStop(0, '#2563ff');
  tg.addColorStop(1, '#22c3ff');
  ctx.fillStyle = tg;
  ctx.shadowColor = 'rgba(40,160,255,0.6)';
  ctx.shadowBlur = 30;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.font = '24px PopM';
  spaced(ctx, 3);
  ctx.fillText('TOTAL BAYAR', IN + 40, yTotal + 90);
  spaced(ctx, 0);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0,30,110,0.45)';
  ctx.shadowBlur = 10;
  ctx.fillText(fit(ctx, rm.rupiah(od.total), 'PopB', 540, 78, 40), W - IN - 40, yTotal + 92);
  ctx.shadowBlur = 0;
  ctx.textBaseline = 'alphabetic';

  // ---------- Barcode dekoratif (dari ID order) ----------
  const br = rng(hash(od.id + 'bar'));
  let bxp = IN + 40;
  const bEnd = W - IN - 40;
  ctx.fillStyle = 'rgba(190,225,255,0.9)';
  while (bxp < bEnd) {
    const bw = 2 + Math.floor(br() * 6);
    if (bxp + bw > bEnd) break;
    ctx.fillRect(bxp, yBar, bw, 100);
    bxp += bw + 2 + Math.floor(br() * 5);
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = '#7fa6e6';
  ctx.font = '21px PopM';
  spaced(ctx, 5);
  ctx.fillText(od.id, W / 2, yBar + 100 + 36);
  spaced(ctx, 0);

  // ---------- Footer ----------
  ctx.fillStyle = '#d6e8ff';
  ctx.font = '25px PopM';
  ctx.fillText(fit(ctx, safe(o.footer) || 'Terima kasih sudah berbelanja', 'PopM', W - IN * 2, 25, 18), W / 2, yFoot + 22);
  ctx.fillStyle = '#6f93d0';
  ctx.font = '20px PopR';
  ctx.fillText('Simpan struk ini sebagai bukti transaksi', W / 2, yFoot + 56);

  return canvas.toBuffer('image/jpeg', 92);
}

// ============================================================
// Data pendukung
// ============================================================
let botUsername = null;
async function getBotUsername(telegram) {
  if (!botUsername) botUsername = (await telegram.getMe()).username;
  return botUsername;
}

/** Foto profil Telegram pembeli (Buffer) atau null (tidak ada / disembunyikan / gagal). */
async function fetchAvatar(telegram, userId) {
  try {
    const res = await telegram.getUserProfilePhotos(userId, 0, 1);
    const sizes = res.photos?.[0];
    if (!sizes?.length) return null;
    const pick = sizes.find((s) => s.width >= 300) || sizes[sizes.length - 1];
    const link = await telegram.getFileLink(pick.file_id);
    const r = await axios.get(String(link), { responseType: 'arraybuffer', timeout: 10000 });
    return Buffer.from(r.data);
  } catch (_) {
    return null;
  }
}

function cardData(order, buyer, cfg) {
  const category = cat.getCategory(order.category);
  const rawName = safe([buyer?.name].filter(Boolean).join(' ')) || 'Pelanggan';
  const rawUser = safe(buyer?.username || '').replace(/\s/g, '');
  const paidCount = Object.values(db.data.orders).filter((x) => x.userId === order.userId && x.status === 'paid' && x.type === 'product').length;
  return {
    storeName: settings.storeName(),
    buyerName: cfg.maskBuyer ? maskName(rawName) : rawName,
    buyerUser: cfg.maskBuyer ? maskUser(rawUser) : rawUser,
    totalOrders: Math.max(1, paidCount),
    footer: cfg.footer,
    order: {
      id: order.id,
      type: order.type,
      productName: order.productName,
      categoryName: order.type === 'topup' ? 'Saldo' : category ? category.name : '-',
      qty: order.qty || 1,
      method: order.method,
      discount: order.discount || 0,
      discountPercent: order.discountPercent || 0,
      total: order.total,
      createdAt: order.paidAt || order.createdAt || Date.now(),
    },
  };
}

/** Teks struk channel: kutipan (blockquote) biasa + emoji dari emoji.js. */
function captionOf(order, data) {
  return rm.t.channelReceipt(order, { buyerName: data.buyerName, buyerUser: data.buyerUser, categoryName: data.order.categoryName, footer: data.footer });
}

// ============================================================
// Posting
// ============================================================
const warnedAt = { t: 0 };
async function warnOwners(telegram, text) {
  if (Date.now() - warnedAt.t < 30 * 60 * 1000) return; // maks 1x / 30 menit
  warnedAt.t = Date.now();
  const config = require('../config');
  for (const id of config.ownerIds) telegram.sendMessage(id, text, { parse_mode: 'HTML' }).catch(() => {});
}

/**
 * Kirim struk satu order ke channel. Tidak pernah melempar error.
 * @param {object} opt { force: true } = abaikan ON/OFF & tanda "sudah diposting" (untuk tes admin), mengembalikan { ok, error }
 */
async function post(telegram, order, opt = {}) {
  const force = !!opt.force;
  try {
    const cfg = settings.receipt();
    if (!force) {
      if (!cfg.enabled || !cfg.channel) return { ok: false, error: 'nonaktif' };
      if (order.type === 'topup' && !cfg.topup) return { ok: false, error: 'topup dimatikan' };
      if (order.status !== 'paid' || order.receiptPosted) return { ok: false, error: 'bukan order baru lunas' };
      order.receiptPosted = true; // sinkron: cegah posting ganda
      db.save();
    }
    const target = opt.channel || cfg.channel;
    if (!target) return { ok: false, error: 'channel belum diatur' };

    const buyer = db.data.users[order.userId];
    const data = cardData(order, buyer, cfg);
    const caption = captionOf(order, data);
    const username = await getBotUsername(telegram).catch(() => null);
    const markup = username
      ? rm.kb([[rm.btn('Order Sekarang', { url: `https://t.me/${username}`, style: 'primary', emoji: 'cart' })]])
      : undefined;
    let image = null;
    if (cfg.cardImage && canvasLib()) {
      const avatar = cfg.showAvatar ? await fetchAvatar(telegram, order.userId) : null;
      try {
        image = await renderCard({ ...data, avatar });
      } catch (err) {
        console.error('[Struk] gagal membuat gambar:', err.message);
      }
    }

    // Log channel = TEKS biasa (HTML + emoji premium), bukan rich message. Foto kartu hanya bila cardImage ON.
    const sendOnce = (withMarkup) => rm.sendPost(telegram, target, caption, withMarkup ? markup : null, { image, rich: false });
    try {
      await sendOnce(true);
    } catch (err) {
      // tombol (style / emoji custom) ditolak -> coba lagi tanpa tombol
      if (/button|markup|emoji/i.test(err.description || err.message || '')) await sendOnce(false);
      else throw err;
    }
    return { ok: true, image: !!image };
  } catch (err) {
    if (!force) {
      try { order.receiptPosted = false; db.save(); } catch (_) { /* abaikan */ }
    }
    const reason = err.description || err.message;
    console.error(`[Struk] gagal posting ${order?.id}:`, reason);
    if (!force) {
      warnOwners(
        telegram,
        `${e('warning')} <b>Struk channel gagal diposting</b>\n` +
          rm.bq(`Order: <code>${rm.esc(order?.id || '-')}</code>\nAlasan: ${rm.esc(reason)}`) +
          `\nPastikan <b>bot sudah admin</b> di channel struk & punya izin kirim pesan. Cek di Control Admin → Pengaturan Bot → Channel Struk.`
      );
    }
    return { ok: false, error: reason };
  }
}

/** Order contoh untuk tombol "Kirim Struk Tes" di Control Admin. */
function sampleOrder(userId) {
  const first = require('./catalog').list()[0];
  return {
    id: 'ORD00000',
    type: 'product',
    userId,
    productName: 'Contoh Produk Premium',
    category: first?.id || 'lainnya',
    qty: 1,
    subtotal: 25000,
    discount: 0,
    total: 25000,
    method: 'saldo',
    status: 'paid',
    createdAt: Date.now(),
    paidAt: Date.now(),
  };
}

module.exports = { post, renderCard, sampleOrder, canvasLib };
