# Changelog — Sinkronisasi Update 1 & Update 2 ke File Utama

## Update 1 (v2.5.0 — Jual VPS DigitalOcean) → DIGABUNG
Update 1 adalah bot mandiri (axios + polling manual). Fiturnya diporting ke arsitektur file utama (Telegraf, Rich Message, database `data.json`, alur order & pembayaran yang sudah ada):

| Fitur Update 1 | Hasil di file utama |
|---|---|
| `lib/digitalocean.js` | `handlers/digitalocean.js` (+ timeout, tag per order, anti-Droplet ganda saat retry) |
| `config.DO_*`, `VPS_PLANS` | `config.vpsStore` (token juga bisa lewat env `DO_API_TOKEN`) + kategori `vps_do` |
| Katalog VPS & beli | Kategori **VPS DigitalOcean** di Menu Produk + `/vps`; paket = produk (harga bisa diubah di Kelola Produk) |
| Input hostname | State `order.vpsHost` dengan validasi ketat (3–32 huruf kecil/angka/strip) |
| Pembayaran / ACC owner | Memakai alur utama: Saldo, Transfer, QRIS, Pakasir, tombol Setujui/Tolak, refund otomatis bila gagal |
| Struk VPS (IP, root, password) | Template `deliveryVps` Rich Message |
| Admin DO (cek saldo, region, OS, list/hapus) | `handlers/vpsAdmin.js` di Pengaturan Bot → **VPS DigitalOcean** (hapus dengan konfirmasi, daftar hanya VPS buatan bot) |
| `vps_orders.json` | Digantikan data order di `database/data.json` (`order.vps`) |

Perbaikan dibanding kode Update 1: callback_data tidak lagi memuat hostname (batas 64 byte), saldo/order tidak diproses tanpa hostname, refund otomatis saat gagal, password memakai `crypto` tanpa karakter bermasalah di cloud-init.

## Update 2 (v2.4.0 — Rich HTML Table + Pill Buttons) → SUDAH TERCAKUP
Update 2 adalah versi lebih lama dari Update 1 (subset). Tabel HTML 2 kolom, tombol berwarna (pill), custom emoji, banner, QRIS, force join, struk, konfirmasi saldo, dan maintenance **sudah ada dan lebih lengkap** di file utama (`rm.table`, `btn(style/emoji)`, `settingsAdmin`). Tidak ada kode yang ditimpa agar fitur utama tidak mundur.

## File yang berubah
Baru: `handlers/digitalocean.js`, `handlers/vpsAdmin.js`, `CHANGELOG_UPDATE.md`
Diubah: `config.js`, `index.js`, `package.json` (v1.1.0), `README.md`, `handlers/catalog.js`, `handlers/orderHandler.js`, `handlers/richMessage.js`, `handlers/settingsAdmin.js`, `handlers/adminHandler.js`, `handlers/adminExtra.js`

## Cara pakai
1. `npm install` lalu isi `vpsStore.apiToken` di `config.js` (atau env `DO_API_TOKEN`).
2. `npm start` — kategori & 4 paket VPS dibuat otomatis, database lama tetap aman.
