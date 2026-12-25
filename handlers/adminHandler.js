/**
 * handlers/adminHandler.js — Control Admin (khusus ID di config.ownerIds)
 *
 * Fitur: statistik, kelola produk (tambah/ubah harga/deskripsi/stok/hapus),
 * kelola promo, broadcast, atur saldo user, ban/unban, cek ID custom emoji (/emojiid).
 */
const db = require('../database/db');
const state = require('./state');
const rm = require('./richMessage');
const promo = require('./promoHandler');
const cat = require('./catalog');
const panel = require('./panelProvisioner');
const vpsDo = require('./digitalocean');
const config = require('../config');
const sched = require('./scheduledBroadcast');
const { e } = require('../emoji');

const { btn, kb } = rm;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CANCEL = rm.k.backAndCancel('admin:panel');

function stats() {
  const products = Object.values(db.data.products);
  const orders = Object.values(db.data.orders);
  const paid = orders.filter((o) => o.status === 'paid');
  return {
    users: Object.keys(db.data.users).length,
    products: products.length,
    stock: products.reduce((a, p) => a + p.stock.length, 0),
    paidOrders: paid.filter((o) => o.type === 'product').length,
    revenue: paid.filter((o) => o.type === 'product').reduce((a, o) => a + o.total, 0),
    topups: paid.filter((o) => o.type === 'topup').reduce((a, o) => a + o.total, 0),
    pending: orders.filter((o) => o.status === 'pending').length,
  };
}

const ask = (ctx, type, data, text, keyboard = CANCEL) => {
  state.set(ctx.from.id, type, data);
  return rm.reply(ctx, text, keyboard);
};

// ---------- Tampilan ----------
/** Kelola Produk tahap 1: pilih kategori. */
async function showCategories(ctx) {
  const rows = rm.pairRows(
    cat.categories().map((c) => btn(`${c.hidden ? '🙈 ' : ''}${c.name} (${cat.productsOf(c.id).length})`, { data: `adm:c:${c.id}`, style: 'primary', emoji: c.emoji }))
  );
  if (state.isOwner(ctx.from.id)) rows.push([btn('Tambah Kategori Baru', { data: 'adm:cnew', style: 'success', emoji: 'plus' })]);
  rows.push([btn('Kembali', { data: 'admin:panel', emoji: 'back' })]);
  await rm.show(ctx, `${rm.title('box', 'Kelola Produk')}\nPilih kategori produk utama, atau buat kategori baru:`, kb(rows));
}

// ---------- Kategori (produk utama) ----------
const CAT_TYPES = [
  { type: 'file', label: 'File', desc: 'dikirim sebagai dokumen (zip/apk/dll)', emoji: 'download' },
  { type: 'link', label: 'Link', desc: 'dikirim sebagai link channel/grup', emoji: 'channel' },
  { type: 'stock', label: 'Stok', desc: 'satu baris = satu item (akun/nomor/VPS)', emoji: 'box' },
  { type: 'panel', label: 'Panel Pterodactyl', desc: 'dibuat otomatis lewat API', emoji: 'server' },
];
const catTypes = () => CAT_TYPES.filter((t) => t.type !== 'panel' || Object.keys(config.panelStore?.profiles || {}).length);
const CAT_EMOJIS = ['box', 'cart', 'tools', 'fire', 'download', 'server', 'globe', 'star', 'gift', 'channel', 'broadcast', 'ping', 'admin', 'lock', 'wallet', 'video', 'audio', 'tiktok', 'youtube', 'instagram', 'promo', 'users'];
const CAT_TYPE_HELP = catTypes().map((t) => `• <b>${t.label}</b> — ${t.desc}`).join('\n');
const realCat = (id) => (db.data.categories || []).find((c) => c.id === id);

const emojiPicker = (prefix, backData) =>
  kb([
    ...rm.pairRows(CAT_EMOJIS.map((k) => btn(k, { data: `${prefix}${k}`, emoji: k })), 12),
    [btn('Batal', { data: backData, style: 'danger', emoji: 'close' })],
  ]);

function showCategoryEdit(ctx, id) {
  const c = realCat(id);
  if (!c) return rm.toast(ctx, 'Kategori tidak ditemukan', true);
  const n = cat.productsOf(c.id).length;
  const rows = [
    [btn('Ubah Nama', { data: `adm:cen:${id}`, emoji: 'edit' }), btn('Ubah Emoji', { data: `adm:cem:${id}`, emoji: 'star' })],
    ...(c.type === 'link' ? [[btn('Ubah Label Link', { data: `adm:cel:${id}`, emoji: 'edit' })]] : []),
    [btn(c.hidden ? 'Tampilkan ke User' : 'Sembunyikan dari User', { data: `adx:ch:${id}`, style: c.hidden ? 'success' : undefined, emoji: c.hidden ? 'star' : 'lock' })],
    [btn('Geser Naik', { data: `adx:cs:${id}:u`, emoji: 'back' }), btn('Geser Turun', { data: `adx:cs:${id}:d`, emoji: 'next' })],
    ...(n > 0 ? [[btn('Ubah Harga Massal', { data: `adx:bp:${id}`, style: 'primary', emoji: 'money' })]] : []),
    ...(n === 0 ? [[btn('Ubah Tipe', { data: `adm:cet:${id}`, style: 'primary', emoji: 'refresh' })]] : []),
    [btn('Hapus Kategori', { data: `adm:cd:${id}`, style: 'danger', emoji: 'trash' })],
    [btn('Kembali', { data: `adm:c:${id}`, emoji: 'back' })],
  ];
  return rm.show(
    ctx,
    `${rm.title(c.emoji, 'Kelola Kategori')}\n` +
      rm.bq(
        `${e('info')} Nama: <b>${rm.esc(c.name)}</b>\n` +
          `${e('box')} Tipe: <b>${cat.typeLabel(c.type)}</b>${c.tgacc ? ' (akun Telegram)' : ''}\n` +
          (c.type === 'link' ? `${e('edit')} Label link: <b>${rm.esc(c.linkLabel || 'link')}</b>\n` : '') +
          `${e('stats')} Jumlah produk: <b>${n}</b>` +
          (c.hidden ? `\n🙈 Status: <b>disembunyikan dari user</b>` : '')
      ) +
      (n ? `\n<i>Tipe hanya bisa diubah & kategori hanya bisa dihapus saat tidak ada produk di dalamnya.</i>` : ''),
    kb(rows)
  );
}

/** Simpan kategori baru dari data wizard. */
function finishCategory(ctx, d) {
  const id = db.nextCategoryId(d.name);
  db.data.categories.push({
    id,
    name: d.name,
    emoji: d.emoji || 'box',
    type: d.type,
    ...(d.type === 'link' ? { linkLabel: d.linkLabel || 'link' } : {}),
    ...(d.type === 'stock' && d.tgacc ? { tgacc: true } : {}),
  });
  db.save();
  state.clear(ctx.from.id);
  return rm.show(
    ctx,
    `${e('success')} Kategori <b>${rm.esc(d.name)}</b> dibuat (${cat.typeLabel(d.type)}).\nSekarang kamu bisa menambahkan produk di dalamnya.`,
    kb([[btn('Tambah Produk', { data: `adm:padd:${id}`, style: 'success', emoji: 'plus' })], [btn('Lihat Kategori', { data: `adm:c:${id}`, emoji: 'box' })]])
  );
}

/** Kelola Produk tahap 2: daftar produk dalam kategori + tombol tambah. */
async function showCategory(ctx, catId) {
  const c = cat.getCategory(catId);
  if (!c) return rm.toast(ctx, 'Kategori tidak ditemukan', true);
  const rows = cat.productsOf(c.id).map((p) => [
    btn(`${p.hidden ? '🙈 ' : ''}${rm.productLabel(p)}`, { data: `adm:p:${p.id}`, emoji: 'box' }),
  ]);
  if (c.id !== 'lainnya') {
    rows.push([
      ...(c.type !== 'vps' ? [btn('Tambah Produk', { data: `adm:padd:${c.id}`, style: 'success', emoji: 'plus' })] : [btn('Pengaturan VPS DO', { data: 'adm:v:home', style: 'primary', emoji: 'server' })]),
      ...(!['panel', 'vps'].includes(c.type) ? [btn('Tambah Cepat', { data: `adx:q:${c.id}`, style: 'success', emoji: 'fire' })] : []),
    ]);
    if (state.isOwner(ctx.from.id)) rows.push([btn('Kelola Kategori', { data: `adm:ce:${c.id}`, emoji: 'edit' })]);
  }
  rows.push([btn('Kembali', { data: 'admin:products', emoji: 'back' })]);
  await rm.show(ctx, `${rm.title(c.emoji, c.name)}\nTipe produk: <b>${cat.typeLabel(c.type)}</b>${c.hidden ? '\n🙈 <i>Kategori disembunyikan dari user</i>' : ''}\nPilih produk atau tambah baru:`, kb(rows));
}

async function showProduct(ctx, id) {
  const p = db.data.products[id];
  if (!p) return rm.toast(ctx, 'Produk tidak ditemukan', true);
  const type = cat.typeOf(p);
  const c = cat.getCategory(p.category);
  const isrc = type === 'link' ? (c?.linkLabel || 'link') : '';
  const content =
    type === 'vps'
      ? `${e('server')} Slug DigitalOcean: <code>${rm.esc(p.slug || '-')}</code>\n${e('info')} Spesifikasi: <b>${rm.esc(p.specs || '-')}</b>\n${e('globe')} Region/OS: <b>${rm.esc(vpsDo.region())}</b> • <b>${rm.esc(vpsDo.image())}</b>\n<i>Slug &amp; spesifikasi mengikuti config.js (vpsStore.plans); harga bisa diubah di sini.</i>`
      : type === 'panel'
      ? `${e('server')} Profil: <b>${rm.esc(panel.label(p.profile))}</b> ${panel.isConfigured(p.profile) ? '' : '(<b>belum diisi di config.js</b>)'}\n` +
        `${e('info')} Spesifikasi: <b>${rm.esc(cat.specText(p))}</b>` +
        (panel.hasModes(p.profile) ? `\n${e('tools')} Mode pembeli: <b>${rm.esc(panel.modesOf(p.profile).map((m) => m.label).join(' / '))}</b>` : '')
      : type === 'stock'
      ? `${e('box')} Stok: <b>${p.stock.length}</b>`
      : type === 'link'
        ? `${e('info')} Link: ${p.link ? rm.esc(p.link) : '<b>belum diisi</b>'}`
        : `${e('info')} File: ${p.fileId ? `<b>${rm.esc(p.fileName || 'terupload')}</b>` : '<b>belum diupload</b>'}`;
  const typeRow =
    type === 'vps'
      ? [btn('Pengaturan VPS DO', { data: 'adm:v:home', style: 'primary', emoji: 'server' })]
      : type === 'panel'
      ? [btn('Ubah Spesifikasi', { data: `adm:pspec:${id}`, style: 'success', emoji: 'edit' })]
      : type === 'stock' && c?.tgacc
      ? [btn('Login Akun TG', { data: `adm:tgl:${id}`, style: 'success', emoji: 'plus' }), btn('Impor Session', { data: `adm:tgi:${id}`, style: 'primary', emoji: 'download' })]
      : type === 'stock'
      ? [btn('Tambah Stok', { data: `adm:pstock:${id}`, style: 'success', emoji: 'plus' })]
      : type === 'link'
        ? [btn(`Ubah ${isrc}`, { data: `adm:plink:${id}`, style: 'success', emoji: 'edit' })]
        : [btn('Ganti File', { data: `adm:pfile:${id}`, style: 'success', emoji: 'edit' })];
  const rows = [
    typeRow,
    ...(c?.tgacc ? [[btn('Daftar Akun TG', { data: `adm:tgs:${id}`, style: 'primary', emoji: 'proof' })]] : []),
    [btn('Ubah Harga', { data: `adm:pprice:${id}`, emoji: 'money' }), btn('Ubah Deskripsi', { data: `adm:pdesc:${id}`, emoji: 'edit' })],
    [
      ...(type === 'stock' ? [btn('Kosongkan Stok', { data: `adm:pclear:${id}`, emoji: 'trash' })] : []),
      btn('Hapus Produk', { data: `adm:pdel:${id}`, style: 'danger', emoji: 'trash' }),
    ],
    ...(type === 'stock' && !c?.tgacc ? [[btn('Stok dari File .txt', { data: `adx:sf:${id}`, style: 'primary', emoji: 'download' })]] : []),
    [btn('Pindah Kategori', { data: `adx:mv:${id}`, emoji: 'refresh' }), btn('Duplikat', { data: `adx:dup:${id}`, emoji: 'plus' })],
    [btn(p.hidden ? 'Tampilkan ke User' : 'Sembunyikan', { data: `adx:ph:${id}`, style: p.hidden ? 'success' : undefined, emoji: p.hidden ? 'star' : 'lock' })],
    [btn('Kembali', { data: `adm:c:${p.category || 'lainnya'}`, emoji: 'back' })],
  ];
  await rm.show(
    ctx,
    `${rm.title('box', p.name)}\n` + (p.hidden ? `🙈 <i>Disembunyikan — tidak tampil & tidak bisa dibeli user</i>\n` : '') +
      rm.bq(
        `${e('info')} Kategori: <b>${rm.esc(c?.name || '-')}</b> • Tipe: <b>${cat.typeLabel(type)}</b>\n` +
          `${e('money')} Harga: <b>${rm.rupiah(p.price)}</b>\n` +
          `${content}\n` +
          `${e('edit')} Deskripsi: ${rm.esc(p.description || '-')}`
      ),
    kb(rows)
  );
}

// ---------- Setting Panel Pterodactyl ----------
const PS_FIELDS = {
  domain: { label: 'Domain', prompt: `${e('globe')} Kirim <b>domain panel</b>, contoh: <code>https://panel.domainmu.com</code>` },
  plta: { label: 'PLTA', secret: true, prompt: `${e('lock')} Kirim <b>PLTA</b> (Application API key, diawali <code>ptla_</code> atau <code>rtla_</code>). Pesanmu akan dihapus otomatis.` },
  pltc: { label: 'PLTC', secret: true, prompt: `${e('lock')} Kirim <b>PLTC</b> (Client API key, diawali <code>ptlc_</code> atau <code>rtlc_</code>), atau <code>-</code> untuk mengosongkan. Pesanmu akan dihapus otomatis.` },
  egg: { label: 'Nest & Egg', prompt: `${e('server')} Kirim <b>ID Nest dan ID Egg</b> dalam satu baris, contoh: <code>5 15</code>` },
  loc: { label: 'Lokasi', prompt: `${e('globe')} Kirim <b>ID lokasi</b> node (pisahkan koma bila lebih dari satu), contoh: <code>1</code> atau <code>1,2</code>` },
};

async function showPanelSettings(ctx) {
  const rows = panel.profileKeys().map((k) => [
    btn(`${panel.label(k)} • ${panel.isConfigured(k) ? 'Siap' : 'Belum lengkap'}`, { data: `adm:ps:${k}`, style: 'primary', emoji: 'server' }),
  ]);
  rows.push([btn('Cek Koneksi Semua', { data: 'adm:psc:all', style: 'success', emoji: 'ping' })]);
  rows.push([btn('Kembali', { data: 'admin:settings', emoji: 'back' })]);
  await rm.show(
    ctx,
    `${rm.title('server', 'Setting Panel')}\nAtur domain, PLTA, PLTC, egg & lokasi untuk tiap profil panel:`,
    kb(rows)
  );
}

async function showPanelProfile(ctx, key) {
  const p = panel.profileOf(key);
  if (!p) return rm.toast(ctx, 'Profil tidak ditemukan', true);
  const dom = p.domain && !String(p.domain).startsWith('ISI_') ? rm.esc(p.domain) : '(belum diisi)';
  await rm.show(
    ctx,
    `${rm.title('server', p.label || key)}\n` +
      rm.bq(
        `${e('globe')} Domain: <b>${dom}</b>\n` +
          `${e('lock')} PLTA: <code>${rm.esc(panel.mask(p.plta))}</code>\n` +
          `${e('lock')} PLTC: <code>${rm.esc(panel.mask(p.pltc))}</code>\n` +
          `${e('info')} Nest: <b>${p.nestId}</b> • Egg: <b>${p.eggId}</b>\n` +
          `${e('info')} Lokasi: <b>${rm.esc((p.locationIds || []).join(', ') || '-')}</b>\n` +
          `${e('stats')} Status: <b>${panel.isConfigured(key) ? 'siap dipakai' : 'belum lengkap'}</b>` +
          (panel.hasOverride(key) ? `\n${e('edit')} <i>Sebagian nilai dari Control Admin (menimpa config.js)</i>` : '')
      ),
    kb([
      [btn('Domain', { data: `adm:psf:${key}:domain`, emoji: 'globe' }), btn('PLTA', { data: `adm:psf:${key}:plta`, emoji: 'lock' }), btn('PLTC', { data: `adm:psf:${key}:pltc`, emoji: 'lock' })],
      [btn('Nest & Egg', { data: `adm:psf:${key}:egg`, emoji: 'server' }), btn('Lokasi', { data: `adm:psf:${key}:loc`, emoji: 'globe' })],
      [btn('Cek Koneksi', { data: `adm:psc:${key}`, style: 'success', emoji: 'ping' })],
      ...(panel.hasOverride(key) ? [[btn('Reset ke config.js', { data: `adm:psr:${key}`, style: 'danger', emoji: 'trash' })]] : []),
      [btn('Kembali', { data: 'admin:panelset', emoji: 'back' })],
    ])
  );
}

/** Validasi input satu field -> objek patch untuk profil, atau { error }. */
function parsePanelField(field, text) {
  const t = String(text || '').trim();
  if (field === 'domain') {
    const url = (/^https?:\/\//i.test(t) ? t : `https://${t}`).replace(/\/+$/, '');
    return /^https?:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(url) ? { domain: url } : { error: 'Domain tidak valid. Contoh: https://panel.domainmu.com' };
  }
  if (field === 'plta') return /^[pr]tla_[A-Za-z0-9]{20,}$/.test(t) ? { plta: t } : { error: 'PLTA tidak valid (harus diawali ptla_ atau rtla_).' };
  if (field === 'pltc') {
    if (t === '-') return { pltc: '' };
    return /^[pr]tlc_[A-Za-z0-9]{20,}$/.test(t) ? { pltc: t } : { error: 'PLTC tidak valid (harus diawali ptlc_ atau rtlc_).' };
  }
  if (field === 'egg') {
    const n = t.match(/\d+/g);
    return n && n.length === 2 ? { nestId: Number(n[0]), eggId: Number(n[1]) } : { error: 'Kirim dua angka: ID Nest lalu ID Egg. Contoh: 5 15' };
  }
  if (field === 'loc') {
    const n = t.match(/\d+/g);
    return n && n.length ? { locationIds: n.map(Number) } : { error: 'Kirim ID lokasi berupa angka. Contoh: 1 atau 1,2' };
  }
  return { error: 'Field tidak dikenal.' };
}

async function showPromos(ctx) {
  const list = promo.listPromos();
  const text = list.length
    ? list
        .map((p) => `<code>${p.code}</code> • ${p.type === 'saldo' ? rm.rupiah(p.value) : p.value + '%'} • ${p.used.length}/${p.quota}`)
        .join('\n')
    : 'Belum ada promo.';
  const rows = list.map((p) => [btn(`Hapus ${p.code}`, { data: `adm:prd:${p.code}`, style: 'danger', emoji: 'trash' })]);
  list.forEach((p, i) => rows.splice(i, 1, [btn(`Bagikan ${p.code}`, { data: `adm:prs:${p.code}`, style: 'success', emoji: 'broadcast' }), rows[i][0]]));
  rows.push([btn('Buat Promo', { data: 'adm:prc', style: 'success', emoji: 'plus' })]);
  rows.push([btn('Kembali', { data: 'admin:panel', emoji: 'back' })]);
  await rm.show(ctx, `${rm.title('promo', 'Kelola Promo')}\n` + rm.bqx(text), kb(rows));
}

// ---------- Registrasi ----------
function register(bot) {
  // Penjaga: semua aksi admin hanya untuk owner
  bot.action(/^(admin|adm):/, async (ctx, next) => {
    // Staff hanya boleh: panel admin, kelola produk (lihat kategori & semua aksi produk). Sisanya khusus owner.
    const staffOk = state.isStaff(ctx.from.id) && /^(admin:(panel|products)$|adm:(c:|p(add|stock|link|file|spec|prof|price|desc|clear|del|delok)?:))/.test(ctx.callbackQuery?.data || '');
    if (!state.isOwner(ctx.from.id) && !staffOk) return rm.toast(ctx, 'Akses ditolak', true);
    await ctx.answerCbQuery().catch(() => {});
    return next();
  });

  // Cek koneksi API tiap profil panel (domain, PLTA, egg, lokasi, PLTC)
  // /addsc ID_PRODUK  -> balas (reply) file .zip dengan perintah ini, file dipasang ke produk tipe File
  bot.command('addsc', async (ctx) => {
    if (!state.isOwner(ctx.from.id)) return;
    const pid = (ctx.message.text || '').trim().split(/\s+/)[1];
    if (!pid) {
      const list = Object.values(db.data.products).filter((p) => p.type === 'file');
      return rm.reply(
        ctx,
        `${e('info')} Pakai: <code>/addsc ID_PRODUK</code> sambil membalas file .zip\n\n<b>Produk file:</b>\n` +
          (list.map((p) => `• <code>${p.id}</code> ${rm.esc(p.name)}`).join('\n') || '-')
      );
    }
    const p = db.data.products[pid];
    if (!p) return rm.reply(ctx, `${e('error')} Produk <code>${rm.esc(pid)}</code> tidak ditemukan.`);
    const doc = ctx.message.reply_to_message?.document;
    if (!doc) return rm.reply(ctx, `${e('error')} Balas (reply) file .zip dengan <code>/addsc ${p.id}</code>.`);
    p.type = 'file';
    p.fileId = doc.file_id;
    p.fileName = doc.file_name || 'file.zip';
    db.save();
    return rm.reply(ctx, `${e('success')} File <b>${rm.esc(p.fileName)}</b> terpasang ke <b>${rm.esc(p.name)}</b>.`, rm.k.back('adm:p:' + p.id));
  });

  bot.command('cekpanel', async (ctx) => {
    if (!state.isOwner(ctx.from.id)) return;
    const wait = await ctx.reply('Memeriksa profil panel...');
    const res = await panel.diagnose();
    const text = res.length
      ? res.map((r) => `<b>${rm.esc(panel.label(r.key))}</b>\n${rm.esc(r.text)}`).join('\n\n')
      : 'Belum ada profil di config.panelStore.';
    await ctx.telegram.editMessageText(ctx.chat.id, wait.message_id, undefined, `<b>Cek Panel</b>\n\n${text}`, { parse_mode: 'HTML' }).catch(() => ctx.reply(text));
  });

  // Daftar egg per nest di tiap profil panel -> untuk mengisi eggId mode (Python, Node.js, dst) di config.js
  bot.command('cekegg', async (ctx) => {
    if (!state.isOwner(ctx.from.id)) return;
    const wait = await ctx.reply('Mengambil daftar egg...');
    const out = [];
    for (const key of panel.profileKeys()) {
      try {
        const nests = await panel.listEggs(key);
        out.push(`<b>${rm.esc(panel.label(key))}</b>\n` + nests.map((n) => `<u>Nest ${n.nestId} — ${rm.esc(n.nest)}</u>\n` + (n.eggs.map((x) => `  • <code>${x.id}</code> ${rm.esc(x.name)}`).join('\n') || '  (kosong)')).join('\n'));
      } catch (err) {
        out.push(`<b>${rm.esc(panel.label(key))}</b>\n❌ ${rm.esc(err.message)}`);
      }
    }
    const text = `<b>Daftar Egg</b> (isi eggId di config.panelStore.profiles.*.modes)\n\n${out.join('\n\n')}`.slice(0, 4000);
    await ctx.telegram.editMessageText(ctx.chat.id, wait.message_id, undefined, text, { parse_mode: 'HTML' }).catch(() => ctx.reply(text.replace(/<[^>]+>/g, '')));
  });

  bot.command('emojiid', async (ctx) => {
    if (!state.isOwner(ctx.from.id)) return;
    await ask(ctx, 'admin.emojiid', {}, `${e('star')} Kirim pesan berisi <b>emoji premium</b>, bot akan membalas ID-nya.`);
  });

  bot.action('admin:panel', async (ctx) => {
    state.clear(ctx.from.id);
    if (!state.isOwner(ctx.from.id)) return rm.show(ctx, `${rm.title('admin', 'Panel Staff')}\n${e('info')} Kamu bisa mengelola produk (tambah, stok, harga) dan menyetujui order.`, rm.k.adminPanel(false));
    await rm.show(ctx, rm.t.adminPanel(stats()), rm.k.adminPanel(true));
  });

  bot.action('admin:stats', async (ctx) => {
    const s = stats();
    await rm.show(
      ctx,
      `${rm.title('stats', 'Statistik')}\n` +
        rm.bq(
          `${e('users')} User: <b>${s.users}</b>\n` +
            `${e('box')} Produk: <b>${s.products}</b> • Stok: <b>${s.stock}</b>\n` +
            `${e('receipt')} Order lunas: <b>${s.paidOrders}</b>\n` +
            `${e('loading')} Pending: <b>${s.pending}</b>\n` +
            `${e('money')} Omzet produk: <b>${rm.rupiah(s.revenue)}</b>\n` +
            `${e('wallet')} Top up masuk: <b>${rm.rupiah(s.topups)}</b>`
        ),
      rm.k.back('admin:panel')
    );
  });

  // ----- Produk -----
  // ----- Setting Panel Pterodactyl -----
  bot.action('admin:panelset', showPanelSettings);
  bot.action(/^adm:ps:(\w+)$/, (ctx) => showPanelProfile(ctx, ctx.match[1]));
  bot.action(/^adm:psf:(\w+):(\w+)$/, (ctx) => {
    const [, key, field] = ctx.match;
    if (!panel.profileOf(key) || !PS_FIELDS[field]) return rm.toast(ctx, 'Tidak valid', true);
    return ask(ctx, 'admin.pset', { key, field }, `<b>${rm.esc(panel.label(key))} — ${PS_FIELDS[field].label}</b>\n${PS_FIELDS[field].prompt}`, rm.k.backAndCancel(`adm:ps:${key}`));
  });
  bot.action(/^adm:psr:(\w+)$/, async (ctx) => {
    panel.clearOverride(ctx.match[1]);
    await rm.toast(ctx, 'Dikembalikan ke nilai config.js');
    await showPanelProfile(ctx, ctx.match[1]);
  });
  bot.action(/^adm:psc:(\w+)$/, async (ctx) => {
    const only = ctx.match[1] === 'all' ? undefined : ctx.match[1];
    await rm.toast(ctx, 'Memeriksa koneksi...');
    const res = await panel.diagnose(only);
    const text = res.map((r) => `<b>${rm.esc(panel.label(r.key))}</b>\n${rm.esc(r.text)}`).join('\n\n') || 'Tidak ada profil.';
    await rm.show(ctx, `${rm.title('ping', 'Cek Koneksi Panel')}\n${text}`, rm.k.back(only ? `adm:ps:${only}` : 'admin:panelset'));
  });

  bot.action('admin:products', showCategories);
  bot.action(/^adm:c:(\w+)$/, (ctx) => showCategory(ctx, ctx.match[1]));
  bot.action(/^adm:p:([^:]+)$/, (ctx) => showProduct(ctx, ctx.match[1]));

  // ----- Kategori / produk utama: tambah, ubah, hapus -----
  bot.action('adm:cnew', (ctx) => ask(ctx, 'admin.cat.name', {}, `${e('plus')} <b>Tambah Kategori Baru</b>\nKirim <b>nama kategori</b>, contoh: <code>VPS DigitalOcean</code>`, rm.k.backAndCancel('admin:products')));
  bot.action(/^adm:cnt:(file|link|stock|panel)$/, async (ctx) => {
    const st = state.get(ctx.from.id);
    if (!st || st.type !== 'admin.cat.type' || !catTypes().some((t) => t.type === ctx.match[1])) return rm.toast(ctx, 'Sesi kedaluwarsa', true);
    const d = { ...st.data, type: ctx.match[1] };
    if (d.type === 'link') return ask(ctx, 'admin.cat.label', d, `${e('edit')} Kirim <b>label link</b> (contoh: <code>link channel</code>, <code>link grup</code>) atau <code>-</code> untuk default <code>link</code>:`, rm.k.backAndCancel('admin:products'));
    if (d.type === 'stock') {
      state.set(ctx.from.id, 'admin.cat.tgacc', d);
      return rm.show(ctx, `${e('box')} Apakah stok kategori ini berupa <b>akun Telegram</b> (login &amp; OTP otomatis lewat bot)?\nPilih <b>Tidak</b> untuk stok biasa (VPS, akun, nomor, dll).`, kb([
        [btn('Tidak, stok biasa', { data: 'adm:cnta:0', style: 'success', emoji: 'box' }), btn('Ya, akun Telegram', { data: 'adm:cnta:1', style: 'primary', emoji: 'broadcast' })],
        [btn('Batal', { data: 'admin:products', style: 'danger', emoji: 'close' })],
      ]));
    }
    state.set(ctx.from.id, 'admin.cat.emoji', d);
    return rm.show(ctx, `${e('star')} Pilih <b>emoji</b> kategori:`, emojiPicker('adm:cne:', 'admin:products'));
  });
  bot.action(/^adm:cnta:([01])$/, async (ctx) => {
    const st = state.get(ctx.from.id);
    if (!st || st.type !== 'admin.cat.tgacc') return rm.toast(ctx, 'Sesi kedaluwarsa', true);
    state.set(ctx.from.id, 'admin.cat.emoji', { ...st.data, tgacc: ctx.match[1] === '1' });
    return rm.show(ctx, `${e('star')} Pilih <b>emoji</b> kategori:`, emojiPicker('adm:cne:', 'admin:products'));
  });
  bot.action(/^adm:cne:(\w+)$/, async (ctx) => {
    const st = state.get(ctx.from.id);
    if (!st || st.type !== 'admin.cat.emoji' || !CAT_EMOJIS.includes(ctx.match[1])) return rm.toast(ctx, 'Sesi kedaluwarsa', true);
    return finishCategory(ctx, { ...st.data, emoji: ctx.match[1] });
  });

  bot.action(/^adm:ce:(\w+)$/, (ctx) => showCategoryEdit(ctx, ctx.match[1]));
  bot.action(/^adm:cen:(\w+)$/, (ctx) => realCat(ctx.match[1]) ? ask(ctx, 'admin.cat.rename', { id: ctx.match[1] }, `${e('edit')} Kirim <b>nama baru</b> kategori:`, rm.k.backAndCancel(`adm:ce:${ctx.match[1]}`)) : rm.toast(ctx, 'Kategori tidak ditemukan', true));
  bot.action(/^adm:cel:(\w+)$/, (ctx) => realCat(ctx.match[1]) ? ask(ctx, 'admin.cat.relabel', { id: ctx.match[1] }, `${e('edit')} Kirim <b>label link</b> baru (contoh: <code>link channel</code>):`, rm.k.backAndCancel(`adm:ce:${ctx.match[1]}`)) : rm.toast(ctx, 'Kategori tidak ditemukan', true));
  bot.action(/^adm:cem:(\w+)$/, async (ctx) => {
    if (!realCat(ctx.match[1])) return rm.toast(ctx, 'Kategori tidak ditemukan', true);
    await rm.show(ctx, `${e('star')} Pilih <b>emoji</b> baru:`, emojiPicker(`adm:cems:${ctx.match[1]}:`, `adm:ce:${ctx.match[1]}`));
  });
  bot.action(/^adm:cems:(\w+):(\w+)$/, async (ctx) => {
    const c = realCat(ctx.match[1]);
    if (!c || !CAT_EMOJIS.includes(ctx.match[2])) return rm.toast(ctx, 'Tidak valid', true);
    c.emoji = ctx.match[2];
    db.save();
    await rm.toast(ctx, 'Emoji diubah');
    await showCategoryEdit(ctx, c.id);
  });
  // Ubah tipe (hanya saat kategori kosong)
  bot.action(/^adm:cet:(\w+)$/, async (ctx) => {
    const c = realCat(ctx.match[1]);
    if (!c) return rm.toast(ctx, 'Kategori tidak ditemukan', true);
    if (cat.productsOf(c.id).length) return rm.toast(ctx, 'Tipe tidak bisa diubah: kategori masih berisi produk', true);
    await rm.show(ctx, `${e('refresh')} Pilih <b>tipe</b> baru untuk <b>${rm.esc(c.name)}</b>:\n${CAT_TYPE_HELP}`, kb([
      ...rm.pairRows(catTypes().map((t) => btn(t.label, { data: `adm:cets:${c.id}:${t.type}`, style: t.type === c.type ? 'success' : 'primary', emoji: t.emoji })), 16),
      [btn('Kembali', { data: `adm:ce:${c.id}`, emoji: 'back' })],
    ]));
  });
  bot.action(/^adm:cets:(\w+):(file|link|stock|panel)$/, async (ctx) => {
    const c = realCat(ctx.match[1]);
    const type = ctx.match[2];
    if (!c || !catTypes().some((t) => t.type === type)) return rm.toast(ctx, 'Tidak valid', true);
    if (cat.productsOf(c.id).length) return rm.toast(ctx, 'Tipe tidak bisa diubah: kategori masih berisi produk', true);
    c.type = type;
    if (type === 'link') c.linkLabel = c.linkLabel || 'link';
    else delete c.linkLabel;
    if (type !== 'stock') delete c.tgacc;
    db.save();
    await rm.toast(ctx, 'Tipe diubah');
    await showCategoryEdit(ctx, c.id);
  });
  // Hapus (hanya bila kosong)
  bot.action(/^adm:cd:(\w+)$/, async (ctx) => {
    const c = realCat(ctx.match[1]);
    if (!c) return rm.toast(ctx, 'Kategori tidak ditemukan', true);
    const n = cat.productsOf(c.id).length;
    if (n) return rm.toast(ctx, `Masih ada ${n} produk. Hapus / pindahkan semua produknya dulu.`, true);
    await rm.show(ctx, `${e('warning')} Hapus kategori <b>${rm.esc(c.name)}</b>?`, kb([
      [btn('Ya, Hapus', { data: `adm:cdok:${c.id}`, style: 'danger', emoji: 'trash' })],
      [btn('Batal', { data: `adm:ce:${c.id}`, emoji: 'back' })],
    ]));
  });
  bot.action(/^adm:cdok:(\w+)$/, async (ctx) => {
    const c = realCat(ctx.match[1]);
    if (c && cat.productsOf(c.id).length) return rm.toast(ctx, 'Kategori masih berisi produk', true);
    db.data.categories = db.data.categories.filter((x) => x.id !== ctx.match[1]);
    db.save();
    await rm.toast(ctx, 'Kategori dihapus');
    await showCategories(ctx);
  });

  bot.action(/^adm:padd:(\w+)$/, (ctx) => {
    const c = cat.getCategory(ctx.match[1]);
    if (!c || c.id === 'lainnya') return rm.toast(ctx, 'Kategori tidak valid', true);
    if (c.type === 'vps') return rm.toast(ctx, 'Paket VPS diatur lewat config.js (vpsStore.plans). Harga bisa diubah di produk.', true);
    return ask(ctx, 'admin.padd.name', { cat: c.id }, `${e('plus')} <b>Tambah Produk — ${rm.esc(c.name)}</b>\nKirim <b>nama produk</b>:`);
  });
  bot.action(/^adm:pstock:([^:]+)$/, (ctx) =>
    ask(ctx, 'admin.stock', { id: ctx.match[1] }, `${e('box')} Kirim data stok. <b>Satu baris = satu item</b> (mis. email:password atau nomor).`));
  bot.action(/^adm:plink:([^:]+)$/, (ctx) => {
    const p = db.data.products[ctx.match[1]];
    const label = cat.getCategory(p?.category)?.linkLabel || 'link';
    return ask(ctx, 'admin.link', { id: ctx.match[1] }, `${e('info')} Kirim <b>${label}</b> baru (https://t.me/... atau @username):`);
  });
  bot.action(/^adm:pfile:([^:]+)$/, (ctx) =>
    ask(ctx, 'admin.file', { id: ctx.match[1] }, `${e('download')} Kirim <b>file baru</b> sebagai dokumen (zip/apk/dll). Pilih <b>File</b>, bukan foto.`));
  bot.action(/^adm:pspec:([^:]+)$/, (ctx) => ask(ctx, 'admin.spec', { id: ctx.match[1] }, SPEC_PROMPT));
  bot.action(/^adm:pprof:(\w+)$/, async (ctx) => {
    const st = state.get(ctx.from.id);
    if (!st || st.type !== 'admin.padd.profile' || !config.panelStore?.profiles?.[ctx.match[1]]) return rm.toast(ctx, 'Sesi kedaluwarsa', true);
    state.set(ctx.from.id, 'admin.padd.spec', { ...st.data, profile: ctx.match[1] });
    await rm.show(ctx, SPEC_PROMPT, CANCEL);
  });
  bot.action(/^adm:pprice:([^:]+)$/, (ctx) => ask(ctx, 'admin.price', { id: ctx.match[1] }, `${e('money')} Kirim harga baru (angka):`));
  bot.action(/^adm:pdesc:([^:]+)$/, (ctx) => ask(ctx, 'admin.desc', { id: ctx.match[1] }, `${e('edit')} Kirim deskripsi baru:`));

  bot.action(/^adm:pclear:([^:]+)$/, async (ctx) => {
    const p = db.data.products[ctx.match[1]];
    if (!p) return;
    p.stock = [];
    db.save();
    await rm.toast(ctx, 'Stok dikosongkan');
    await showProduct(ctx, p.id);
  });

  bot.action(/^adm:pdel:([^:]+)$/, async (ctx) => {
    const p = db.data.products[ctx.match[1]];
    if (!p) return;
    await rm.show(
      ctx,
      `${e('warning')} Hapus produk <b>${rm.esc(p.name)}</b>${cat.typeOf(p) === 'stock' ? ` beserta ${p.stock.length} stok` : ''}?`,
      kb([
        [btn('Ya, Hapus', { data: `adm:pdelok:${p.id}`, style: 'danger', emoji: 'trash' })],
        [btn('Batal', { data: `adm:p:${p.id}`, emoji: 'back' })],
      ])
    );
  });
  bot.action(/^adm:pdelok:([^:]+)$/, async (ctx) => {
    const gone = db.data.products[ctx.match[1]];
    delete db.data.products[ctx.match[1]];
    db.save();
    await rm.toast(ctx, 'Produk dihapus');
    await showCategory(ctx, gone?.category || 'lainnya');
  });

  // ----- Promo -----
  bot.action('admin:promos', showPromos);
  bot.action('adm:prc', (ctx) => ask(ctx, 'admin.pr.code', {}, `${e('promo')} <b>Buat Promo</b>\nKirim <b>kode</b> (3-20 karakter, A-Z/0-9/-/_):`));
  bot.action(/^adm:prt:(saldo|discount)$/, async (ctx) => {
    const st = state.get(ctx.from.id);
    if (!st || st.type !== 'admin.pr.type') return;
    st.data.type = ctx.match[1];
    state.set(ctx.from.id, 'admin.pr.value', st.data);
    await rm.show(ctx, ctx.match[1] === 'saldo' ? `${e('wallet')} Kirim <b>nominal saldo</b> (Rupiah):` : `${e('promo')} Kirim <b>persen diskon</b> (1-100):`, CANCEL);
  });
  // Bagikan promo: kirim postingan siap-forward (pesan terpisah, bersih) + tombol kirim ke channel
  const sharePost = async (ctx, code) => {
    const p = db.data.promos[code];
    if (!p) return null;
    const me = await ctx.telegram.getMe();
    return { p, text: rm.t.promoShare(p, { botUser: me.username }), markup: kb([[btn('Klaim di Bot', { url: `https://t.me/${me.username}`, style: 'success', emoji: 'gift' })]]) };
  };
  bot.action(/^adm:prs:([\w-]+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const s = await sharePost(ctx, ctx.match[1]);
    if (!s) return rm.toast(ctx, 'Promo tidak ditemukan', true);
    await rm.sendPost(ctx.telegram, ctx.chat.id, s.text, s.markup, { rich: false });
    const ch = config.promoChannel;
    await rm.send(
      ctx.telegram,
      ctx.chat.id,
      `${e('check')} <b>Postingan di atas siap dibagikan.</b> Tekan lama pesannya → <b>Teruskan</b> / salin ke channel atau status.` +
        (ch ? `\n${e('channel')} Atau kirim langsung ke <b>${rm.esc(ch)}</b>.` : ''),
      kb([...(ch ? [[btn('Kirim ke Channel', { data: `adm:prp:${s.p.code}`, style: 'success', emoji: 'channel' })]] : []), [btn('Kembali', { data: 'admin:promos', emoji: 'back' })]])
    );
  });
  bot.action(/^adm:prp:([\w-]+)$/, async (ctx) => {
    const s = await sharePost(ctx, ctx.match[1]);
    if (!s || !config.promoChannel) return rm.toast(ctx, 'Promo / channel belum diatur', true);
    try {
      await rm.sendPost(ctx.telegram, config.promoChannel, s.text, s.markup, { rich: false });
      await rm.toast(ctx, 'Terkirim ke channel ✅', true);
    } catch (err) {
      await rm.toast(ctx, `Gagal: ${String(err.description || err.message).slice(0, 150)}. Pastikan bot admin di channel.`, true);
    }
  });
  bot.action(/^adm:prd:([\w-]+)$/, async (ctx) => {
    promo.deletePromo(ctx.match[1]);
    await rm.toast(ctx, 'Promo dihapus');
    await showPromos(ctx);
  });

  // ----- Broadcast -----
  bot.action('admin:broadcast', (ctx) => ask(ctx, 'admin.bc', {}, `${e('broadcast')} Kirim <b>pesan broadcast</b> (teks; format/entitas dipertahankan):`));
  bot.action('adm:bcgo', (ctx) => {
    const st = state.get(ctx.from.id);
    if (!st || st.type !== 'admin.bc.confirm') return rm.toast(ctx, 'Sesi kedaluwarsa', true);
    state.clear(ctx.from.id);
    // detached agar polling tidak terblokir
    runBroadcast(ctx, st.data).catch((err) => console.error('[Broadcast]', err.message));
  });

  // ----- Broadcast terjadwal -----
  const showSched = async (ctx) => {
    const items = sched.list();
    const text =
      `${e('history')} <b>Broadcast Terjadwal</b>\n` +
      (items.length ? rm.bq(items.map((b, i) => `${i + 1}. ${rm.esc(b.preview || '(pesan)')}\n    ${sched.label(b)}`).join('\n')) : rm.bq('Belum ada jadwal.')) +
      `\n<i>Buat jadwal baru lewat Broadcast → kirim pesan → Jadwalkan.</i>`;
    const rows = items.map((b, i) => [btn(`Batalkan #${i + 1}`, { data: `adm:bcdel:${b.id}`, style: 'danger', emoji: 'trash' })]);
    rows.push([btn('Kembali', { data: 'admin:panel', emoji: 'back' })]);
    return rm.show(ctx, text, kb(rows));
  };
  bot.action('admin:bcsched', showSched);
  bot.action(/^adm:bcdel:(\w+)$/, async (ctx) => {
    await rm.toast(ctx, sched.cancel(ctx.match[1]) ? 'Jadwal dibatalkan' : 'Jadwal tidak ditemukan');
    return showSched(ctx);
  });
  bot.action('adm:bcsch', async (ctx) => {
    const st = state.get(ctx.from.id);
    if (!st || st.type !== 'admin.bc.confirm') return rm.toast(ctx, 'Sesi kedaluwarsa', true);
    state.set(ctx.from.id, 'admin.bc.time', st.data);
    return rm.show(
      ctx,
      `${e('history')} <b>Jadwalkan Broadcast</b>\nKirim waktu (WIB):` +
        rm.bq('<code>20:30</code> → hari ini/besok jam itu\n<code>25/12 20:30</code> atau <code>25/12/2026 20:30</code>\n<code>+30m</code> / <code>+2j</code> / <code>+1d</code> → sekian menit/jam/hari lagi'),
      CANCEL
    );
  });
  bot.action(/^adm:bcrep:(once|day|week)$/, async (ctx) => {
    const st = state.get(ctx.from.id);
    if (!st || st.type !== 'admin.bc.repeat') return rm.toast(ctx, 'Sesi kedaluwarsa', true);
    const b = sched.add({ ...st.data, repeat: ctx.match[1] }, ctx.from.id);
    state.clear(ctx.from.id);
    return rm.show(ctx, `${e('success')} <b>Broadcast dijadwalkan</b>\n` + rm.bq(`${rm.esc(b.preview || '(pesan)')}\n${sched.label(b)}`) + `\n<i>Jangan hapus pesan aslinya di chat ini sebelum terkirim.</i>`, kb([[btn('Lihat Jadwal', { data: 'admin:bcsched', emoji: 'history' })], [btn('Kembali', { data: 'admin:panel', emoji: 'back' })]]));
  });

  // ----- Saldo & Ban -----
  bot.action('admin:saldo', (ctx) => ask(ctx, 'admin.saldo.id', {}, `${e('wallet')} <b>Atur Saldo</b>\nKirim <b>ID Telegram</b> user:`));
  bot.action('admin:ban', (ctx) => ask(ctx, 'admin.ban.id', {}, `${e('lock')} <b>Ban / Unban</b>\nKirim <b>ID Telegram</b> user:`));
}

async function runBroadcast(ctx, { chatId, messageId }) {
  const users = Object.values(db.data.users).filter((u) => !u.banned);
  await rm.show(ctx, `${e('loading')} Mengirim ke ${users.length} user...`, null);
  let ok = 0;
  let fail = 0;
  for (const u of users) {
    try {
      await ctx.telegram.copyMessage(u.id, chatId, messageId);
      ok++;
    } catch (_) {
      fail++;
    }
    await sleep(60); // ±16 pesan/detik, aman dari limit Telegram
  }
  await rm.reply(ctx, `${e('success')} Broadcast selesai.\n${rm.bq(`Berhasil: <b>${ok}</b>\nGagal: <b>${fail}</b>`)}`, rm.k.back('admin:panel'));
}

const SPEC_PROMPT =
  `${e('server')} Kirim <b>spesifikasi</b> dalam satu baris: <code>RAM Disk CPU</code>\n` +
  `RAM &amp; Disk dalam MB, CPU dalam %. Isi <code>0</code> untuk unlimited.\nContoh: <code>2048 5120 100</code>`;

/** "2048 5120 100" -> { ram, disk, cpu } atau null bila tidak valid. */
function parseSpec(text) {
  const n = String(text || '').match(/\d+/g);
  if (!n || n.length !== 3) return null;
  const [ram, disk, cpu] = n.map(Number);
  return { ram, disk, cpu };
}

/** Terima @username / t.me/... / http(s)://...  -> URL lengkap, atau null bila tidak valid. */
function normalizeLink(text) {
  const t = String(text || '').trim();
  if (/^@[A-Za-z0-9_]{4,}$/.test(t)) return `https://t.me/${t.slice(1)}`;
  if (/^(t\.me|telegram\.me)\//i.test(t)) return `https://${t}`;
  if (/^https?:\/\/\S+$/i.test(t)) return t;
  return null;
}

/** Simpan produk baru (dipanggil setelah semua data lengkap). */
async function finishAdd(ctx, d) {
  const c = cat.getCategory(d.cat);
  const id = db.nextProductId();
  db.data.products[id] = {
    id,
    name: d.name,
    price: d.price,
    description: d.description || '',
    category: c.id,
    type: c.type,
    stock: [],
    ...(c.type === 'panel' ? { profile: d.profile, ram: d.ram, disk: d.disk, cpu: d.cpu } : {}),
    ...(d.link ? { link: d.link } : {}),
    ...(d.fileId ? { fileId: d.fileId, fileName: d.fileName } : {}),
  };
  db.save();
  state.clear(ctx.from.id);
  const note = c.tgacc ? ' Tambahkan akun lewat tombol Login Akun TG / Impor Session di menu produk.' : c.type === 'stock' ? ' Tambahkan stok lewat menu produk.' : '';
  return rm.reply(ctx, `${e('success')} Produk <b>${rm.esc(d.name)}</b> ditambahkan ke <b>${rm.esc(c.name)}</b>.${note}`, rm.k.back(`adm:c:${c.id}`, 'Lihat Kategori'));
}

/** Dokumen dari owner saat state 'admin.padd.file' / 'admin.file'. */
async function onDocument(ctx, st) {
  const doc = ctx.message.document;
  const uid = ctx.from.id;
  if (!doc) return rm.reply(ctx, `${e('error')} Kirim sebagai <b>file/dokumen</b>.`, CANCEL);
  if (st.type === 'admin.padd.file') return finishAdd(ctx, { ...st.data, fileId: doc.file_id, fileName: doc.file_name || 'file' });
  if (st.type === 'admin.file') {
    const p = db.data.products[st.data.id];
    if (!p) return state.clear(uid);
    p.fileId = doc.file_id;
    p.fileName = doc.file_name || 'file';
    db.save();
    state.clear(uid);
    return rm.reply(ctx, `${e('success')} File diperbarui: <b>${rm.esc(p.fileName)}</b>`, rm.k.back(`adm:p:${p.id}`));
  }
}

// ---------- Input teks admin ----------
async function onText(ctx, st) {
  const text = ctx.message.text?.trim() ?? '';
  const d = st.data;
  const uid = ctx.from.id;
  // Staff hanya boleh input terkait produk
  if (!state.isOwner(uid) && !/^admin\.(padd\.|stock$|price$|desc$|link$|file$|spec$)/.test(st.type)) {
    state.clear(uid);
    return rm.reply(ctx, `${e('error')} Akses ditolak.`);
  }

  switch (st.type) {
    case 'admin.emojiid': {
      const ids = (ctx.message.entities || []).filter((x) => x.type === 'custom_emoji').map((x) => x.custom_emoji_id);
      if (!ids.length) return rm.reply(ctx, `${e('error')} Tidak ada emoji premium di pesanmu. Coba lagi:`, CANCEL);
      state.clear(uid);
      return rm.reply(ctx, `${e('success')} <b>ID Custom Emoji:</b>\n` + ids.map((i) => `<code>${i}</code>`).join('\n'), rm.k.back('admin:panel'));
    }

    // --- Kategori (produk utama) ---
    case 'admin.cat.name': {
      const name = text.replace(/\s+/g, ' ').slice(0, 30);
      if (!name) return rm.reply(ctx, `${e('error')} Nama tidak boleh kosong. Coba lagi:`, rm.k.backAndCancel('admin:products'));
      if ((db.data.categories || []).some((c) => c.name.toLowerCase() === name.toLowerCase())) return rm.reply(ctx, `${e('error')} Nama kategori sudah dipakai. Coba nama lain:`, rm.k.backAndCancel('admin:products'));
      state.set(uid, 'admin.cat.type', { name });
      return rm.reply(ctx, `${e('box')} Pilih <b>tipe pengiriman</b> untuk <b>${rm.esc(name)}</b>:\n${CAT_TYPE_HELP}`, kb([
        ...rm.pairRows(catTypes().map((t) => btn(t.label, { data: `adm:cnt:${t.type}`, style: 'primary', emoji: t.emoji })), 16),
        [btn('Batal', { data: 'admin:products', style: 'danger', emoji: 'close' })],
      ]));
    }
    case 'admin.cat.label': {
      state.set(uid, 'admin.cat.emoji', { ...d, linkLabel: text === '-' ? 'link' : text.slice(0, 30) });
      return rm.reply(ctx, `${e('star')} Pilih <b>emoji</b> kategori:`, emojiPicker('adm:cne:', 'admin:products'));
    }
    case 'admin.cat.type':
    case 'admin.cat.tgacc':
    case 'admin.cat.emoji':
      return rm.reply(ctx, `${e('error')} Pilih lewat tombol di atas.`, rm.k.backAndCancel('admin:products'));
    case 'admin.cat.rename': {
      const c = realCat(d.id);
      const name = text.replace(/\s+/g, ' ').slice(0, 30);
      if (!c || !name) return rm.reply(ctx, `${e('error')} Nama tidak valid. Coba lagi:`, rm.k.backAndCancel(`adm:ce:${d.id}`));
      if (db.data.categories.some((x) => x.id !== c.id && x.name.toLowerCase() === name.toLowerCase())) return rm.reply(ctx, `${e('error')} Nama kategori sudah dipakai. Coba nama lain:`, rm.k.backAndCancel(`adm:ce:${d.id}`));
      c.name = name;
      db.save();
      state.clear(uid);
      return rm.reply(ctx, `${e('success')} Nama kategori diubah menjadi <b>${rm.esc(name)}</b>.`, rm.k.back(`adm:ce:${c.id}`, 'Kelola Kategori'));
    }
    case 'admin.cat.relabel': {
      const c = realCat(d.id);
      if (!c || !text) return rm.reply(ctx, `${e('error')} Label tidak valid. Coba lagi:`, rm.k.backAndCancel(`adm:ce:${d.id}`));
      c.linkLabel = text.slice(0, 30);
      db.save();
      state.clear(uid);
      return rm.reply(ctx, `${e('success')} Label link diubah menjadi <b>${rm.esc(c.linkLabel)}</b>.`, rm.k.back(`adm:ce:${c.id}`, 'Kelola Kategori'));
    }

    // --- Tambah produk: nama -> harga -> deskripsi -> (link / file / selesai) ---
    case 'admin.padd.name':
      return ask(ctx, 'admin.padd.price', { ...d, name: text.slice(0, 80) }, `${e('money')} Kirim <b>harga</b> (angka):`);
    case 'admin.padd.price': {
      const price = state.parseAmount(text);
      if (!(price > 0)) return rm.reply(ctx, `${e('error')} Harga tidak valid. Coba lagi:`, CANCEL);
      return ask(ctx, 'admin.padd.desc', { ...d, price }, `${e('edit')} Kirim <b>deskripsi</b> (atau <code>-</code> untuk kosong):`);
    }
    case 'admin.padd.desc': {
      const c = cat.getCategory(d.cat);
      const next = { ...d, description: text === '-' ? '' : text };
      if (c.type === 'link') return ask(ctx, 'admin.padd.link', next, `${e('info')} Kirim <b>${c.linkLabel || 'link'}</b> (https://t.me/... atau @username):`);
      if (c.type === 'panel') {
        state.set(uid, 'admin.padd.profile', next);
        const profs = Object.keys(config.panelStore?.profiles || {});
        return rm.reply(ctx, `${e('server')} Pilih <b>profil panel</b> untuk produk ini:`, kb([
          profs.map((k) => btn(panel.label(k), { data: `adm:pprof:${k}`, style: rm.profileLook(k).style, emoji: rm.profileLook(k).emoji })),
          [btn('Batal', { data: 'state:cancel', style: 'danger', emoji: 'close' })],
        ]));
      }
      if (c.type === 'file') return ask(ctx, 'admin.padd.file', next, `${e('download')} Kirim <b>file produk</b> sebagai dokumen (zip/apk/dll). Pilih <b>File</b>, bukan foto.`);
      return finishAdd(ctx, next);
    }
    case 'admin.padd.link': {
      const link = normalizeLink(text);
      if (!link) return rm.reply(ctx, `${e('error')} Link tidak valid. Contoh: <code>https://t.me/namachannel</code>. Coba lagi:`, CANCEL);
      return finishAdd(ctx, { ...d, link });
    }
    case 'admin.pset': {
      const r = parsePanelField(d.field, text);
      const secret = PS_FIELDS[d.field]?.secret;
      if (secret) ctx.telegram.deleteMessage(ctx.chat.id, ctx.message.message_id).catch(() => {}); // hapus pesan berisi key
      if (r.error) return rm.reply(ctx, `${e('error')} ${rm.esc(r.error)} Coba lagi:`, rm.k.backAndCancel(`adm:ps:${d.key}`));
      panel.setOverride(d.key, r);
      state.clear(uid);
      return rm.reply(ctx, `${e('success')} <b>${PS_FIELDS[d.field].label}</b> untuk <b>${rm.esc(panel.label(d.key))}</b> disimpan.`, rm.k.back(`adm:ps:${d.key}`, 'Lihat Profil'));
    }
    case 'admin.padd.profile':
      return rm.reply(ctx, `${e('error')} Pilih profil lewat tombol di atas.`, CANCEL);
    case 'admin.padd.spec': {
      const spec = parseSpec(text);
      if (!spec) return rm.reply(ctx, `${e('error')} Format salah. ${SPEC_PROMPT}`, CANCEL);
      return finishAdd(ctx, { ...d, ...spec });
    }
    case 'admin.spec': {
      const p = db.data.products[d.id];
      const spec = parseSpec(text);
      if (!p || !spec) return rm.reply(ctx, `${e('error')} Format salah. ${SPEC_PROMPT}`, CANCEL);
      Object.assign(p, spec);
      db.save();
      state.clear(uid);
      return rm.reply(ctx, `${e('success')} Spesifikasi diperbarui: <b>${rm.esc(cat.specText(p))}</b>`, rm.k.back(`adm:p:${p.id}`));
    }
    case 'admin.padd.file':
    case 'admin.file':
      return rm.reply(ctx, `${e('error')} Kirim sebagai <b>file/dokumen</b> (bukan teks).`, CANCEL);
    case 'admin.link': {
      const p = db.data.products[d.id];
      const link = normalizeLink(text);
      if (!p || !link) return rm.reply(ctx, `${e('error')} Link tidak valid. Coba lagi:`, CANCEL);
      p.link = link;
      db.save();
      state.clear(uid);
      return rm.reply(ctx, `${e('success')} Link diperbarui.`, rm.k.back(`adm:p:${p.id}`));
    }

    // --- Ubah produk ---
    case 'admin.stock': {
      const p = db.data.products[d.id];
      if (!p) return state.clear(uid);
      const lines = (ctx.message.text || '').split('\n').map((l) => l.trim()).filter(Boolean);
      p.stock.push(...lines);
      db.save();
      state.clear(uid);
      return rm.reply(ctx, `${e('success')} +${lines.length} stok. Total stok <b>${p.name}</b>: <b>${p.stock.length}</b>`, rm.k.back(`adm:p:${p.id}`));
    }
    case 'admin.price': {
      const price = state.parseAmount(text);
      const p = db.data.products[d.id];
      if (!p || !(price > 0)) return rm.reply(ctx, `${e('error')} Harga tidak valid. Coba lagi:`, CANCEL);
      p.price = price;
      db.save();
      state.clear(uid);
      return rm.reply(ctx, `${e('success')} Harga diubah ke <b>${rm.rupiah(price)}</b>.`, rm.k.back(`adm:p:${p.id}`));
    }
    case 'admin.desc': {
      const p = db.data.products[d.id];
      if (!p) return state.clear(uid);
      p.description = text;
      db.save();
      state.clear(uid);
      return rm.reply(ctx, `${e('success')} Deskripsi diperbarui.`, rm.k.back(`adm:p:${p.id}`));
    }

    // --- Promo ---
    case 'admin.pr.code': {
      const code = text.toUpperCase();
      if (!/^[A-Z0-9_-]{3,20}$/.test(code) || db.data.promos[code]) return rm.reply(ctx, `${e('error')} Kode tidak valid / sudah ada. Coba lagi:`, CANCEL);
      state.set(uid, 'admin.pr.type', { code });
      return rm.reply(ctx, `${e('promo')} Pilih <b>tipe promo</b>:`, kb([
        [btn('Saldo (Rp)', { data: 'adm:prt:saldo', style: 'success', emoji: 'wallet' }), btn('Diskon (%)', { data: 'adm:prt:discount', style: 'primary', emoji: 'promo' })],
        [btn('Batal', { data: 'state:cancel', style: 'danger', emoji: 'close' })],
      ]));
    }
    case 'admin.pr.value': {
      const value = state.parseAmount(text);
      if (!(value > 0)) return rm.reply(ctx, `${e('error')} Nilai tidak valid. Coba lagi:`, CANCEL);
      return ask(ctx, 'admin.pr.quota', { ...d, value }, `${e('users')} Kirim <b>kuota</b> (jumlah user yang bisa klaim):`);
    }
    case 'admin.pr.quota': {
      try {
        const p = promo.createPromo({ ...d, quota: state.parseAmount(text) });
        state.clear(uid);
        return rm.reply(ctx, `${e('success')} Promo <code>${p.code}</code> dibuat (${p.type === 'saldo' ? rm.rupiah(p.value) : p.value + '%'}, kuota ${p.quota}).\nTekan Bagikan untuk membuat postingan siap kirim.`, kb([[btn('Bagikan Promo', { data: `adm:prs:${p.code}`, style: 'success', emoji: 'broadcast' })], [btn('Kembali', { data: 'admin:promos', emoji: 'back' })]]));
      } catch (err) {
        state.clear(uid);
        return rm.reply(ctx, `${e('error')} ${rm.esc(err.message)}`, rm.k.back('admin:promos'));
      }
    }

    // --- Broadcast ---
    case 'admin.bc': {
      state.set(uid, 'admin.bc.confirm', { chatId: ctx.chat.id, messageId: ctx.message.message_id, preview: text });
      const n = Object.values(db.data.users).filter((u) => !u.banned).length;
      return rm.reply(ctx, `${e('broadcast')} Kirim pesan di atas ke <b>${n}</b> user?`, kb([
        [btn('Kirim Sekarang', { data: 'adm:bcgo', style: 'success', emoji: 'broadcast' })],
        [btn('Jadwalkan', { data: 'adm:bcsch', style: 'primary', emoji: 'history' })],
        [btn('Batal', { data: 'state:cancel', style: 'danger', emoji: 'close' })],
      ]));
    }

    case 'admin.bc.time': {
      let at;
      try {
        at = sched.parseTime(text);
      } catch (err) {
        return rm.reply(ctx, `${e('error')} ${rm.esc(err.message)} Contoh: <code>20:30</code>, <code>25/12 20:30</code>, <code>+2j</code>. Coba lagi:`, CANCEL);
      }
      state.set(uid, 'admin.bc.repeat', { ...d, at });
      return rm.reply(ctx, `${e('history')} Waktu kirim: <b>${rm.dateID(at)}</b> WIB\nUlangi pengiriman?`, kb([
        [btn('Sekali saja', { data: 'adm:bcrep:once', style: 'success', emoji: 'check' })],
        [btn('Setiap hari', { data: 'adm:bcrep:day', style: 'primary', emoji: 'refresh' }), btn('Setiap minggu', { data: 'adm:bcrep:week', style: 'primary', emoji: 'refresh' })],
        [btn('Batal', { data: 'state:cancel', style: 'danger', emoji: 'close' })],
      ]));
    }

    // --- Saldo ---
    case 'admin.saldo.id': {
      const u = db.data.users[text];
      if (!u) return rm.reply(ctx, `${e('error')} User belum pernah memakai bot. Coba ID lain:`, CANCEL);
      return ask(ctx, 'admin.saldo.amount', { id: u.id }, `${e('wallet')} <b>${rm.esc(u.name)}</b> • saldo ${rm.rupiah(u.balance)}\nKirim jumlah (positif = tambah, negatif = kurangi):`);
    }
    case 'admin.saldo.amount': {
      const u = db.data.users[d.id];
      const amount = Number(text.replace(/[^\d-]/g, ''));
      if (!u || !Number.isFinite(amount) || amount === 0) return rm.reply(ctx, `${e('error')} Jumlah tidak valid. Coba lagi:`, CANCEL);
      u.balance = Math.max(0, u.balance + amount);
      db.save();
      state.clear(uid);
      ctx.telegram.sendMessage(u.id, `${e('wallet')} Saldo kamu ${amount > 0 ? 'bertambah' : 'berkurang'} <b>${rm.rupiah(Math.abs(amount))}</b>.\nSaldo sekarang: <b>${rm.rupiah(u.balance)}</b>`, { parse_mode: 'HTML' }).catch(() => {});
      return rm.reply(ctx, `${e('success')} Saldo <b>${rm.esc(u.name)}</b> sekarang <b>${rm.rupiah(u.balance)}</b>.`, rm.k.back('admin:panel'));
    }

    // --- Ban ---
    case 'admin.ban.id': {
      const u = db.data.users[text];
      if (!u) return rm.reply(ctx, `${e('error')} User tidak ditemukan. Coba ID lain:`, CANCEL);
      if (state.isOwner(u.id)) return rm.reply(ctx, `${e('error')} Tidak bisa memblokir owner.`, CANCEL);
      u.banned = !u.banned;
      db.save();
      state.clear(uid);
      return rm.reply(ctx, `${e('success')} <b>${rm.esc(u.name)}</b> kini <b>${u.banned ? 'DIBLOKIR' : 'DIBUKA'}</b>.`, rm.k.back('admin:panel'));
    }
    default:
      return null;
  }
}

module.exports = { register, onText, onDocument, showCategory, showCategories, showProduct, showCategoryEdit, normalizeLink, finishAdd, ask, stats, CANCEL };
