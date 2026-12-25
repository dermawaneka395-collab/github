/**
 * handlers/adminExtra.js — Fitur kontrol tambahan Control Admin (callback berawalan "adx:", state "admin.x.*"):
 *  - Tambah Cepat produk (banyak produk dalam satu pesan)
 *  - Pindah kategori, duplikat, sembunyikan produk
 *  - Stok massal dari file .txt
 *  - Sembunyikan / urutkan kategori
 *  - Ubah harga massal per kategori (+ batalkan)
 *  - Notifikasi & laporan harian
 *  - Kelola Staff (admin tambahan, hak terbatas: kelola produk + setujui order)
 */
const db = require('../database/db');
const state = require('./state');
const rm = require('./richMessage');
const cat = require('./catalog');
const admin = require('./adminHandler');
const notify = require('./ownerNotify');
const { e } = require('../emoji');

const { btn, kb } = rm;
const { ask, normalizeLink } = admin;

// Aksi yang boleh dipakai staff (sisanya khusus owner)
const STAFF_OK = /^adx:(q|mv|mvt|dup|ph|sf):/;

/** "25000" / "25.000" / "Rp25rb" / "25k" / "1,5jt" -> angka (NaN bila tidak valid). */
function parsePrice(text) {
  const t = String(text || '').toLowerCase().replace(/rp\.?/g, '').trim();
  const m = t.match(/^(\d+(?:[.,]\d+)?)\s*(k|rb|ribu|jt|juta)$/);
  if (m) return Math.round(parseFloat(m[1].replace(',', '.')) * (/^(jt|juta)$/.test(m[2]) ? 1e6 : 1e3));
  return state.parseAmount(t);
}

const backCat = (id) => rm.k.backAndCancel(`adm:c:${id}`);

// ---------- Tambah Cepat ----------
const quickHelp = (c) => {
  const fmt =
    c.type === 'link'
      ? `<code>Nama | Harga | ${c.linkLabel || 'link'} | Deskripsi</code>`
      : `<code>Nama | Harga | Deskripsi</code>`;
  const ex =
    c.type === 'link'
      ? `<code>Channel Premium | 25rb | https://t.me/namachannel | Akses 1 bulan</code>`
      : `<code>VPS 2GB Singapore | 50rb | 2 vCPU, 2GB RAM</code>\n<code>VPS 4GB Singapore | 95rb | 4 vCPU, 4GB RAM</code>`;
  return (
    `${e('fire')} <b>Tambah Cepat — ${rm.esc(c.name)}</b>\nKirim <b>satu produk per baris</b>:\n${fmt}\n` +
    `Harga boleh <code>25000</code>, <code>25.000</code>, <code>25rb</code>, atau <code>25k</code>. Deskripsi boleh dikosongkan.\n\nContoh:\n${ex}` +
    (c.type === 'file' ? `\n\n<i>File produk diunggah setelahnya lewat menu produk (Ganti File).</i>` : '') +
    (c.type === 'stock' ? `\n\n<i>Stok diisi setelahnya lewat menu produk.</i>` : '')
  );
};

async function quickAdd(ctx, d, text) {
  const c = cat.getCategory(d.cat);
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const made = [];
  const errs = [];
  lines.forEach((line, i) => {
    const parts = line.split('|').map((x) => x.trim());
    const name = (parts[0] || '').slice(0, 80);
    const price = parsePrice(parts[1]);
    if (!name) return errs.push(`Baris ${i + 1}: nama kosong`);
    if (!(price > 0)) return errs.push(`Baris ${i + 1}: harga tidak valid`);
    let link;
    let desc;
    if (c.type === 'link') {
      link = normalizeLink(parts[2]);
      if (!link) return errs.push(`Baris ${i + 1}: link tidak valid`);
      desc = parts.slice(3).join(' | ');
    } else desc = parts.slice(2).join(' | ');
    const id = db.nextProductId();
    db.data.products[id] = { id, name, price, description: desc || '', category: c.id, type: c.type, stock: [], ...(link ? { link } : {}) };
    made.push(name);
  });
  if (made.length) {
    db.save();
    state.clear(ctx.from.id);
  }
  const msg =
    (made.length ? `${e('success')} <b>${made.length}</b> produk ditambahkan ke <b>${rm.esc(c.name)}</b>:\n${rm.bq(made.map((n) => rm.esc(n)).join('\n'))}` : '') +
    (errs.length ? `\n${e('error')} <b>Dilewati:</b>\n${rm.bq(errs.slice(0, 10).map(rm.esc).join('\n'))}` : '') +
    (made.length && c.type === 'file' ? `\n<i>Jangan lupa unggah file tiap produk.</i>` : '') +
    (made.length && c.type === 'stock' ? `\n<i>Isi stok lewat menu produk.</i>` : '');
  if (!made.length) return rm.reply(ctx, `${msg}\nPeriksa format lalu kirim ulang:`, backCat(c.id));
  return rm.reply(ctx, msg, rm.k.back(`adm:c:${c.id}`, 'Lihat Kategori'));
}

// ---------- Harga massal ----------
/** "+10%" "-5%" "+5000" "-2000" "=25000" -> operasi, atau null. */
function parseOp(text) {
  const t = String(text || '').trim().replace(/\s+/g, '');
  let m = t.match(/^=(\d+)$/);
  if (m) return { kind: 'set', v: Number(m[1]) };
  m = t.match(/^([+-])(\d+(?:[.,]\d+)?)(%?)$/);
  if (!m) return null;
  const v = parseFloat(m[2].replace(',', '.'));
  if (!(v > 0)) return null;
  return { kind: m[3] ? 'pct' : 'add', v: m[1] === '-' ? -v : v };
}
function applyOp(price, op) {
  let r;
  if (op.kind === 'set') r = op.v;
  else if (op.kind === 'add') r = price + op.v;
  else {
    const raw = price * (1 + op.v / 100);
    r = raw >= 1000 ? Math.round(raw / 100) * 100 : Math.round(raw);
  }
  return Math.max(1, Math.round(r));
}
const opLabel = (op) => (op.kind === 'set' ? `semua harga = ${rm.rupiah(op.v)}` : op.kind === 'add' ? `${op.v > 0 ? '+' : '-'}${rm.rupiah(Math.abs(op.v))}` : `${op.v > 0 ? '+' : ''}${op.v}%`);

// ---------- Tampilan: Notifikasi & Staff ----------
async function showNotify(ctx) {
  const n = db.data.settings.notify;
  const onoff = (b) => (b ? '✅ ON' : '⛔ OFF');
  await rm.show(
    ctx,
    `${rm.title('bell', 'Notifikasi & Laporan')}\n` +
      rm.bq(
        `${e('stats')} Laporan harian: <b>${onoff(n.daily)}</b> • jam <b>${String(n.hour).padStart(2, '0')}:00 WIB</b>\n` +
          `${e('warning')} Peringatan stok menipis: <b>${onoff(n.low)}</b> • batas <b>≤ ${n.threshold}</b>\n` +
          `${e('receipt')} Order baru & bukti bayar: <b>selalu</b> dikirim ke owner + staff`
      ),
    kb([
      [btn(`Laporan Harian ${onoff(n.daily)}`, { data: 'adx:nt:daily', style: n.daily ? 'success' : undefined, emoji: 'stats' }), btn('Ubah Jam', { data: 'adx:nt:hour', emoji: 'history' })],
      [btn(`Stok Menipis ${onoff(n.low)}`, { data: 'adx:nt:low', style: n.low ? 'success' : undefined, emoji: 'warning' }), btn('Ubah Batas', { data: 'adx:nt:thr', emoji: 'edit' })],
      [btn('Kirim Laporan Sekarang', { data: 'adx:nt:now', style: 'primary', emoji: 'broadcast' })],
      [btn('Kembali', { data: 'admin:panel', emoji: 'back' })],
    ])
  );
}

async function showStaff(ctx) {
  const list = Object.values(db.data.staff);
  const rows = list.map((s) => [btn(`Hapus ${rm.short ? rm.short(s.name || s.id, 18) : s.name || s.id}`, { data: `adx:sd:${s.id}`, style: 'danger', emoji: 'trash' })]);
  rows.push([btn('Tambah Staff', { data: 'adx:sa', style: 'success', emoji: 'plus' })]);
  rows.push([btn('Kembali', { data: 'admin:panel', emoji: 'back' })]);
  await rm.show(
    ctx,
    `${rm.title('users', 'Kelola Staff')}\n` +
      rm.bq(list.length ? list.map((s, i) => `${i + 1}. <b>${rm.esc(s.name || '-')}</b> • <code>${s.id}</code>`).join('\n') : 'Belum ada staff.') +
      `\n<i>Staff bisa: kelola produk (tambah, stok, harga, sembunyikan) dan menyetujui/menolak order. Staff TIDAK bisa: saldo, ban, broadcast, promo, pengaturan.</i>`,
    kb(rows)
  );
}

// ---------- Registrasi ----------
function register(bot) {
  bot.action(/^adx:/, async (ctx, next) => {
    const uid = ctx.from.id;
    const ok = state.isOwner(uid) || (state.isStaff(uid) && STAFF_OK.test(ctx.callbackQuery?.data || ''));
    if (!ok) return rm.toast(ctx, 'Akses ditolak', true);
    await ctx.answerCbQuery().catch(() => {});
    return next();
  });

  // ----- Tambah Cepat -----
  bot.action(/^adx:q:(\w+)$/, (ctx) => {
    const c = cat.getCategory(ctx.match[1]);
    if (!c || c.id === 'lainnya' || c.type === 'panel' || c.type === 'vps') return rm.toast(ctx, 'Tambah Cepat tidak tersedia untuk kategori ini', true);
    return ask(ctx, 'admin.x.quick', { cat: c.id }, quickHelp(c), backCat(c.id));
  });

  // ----- Pindah kategori -----
  bot.action(/^adx:mv:([^:]+)$/, async (ctx) => {
    const p = db.data.products[ctx.match[1]];
    if (!p) return rm.toast(ctx, 'Produk tidak ditemukan', true);
    const cur = cat.getCategory(p.category);
    const targets = cat.list().filter((c) => c.id !== p.category && c.type === cat.typeOf(p) && !!c.tgacc === !!cur?.tgacc);
    if (!targets.length) return rm.toast(ctx, 'Tidak ada kategori lain bertipe sama. Buat kategori baru dulu.', true);
    await rm.show(
      ctx,
      `${e('refresh')} Pindahkan <b>${rm.esc(p.name)}</b> ke kategori:\n<i>Hanya kategori bertipe ${cat.typeLabel(cat.typeOf(p))} yang ditampilkan.</i>`,
      kb([...rm.pairRows(targets.map((c) => btn(c.name, { data: `adx:mvt:${p.id}:${c.id}`, style: 'primary', emoji: c.emoji }))), [btn('Batal', { data: `adm:p:${p.id}`, emoji: 'back' })]])
    );
  });
  bot.action(/^adx:mvt:([^:]+):(\w+)$/, async (ctx) => {
    const p = db.data.products[ctx.match[1]];
    const c = cat.list().find((x) => x.id === ctx.match[2]);
    if (!p || !c || c.type !== cat.typeOf(p)) return rm.toast(ctx, 'Tidak valid', true);
    p.category = c.id;
    db.save();
    await rm.toast(ctx, `Dipindah ke ${c.name}`);
    await admin.showProduct(ctx, p.id);
  });

  // ----- Duplikat -----
  bot.action(/^adx:dup:([^:]+)$/, async (ctx) => {
    const p = db.data.products[ctx.match[1]];
    if (!p) return rm.toast(ctx, 'Produk tidak ditemukan', true);
    const id = db.nextProductId();
    const copy = { ...p, id, name: `${p.name} (Salinan)`.slice(0, 80), stock: [], hidden: false };
    delete copy.lowNotified;
    db.data.products[id] = copy;
    db.save();
    await rm.toast(ctx, 'Produk diduplikat (stok tidak ikut disalin)');
    await admin.showProduct(ctx, id);
  });

  // ----- Sembunyikan / tampilkan produk -----
  bot.action(/^adx:ph:([^:]+)$/, async (ctx) => {
    const p = db.data.products[ctx.match[1]];
    if (!p) return rm.toast(ctx, 'Produk tidak ditemukan', true);
    p.hidden = !p.hidden;
    db.save();
    await rm.toast(ctx, p.hidden ? 'Produk disembunyikan' : 'Produk ditampilkan');
    await admin.showProduct(ctx, p.id);
  });

  // ----- Stok dari file .txt -----
  bot.action(/^adx:sf:([^:]+)$/, (ctx) => {
    const p = db.data.products[ctx.match[1]];
    if (!p || cat.typeOf(p) !== 'stock') return rm.toast(ctx, 'Produk tidak valid', true);
    return ask(ctx, 'admin.x.stockfile', { id: p.id }, `${e('download')} Kirim file <b>.txt</b> sebagai dokumen.\n<b>Satu baris = satu item</b> (maks 2 MB). Baris ganda / yang sudah ada otomatis dilewati.`, rm.k.backAndCancel(`adm:p:${p.id}`));
  });

  // ----- Kategori: sembunyikan & urutkan -----
  bot.action(/^adx:ch:(\w+)$/, async (ctx) => {
    const c = db.data.categories.find((x) => x.id === ctx.match[1]);
    if (!c) return rm.toast(ctx, 'Kategori tidak ditemukan', true);
    c.hidden = !c.hidden;
    db.save();
    await rm.toast(ctx, c.hidden ? 'Kategori disembunyikan dari user' : 'Kategori ditampilkan');
    await admin.showCategoryEdit(ctx, c.id);
  });
  bot.action(/^adx:cs:(\w+):(u|d)$/, async (ctx) => {
    const arr = db.data.categories;
    const i = arr.findIndex((x) => x.id === ctx.match[1]);
    const j = ctx.match[2] === 'u' ? i - 1 : i + 1;
    if (i < 0) return rm.toast(ctx, 'Kategori tidak ditemukan', true);
    if (j < 0 || j >= arr.length) return rm.toast(ctx, ctx.match[2] === 'u' ? 'Sudah paling atas' : 'Sudah paling bawah');
    [arr[i], arr[j]] = [arr[j], arr[i]];
    db.save();
    await rm.toast(ctx, 'Urutan diubah');
    await admin.showCategoryEdit(ctx, ctx.match[1]);
  });

  // ----- Harga massal -----
  bot.action(/^adx:bp:(\w+)$/, (ctx) => {
    const c = cat.getCategory(ctx.match[1]);
    if (!c) return rm.toast(ctx, 'Kategori tidak ditemukan', true);
    return ask(
      ctx,
      'admin.x.bp',
      { cat: c.id },
      `${e('money')} <b>Ubah Harga Massal — ${rm.esc(c.name)}</b>\nKirim perubahan untuk <b>semua produk</b> di kategori ini:` +
        rm.bq('<code>+10%</code> naikkan 10%\n<code>-5%</code> turunkan 5%\n<code>+5000</code> tambah Rp5.000\n<code>-2000</code> kurangi Rp2.000\n<code>=25000</code> samakan semua jadi Rp25.000'),
      rm.k.backAndCancel(`adm:ce:${c.id}`)
    );
  });
  bot.action('adx:bpok', async (ctx) => {
    const st = state.get(ctx.from.id);
    if (!st || st.type !== 'admin.x.bpc') return rm.toast(ctx, 'Sesi kedaluwarsa', true);
    const { cat: cid, op } = st.data;
    const prods = cat.productsOf(cid);
    const snapshot = {};
    for (const p of prods) {
      snapshot[p.id] = p.price;
      p.price = applyOp(p.price, op);
    }
    db.data.meta.lastBulkPrice = { cat: cid, prices: snapshot, at: Date.now() };
    db.save();
    state.clear(ctx.from.id);
    await rm.show(ctx, `${e('success')} Harga <b>${prods.length}</b> produk diubah (${rm.esc(opLabel(op))}).`, kb([
      [btn('Batalkan Perubahan', { data: 'adx:bpundo', style: 'danger', emoji: 'refresh' })],
      [btn('Lihat Kategori', { data: `adm:c:${cid}`, emoji: 'box' })],
    ]));
  });
  bot.action('adx:bpundo', async (ctx) => {
    const snap = db.data.meta.lastBulkPrice;
    if (!snap) return rm.toast(ctx, 'Tidak ada perubahan untuk dibatalkan', true);
    let n = 0;
    for (const [id, price] of Object.entries(snap.prices)) {
      if (db.data.products[id]) {
        db.data.products[id].price = price;
        n++;
      }
    }
    delete db.data.meta.lastBulkPrice;
    db.save();
    await rm.show(ctx, `${e('success')} Harga <b>${n}</b> produk dikembalikan seperti semula.`, rm.k.back(`adm:c:${snap.cat}`, 'Lihat Kategori'));
  });

  // ----- Notifikasi & laporan -----
  bot.action('adx:nt', showNotify);
  bot.action(/^adx:nt:(daily|low)$/, async (ctx) => {
    const n = db.data.settings.notify;
    n[ctx.match[1]] = !n[ctx.match[1]];
    db.save();
    await showNotify(ctx);
  });
  bot.action('adx:nt:hour', (ctx) => ask(ctx, 'admin.x.nthour', {}, `${e('history')} Kirim <b>jam</b> laporan harian (0-23, WIB), contoh: <code>21</code>`, rm.k.backAndCancel('adx:nt')));
  bot.action('adx:nt:thr', (ctx) => ask(ctx, 'admin.x.ntthr', {}, `${e('warning')} Kirim <b>batas stok menipis</b> (angka). Peringatan dikirim saat stok ≤ angka ini. Contoh: <code>3</code>`, rm.k.backAndCancel('adx:nt')));
  bot.action('adx:nt:now', async (ctx) => {
    await rm.send(ctx.telegram, ctx.chat.id, notify.buildReport());
  });

  // ----- Staff -----
  bot.action('adx:staff', showStaff);
  bot.action('adx:sa', (ctx) => ask(ctx, 'admin.x.staffadd', {}, `${e('users')} Kirim <b>ID Telegram</b> calon staff.\n<i>Dia harus sudah pernah /start bot ini.</i>`, rm.k.backAndCancel('adx:staff')));
  bot.action(/^adx:sd:(\d+)$/, async (ctx) => {
    delete db.data.staff[ctx.match[1]];
    db.save();
    await rm.toast(ctx, 'Staff dihapus');
    await showStaff(ctx);
  });
}

// ---------- Input teks ----------
async function onText(ctx, st) {
  const text = ctx.message.text?.trim() ?? '';
  const d = st.data;
  const uid = ctx.from.id;
  if (!state.isOwner(uid) && !/^admin\.x\.(quick|stockfile)$/.test(st.type)) {
    state.clear(uid);
    return rm.reply(ctx, `${e('error')} Akses ditolak.`);
  }

  switch (st.type) {
    case 'admin.x.quick':
      return quickAdd(ctx, d, text);

    case 'admin.x.stockfile':
      return rm.reply(ctx, `${e('error')} Kirim sebagai <b>file .txt</b> (dokumen), bukan teks.`, rm.k.backAndCancel(`adm:p:${d.id}`));

    case 'admin.x.bp': {
      const op = parseOp(text);
      if (!op) return rm.reply(ctx, `${e('error')} Format salah. Contoh: <code>+10%</code>, <code>-5000</code>, <code>=25000</code>. Coba lagi:`, rm.k.backAndCancel(`adm:ce:${d.cat}`));
      const prods = cat.productsOf(d.cat);
      if (!prods.length) return rm.reply(ctx, `${e('error')} Kategori ini belum punya produk.`, rm.k.back(`adm:ce:${d.cat}`));
      state.set(uid, 'admin.x.bpc', { cat: d.cat, op });
      const lines = prods.slice(0, 12).map((p) => `${rm.esc(rm.short(p.name, 26))}: ${rm.rupiah(p.price)} ➜ <b>${rm.rupiah(applyOp(p.price, op))}</b>`).join('\n');
      return rm.reply(ctx, `${e('money')} <b>Pratinjau</b> (${rm.esc(opLabel(op))}) — ${prods.length} produk\n${rm.bq(lines + (prods.length > 12 ? `\n… +${prods.length - 12} produk lain` : ''))}`, kb([
        [btn('Terapkan', { data: 'adx:bpok', style: 'success', emoji: 'check' })],
        [btn('Batal', { data: `adm:ce:${d.cat}`, style: 'danger', emoji: 'close' })],
      ]));
    }
    case 'admin.x.bpc':
      return rm.reply(ctx, `${e('error')} Tekan tombol <b>Terapkan</b> atau <b>Batal</b> di atas.`, rm.k.backAndCancel(`adm:ce:${d.cat}`));

    case 'admin.x.nthour': {
      const h = Number(text);
      if (!Number.isInteger(h) || h < 0 || h > 23) return rm.reply(ctx, `${e('error')} Kirim angka 0-23. Coba lagi:`, rm.k.backAndCancel('adx:nt'));
      db.data.settings.notify.hour = h;
      db.save();
      state.clear(uid);
      return rm.reply(ctx, `${e('success')} Laporan harian dikirim jam <b>${String(h).padStart(2, '0')}:00 WIB</b>.`, rm.k.back('adx:nt', 'Notifikasi'));
    }
    case 'admin.x.ntthr': {
      const n = Number(text);
      if (!Number.isInteger(n) || n < 0 || n > 1000) return rm.reply(ctx, `${e('error')} Kirim angka 0-1000. Coba lagi:`, rm.k.backAndCancel('adx:nt'));
      db.data.settings.notify.threshold = n;
      db.save();
      state.clear(uid);
      return rm.reply(ctx, `${e('success')} Peringatan dikirim saat stok ≤ <b>${n}</b>.`, rm.k.back('adx:nt', 'Notifikasi'));
    }

    case 'admin.x.staffadd': {
      const id = text.replace(/\D/g, '');
      const u = db.data.users[id];
      if (!id) return rm.reply(ctx, `${e('error')} Kirim ID berupa angka. Coba lagi:`, rm.k.backAndCancel('adx:staff'));
      if (state.isOwner(id)) return rm.reply(ctx, `${e('error')} Dia sudah owner.`, rm.k.backAndCancel('adx:staff'));
      if (!u) return rm.reply(ctx, `${e('error')} User itu belum pernah memakai bot. Minta dia kirim /start ke bot dulu, lalu coba lagi:`, rm.k.backAndCancel('adx:staff'));
      db.data.staff[id] = { id: u.id, name: u.name || u.username || String(u.id), addedAt: Date.now() };
      db.save();
      state.clear(uid);
      ctx.telegram.sendMessage(u.id, `${e('admin')} Kamu sekarang <b>staff</b> toko ini. Buka /start → <b>Control Admin</b> untuk kelola produk dan menyetujui order.`, { parse_mode: 'HTML' }).catch(() => {});
      return rm.reply(ctx, `${e('success')} <b>${rm.esc(db.data.staff[id].name)}</b> ditambahkan sebagai staff.`, rm.k.back('adx:staff', 'Kelola Staff'));
    }
    default:
      return null;
  }
}

// ---------- Dokumen (.txt stok) ----------
async function onDocument(ctx, st) {
  const doc = ctx.message.document;
  const uid = ctx.from.id;
  const p = db.data.products[st.data.id];
  const back = rm.k.backAndCancel(`adm:p:${st.data.id}`);
  if (!p) return state.clear(uid);
  if (!doc || !/\.txt$/i.test(doc.file_name || '') ) return rm.reply(ctx, `${e('error')} Kirim file berekstensi <b>.txt</b>.`, back);
  if (doc.file_size > 2 * 1024 * 1024) return rm.reply(ctx, `${e('error')} File terlalu besar (maks 2 MB).`, back);
  let body;
  try {
    const link = await ctx.telegram.getFileLink(doc.file_id);
    const res = await fetch(String(link));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    body = await res.text();
  } catch (err) {
    return rm.reply(ctx, `${e('error')} Gagal membaca file: ${rm.esc(err.message)}`, back);
  }
  const seen = new Set(p.stock);
  const added = [];
  let dup = 0;
  for (const raw of body.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (seen.has(line)) {
      dup++;
      continue;
    }
    seen.add(line);
    added.push(line);
  }
  p.stock.push(...added);
  db.save();
  state.clear(uid);
  return rm.reply(ctx, `${e('success')} <b>+${added.length}</b> stok ditambahkan${dup ? ` (${dup} baris ganda dilewati)` : ''}.\nTotal stok <b>${rm.esc(p.name)}</b>: <b>${p.stock.length}</b>`, rm.k.back(`adm:p:${p.id}`));
}

module.exports = { register, onText, onDocument, parsePrice, parseOp, applyOp };
