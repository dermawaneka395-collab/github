/**
 * ============================================================
 *  emoji.js  —  MAPPING EMOJI + CUSTOM EMOJI PREMIUM
 * ============================================================
 *
 *  CARA MENDAPATKAN ID CUSTOM EMOJI PREMIUM
 *  ----------------------------------------
 *  1. Kirim emoji premium ke bot ini (mode admin) — bot akan membalas ID-nya
 *     lewat perintah /emojiid (owner only). Cukup kirim /emojiid lalu kirim
 *     pesan berisi emoji premium; bot membalas daftar `custom_emoji_id`.
 *  2. Alternatif: forward pesan berisi emoji premium ke @JsonDumpBot atau @RawDataBot,
 *     cari field "custom_emoji_id" pada entity bertipe "custom_emoji".
 *  3. Salin angka panjangnya (contoh: "5368324170671202286") ke field `id` di bawah.
 *
 *  CATATAN PENTING
 *  - Custom emoji pada TEKS pesan baru tampil animasi/premium bila bot punya hak
 *    tersebut (bot dengan username tambahan dari Fragment, atau pemilik bot Premium
 *    sesuai kebijakan Telegram terbaru). Jika tidak, Telegram menampilkan emoji fallback.
 *  - Custom emoji pada TOMBOL (`icon_custom_emoji_id`) mengikuti aturan Bot API terbaru.
 *  - Jika `id` dikosongkan (''), bot OTOMATIS memakai emoji standar (fallback). Aman, tidak error.
 *
 *  CARA PEMANGGILAN DI FILE MANAPUN
 *  --------------------------------
 *    const { e, plain, iconId } = require('./emoji');
 *
 *    e('cart')         -> '<tg-emoji emoji-id="123">🛒</tg-emoji>'  atau  '🛒'   (untuk teks HTML)
 *    plain('cart')     -> '🛒'                                       (teks polos, mis. teks tombol)
 *    iconId('cart')    -> '123' atau undefined                        (untuk icon_custom_emoji_id tombol)
 *
 *    // di teks:
 *    `${e('cart')} <b>Keranjang</b>`
 *
 *    // di tombol: gunakan helper btn() di handlers/richMessage.js -> btn('Produk', {data:'menu:products', emoji:'cart'})
 */

// key: { fallback: emoji standar, id: ID custom emoji premium (string, boleh kosong) }
const EMOJI = {
  // ----- Menu utama -----
  home:      { fallback: '🏠', id: '5278702045883292456' },
  cart:      { fallback: '🛒', id: '5312361253610475399' },
  tools:     { fallback: '🧰', id: '5224607267797606837' },
  promo:     { fallback: '🎟️', id: '5229064374403998351' },
  testi:     { fallback: '💬', id: '5443038326535759644' },
  channel:   { fallback: '📢', id: '5424818078833715060' },
  owner:     { fallback: '👑', id: '5217822164362739968' },
  admin:     { fallback: '🛡️', id: '5251203410396458957' },
  wallet:    { fallback: '💰', id: '5990147899403539264' },
  history:   { fallback: '🧾', id: '5253742260054409879' },
  profile:   { fallback: '👤', id: '5427168083074628963' },

  // ----- Status -----
  success:   { fallback: '✅', id: '5206607081334906820' },
  error:     { fallback: '❌', id: '5210952531676504517' },
  warning:   { fallback: '⚠️', id: '5447644880824181073' },
  info:      { fallback: 'ℹ️', id: '5334544901428229844' },
  loading:   { fallback: '⏳', id: '5386367538735104399' },
  lock:      { fallback: '🔒', id: '5240241223632954241' },
  verify:    { fallback: '🔎', id: '6034905633336070030' },
  check:     { fallback: '✔️', id: '5805523262691611326' },
  star:      { fallback: '⭐', id: '5438496463044752972' },
  fire:      { fallback: '🔥', id: '5424972470023104089' },
  gift:      { fallback: '🎁', id: '5461151367559141950' },
  bell:      { fallback: '🔔', id: '5458603043203327669' },

  // ----- Order -----
  box:       { fallback: '📦', id: '6030430277413638534' },
  money:     { fallback: '💵', id: '5287231198098117669' },
  receipt:   { fallback: '🧾', id: '5197269100878907942' },
  plus:      { fallback: '➕', id: '5397916757333654639' },
  minus:     { fallback: '➖', id: '5260342697075416641' },
  trash:     { fallback: '🗑️', id: '5445267414562389170' },
  edit:      { fallback: '✏️', id: '5395444784611480792' },
  proof:     { fallback: '📸', id: '5769454896138949400' },

  // ----- Tools -----
  server:    { fallback: '🖥️', id: '5447410659077661506' },
  tiktok:    { fallback: '🎵', id: '5327982530702359565' },
  youtube:   { fallback: '▶️', id: '5334681713316479679' },
  instagram: { fallback: '📷', id: '5319160079465857105' },
  globe:     { fallback: '🌐', id: '6028306016653807599' },
  ping:      { fallback: '📡', id: '5429651785352501917' },
  download:  { fallback: '⬇️', id: '5443127283898405358' },
  video:     { fallback: '🎬', id: '5258391252914676042' },
  audio:     { fallback: '🎧', id: '5258289810082111221' },

  // ----- Navigasi -----
  back:      { fallback: '⬅️', id: '5258236805890710909' },
  next:      { fallback: '➡️', id: '5260450573768990626' },
  refresh:   { fallback: '🔄', id: '5258420634785947640' },
  close:     { fallback: '✖️', id: '5260342697075416641' },
  stats:     { fallback: '📊', id: '5231200819986047254' },
  broadcast: { fallback: '📣', id: '5388632425314140043' },
  users:     { fallback: '👥', id: '5440539497383087970' },

  // ----- Produk & Harga (isi id custom emoji premium: kirim emoji ke bot lalu /emojiid) -----
  diamond:   { fallback: '💎', id: '5438496463044752972' },
  rocket:    { fallback: '🚀', id: '5424972470023104089' },
  bolt:      { fallback: '⚡', id: '5429651785352501917' },
  app:       { fallback: '📱', id: '5224607267797606837' },
  base:      { fallback: '🧱', id: '5447410659077661506' },
  dark:      { fallback: '🌑', id: '6034905633336070030' },
  price:     { fallback: '🏷️', id: '5287231198098117669' },
  vip:       { fallback: '👑', id: '5217822164362739968' },
  sparkle:   { fallback: '✨', id: '5461151367559141950' },
};

/** Ambil entri emoji; bila key tidak dikenal kembalikan fallback netral. */
function get(key) {
  return EMOJI[key] || { fallback: '•', id: '' };
}

/** Emoji untuk TEKS (parse_mode HTML). Memakai <tg-emoji> bila ID tersedia. */
function e(key) {
  const { fallback, id } = get(key);
  return id ? `<tg-emoji emoji-id="${id}">${fallback}</tg-emoji>` : fallback;
}

/** Emoji polos (tanpa tag), mis. untuk teks tombol bila tidak ada ID custom. */
function plain(key) {
  return get(key).fallback;
}

/** ID custom emoji untuk tombol (`icon_custom_emoji_id`), atau undefined bila kosong. */
function iconId(key) {
  const { id } = get(key);
  return id || undefined;
}

module.exports = { EMOJI, e, plain, iconId };
