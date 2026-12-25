/**
 * ============================================================
 *  handlers/richMessage.js — MODUL TAMPILAN "RICH MESSAGE"
 * ============================================================
 *  Fitur:
 *   - parse_mode HTML, <blockquote> & <blockquote expandable>
 *   - Pemisah visual (divider)
 *   - Colored Inline Buttons (style: primary | success | danger)
 *   - Custom Emoji Premium via emoji.js (fallback otomatis)
 *   - Template balasan siap pakai untuk tiap interaksi
 *
 *  CARA PEMANGGILAN
 *  ----------------
 *   const rm = require('./richMessage');
 *
 *   // 1) Helper dasar
 *   rm.esc('<teks>')                      // escape HTML (WAJIB untuk input user)
 *   rm.bq('isi')                          // <blockquote>isi</blockquote>
 *   rm.bqx('isi panjang')                 // <blockquote expandable>...
 *   rm.rupiah(25000)                      // 'Rp25.000'
 *
 *   // 2) Tombol
 *   rm.btn('Menu Produk', { data: 'menu:products', style: 'primary', emoji: 'cart' })
 *   rm.btn('Owner Bot',   { url: 'https://t.me/xxx', emoji: 'owner' })
 *   rm.kb([[btn1, btn2], [btn3]])         // -> reply_markup
 *
 *   // 3) Kirim / edit pesan
 *   await rm.reply(ctx, text, keyboard)   // pesan baru
 *   await rm.show(ctx, text, keyboard)    // edit bila dari tombol, kalau tidak reply baru
 *
 *   // 4) Template
 *   await rm.show(ctx, rm.t.welcome(user), rm.k.mainMenu(isOwner))
 */
const fs = require('fs');
const path = require('path');
const { e, plain, iconId } = require('../emoji');
const config = require('../config');
const db = require('../database/db');
const cat = require('./catalog');
const panel = require('./panelProvisioner');
const vpsDo = require('./digitalocean');
const pakasir = require('./pakasir');
const settings = require('./settings');

// ============================================================
// 1. HELPER DASAR
// ============================================================
const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const rupiah = (n) => 'Rp' + Number(n || 0).toLocaleString('id-ID');

const bq = (text) => `<blockquote>${text}</blockquote>`;
const bqx = (text) => `<blockquote expandable>${text}</blockquote>`;

const LINE = '━━━━━━━━━━━━━━━━━━';
const divider = () => `<b>${LINE}</b>`;

/** Header seragam semua halaman:  ✦ BRAND — NAMA HALAMAN ✦  (parameter emojiKey dipertahankan agar kompatibel). */
const title = (_emojiKey, text) =>
  `✦ <b><i>${esc(String(settings.storeName()).toUpperCase())}</i></b> — <b>${esc(String(text).toUpperCase())}</b> ✦\n`;

/** Footer kecil seragam di bawah isi halaman. */
const footer = (text = 'Pilih tombol di bawah untuk melanjutkan') => `\n• <i>${esc(text)}</i>`;

// ---------- Statistik bot (untuk halaman utama) ----------
const startedAt = Date.now();

function uptimeText() {
  const total = Math.floor((Date.now() - startedAt) / 1000);
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  return [d ? `${d}d` : '', d || h ? `${h}h` : '', `${m}m`].filter(Boolean).join(' ');
}

function nowWIB() {
  const parts = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date());
  const g = (t) => parts.find((p) => p.type === t)?.value || '';
  return `${g('day')} ${g('month')}, ${g('hour')}:${g('minute')} WIB`;
}

function botStats() {
  const paid = Object.values(db.data.orders).filter((o) => o.status === 'paid' && o.type === 'product');
  return {
    users: Object.keys(db.data.users).length,
    revenue: paid.reduce((a, o) => a + o.total, 0),
    products: Object.keys(db.data.products).length,
  };
}

/** Tampilan tombol per profil panel: legal = perisai hijau, ilegal = api merah (memakai emoji yang tersedia di emoji.js). */
const PROFILE_LOOK = { legal: { emoji: 'admin', style: 'success' }, ilegal: { emoji: 'fire', style: 'danger' } };
const profileLook = (key) => PROFILE_LOOK[key] || { emoji: 'server', style: 'primary' };

const dateID = (ts) =>
  new Date(ts).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false });

// ============================================================
// 2. TOMBOL (COLORED INLINE BUTTONS)
// ============================================================
/**
 * @param {string} text   teks tombol (tanpa emoji; emoji ditambahkan otomatis)
 * @param {object} opt    { data, url, style, emoji }
 *   style : 'primary' (biru) | 'success' (hijau) | 'danger' (merah) — warna tombol Bot API terbaru
 *   emoji : key dari emoji.js. Bila ID custom ada -> icon_custom_emoji_id, bila tidak -> prefix emoji biasa
 */
function btn(text, opt = {}) {
  const button = {};
  const icon = opt.emoji ? iconId(opt.emoji) : undefined;
  // Telegram melarang teks tombol kosong -> bila teks kosong pakai emoji fallback sebagai teks
  if (!text) button.text = plain(opt.emoji || 'info');
  else {
    // Teks tombol polos (ikon sudah tampil lewat emoji); tanpa ikon custom dipakai emoji standar sebagai awalan
    button.text = opt.emoji && !icon ? `${plain(opt.emoji)} ${text}` : text;
  }
  if (icon) button.icon_custom_emoji_id = icon;
  if (opt.style) button.style = opt.style;
  if (opt.url) button.url = opt.url;
  else button.callback_data = opt.data || 'noop';
  return button;
}

const kb = (rows) => ({ inline_keyboard: rows });

/** Potong teks panjang dengan "…" agar label tombol tidak terpotong sembarangan oleh Telegram. */
const short = (s, n = 24) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
};

/** Label tombol produk yang ringkas: "Nama • Rp5.000" (+ stok / status hanya bila perlu). */
const productLabel = (p) => {
  const type = cat.typeOf(p);
  const tail = type === 'stock' ? (p.stock.length ? ` • stok ${p.stock.length}` : ' • HABIS') : cat.isReady(p) ? '' : ' • BELUM SIAP';
  return `${short(p.name, 24)} • ${rupiah(p.price)}${tail}`;
};

/** Susun tombol: dua per baris hanya bila keduanya pendek; yang panjang dapat satu baris penuh (tidak terpotong). */
const pairRows = (buttons, max = 16) => {
  const rows = [];
  for (let i = 0; i < buttons.length; i++) {
    const a = buttons[i];
    const b = buttons[i + 1];
    if (b && a.text.length <= max && b.text.length <= max) {
      rows.push([a, b]);
      i++;
    } else rows.push([a]);
  }
  return rows;
};
const HTML = { parse_mode: 'HTML', link_preview_options: { is_disabled: true } };

// ============================================================
// 3. KIRIM / EDIT PESAN
//    Urutan prioritas tampilan:  Rich Message (Bot API 10.1+)  ->  Foto+caption  ->  Teks
//    Setiap tingkat otomatis turun ke tingkat berikutnya bila Telegram menolak.
// ============================================================
const CAPTION_LIMIT = 1000; // batas caption foto 1024, sisakan margin
let bannerFileId = null; // file_id banner (diisi saat startup / setelah terkirim sekali)
let bannerBroken = false; // banner foto gagal -> pakai teks
let richBroken = false; // method sendRichMessage tidak tersedia -> pakai mode lama

const STATS_MARK = '\u0000STATS\u0000';

/**
 * Tabel data (label ➜ nilai) yang tampil sebagai TABEL ASLI di mode Rich Message dan otomatis menjadi
 * blockquote biasa di mode lama (foto/teks). Pakai di template: `${table('receipt', 'Detail Struk', [[label, nilai], ...])}`.
 * label/nilai boleh berisi HTML (mis. e('box'), <b>, <code>) — sudah di-escape oleh pemanggil.
 */
const TBL = /\u0001T([\s\S]*?)\u0001/g;
const RAW_RICH = /\u0001R([\s\S]*?)\u0001/g;

const table = (emojiKey, heading, rows, opt = {}) =>
  `\u0001T${JSON.stringify({ k: emojiKey, h: heading, r: rows, cols: opt.cols || null, open: opt.open !== false })}\u0001`;

const richBlock = (richHtml, fallbackText) =>
  `\u0001R${JSON.stringify({ r: richHtml, f: fallbackText })}\u0001`;

const tableLegacy = (_m, json) => {
  const d = JSON.parse(json);
  return bq(`${e(d.k)} <b>${d.h}</b>\n` + d.r.map((rowItems) => rowItems.join('  ➜  ')).join('\n'));
};

const tableRich = (_m, json) => {
  const d = JSON.parse(json);
  const cell = (t, tag = 'td') => `<${tag} align="left" valign="middle">${t}</${tag}>`;
  const colCount = d.r[0]?.length || 2;
  const headers = d.cols || (colCount === 3 ? ['No', 'Info', 'Detail'] : colCount === 1 ? ['Informasi'] : ['Info', 'Detail']);
  const thead = `<tr>${headers.map((h) => cell(h, 'th')).join('')}</tr>`;
  const rows = d.r.map((cols) => `<tr>${cols.map((c) => cell(c)).join('')}</tr>`).join('');
  const tbl = `<table bordered striped>${thead}${rows}</table>`;
  if (!d.h) return tbl;
  return `<details${d.open ? ' open' : ''}><summary>${e(d.k)} <b>${d.h}</b></summary>${tbl}</details>`;
};

const rawRichRender = (_m, json) => JSON.parse(json).r;
const rawLegacyRender = (_m, json) => bq(JSON.parse(json).f);

/** Konversi otomatis <blockquote> / <blockquote expandable> dari handler mana pun menjadi tabel Rich Message API 10.1+. */
function blockquoteToRich(innerHtml, expandable = false) {
  const cell = (t, tag = 'td') => `<${tag} align="left" valign="middle">${t}</${tag}>`;
  const lines = String(innerHtml)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return '';

  // Deteksi judul di baris pertama bila berbentuk "emoji <b>Judul</b>" tanpa "➜"
  let heading = expandable ? `${e('info')} <b>Detail Informasi</b>` : '';
  let bodyLines = lines;
  if (lines.length > 1 && !lines[0].includes('➜') && /^<tg-emoji|<[^>]+>/.test(lines[0]) && /<b>.*<\/b>$/.test(lines[0])) {
    heading = lines[0];
    bodyLines = lines.slice(1);
  }

  const arrowCount = bodyLines.filter((l) => l.includes('➜')).length;
  let tbl = '';
  if (arrowCount > 0 && arrowCount >= Math.ceil(bodyLines.length / 2)) {
    const trs = bodyLines
      .map((l) => {
        const idx = l.indexOf('➜');
        if (idx !== -1) {
          const left = l.slice(0, idx).trim();
          const right = l.slice(idx + 1).trim();
          return `<tr>${cell(left)}${cell(right)}</tr>`;
        }
        return `<tr>${cell(l)}${cell('—')}</tr>`;
      })
      .join('');
    tbl = `<table bordered striped><tr>${cell('Keterangan', 'th')}${cell('Detail', 'th')}</tr>${trs}</table>`;
  } else {
    const trs = bodyLines.map((l) => `<tr>${cell(l)}</tr>`).join('');
    tbl = `<table bordered striped><tr>${cell(heading || `${e('info')} <b>Informasi</b>`, 'th')}</tr>${trs}</table>`;
    if (heading && !expandable) heading = '';
  }

  if (expandable) {
    return `<details open><summary>${heading || `${e('info')} <b>Detail</b>`}</summary>${tbl}</details>`;
  }
  return heading ? `<details open><summary>${heading}</summary>${tbl}</details>` : tbl;
}

const methodLabel = (m) => ({ saldo: 'Saldo', qris: 'QRIS', pakasir: 'QRIS Otomatis', manual: 'Transfer Manual' })[m] || 'Transfer Manual';

const richOn = () => config.richMessage !== false && !richBroken;
const visibleLength = (html) =>
  String(html).replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').length;

// ---------- Statistik: versi lama (blockquote lipat) & versi rich (tabel asli) ----------
function statRows() {
  const st = botStats();
  return [
    [`${e('users')} Total User`, st.users.toLocaleString('id-ID')],
    [`${e('money')} Total Pendapatan`, rupiah(st.revenue)],
    [`${e('box')} Total Produk`, String(st.products)],
    [`${e('loading')} Uptime`, uptimeText()],
    [`${e('refresh')} Update`, nowWIB()],
  ];
}

const legacyStats = () =>
  bqx(`${e('stats')} <b>Statistik Bot</b>\n` + statRows().map(([k, v]) => `${k}  ➜  <b>${v}</b>`).join('\n'));

function richStats() {
  const cell = (t, tag = 'td') => `<${tag} align="left" valign="middle">${t}</${tag}>`;
  const rows = statRows().map(([k, v]) => `<tr>${cell(k)}${cell(`<b>${v}</b>`)}</tr>`).join('');
  return (
    `<details open><summary>${e('stats')} <b>Statistik Bot</b></summary>` +
    `<table bordered striped><tr>${cell('Info', 'th')}${cell('Detail', 'th')}</tr>${rows}</table></details>`
  );
}

/** Teks versi lama (HTML parse_mode): marker statistik & tabel -> blockquote. */
const legacy = (text) =>
  String(text)
    .replace(STATS_MARK, legacyStats())
    .replace(TBL, tableLegacy)
    .replace(RAW_RICH, rawLegacyRender);

/** Ubah template menjadi Rich HTML Bot API 10.1+ murni (tanpa <blockquote>, memakai <h3>, <table bordered striped>, <details>, <footer>). */
function toRichHtml(text) {
  const src = String(text)
    .replace(STATS_MARK, richStats())
    .replace(TBL, tableRich)
    .replace(RAW_RICH, rawRichRender);
  const blockRe = /<blockquote( expandable)?>([\s\S]*?)<\/blockquote>|<pre>[\s\S]*?<\/pre>|<details[\s\S]*?<\/details>|<table[\s\S]*?<\/table>/g;
  let out = '';
  let last = 0;
  const plain = (chunk) => {
    for (const raw of chunk.split('\n')) {
      const l = raw.trim();
      if (!l) continue;
      if (l.startsWith('✦')) out += `<h3>${l}</h3>`;
      else if (l.startsWith('• <i>')) out += `<footer>${l.slice(2)}</footer>`;
      else out += `<p>${l}</p>`;
    }
  };
  let m;
  while ((m = blockRe.exec(src))) {
    plain(src.slice(last, m.index));
    if (m[0].startsWith('<blockquote')) {
      out += blockquoteToRich(m[2], Boolean(m[1]));
    } else out += m[0];
    last = m.index + m[0].length;
  }
  plain(src.slice(last));
  return out;
}

/** Payload rich_message lengkap dengan banner di atas (URL atau file_id lewat media[]). */
function richPayload(text, imageId) {
  const b = settings.banner();
  let head = '';
  let media;
  if (imageId) {
    // gambar khusus (mis. kartu struk) menggantikan banner
    head = `<img src="tg://photo?id=card"/>`;
    media = [{ id: 'card', media: { type: 'photo', media: imageId } }];
  } else if (b.url) head = `<img src="${b.url}"/>`;
  else if (bannerFileId) {
    head = `<img src="tg://photo?id=banner"/>`;
    media = [{ id: 'banner', media: { type: 'photo', media: bannerFileId } }];
  }
  return { html: head + toRichHtml(text), ...(media ? { media } : {}) };
}

// ---------- Banner foto (fallback) ----------
function bannerInput() {
  if (bannerBroken) return null;
  if (bannerFileId) return bannerFileId;
  const b = settings.banner();
  if (b.file) {
    const p = path.resolve(__dirname, '..', b.file);
    if (fs.existsSync(p)) return { source: fs.createReadStream(p) };
  }
  return b.url || null;
}
const canPhoto = (text, keyboard) => !!keyboard && visibleLength(text) <= CAPTION_LIMIT && !!bannerInput();

/**
 * Dipanggil sekali saat bot start: unggah banner lokal ke Telegram untuk mendapatkan file_id
 * (dipakai Rich Message lewat media[]). Butuh owner pernah /start bot; bila gagal, banner hanya
 * dipakai mode foto/URL. Pesan uji langsung dihapus.
 */
async function initBanner(telegram) {
  const b = settings.banner();
  if (b.url || bannerFileId || !b.file) return;
  const p = path.resolve(__dirname, '..', b.file);
  if (!fs.existsSync(p)) return;
  for (const ownerId of config.ownerIds) {
    try {
      const m = await telegram.sendPhoto(ownerId, { source: fs.createReadStream(p) }, { disable_notification: true });
      bannerFileId = m.photo[m.photo.length - 1].file_id;
      await telegram.deleteMessage(ownerId, m.message_id).catch(() => {});
      console.log('[Banner] siap (file_id tersimpan).');
      return;
    } catch (err) {
      console.error(`[Banner] gagal unggah lewat owner ${ownerId}: ${err.description || err.message}`);
    }
  }
}

/**
 * Terapkan banner sesuai pengaturan terkini (dipanggil saat start & setelah admin mengubah banner).
 * Override foto -> pakai file_id; override URL -> pakai URL; tanpa override -> banner dari config.js.
 */
async function applyBanner(telegram) {
  const o = settings.bannerOverride();
  bannerBroken = false;
  if (o?.fileId) {
    bannerFileId = o.fileId;
    return;
  }
  bannerFileId = null;
  if (!o) await initBanner(telegram);
}

// ---------- Kirim / edit per jenis tampilan ----------
function textOptions(keyboard) {
  const url = settings.banner().url;
  const preview =
    url && keyboard ? { url, show_above_text: true, prefer_large_media: true } : { is_disabled: true };
  return { parse_mode: 'HTML', link_preview_options: preview };
}

const kindOf = (msg) => (msg.rich_message ? 'rich' : msg.photo ? 'photo' : 'text');

function kindsFor(text, keyboard) {
  const k = [];
  if (richOn() && keyboard) k.push('rich');
  if (canPhoto(legacy(text), keyboard)) k.push('photo');
  k.push('text');
  return k;
}

function onKindError(kind, err) {
  const d = err.description || err.message;
  console.error(`[Tampilan:${kind}] ditolak Telegram, turun ke mode berikutnya: ${d}`);
  if (kind === 'rich' && (err.response?.error_code === 404 || /not found/i.test(d))) richBroken = true;
  if (kind === 'photo' && err.response?.error_code === 400) bannerBroken = true;
}

async function sendKind(tg, chatId, kind, text, keyboard) {
  const rm_ = keyboard ? { reply_markup: keyboard } : {};
  if (kind === 'rich') {
    return tg.callApi('sendRichMessage', { chat_id: chatId, rich_message: richPayload(text), ...rm_ });
  }
  if (kind === 'photo') {
    const m = await tg.sendPhoto(chatId, bannerInput(), { caption: legacy(text), parse_mode: 'HTML', ...rm_ });
    if (m?.photo?.length) bannerFileId = bannerFileId || m.photo[m.photo.length - 1].file_id;
    return m;
  }
  return tg.sendMessage(chatId, legacy(text), { ...textOptions(keyboard), ...rm_ });
}

async function editKind(tg, msg, kind, text, keyboard) {
  const chatId = msg.chat.id;
  const rm_ = keyboard ? { reply_markup: keyboard } : {};
  if (kind === 'rich') {
    const payload = { chat_id: chatId, message_id: msg.message_id, rich_message: richPayload(text), ...rm_ };
    try {
      return await tg.callApi('editMessageText', payload);
    } catch (err) {
      const desc = String(err.description || err.message || '');
      if (desc.includes('message is not modified')) throw err;
      return tg.callApi('editRichMessage', payload);
    }
  }
  if (kind === 'photo') {
    return tg.editMessageCaption(chatId, msg.message_id, undefined, legacy(text), { parse_mode: 'HTML', ...rm_ });
  }
  return tg.editMessageText(chatId, msg.message_id, undefined, legacy(text), { ...textOptions(keyboard), ...rm_ });
}

/** Kirim pesan baru ke chat tertentu (di luar konteks tombol), memakai tampilan yang sama. */
async function send(telegram, chatId, text, keyboard) {
  for (const kind of kindsFor(text, keyboard)) {
    try {
      return await sendKind(telegram, chatId, kind, text, keyboard);
    } catch (err) {
      if (kind === 'text') throw err;
      onKindError(kind, err);
    }
  }
}


/** Unggah gambar (Buffer) diam-diam ke owner untuk mengambil file_id (pesan langsung dihapus). null bila gagal. */
async function uploadPhotoId(telegram, buffer) {
  for (const ownerId of config.ownerIds) {
    try {
      const m = await telegram.sendPhoto(ownerId, { source: buffer, filename: 'card.jpg' }, { disable_notification: true });
      await telegram.deleteMessage(ownerId, m.message_id).catch(() => {});
      return m.photo[m.photo.length - 1].file_id;
    } catch (_) {
      /* coba owner berikutnya */
    }
  }
  return null;
}

/**
 * Kirim posting ke channel/grup: (opsional) Rich Message -> foto+caption -> teks.
 * @param opt { image: Buffer|null, rich: false } rich:false = langsung foto+caption (blockquote biasa), dipakai struk channel.
 */
async function sendPost(telegram, chatId, text, keyboard, opt = {}) {
  const kb_ = keyboard || NOKB;
  const image = opt.image || null;
  const wantRich = opt.rich !== false && richOn();
  const imageId = image && wantRich ? await uploadPhotoId(telegram, image) : null;
  const kinds = [];
  if (wantRich && (imageId || !image)) kinds.push('rich');
  if (image) kinds.push('photo');
  kinds.push('text');
  for (const kind of kinds) {
    try {
      if (kind === 'rich') return await telegram.callApi('sendRichMessage', { chat_id: chatId, rich_message: richPayload(text, imageId), reply_markup: kb_ });
      if (kind === 'photo') return await telegram.sendPhoto(chatId, { source: image, filename: 'struk.jpg' }, { caption: legacy(text), parse_mode: 'HTML', reply_markup: kb_ });
      return await telegram.sendMessage(chatId, legacy(text), { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: kb_ });
    } catch (err) {
      if (kind === 'text') throw err;
      onKindError(kind, err);
    }
  }
}

/** Seperti send(), tapi mengembalikan juga jenis tampilan yang dipakai: { msg, kind }. */
async function sendK(telegram, chatId, text, keyboard) {
  for (const kind of kindsFor(text, keyboard)) {
    try {
      return { msg: await sendKind(telegram, chatId, kind, text, keyboard), kind };
    } catch (err) {
      if (kind === 'text') throw err;
      onKindError(kind, err);
    }
  }
}

/** Keyboard kosong: memaksa mode Rich Message untuk pesan tanpa tombol (mis. animasi loading). */
const NOKB = { inline_keyboard: [] };

/**
 * Pesan "hidup" untuk animasi bertahap: kirim sekali, lalu update() berkali-kali (edit di tempat).
 * Bila jenis tampilan berubah / edit gagal -> kirim baru lalu hapus yang lama. Tidak pernah melempar error edit.
 */
async function live(ctx, text, keyboard = NOKB) {
  const tg = ctx.telegram;
  const chatId = ctx.chat.id;
  let cur = await sendK(tg, chatId, text, keyboard);
  return {
    async update(newText, newKb = NOKB) {
      const ref = { chat: { id: chatId }, message_id: cur.msg.message_id };
      try {
        if (kindsFor(newText, newKb)[0] === cur.kind) {
          await editKind(tg, ref, cur.kind, newText, newKb);
          return;
        }
      } catch (err) {
        if (String(err.description || err.message).includes('message is not modified')) return;
      }
      const next = await sendK(tg, chatId, newText, newKb);
      await tg.deleteMessage(chatId, cur.msg.message_id).catch(() => {});
      cur = next;
    },
  };
}

async function reply(ctx, text, keyboard, extra = {}) {
  if (Object.keys(extra).length) {
    return ctx.reply(legacy(text), { ...textOptions(keyboard), ...(keyboard ? { reply_markup: keyboard } : {}), ...extra });
  }
  return send(ctx.telegram, ctx.chat.id, text, keyboard);
}

/**
 * Tampilkan halaman. Dari tombol: edit pesan bila jenisnya sama, jika berbeda (rich/foto/teks)
 * kirim yang baru lalu hapus yang lama. Gagal di satu jenis -> coba jenis berikutnya.
 */
async function show(ctx, text, keyboard) {
  const msg = ctx.callbackQuery?.message;
  if (!msg) return reply(ctx, text, keyboard);
  for (const kind of kindsFor(text, keyboard)) {
    try {
      if (kindOf(msg) === kind) {
        try {
          return await editKind(ctx.telegram, msg, kind, text, keyboard);
        } catch (err) {
          if (String(err.description || err.message).includes('message is not modified')) return;
          // edit gagal -> kirim baru di bawah
        }
      }
      const sent = await sendKind(ctx.telegram, msg.chat.id, kind, text, keyboard);
      await ctx.telegram.deleteMessage(msg.chat.id, msg.message_id).catch(() => {});
      return sent;
    } catch (err) {
      if (kind === 'text') throw err;
      onKindError(kind, err);
    }
  }
}

const toast = (ctx, text, alert = false) =>
  ctx.answerCbQuery(text, { show_alert: alert }).catch(() => {});

// ============================================================
// 4. KEYBOARD SIAP PAKAI (k)
// ============================================================
const k = {
  mainMenu(isOwner) {
    const rows = [
      [
        btn('Menu Produk', { data: 'menu:products', style: 'success', emoji: 'cart' }),
        btn('Menu Tools', { data: 'menu:tools', style: 'primary', emoji: 'tools' }),
      ],
      // Menu Nokos (nomor OTP) & Free Panel tepat di bawah Menu Produk / Menu Tools; berpasangan bila keduanya aktif
      ...[
        ...(settings.feature('nokos').enabled ? [btn('Menu Nokos', { data: 'menu:nokos', style: 'primary', emoji: 'proof' })] : []),
        ...(settings.feature('freeTrial').enabled ? [btn('Panel Gratis', { data: 'menu:trial', style: 'success', emoji: 'gift' })] : []),
        ...(settings.feature('referral').enabled ? [btn('Kode Referral', { data: 'menu:referral', style: 'success', emoji: 'users' })] : []),
      ].map((b, i, all) => (i % 2 === 0 ? (all[i + 1] ? [b, all[i + 1]] : [b]) : null)).filter(Boolean),
      [
        btn('Saldo & Top Up', { data: 'menu:wallet', style: 'success', emoji: 'wallet' }),
        btn('Code Promo', { data: 'menu:promo', style: 'primary', emoji: 'promo' }),
      ],
      [
        btn('Riwayat', { data: 'menu:history', style: 'primary', emoji: 'history' }),
        btn('Profil', { data: 'menu:profile', style: 'success', emoji: 'profile' }),
      ],
      ...(config.priceList?.enabled ? [[btn('Daftar Harga', { data: 'menu:prices', style: 'primary', emoji: 'price' })]] : []),
      [
        btn('Owner Bot', { url: settings.links().owner, style: 'danger', emoji: 'owner' }),
        btn('Testimoni', { url: settings.links().testimoni, style: 'success', emoji: 'testi' }),
      ],
    ];
    const last = [btn('Channel Produk', { url: settings.links().produk, style: 'primary', emoji: 'channel' })];
    if (isOwner) last.push(btn('Owner Menu', { data: 'owner:menu', style: 'danger', emoji: 'admin' }));
    rows.push(last);
    return kb(rows);
  },

  forceJoin(channels) {
    const rows = channels.map((c) => [btn(`Join ${c.name}`, { url: c.url, style: 'primary', emoji: 'channel' })]);
    rows.push([btn('Saya Sudah Join', { data: 'join:verify', style: 'success', emoji: 'check' })]);
    return kb(rows);
  },

  back: (to = 'menu:main', label = 'Kembali') => kb([[btn(label, { data: to, emoji: label === 'Menu Utama' ? 'home' : 'back' })]]),

  backAndCancel: (cancelData = 'state:cancel') =>
    kb([[btn('Batal', { data: cancelData, style: 'danger', emoji: 'close' })]]),

  /** Menu Produk tahap 1: pilih kategori (2 tombol per baris). */
  categoryList() {
    const rows = pairRows(
      cat.visibleCategories().map((c) =>
        c.unavailable
          ? btn(`${c.name} • Tidak Tersedia`, { data: `cat:${c.id}`, emoji: c.emoji })
          : btn(`${c.name} (${cat.visibleProductsOf(c.id).length})`, { data: `cat:${c.id}`, style: 'primary', emoji: c.emoji })
      )
    );
    rows.push([btn('Kembali', { data: 'menu:main', emoji: 'back' })]);
    return kb(rows);
  },

  /** Menu Produk tahap 2: daftar produk di dalam satu kategori. */
  /** Pilih jenis panel (khusus kategori bertipe panel): satu tombol per profil, legal & ilegal terpisah. */
  panelProfiles(category) {
    const rows = panel.profileKeys().map((key) => {
      const look = profileLook(key);
      const n = cat.visibleProductsOf(category.id).filter((p) => p.profile === key).length;
      return [btn(`${panel.label(key)} (${n})`, { data: `catp:${category.id}:${key}`, style: look.style, emoji: look.emoji })];
    });
    rows.push([btn('Kembali', { data: 'menu:products', emoji: 'back' })]);
    return kb(rows);
  },

  /** Tombol halaman Daftar Harga. */
  priceList() {
    return kb([
      [btn('Menu Produk', { data: 'menu:products', style: 'success', emoji: 'cart' })],
      [btn('Menu Utama', { data: 'menu:main', emoji: 'home' })],
    ]);
  },

  productList(products, backData = 'menu:products', backLabel = 'Kembali') {
    const rows = products.map((p) => [
      btn(productLabel(p), {
        data: `prod:${p.id}:1`,
        style: cat.isReady(p) ? 'primary' : undefined,
        emoji: 'box',
      }),
    ]);
    rows.push([btn(backLabel, { data: backData, emoji: 'back' })]);
    return kb(rows);
  },

  productDetail(p, qty) {
    const rows = [];
    if (cat.isReady(p)) {
      if (cat.typeOf(p) === 'stock') {
        const max = cat.maxQty(p);
        rows.push([
          btn('', { data: `prod:${p.id}:${Math.max(1, qty - 1)}`, emoji: 'minus' }),
          btn(`${qty}`, { data: 'noop' }),
          btn('', { data: `prod:${p.id}:${Math.min(max, qty + 1)}`, emoji: 'plus' }),
        ]);
        rows.push([btn('Lanjut Checkout', { data: `co:${p.id}:${qty}`, style: 'success', emoji: 'cart' })]);
      } else {
        rows.push([btn('Beli Sekarang', { data: `co:${p.id}:1`, style: 'success', emoji: 'cart' })]);
      }
    }
    const backTo = cat.typeOf(p) === 'panel' && p.profile ? `catp:${p.category}:${p.profile}` : `cat:${p.category || 'lainnya'}`;
    rows.push([btn('Kembali', { data: backTo, emoji: 'back' })]);
    return kb(rows);
  },

  maintenance: () =>
    kb([
      [btn('Cek Lagi', { data: 'menu:main', style: 'success', emoji: 'refresh' })],
      [btn('Hubungi Owner', { url: settings.links().owner, style: 'primary', emoji: 'owner' }), btn('Testimoni', { url: settings.links().testimoni, emoji: 'testi' })],
    ]),

  /** Pilihan mode panel: satu tombol per mode (Node.js, Python, ...). */
  panelModes(p, modes) {
    return kb([
      ...modes.map((m) => [btn(m.label, { data: `pm:${p.id}:${m.id}`, style: 'primary', emoji: m.emoji })]),
      [btn('Batal', { data: `pu:x:${p.id}`, style: 'danger', emoji: 'close' })],
    ]);
  },

  checkout(p, qty) {
    return kb([
      ...(cat.typeOf(p) === 'panel'
        ? [[btn('Ganti Username', { data: `pu:ask:${p.id}`, emoji: 'edit' }), ...(panel.hasModes(p.profile) ? [btn('Ganti Mode', { data: `pm:${p.id}:ask`, emoji: 'tools' })] : [])]]
        : []),
      ...(cat.typeOf(p) === 'vps' ? [[btn('Ganti Hostname', { data: `vh:ask:${p.id}`, emoji: 'edit' })]] : []),
      ...(pakasir.enabled() ? [[btn('Bayar Otomatis (QRIS)', { data: `pay:pakasir:${p.id}:${qty}`, style: 'success', emoji: 'money' })]] : []),
      [btn('Bayar Saldo', { data: `pay:saldo:${p.id}:${qty}`, style: 'success', emoji: 'wallet' })],
      [btn('Bayar Transfer', { data: `pay:manual:${p.id}:${qty}`, style: 'primary', emoji: 'money' })],
      ...(settings.hasQris() ? [[btn('Bayar QRIS', { data: `pay:qris:${p.id}:${qty}`, style: 'success', emoji: 'proof' })]] : []),
      [btn('Batal', { data: `prod:${p.id}:${qty}`, style: 'danger', emoji: 'close' })],
    ]);
  },

  tools: () =>
    kb([
      [btn('Auto Install Pterodactyl', { data: 'tool:ptero', style: 'primary', emoji: 'server' })],
      [
        btn('TikTok', { data: 'tool:tiktok', style: 'success', emoji: 'tiktok' }),
        btn('YouTube', { data: 'tool:youtube', style: 'danger', emoji: 'youtube' }),
      ],
      [
        btn('Instagram', { data: 'tool:instagram', style: 'primary', emoji: 'instagram' }),
        btn('Info IP / Domain', { data: 'tool:ipinfo', style: 'success', emoji: 'globe' }),
      ],
      [btn('Cek Status Server', { data: 'tool:status', style: 'primary', emoji: 'ping' })],
      ...(require('./cloudflare').enabled() ? [[btn('Buat Subdomain', { data: 'tool:subdomain', style: 'success', emoji: 'globe' })]] : []),
      [btn('Kembali', { data: 'menu:main', emoji: 'back' })],
    ]),

  wallet: () =>
    kb([
      [btn('Top Up Saldo', { data: 'topup:start', style: 'success', emoji: 'plus' })],
      [btn('Kembali', { data: 'menu:main', emoji: 'back' })],
    ]),

  adminPanel: (isOwner = true) =>
    isOwner
      ? kb([
          [
            btn('Kelola Produk', { data: 'admin:products', style: 'primary', emoji: 'box' }),
            btn('Kelola Promo', { data: 'admin:promos', style: 'primary', emoji: 'promo' }),
          ],
          [
            btn('Statistik', { data: 'admin:stats', emoji: 'stats' }),
            btn('Broadcast', { data: 'admin:broadcast', emoji: 'broadcast' }),
          ],
          [btn('Broadcast Terjadwal', { data: 'admin:bcsched', style: 'primary', emoji: 'history' })],
          [
            btn('Atur Saldo User', { data: 'admin:saldo', style: 'success', emoji: 'wallet' }),
            btn('Ban / Unban', { data: 'admin:ban', style: 'danger', emoji: 'lock' }),
          ],
          [
            btn('Notifikasi & Laporan', { data: 'adx:nt', style: 'primary', emoji: 'bell' }),
            btn('Kelola Staff', { data: 'adx:staff', style: 'primary', emoji: 'users' }),
          ],
          [btn('Pengaturan Bot', { data: 'admin:settings', style: 'primary', emoji: 'tools' })],
          [btn('Menu Utama', { data: 'menu:main', emoji: 'home' })],
        ])
      : kb([
          [btn('Kelola Produk', { data: 'admin:products', style: 'primary', emoji: 'box' })],
          [btn('Menu Utama', { data: 'menu:main', emoji: 'home' })],
        ]),
};

// ============================================================
// 5. TEMPLATE PESAN (t)
// ============================================================
// ---------- Helper tampilan seragam untuk semua halaman ----------
/** Satu baris info:  🧾 Label  ➜  nilai */
const row = (k, label, value) => `${e(k)} ${label}  ➜  ${value}`;
const rows = (...r) => r.filter(Boolean).join('\n');
/** Baris petunjuk kecil (miring) di bawah isi halaman. */
const hint = (text) => `\n${e('info')} <i>${text}</i>`;
const STATUS = {
  paid: ['success', 'Lunas'],
  pending: ['loading', 'Menunggu'],
  provisioning: ['loading', 'Diproses'],
  cancelled: ['close', 'Dibatalkan'],
  rejected: ['error', 'Ditolak'],
  failed: ['error', 'Gagal'],
};

const t = {
  welcome(user) {
    return (
      `${title('home', 'Home Menu')}\n` +
      `${e('fire')} Halo, <b>${esc(user.name || 'Kak')}</b>! Selamat datang di <b><i>${esc(settings.storeName())}</i></b>.\n` +
      `Belanja digital <b>otomatis, cepat &amp; aman</b> — aktif 24 jam nonstop.\n` +
      table('wallet', 'Informasi Akun', [
        [`${e('profile')} Pengguna`, `<b>${esc(user.name || 'Member')}</b> (<code>${user.id || '-'}</code>)`],
        [`${e('wallet')} Saldo Aktif`, `<b>${rupiah(user.balance)}</b>`],
        ...(user.discount ? [[`${e('promo')} Diskon Aktif`, `<b>${esc(user.discount.code)} (${user.discount.percent}%)</b>`]] : []),
      ]) +
      `${STATS_MARK}\n` +
      footer('Pilih menu di bawah untuk mulai bertransaksi')
    );
  },

  /** Animasi /start: `done` = jumlah langkah yang sudah selesai. Menggunakan tabel Rich Message Bot API 10.1+ profesional. */
  startStep(done, user) {
    const steps = config.startSequence.steps;
    const total = steps.length;
    const pct = Math.min(100, Math.round((done / total) * 100));
    const bar = '▰'.repeat(done) + '▱'.repeat(Math.max(0, total - done));
    const cell = (txt, tag = 'td') => `<${tag} align="left" valign="middle">${txt}</${tag}>`;

    const stepRows = steps
      .map((label, i) => {
        const num = String(i + 1).padStart(2, '0');
        if (i < done) {
          return `<tr>${cell(`<b>${num}</b>`)}${cell(`${e('success')} ${esc(label)}`)}${cell(`<b>Selesai</b>`)}</tr>`;
        }
        if (i === done) {
          return `<tr>${cell(`<b>${num}</b>`)}${cell(`${e('loading')} <b>${esc(label)}</b>`)}${cell(`<i>Proses...</i>`)}</tr>`;
        }
        return `<tr>${cell(num)}${cell(`▫️ ${esc(label)}`)}${cell(`Menunggu`)}</tr>`;
      })
      .join('');

    const progressRow = `<tr>${cell(`${e('stats')}`)}${cell(`<b>Progress Sistem</b>`)}${cell(`<b>${bar}</b>  <b>${pct}%</b>`)}</tr>`;
    const richHtml =
      `<table bordered striped>` +
      `<tr>${cell('No', 'th')}${cell('Tahapan Inisialisasi', 'th')}${cell('Status', 'th')}</tr>` +
      `${stepRows}${progressRow}` +
      `</table>`;

    const fallbackLines = steps
      .map((label, i) => (i < done ? `${e('success')} ${esc(label)}` : i === done ? `${e('loading')} ${esc(label)}` : `▫️ ${esc(label)}`))
      .concat([`<b>${bar}</b>  ${pct}%`])
      .join('\n');

    return (
      `${title('loading', 'Inisialisasi Sistem')}\n` +
      `${e('fire')} Halo, <b>${esc(user.name || 'Kak')}</b>! Menyiapkan sesi &amp; layanan <b><i>${esc(settings.storeName())}</i></b>...\n` +
      richBlock(richHtml, fallbackLines) +
      footer(done >= total ? 'Sistem siap! Membuka Home Menu...' : `Memuat tahap ${Math.min(done + 1, total)} dari ${total}...`)
    );
  },

  forceJoin(channels, missing) {
    const rowsData = channels.map((c) => {
      const handle = String(c.id).startsWith('@') ? `<code>${esc(c.id)}</code>` : 'Channel Wajib';
      const status = missing
        ? missing.includes(c)
          ? `${e('error')} <b>Belum Join</b>`
          : `${e('success')} <b>Terverifikasi</b>`
        : `${e('channel')} <b>Wajib Join</b>`;
      return [`<b>${esc(c.name)}</b> (${handle})`, status];
    });
    return (
      `${title('lock', 'Akses Dikunci')}\n` +
      `Untuk menggunakan layanan bot ini, silakan bergabung ke channel berikut terlebih dahulu:\n` +
      table('channel', 'Daftar Channel Wajib', rowsData, { cols: ['Channel', 'Status'] }) +
      footer('Setelah bergabung, tekan tombol Saya Sudah Join di bawah')
    );
  },

  notJoined: () => `${e('error')} Kamu belum bergabung ke semua channel yang diwajibkan.`,

  categoryList() {
    return `${title('cart', 'Menu Produk')}\n${e('fire')} Pilih kategori produk digital yang kamu butuhkan:\n` + footer('Semua produk dikirim otomatis setelah pembayaran terkonfirmasi');
  },

  panelProfiles(category) {
    const rowsData = panel.profileKeys().map((key) => {
      const count = cat.visibleProductsOf(category.id).filter((p) => p.profile === key).length;
      return [`${e(profileLook(key).emoji)} <b>${esc(panel.label(key))}</b>`, `<b>${count}</b> paket tersedia`];
    });
    return (
      `${title(category.emoji || 'server', category.name)}\n` +
      `Pilih jenis server panel sesuai kebutuhan kamu:\n` +
      table('server', 'Kategori Server Panel', rowsData, { cols: ['Jenis Panel', 'Ketersediaan'] }) +
      footer('Akun panel dibuat otomatis setelah pembayaran terkonfirmasi')
    );
  },

  /** Minta hostname VPS sebelum pembayaran. */
  vpsHostnamePrompt(p) {
    return (
      `${title('server', 'Hostname VPS')}\n` +
      table('box', 'Paket Dipilih', [
        [`${e('box')} Produk`, `<b>${esc(p.name)}</b>`],
        [`${e('server')} Spesifikasi`, `<b>${esc(p.specs || p.description || '-')}</b>`],
        [`${e('globe')} Region &amp; OS`, `<b>${esc(vpsDo.region())}</b> • <b>${esc(vpsDo.image())}</b>`],
        [`${e('money')} Harga`, `<b>${rupiah(p.price)}</b>`],
      ]) +
      table('edit', 'Aturan Hostname', [
        [`${e('info')} Panjang`, '3 – 32 karakter'],
        [`${e('tools')} Karakter Valid`, 'Huruf kecil, angka, strip (-); diawali &amp; diakhiri huruf/angka'],
        [`${e('check')} Contoh`, '<code>wins-server01</code>'],
      ]) +
      `\n${e('edit')} <b>Kirim hostname VPS</b> yang kamu inginkan sebagai pesan di chat ini.`
    );
  },

  /** Pengiriman VPS DigitalOcean yang baru dibuat. */
  deliveryVps(i) {
    return (
      `${title('success', 'VPS Aktif')}\n` +
      `${e('gift')} <b>Server VPS kamu sudah dibuat dan siap digunakan!</b>\n` +
      table('server', 'Detail &amp; Akses VPS', [
        [`${e('server')} Paket`, `<b>${esc(i.planName)}</b> • ${esc(i.specs)}`],
        [`${e('profile')} Hostname`, `<code>${esc(i.hostname)}</code>`],
        [`${e('globe')} IP Address`, `<code>${esc(i.ipv4)}</code>`],
        [`${e('profile')} Username`, `<code>${esc(i.username)}</code>`],
        [`${e('lock')} Password`, `<code>${esc(i.password)}</code>`],
        [`${e('globe')} Region &amp; OS`, `${esc(i.region)} • ${esc(i.image)}`],
      ]) +
      hint(
        (i.ipReady ? '' : 'IP belum terdeteksi, hubungi owner bila belum muncul di dashboard. ') +
          'Login SSH: <code>ssh root@IP</code>. Segera ganti password setelah login pertama; server siap ±1 menit setelah dibuat.'
      )
    );
  },

  /** Minta username panel sebelum pembayaran. */
  panelUsernamePrompt(p) {
    const look = profileLook(p.profile);
    return (
      `${title('server', 'Username Panel')}\n` +
      table('box', 'Detail Paket Dipilih', [
        [`${e('box')} Produk`, `<b>${esc(p.name)}</b>`],
        [`${e(look.emoji)} Jenis Panel`, `<b>${esc(panel.label(p.profile))}</b> • ${esc(cat.specText(p))}`],
      ]) +
      table('edit', 'Aturan Username Panel', [
        [`${e('info')} Panjang Karakter`, '3 – 20 karakter'],
        [`${e('tools')} Karakter Valid`, 'Huruf kecil, angka, titik (.), strip (-), underscore (_)'],
        [`${e('check')} Contoh Valid`, '<code>budi.store</code>'],
      ]) +
      `${e('edit')} Silakan ketik <b>username panel</b> yang kamu inginkan sekarang:` +
      hint('Pembayaran dapat dilanjutkan setelah username tervalidasi.')
    );
  },

  /** Pilih mode panel (bahasa/runtime) sebelum pembayaran. */
  panelModePrompt(p, modes) {
    return (
      `${title('server', 'Pilih Mode Panel')}\n` +
      table('box', 'Detail Paket Dipilih', [
        [`${e('box')} Produk`, `<b>${esc(p.name)}</b>`],
        [`${e('server')} Spesifikasi`, `<b>${esc(panel.label(p.profile))}</b> • ${esc(cat.specText(p))}`],
      ]) +
      table(
        'tools',
        'Pilihan Runtime Server',
        modes.map((m) => [`${e(m.emoji || 'tools')} <b>${esc(m.label)}</b>`, 'Siap digunakan']),
        { cols: ['Mode / Runtime', 'Status'] }
      ) +
      hint('Pilih tombol mode runtime di bawah sesuai bahasa script bot kamu.')
    );
  },

  /** Halaman Daftar Harga: otomatis dari produk (config.menuProducts), status ikut kategori. */
  priceList() {
    const pl = config.priceList || {};
    const rows = [];
    for (const c of cat.visibleCategories()) {
      for (const p of cat.visibleProductsOf(c.id)) {
        const status = c.unavailable ? `<i>Tidak Tersedia</i>` : p.price > 0 ? `<b>${rupiah(p.price)}</b>` : `<i>Hubungi Owner</i>`;
        rows.push([`${e(c.emoji)} ${esc(short(p.name, 32))}`, status]);
      }
    }
    return (
      `${title('price', pl.title || 'Daftar Harga')}\n` +
      (rows.length ? table('price', 'Produk', rows, { cols: ['Produk', 'Harga'] }) : hint('Belum ada produk.')) +
      (pl.note ? hint(esc(pl.note)) : '') +
      footer('Pilih menu di bawah untuk melanjutkan')
    );
  },

  productList(products, category) {
    const body = products.length
      ? `${e('fire')} Pilih produk yang ingin kamu beli:`
      : `${e('warning')} Belum ada produk di kategori ini.`;
    return `${title(category?.emoji || 'cart', category?.name || 'Katalog Produk')}\n${body}` + (products.length ? footer(`${products.length} produk tersedia`) : '');
  },

  productDetail(p, qty) {
    const type = cat.typeOf(p);
    const ready = cat.isReady(p);
    const statusVal =
      type === 'stock'
        ? `<b>${p.stock.length > 0 ? `${p.stock.length} tersedia` : 'HABIS'}</b>`
        : `<b>${ready ? 'Tersedia' : 'Belum siap'}</b>`;
    const how =
      type === 'link'
        ? 'Link akses dikirim otomatis setelah pembayaran terkonfirmasi.'
        : type === 'file'
          ? 'File produk dikirim otomatis setelah pembayaran terkonfirmasi.'
          : type === 'vps'
            ? 'Isi hostname VPS sebelum checkout. Server dibuat otomatis &amp; IP + password root dikirim setelah lunas.'
          : type === 'panel'
            ? 'Pilih username &amp; mode panel sebelum checkout. Akun dibuat otomatis setelah lunas.'
            : 'Data produk dikirim otomatis setelah pembayaran terkonfirmasi.';
    return (
      `${title('box', p.name)}\n` +
      table('info', 'Deskripsi Produk', [[esc(p.description || '-')]], { cols: ['Keterangan'] }) +
      table('money', 'Rincian &amp; Harga', [
        [`${e('money')} Harga Satuan`, `<b>${rupiah(p.price)}</b>`],
        [`${e('box')} Status Stok`, statusVal],
        ...(type === 'panel' ? [[`${e('server')} Spesifikasi (${esc(panel.label(p.profile))})`, `<b>${esc(cat.specText(p))}</b>`]] : []),
        ...(type === 'vps' ? [[`${e('server')} Spesifikasi`, `<b>${esc(p.specs || p.description || '-')}</b>`], [`${e('globe')} Region &amp; OS`, `<b>${esc(vpsDo.region())}</b> • <b>${esc(vpsDo.image())}</b>`]] : []),
        ...(ready && type === 'stock' ? [[`${e('cart')} Jumlah (${qty}x)`, `Subtotal <b>${rupiah(p.price * qty)}</b>`]] : []),
      ]) +
      (ready ? hint(how) : `\n${e('warning')} Produk sedang tidak tersedia.`)
    );
  },

  checkout(p, qty, calc, user) {
    const isPn = cat.typeOf(p) === 'panel' && user.pendingPanel?.productId === p.id;
    const pn = isPn ? user.pendingPanel.username : null;
    const pm = isPn ? panel.modeOf(p.profile, user.pendingPanel.mode) : null;
    const vh = cat.typeOf(p) === 'vps' && user.pendingVps?.productId === p.id ? user.pendingVps.hostname : null;
    return (
      `${title('receipt', 'Konfirmasi Pesanan')}\n` +
      table('receipt', 'Ringkasan Checkout', [
        [`${e('box')} Produk`, `<b>${esc(p.name)}</b>`],
        ...(pn ? [[`${e('profile')} Username Panel`, `<code>${esc(pn)}</code>`]] : []),
        ...(pm ? [[`${e('server')} Mode Panel`, `<b>${esc(pm.label)}</b>`]] : []),
        ...(vh ? [[`${e('server')} Hostname VPS`, `<code>${esc(vh)}</code>`]] : []),
        [`${e('cart')} Jumlah`, `<b>${qty}</b>`],
        [`${e('money')} Subtotal`, `<b>${rupiah(calc.subtotal)}</b>`],
        ...(calc.discount > 0 ? [[`${e('promo')} Diskon (${esc(user.discount.code)} ${user.discount.percent}%)`, `<b>-${rupiah(calc.discount)}</b>`]] : []),
        [`${e('star')} TOTAL BAYAR`, `<b>${rupiah(calc.total)}</b>`],
        [`${e('wallet')} Saldo Kamu`, `<b>${rupiah(user.balance)}</b>`],
      ]) +
      footer('Pilih metode pembayaran di bawah untuk menyelesaikan order')
    );
  },

  receipt(o, delivered) {
    const head = delivered ? 'STRUK ORDER — LUNAS' : 'STRUK ORDER';
    const c = cat.getCategory(o.category);
    return (
      `${title('success', head)}\n` +
      table('receipt', 'Rincian Belanja', [
        [`${e('receipt')} ID Order`, `<code>${o.id}</code>`],
        [`${e('box')} Produk`, `<b>${esc(o.productName)}</b>`],
        ...(c ? [[`${e('info')} Kategori`, `<b>${esc(c.name)}</b>`]] : []),
        ...(o.panelUsername ? [[`${e('profile')} Username Panel`, `<code>${esc(o.panelUsername)}</code>`]] : []),
        ...(o.vpsHostname ? [[`${e('server')} Hostname VPS`, `<code>${esc(o.vpsHostname)}</code>`]] : []),
        ...(o.panelModeLabel ? [[`${e('server')} Mode Panel`, `<b>${esc(o.panelModeLabel)}</b>`]] : []),
        [`${e('cart')} Jumlah`, `<b>${o.qty}</b>`],
        ...(o.discount > 0 ? [[`${e('promo')} Diskon`, `<b>-${rupiah(o.discount)}</b>`]] : []),
        [`${e('money')} Total`, `<b>${rupiah(o.total)}</b>`],
        [`${e('star')} Metode`, `<b>${methodLabel(o.method)}</b>`],
        [`${e('loading')} Waktu`, dateID(o.paidAt || o.createdAt)],
      ]) +
      footer('Simpan struk ini sebagai bukti transaksi sah')
    );
  },

  /**
   * Struk channel log: BUKAN rich message — teks HTML biasa dengan blockquote (kutip),
   * jadi mudah di-forward / dibagikan ke status Telegram. d = { buyerName, buyerUser, categoryName, footer }.
   */
  channelReceipt(o, d) {
    const topup = o.type === 'topup';
    const product = `${esc(String(o.productName || '-').slice(0, 60))}${topup ? '' : ` x${o.qty || 1}`}`;
    return (
      `${e('success')} <b>ORDER BERHASIL</b> — <b>${esc(String(settings.storeName()).toUpperCase())}</b>\n` +
      bq(
        rows(
          `${e('receipt')} <b>ID Order</b>  ➜  <code>${esc(o.id)}</code>`,
          `${e('box')} <b>Produk</b>  ➜  ${product}`,
          d.categoryName ? `${e('info')} <b>Kategori</b>  ➜  ${esc(d.categoryName)}` : '',
          o.panelModeLabel ? `${e('server')} <b>Mode</b>  ➜  ${esc(o.panelModeLabel)}` : '',
          o.discount > 0 ? `${e('promo')} <b>Diskon</b>  ➜  -${rupiah(o.discount)}` : '',
          `${e('money')} <b>Total</b>  ➜  <b>${rupiah(o.total)}</b>`
        )
      ) +
      bq(
        rows(
          `${e('profile')} <b>Pembeli</b>  ➜  ${esc(d.buyerName)}${d.buyerUser ? ` ${esc(d.buyerUser)}` : ''}`,
          `${e('star')} <b>Metode</b>  ➜  ${methodLabel(o.method)}`,
          `${e('loading')} <b>Waktu</b>  ➜  ${dateID(o.paidAt || o.createdAt)}`
        )
      ) +
      `${e('verify')} <i>${esc(d.footer || 'Terima kasih sudah berbelanja')}</i>`
    );
  },

  /**
   * Postingan Code Promo siap bagikan (teks biasa + blockquote, bukan rich message) — mudah di-forward / dijadikan status.
   * p = promo ({ code, type, value, quota, used }), d = { botUser }.
   */
  promoShare(p, d = {}) {
    const isSaldo = p.type === 'saldo';
    const left = Math.max(0, p.quota - (p.used || []).length);
    return (
      `${e('promo')} <b>KODE PROMO</b> — <b>${esc(String(settings.storeName()).toUpperCase())}</b>\n` +
      `${e('fire')} <b>${isSaldo ? 'Saldo gratis' : 'Diskon spesial'} buat kamu!</b>\n` +
      bq(
        rows(
          `${e('gift')} <b>Kode</b>  ➜  <code>${esc(p.code)}</code>`,
          isSaldo ? `${e('wallet')} <b>Hadiah</b>  ➜  <b>Saldo ${rupiah(p.value)}</b>` : `${e('promo')} <b>Diskon</b>  ➜  <b>${p.value}%</b> pembelian berikutnya`,
          `${e('users')} <b>Kuota</b>  ➜  <b>${left}</b> orang pertama`
        )
      ) +
      `${e('info')} <b>Cara klaim</b>\n` +
      bq(
        rows(
          `1. Buka bot${d.botUser ? ` @${esc(d.botUser)}` : ''}`,
          `2. Pilih menu <b>Code Promo</b>`,
          `3. Kirim kode <code>${esc(p.code)}</code>`
        )
      ) +
      `${e('loading')} <i>Cepat klaim sebelum kuota habis!</i>`
    );
  },

  delivery(items) {
    const rowsData = items.map((x, i) => [`<b>#${i + 1}</b>`, `<code>${esc(x)}</code>`]);
    return (
      `${title('success', 'Pesanan Terkirim')}\n` +
      table('gift', 'Data Produk Kamu', rowsData, { cols: ['No', 'Data Akun / Lisensi'] }) +
      hint('Simpan data ini baik-baik &amp; jangan dibagikan kepada siapa pun.')
    );
  },

  /** Pengiriman produk bertipe link (channel / grup). */
  deliveryLink(link, name) {
    return (
      `${title('success', 'Pesanan Terkirim')}\n` +
      table('gift', 'Akses Produk Kamu', [
        [`${e('box')} Produk`, `<b>${esc(name)}</b>`],
        [`${e('globe')} Link Akses`, esc(link)],
      ]) +
      hint('Tekan <b>Buka Link</b> untuk bergabung. Untuk konfirmasi lebih lanjut, chat owner lewat tombol di bawah.')
    );
  },

  /** Pengiriman akun panel Pterodactyl/Reviactyl yang baru dibuat. */
  deliveryPanel(i) {
    return (
      `${title('success', 'Panel Aktif')}\n` +
      `${e('gift')} <b>Panel server kamu sudah aktif dan siap digunakan!</b>\n` +
      table('server', 'Spesifikasi &amp; Kredensial Panel', [
        [`${e('server')} Paket`, `<b>${esc(i.profileLabel)}</b>${i.modeLabel ? ` • <b>${esc(i.modeLabel)}</b>` : ''} • ${esc(cat.specText(i))}`],
        [`${e('globe')} URL Login`, esc(i.domain)],
        [`${e('profile')} Username`, `<code>${esc(i.username)}</code>`],
        [`${e('lock')} Password`, `<code>${esc(i.password)}</code>`],
      ]) +
      hint('Segera ganti password setelah login. Server menyala otomatis setelah instalasi selesai (±1–5 menit).')
    );
  },

  /** Caption pengiriman produk bertipe file. */
  deliveryFile(name) {
    return (
      `${title('success', 'Pesanan Terkirim')}\n` +
      table('gift', 'File Produk Kamu', [[`${e('box')} Nama File`, `<b>${esc(name)}</b>`]]) +
      hint('Unduh dan simpan file ini baik-baik.')
    );
  },

  /** Dikirim ke pembeli setelah order dibuat dan menunggu konfirmasi Owner. */
  orderWaiting(o) {
    return (
      `${title('loading', 'Menunggu Konfirmasi')}\n` +
      table('receipt', 'Detail Pesanan', [
        [`${e('receipt')} ID Order`, `<code>${o.id}</code>`],
        [`${e('box')} Produk`, `<b>${esc(o.productName)}</b> x${o.qty}`],
        ...(o.panelUsername ? [[`${e('profile')} Username Panel`, `<code>${esc(o.panelUsername)}</code>`]] : []),
        ...(o.vpsHostname ? [[`${e('server')} Hostname VPS`, `<code>${esc(o.vpsHostname)}</code>`]] : []),
        ...(o.panelModeLabel ? [[`${e('server')} Mode Panel`, `<b>${esc(o.panelModeLabel)}</b>`]] : []),
        [`${e('money')} Total`, `<b>${rupiah(o.total)}</b>`],
        ...(o.method === 'saldo' ? [[`${e('wallet')} Status Saldo`, 'Sudah dipotong (otomatis kembali bila ditolak)']] : []),
      ]) +
      hint('Owner sudah menerima notifikasi. Produk dikirim otomatis begitu order dikonfirmasi.')
    );
  },

  paymentInfo(total, orderId, label = 'Total Bayar', code) {
    const list = settings.payment().methods;
    const methodRows = list.length
      ? list.map((m) => [`${e('money')} <b>${esc(m.name)}</b>`, `<code>${esc(m.number)}</code>${m.holder ? ` (${esc(m.holder)})` : ''}`])
      : [[`${e('warning')} Info`, 'Belum ada rekening yang diatur. Hubungi owner.']];
    return (
      `${title('money', 'Instruksi Pembayaran')}\n` +
      table('receipt', 'Tagihan Order', [
        [`${e('receipt')} ID Order`, `<code>${orderId}</code>`],
        [`${e('star')} ${label}`, `<b>${rupiah(total)}</b>`],
        ...(code ? [[`${e('warning')} Kode Unik`, `<b>${code}</b> (Transfer PERSIS <b>${rupiah(total)}</b>)`]] : []),
      ]) +
      table('wallet', 'Rekening / E-Wallet Tujuan', methodRows, { cols: ['Metode', 'Nomor / Rekening'] }) +
      `\n${e('proof')} Setelah transfer, <b>kirim foto bukti pembayaran</b> langsung di chat ini.` +
      footer('Order diproses otomatis setelah Owner mengonfirmasi')
    );
  },

  /** Halaman pembayaran QRIS otomatis Pakasir (caption foto QR). */
  pakasirInfo(o) {
    return (
      `${title('money', 'Bayar Otomatis (QRIS)')}\n` +
      table('receipt', 'Detail Tagihan QRIS', [
        [`${e('receipt')} ID Order`, `<code>${o.id}</code>`],
        [`${e('star')} Total Bayar`, `<b>${rupiah(o.payAmount || o.total)}</b>${o.pakasir?.fee ? ` <i>(termasuk biaya ${rupiah(o.pakasir.fee)})</i>` : ''}`],
        ...(o.pakasir?.expiredAt ? [[`${e('loading')} Berlaku Sampai`, `<b>${dateID(o.pakasir.expiredAt)}</b>`]] : []),
      ]) +
      `\n${e('info')} Scan QR di atas dengan e-wallet / m-banking, bayar <b>PERSIS ${rupiah(o.payAmount || o.total)}</b>.\n` +
      `${e('success')} Pembayaran <b>terdeteksi otomatis</b> — tanpa bukti. Produk/saldo masuk sendiri dalam beberapa detik.`
    );
  },

  /** Halaman pembayaran QRIS (dikirim sebagai caption foto QRIS). */
  qrisInfo(total, orderId, label = 'Total Bayar', code) {
    return (
      `${title('money', 'Pembayaran QRIS')}\n` +
      table('receipt', 'Detail Tagihan QRIS', [
        [`${e('receipt')} ID Order`, `<code>${orderId}</code>`],
        [`${e('star')} ${label}`, `<b>${rupiah(total)}</b>${code ? ` <i>(kode unik ${code})</i>` : ''}`],
      ]) +
      `\n${e('info')} Scan QRIS di atas dengan e-wallet / m-banking, bayar <b>PERSIS ${rupiah(total)}</b>. Nominal beda = tidak bisa dicek / ditolak.\n` +
      `${e('proof')} Setelah bayar, <b>kirim foto bukti pembayaran</b> di chat ini.`
    );
  },

  ownerOrderNotif(o, user, delivered) {
    const c = cat.getCategory(o.category);
    return (
      `${title('bell', delivered ? 'Order Masuk (Otomatis)' : 'Order Baru — Perlu Konfirmasi')}\n` +
      table('profile', 'Informasi Pembeli', [
        [`${e('receipt')} ID Order`, `<code>${o.id}</code>`],
        [`${e('profile')} Nama User`, `<b>${esc(user.name)}</b>${user.username ? ' @' + esc(user.username) : ''}`],
        [`${e('info')} ID Telegram`, `<code>${user.id}</code>`],
      ]) +
      table('box', 'Rincian Pesanan', [
        o.type === 'topup' ? [`${e('box')} Jenis`, '<b>Top Up Saldo</b>'] : [`${e('box')} Produk`, `<b>${esc(o.productName)}</b> x${o.qty}`],
        ...(o.type !== 'topup' && c ? [[`${e('info')} Kategori`, `<b>${esc(c.name)}</b>`]] : []),
        ...(o.panelUsername ? [[`${e('profile')} Username Panel`, `<code>${esc(o.panelUsername)}</code>`]] : []),
        ...(o.vpsHostname ? [[`${e('server')} Hostname VPS`, `<code>${esc(o.vpsHostname)}</code>`]] : []),
        ...(o.panelModeLabel ? [[`${e('server')} Mode Panel`, `<b>${esc(o.panelModeLabel)}</b>`]] : []),
        [`${e('money')} Total`, `<b>${rupiah(o.total)}</b>`],
        ...(o.payAmount && !delivered ? [[`${e('warning')} Nominal Mutasi`, `<b>${rupiah(o.payAmount)}</b> (kode unik ${o.uniqueCode})`]] : []),
        [`${e('star')} Metode`, `<b>${o.method === 'pakasir' ? 'QRIS Otomatis (Pakasir)' : methodLabel(o.method)}</b>`],
        ...(!delivered && o.method === 'saldo' ? [[`${e('wallet')} Saldo`, 'User sudah dipotong']] : []),
      ])
    );
  },

  tools: () =>
    `${title('tools', 'Menu Tools')}\n${e('fire')} Kumpulan utilitas &amp; alat bantu gratis untuk kamu:\n` +
    table(
      'tools',
      'Daftar Fitur Tools',
      [
        [`${e('server')} Auto Install Pterodactyl`, 'Deploy panel otomatis via SSH'],
        [`${e('download')} Media Downloader`, 'TikTok, YouTube &amp; Instagram'],
        [`${e('globe')} Info IP &amp; Domain`, 'Cek DNS, ISP &amp; lokasi server'],
        [`${e('ping')} Cek Status Server`, 'Ping &amp; monitoring port aktif'],
        ...(require('./cloudflare').enabled() ? [[`${e('globe')} Buat Subdomain`, 'Subdomain Cloudflare instan']] : []),
      ],
      { cols: ['Fitur', 'Kegunaan'] }
    ) +
    footer('Pilih tool yang ingin digunakan di bawah'),

  wallet(user) {
    return (
      `${title('wallet', 'Saldo & Top Up')}\n` +
      table('wallet', 'Dompet Digital', [
        [`${e('profile')} Pemilik`, `<b>${esc(user.name || 'Member')}</b>`],
        [`${e('wallet')} Saldo Tersedia`, `<b>${rupiah(user.balance)}</b>`],
      ]) +
      hint('Top up saldo melalui QRIS Otomatis atau Transfer Manual untuk checkout instan.')
    );
  },

  promoPrompt: () =>
    `${title('promo', 'Code Promo')}\n${e('promo')} Kirim <b>kode promo</b> yang dibagikan Owner di channel resmi.\n` +
    table('gift', 'Panduan Klaim', [
      [`${e('check')} Contoh Kode`, '<code>HEMAT10</code>'],
      [`${e('info')} Ketentuan`, 'Berlaku selama kuota masih tersedia'],
    ]) +
    footer('Diskon atau bonus saldo langsung aktif setelah kode terverifikasi'),

  profile(user, orderCount) {
    return (
      `${title('profile', 'Profil Saya')}\n` +
      table('profile', 'Identitas Akun', [
        [`${e('profile')} Nama`, `<b>${esc(user.name)}</b>`],
        [`${e('info')} ID Telegram`, `<code>${user.id}</code>`],
      ]) +
      table('wallet', 'Statistik &amp; Saldo', [
        [`${e('wallet')} Saldo Aktif`, `<b>${rupiah(user.balance)}</b>`],
        [`${e('promo')} Diskon Aktif`, `<b>${user.discount ? `${esc(user.discount.code)} (${user.discount.percent}%)` : '-'}</b>`],
        [`${e('receipt')} Total Transaksi`, `<b>${orderCount}</b> order`],
      ]) +
      footer('Gunakan menu di bawah untuk kembali ke halaman utama')
    );
  },

  history(orders) {
    if (!orders.length) return `${title('history', 'Riwayat Transaksi')}\n${e('info')} Belum ada transaksi. Yuk belanja pertamamu!`;
    const rowsData = orders.map((o) => {
      const [ic, lbl] = STATUS[o.status] || ['info', esc(o.status)];
      const item = o.type === 'topup' ? 'Top Up Saldo' : `${esc(o.productName)} x${o.qty}`;
      return [`<code>${o.id}</code> • ${item}`, `${e(ic)} <b>${rupiah(o.total)}</b> (${lbl})`];
    });
    return (
      `${title('history', 'Riwayat Transaksi')}\n` +
      table('history', `${orders.length} Transaksi Terakhir`, rowsData, { cols: ['Order', 'Total &amp; Status'] }) +
      footer('Menampilkan riwayat transaksi terbaru akun kamu')
    );
  },

  adminPanel(stats) {
    return (
      `${title('admin', 'Control Admin')}\n` +
      table('stats', 'Ringkasan Toko', [
        [`${e('users')} Total Pengguna`, `<b>${stats.users}</b> user`],
        [`${e('box')} Total Produk`, `<b>${stats.products}</b> produk (stok ${stats.stock})`],
        [`${e('receipt')} Order Lunas`, `<b>${stats.paidOrders}</b> transaksi`],
        [`${e('money')} Total Omzet`, `<b>${rupiah(stats.revenue)}</b>`],
      ]) +
      footer('Pilih panel pengelolaan admin di bawah')
    );
  },

  /** Halaman untuk user saat mode maintenance aktif. m = settings.maintenance(). */
  maintenance(m) {
    const left = m.until ? Math.max(1, Math.ceil((m.until - Date.now()) / 60000)) : 0;
    const leftText = left >= 120 ? `±${Math.round(left / 60)} jam lagi` : left >= 60 ? '±1 jam lagi' : `±${left} menit lagi`;
    return (
      `${title('tools', 'Maintenance')}\n` +
      table('tools', 'Pemberitahuan Sistem', [
        [`${e('warning')} Status`, '<b>Bot sedang dalam pemeliharaan</b>'],
        [`${e('info')} Keterangan`, esc(m.message || 'Kami sedang melakukan peningkatan sistem agar layanan makin cepat & stabil. Mohon coba lagi nanti.')],
        ...(m.until ? [[`${e('loading')} Estimasi Selesai`, `<b>${dateID(m.until)}</b> (${leftText})`]] : []),
      ]) +
      hint('Pembayaran yang sudah masuk tetap diproses otomatis. Kamu akan diberi tahu saat bot aktif lagi.')
    );
  },

  banned: () => `${e('lock')} <b>Akun diblokir</b>\nAkun kamu tidak bisa memakai bot ini. Hubungi owner bila ini keliru.`,
  cancelled: () => `${e('close')} Dibatalkan.`,
};

module.exports = {
  esc,
  rupiah,
  bq,
  bqx,
  table,
  richBlock,
  divider,
  profileLook,
  short,
  productLabel,
  pairRows,
  title,
  footer,
  dateID,
  btn,
  kb,
  reply,
  show,
  send,
  live,
  NOKB,
  sendPost,
  methodLabel,
  initBanner,
  applyBanner,
  toast,
  k,
  t,
  HTML,
};
