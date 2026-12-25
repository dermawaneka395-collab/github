# Bot Telegram Auto Order & Multi-Tools (Node.js)

Bot Telegram berbasis **Telegraf** dengan tampilan *Rich Message* (HTML, `<blockquote>`, tombol berwarna, custom emoji premium), auto order, code promo, dan menu tools.

## Instalasi

```bash
unzip telegram-autoorder-bot.zip && cd telegram-autoorder-bot
npm install
```

1. Buat bot lewat [@BotFather](https://t.me/BotFather), salin token.
2. Edit **`config.js`** (atau pakai env `BOT_TOKEN`, `OWNER_IDS`):
   - `botToken`, `ownerIds` (ID numerik, cek lewat @userinfobot)
   - `forceJoin` → channel wajib join. **Bot harus dijadikan admin** di channel tersebut.
   - `links` (testimoni, produk, owner), `payment` (rekening/e-wallet), `defaultProducts`
3. Jalankan: `npm start` — butuh Node.js ≥ 18.

Contoh dengan environment: `BOT_TOKEN=123:ABC OWNER_IDS=111,222 npm start`

## Struktur

```
index.js                 Entry point, force join, router state
config.js                Semua pengaturan
emoji.js                 Mapping emoji + custom emoji premium
handlers/richMessage.js  Template Rich Message, tombol berwarna
handlers/catalog.js      Kategori & jenis produk (stock / link / file / panel)
handlers/settings.js     Pengaturan dari Control Admin (menimpa config.js)
handlers/settingsAdmin.js Menu Control Admin → Pengaturan Bot
handlers/panelProvisioner.js  Pembuat panel Pterodactyl otomatis (API PLTA/PLTC)
handlers/digitalocean.js Jual VPS otomatis (API DigitalOcean): sinkron paket, buat Droplet, kredensial
handlers/vpsAdmin.js     Pengaturan Bot → VPS DigitalOcean (cek API/saldo, region, OS, daftar & hapus VPS)
handlers/orderHandler.js Kategori, produk, checkout, saldo, top up, konfirmasi Owner
handlers/receipt.js      Struk bergambar + posting otomatis ke channel
handlers/promoHandler.js Klaim & manajemen code promo
handlers/toolsHandler.js Pterodactyl, downloader, info IP, cek server
handlers/adminHandler.js Control Admin
handlers/state.js        State input sementara
assets/fonts/            Font Poppins untuk gambar struk
database/db.js           Database JSON (database/data.json dibuat otomatis)
```

## Menu Produk: Kategori → Produk

Menu Produk menampilkan **8 kategori** (edit di `config.categories`): Admin Channel, Script Bot, Script Bug, Apps Bug, Role Pterodactyl, Panel Pterodactyl, Nokos Telegram, Nokos WhatsApp. Di dalam kategori baru muncul produknya.

Tiap kategori punya **tipe pengiriman**, yang menentukan apa yang diisi Owner saat menambah produk dan apa yang diterima pembeli:

| Tipe | Kategori bawaan | Owner mengisi | Pembeli menerima |
|---|---|---|---|
| `file` | Script Bot, Script Bug, Apps Bug | nama, harga, deskripsi, **upload file** (zip/apk) | file dokumen |
| `link` | Admin Channel (link channel), Role Pterodactyl (link grup) | nama, harga, deskripsi, **link** | pesan + tombol Buka Link |
| `panel` | Panel Pterodactyl | nama, harga, deskripsi, **profil (Legal/Ilegal)**, spesifikasi RAM/Disk/CPU | akun panel dibuat otomatis (lihat bawah) |
| `vps` | VPS DigitalOcean | (otomatis dari `config.vpsStore.plans`; harga bisa diubah di bot) | VPS dibuat otomatis: IP, user & password root (lihat bawah) |
| `stock` | Nokos TG, Nokos WA | nama, harga, deskripsi, lalu **stok per baris** | 1 baris stok per item yang dibeli |

- Produk `file`/`link` tidak punya batas stok (bisa dijual berulang) dan jumlah selalu 1. Link/file **tidak ditampilkan** ke calon pembeli sebelum order disetujui.
- Produk lama (sebelum ada kategori) otomatis masuk kategori **Lainnya** (hanya tampil bila ada isinya).

## Pengaturan Bot (Control Admin)

Hampir semua pengaturan bisa diubah dari bot tanpa edit file & tanpa restart: **Control Admin → Pengaturan Bot**.

| Menu | Isi |
|---|---|
| Nama Toko | nama yang tampil di semua halaman |
| Link | Owner Bot, Channel Testimoni, Channel Produk |
| Rekening / E-Wallet | tambah/hapus metode (nama, nomor, atas nama), minimal & maksimal top up |
| QRIS | upload **foto QRIS** (atau link gambar), lihat, hapus |
| Force Join | tambah/hapus channel/grup wajib join |
| Banner | ganti foto/link banner, atau kembali ke bawaan |
| Konfirmasi Saldo ON/OFF | order saldo menunggu Setujui owner atau langsung terkirim |
| Setting Panel Pterodactyl | domain, PLTA, PLTC, nest/egg, lokasi per profil |

Nilai dari bot disimpan di `database/data.json` dan **menimpa** `config.js` (config.js jadi nilai awal/cadangan). Yang tetap di `config.js`: token bot, ID owner, API tools, dan kategori produk.

### Pembayaran Manual: QRIS
Di checkout & top up ada tombol **Bayar QRIS** (muncul bila owner sudah mengatur QRIS). Pembeli menerima foto QRIS + total bayar + ID order, lalu mengirim bukti transfer; owner menerima foto bukti dengan tombol Setujui/Tolak. Di halaman bayar ada tombol untuk berpindah antara **QRIS** dan **Transfer Bank / E-Wallet**.

## Panel Pterodactyl Otomatis

**Cara termudah: lewat bot.** Control Admin → **Setting Panel Pterodactyl** → pilih profil (Legal / Ilegal) → ubah Domain, PLTA, PLTC, Nest & Egg, atau Lokasi, tanpa restart. Pesan berisi PLTA/PLTC otomatis dihapus bot dan nilainya hanya tampil tersensor. Nilai dari bot disimpan di `database/data.json` dan **menimpa** `config.js`; tombol **Reset ke config.js** menghapus timpaannya. Tombol **Cek Koneksi** menguji profil langsung dari bot. (`data.json` berisi API key, jadi jaga backup-nya.)

Alternatif: isi **`config.panelStore.profiles`** di `config.js` — ada 2 blok, `legal` dan `ilegal`, masing-masing dengan domain, PLTA, PLTC, nest/egg, dan lokasi sendiri:

| Field | Keterangan |
|---|---|
| `domain` | URL panel, mis. `https://panel.domainmu.com` |
| `plta` | **Application API key** (`ptla_...`) — dipakai membuat user & server. Wajib. |
| `pltc` | **Client API key** (`ptlc_...`) — dipakai menyalakan server otomatis setelah instalasi selesai. Boleh kosong. |
| `nestId`, `eggId` | Egg yang dipakai server. Docker image, startup & variabel diambil otomatis dari egg. |
| `locationIds` | ID lokasi node tempat server dibuat. |

Alur: Owner **Setujui** order → bot membuat user panel + server (spesifikasi sesuai produk, `0` = unlimited) → login (domain, username, password acak) dikirim ke pembeli → server dinyalakan otomatis begitu instalasi selesai.
- Admin: Kelola Produk → Panel Pterodactyl → Tambah Produk → pilih profil **Legal / Ilegal** → kirim spesifikasi satu baris, mis. `2048 5120 100` (RAM MB, Disk MB, CPU %).
- Jalankan **`/cekpanel`** (owner) untuk mengetes koneksi tiap profil (PLTA, egg, lokasi, PLTC).
- Bila pembuatan gagal (mis. alokasi port habis), owner diberi tahu penyebabnya; order tetap menunggu dan bisa **Setujui** lagi setelah masalah diperbaiki. Pada mode saldo tanpa konfirmasi, saldo dikembalikan otomatis. User yang sempat terbuat dihapus kembali agar tidak ada sisa.
- Node harus punya alokasi (port) kosong di lokasi yang dipilih.
- Butuh Node.js ≥ 18 (memakai `fetch` bawaan, tanpa dependensi baru).

## Struk Belanja Otomatis ke Channel

Setiap order **lunas** (bayar saldo, transfer/QRIS yang disetujui owner, atau panel yang berhasil dibuat), bot memposting
**struk bergambar** (kartu ala profil: foto profil pembeli, nama, total order, detail produk, total bayar, barcode) ke channel.

**Cara pasang (cukup 3 langkah):**
1. Jadikan bot **admin** di channel struk dengan izin **Kirim Pesan**.
2. Isi `receipt.channel` di `config.js` (`'@usernamechannel'` atau ID `'-100xxxxxxxxxx'`) **atau** lewat bot:
   Control Admin → Pengaturan Bot → **Channel Struk** → Atur Channel Struk (bot otomatis mengecek akses admin).
3. Tekan **Kirim Struk Tes** untuk melihat hasilnya.

**Opsi** (`config.js` → `receipt`, bisa diubah juga lewat menu Channel Struk):
- `enabled` — hidupkan/matikan posting otomatis.
- `maskBuyer` — sensor sebagian nama & @username pembeli (`Bu** Sa*****`). Disarankan `true` untuk channel publik.
- `showAvatar` — tampilkan foto profil Telegram pembeli (bila ada & tidak disembunyikan; kalau tidak, dipakai inisial).
- `topup` — ikut memposting struk top up saldo.
- `footer` — kalimat penutup di bagian bawah struk.

**Catatan teknis:**
- Gambar dibuat dengan `@napi-rs/canvas` (otomatis terpasang lewat `npm install`) memakai font Poppins di `assets/fonts/` (lisensi OFL), jadi tampilan sama di server mana pun.
- Bila library gambar gagal dimuat atau Telegram menolak foto, channel tetap menerima struk versi teks; order pembeli tidak pernah terganggu.
- Kegagalan posting (mis. bot bukan admin) dicatat di log dan owner diberi tahu (maks 1x per 30 menit).
- Satu order hanya diposting sekali.

## Pilihan Mode Panel (Node.js / Python / dst)

Setelah pembeli mengisi username, bot menampilkan **Pilih Mode Panel** (Node.js, Python, ...). Mode yang dipilih menentukan **egg** server yang dibuat, tampil di konfirmasi pesanan, struk, notifikasi owner, dan pesan login. Di halaman konfirmasi ada tombol **Ganti Mode**.

Atur di `config.panelStore.profiles.<legal|ilegal>.modes` (satu blok per profil, jadi Legal & Ilegal boleh punya egg berbeda):

```js
modes: {
  nodejs: { label: 'Node.js', nestId: 5, eggId: 19 },
  python: { label: 'Python',  nestId: 5, eggId: 22 },   // isi eggId Python milikmu
  // golang: { label: 'Golang', nestId: 5, eggId: 0 },
},
```
- Mode dengan `eggId: 0` **tidak muncul** ke pembeli. Hapus blok `modes` = tanpa pilihan (perilaku lama).
- Tiap mode bisa punya `dockerImage`, `startup`, `environment` sendiri (kosong = ikut egg).
- Jalankan **`/cekegg`** (owner) untuk melihat daftar ID egg di panel, dan **`/cekpanel`** untuk menguji tiap mode.
- Order lama (dibuat sebelum fitur ini) tetap memakai egg profil.

## Gaya Tampilan Halaman (seragam)

Semua halaman bot memakai satu sistem: judul `✦ NAMA TOKO — HALAMAN ✦`, baris info `emoji Label ➜ nilai`, info dikelompokkan dalam blok kutipan, lalu satu baris petunjuk kecil di bawah. Helper-nya ada di `handlers/richMessage.js` (`row`, `rows`, `hint`, `table`) — untuk menambah halaman baru cukup memakai helper yang sama. Semua emoji lewat `emoji.js` (premium bila ID terisi).

## Tampilan Struk (pembeli = Rich Message, log channel = teks)

- **Struk pembeli** memakai Rich Message seperti halaman lain: header `✦ NAMA TOKO — … ✦`, **tabel asli** (Rincian Belanja), dan footer. Bila Telegram menolak Rich Message, otomatis turun ke teks biasa (`richMessage: false` di `config.js` memaksa mode lama).
- Struk **log channel = teks biasa** (HTML + kutipan, **bukan** Rich Message) dengan emoji premium dari `emoji.js` (otomatis emoji biasa bila ID kosong), jadi gampang di-forward / dibagikan ke status. Foto kartu bersifat opsional: Control Admin → Channel Struk → **Gambar Kartu: ON** (default OFF).
- Tombol **Kirim Struk Tes** di Control Admin memakai tampilan baru ini.

## Dukungan Reviactyl

Reviactyl adalah fork Pterodactyl, jadi bot memakai API Application/Client yang sama (`/api/application/...`, `/api/client/...`).
- API key **`rtla_`/`rtlc_`** (Reviactyl) dan **`ptla_`/`ptlc_`** (Pterodactyl) sama-sama diterima, termasuk saat diisi lewat Control Admin.
- Jenis panel dideteksi otomatis dari awalan PLTA (bisa dipaksa dengan `type: 'reviactyl' | 'pterodactyl'` di profil `config.js`). Tampil di **Cek Koneksi / `/cekpanel`**.
- **Cadangan alokasi**: bila auto-deploy (`deploy.locations`) ditolak panel, bot memilih sendiri alokasi (IP:port) bebas di node pada `locationIds` (menghormati `portRange`) lalu mencoba sekali lagi.
- `/cekpanel` kini juga memeriksa **ketersediaan alokasi bebas**, supaya kehabisan port ketahuan sebelum ada pembeli yang gagal order.

## Mode Maintenance

Control Admin → **Pengaturan Bot** → **Maintenance**:
- **Aktifkan / Matikan**: saat aktif, user biasa hanya melihat halaman maintenance (pesan + estimasi selesai + tombol Cek Lagi / Hubungi Owner). **Owner tetap bisa memakai bot.**
- **Ubah Pesan**: pesan custom untuk user (maks 300 karakter, `-` = bawaan).
- **Atur Estimasi**: mis. `30`, `45 menit`, `2 jam`, `1 hari` (maks 7 hari). Maintenance **mati otomatis** saat waktunya habis dan owner diberi tahu. Estimasi dihitung mulai saat maintenance diaktifkan.
- **Lihat Tampilan User**: pratinjau halaman yang dilihat user.
- Yang tetap jalan saat maintenance: kirim bukti transfer untuk order yang sudah dibuat, tombol Cek Pembayaran / Batalkan order, dan pembayaran Pakasir tetap dipantau & diproses otomatis (pembeli yang sudah bayar tidak dirugikan).
- User yang sempat membuka bot saat maintenance otomatis diberi tahu **"Bot sudah aktif kembali"** begitu maintenance dimatikan.

## Pembayaran Otomatis Pakasir (QRIS)

Bot membuat QRIS lewat [Pakasir](https://pakasir.com), lalu **mengecek sendiri** status bayarnya (tiap `pollMs`, tanpa webhook/domain). Begitu lunas, produk terkirim / saldo masuk / panel dibuat otomatis — tanpa bukti transfer dan tanpa tombol Setujui.

**Cara mengaktifkan**
1. Buat akun & **Proyek** di pakasir.com, salin **slug** proyek dan **API key**.
2. Isi di `.env`/environment: `PAKASIR_PROJECT=slug-kamu` dan `PAKASIR_API_KEY=xxxx` (atau langsung di `config.pakasir`).
3. `npm install` (menambah paket `qrcode` untuk gambar QR), lalu restart bot.

Setelah terisi, tombol **Bayar Otomatis (QRIS)** muncul di checkout (dan di halaman bayar manual/top up). Kosong = fitur tersembunyi, bot berjalan seperti biasa.

- Pembeli membayar `total + biaya Pakasir` (ditampilkan di halaman bayar). Produk/saldo dihitung dari harga produk; saldo top up = nominal yang diminta.
- Tombol **Cek Pembayaran** memeriksa saat itu juga; **Buka Halaman Bayar** = halaman bayar Pakasir (cadangan bila gambar QR tidak muncul).
- Pembayaran kedaluwarsa / dibatalkan → order otomatis ditutup.
- Bila sudah dibayar tapi produk tidak bisa diproses otomatis (stok habis / panel gagal dibuat), pembeli diberi tahu dan **owner menerima pesan dengan tombol Setujui** untuk menuntaskannya.
- Mode **Simulasi** di dashboard Pakasir bisa dipakai untuk uji coba sebelum live.

## Anti Bukti Transfer Palsu (Kode Unik + Konfirmasi 2 Langkah)

- Order **Transfer/QRIS** otomatis mendapat **kode unik 1–99** pada nominal (mis. Rp10.000 → **Rp10.037**), tidak sama dengan order pending lain. Pembeli diminta transfer **persis** nominal itu.
- Notifikasi owner menampilkan **NOMINAL HARUS MASUK: Rp…** — cocokkan dengan mutasi rekening/e-wallet.
- Tombol **Setujui** untuk transfer/QRIS meminta konfirmasi kedua: *"Ya, Rp… SUDAH MASUK"* atau *"Batal, cek lagi"*, jadi tidak mudah salah acc.
- Top up: saldo yang masuk = nominal top up (kode unik tidak ikut menambah saldo). Order bayar saldo tidak terpengaruh.

## Menu Panel Pterodactyl: Legal / Ilegal & Username Dulu

- Di Menu Produk → **Panel Pterodactyl**, pembeli memilih jenis panel lewat **dua tombol terpisah**: 🛡️ *Panel Legal* (hijau) dan 🔥 *Panel Ilegal* (merah). Tiap tombol hanya menampilkan produk dengan profil itu (profil dipilih admin saat Tambah Produk).
- Saat menekan **Beli Sekarang**, bot **meminta username panel dulu**. Aturan: 3–20 karakter, huruf kecil/angka/titik/strip/underscore, diawali & diakhiri huruf/angka (kata `admin`, `root`, dll ditolak).
- Username dicek ke panel profil yang bersangkutan (PLTA) dan ke order lain yang sedang menunggu/lunas; bila sudah dipakai, pembeli diminta memilih yang lain. Baru setelah tersedia muncul pilihan pembayaran (Saldo / Transfer / QRIS), dengan tombol **Ganti Username Panel**.
- Username terkunci ke order, tampil di struk pembeli & notifikasi owner, dan dipakai saat panel dibuat. Pilihan username berlaku 30 menit selama checkout.
- Bila API panel tidak bisa dicek saat memilih username, pembeli tetap lanjut; jika ternyata bentrok saat panel dibuat, order tidak diproses otomatis dan owner diberi tahu (saldo dikembalikan pada alur bayar saldo tanpa konfirmasi).

## Alur Order

- **Bayar Saldo**: saldo dipotong → notifikasi ke Owner dengan tombol **Setujui / Tolak** → bila disetujui produk **terkirim otomatis**; bila ditolak saldo **dikembalikan otomatis**. (`config.confirmSaldoOrders = false` = perilaku lama, saldo langsung terkirim tanpa konfirmasi.)
- **Bayar Manual**: user transfer lalu kirim foto bukti → Owner menerima foto + tombol **Setujui / Tolak** → bila disetujui, produk **terkirim otomatis** ke user.
- **Top Up Saldo**: sama seperti manual; saldo bertambah setelah Owner menyetujui.
- Notifikasi Owner memuat ID order, data pembeli, produk, **kategori**, total, dan metode.
- Bila Owner menekan Setujui tapi produk belum siap (stok kosong / link atau file belum diisi), muncul peringatan; lengkapi dulu lalu tekan Setujui lagi.
- Diskon promo otomatis dihitung di checkout (1x pakai; dikembalikan bila order ditolak/dibatalkan).

## Control Admin (hanya `ownerIds`)

Statistik • Kelola Produk (pilih kategori → tambah produk, ubah harga/deskripsi, ganti file/link, stok per baris, hapus) • Kelola Promo (tipe `saldo` / `discount`, kuota) • Broadcast • Atur Saldo User • Ban/Unban • perintah `/emojiid`.

## Custom Emoji Premium & Tombol Berwarna

- Isi `id` di `emoji.js` (cara mendapatkan ID dijelaskan di komentar file tersebut; paling mudah: `/emojiid` sebagai owner lalu kirim emoji premium). Kosong = otomatis emoji standar.
- Warna tombol memakai properti `style` (`primary` biru, `success` hijau, `danger` merah) dan `icon_custom_emoji_id` dari Bot API terbaru. Klien Telegram yang belum mendukung akan menampilkan tombol biasa.
- Pemakaian di kode: lihat header `handlers/richMessage.js`.

## Tools — hal yang perlu kamu cek

| Tool | Sumber | Catatan |
|---|---|---|
| TikTok | tikwm.com | Langsung jalan. Pihak ketiga, bisa berubah/limit. |
| YouTube & Instagram | API kompatibel **Cobalt** | Instance publik `api.cobalt.tools` umumnya butuh API key. Disarankan **self-host Cobalt** lalu isi `config.api.cobalt.apiUrl` / `apiKey`. |
| Info IP/Domain | ip-api.com | Gratis, 45 req/menit. |
| Cek Status Server | langsung dari server bot | IP privat/lokal diblokir (anti-SSRF). |
| Auto Install Pterodactyl | SSH (`ssh2`) | Lihat di bawah. |

### Auto Install Pterodactyl

Bot login SSH sebagai `root` ke VPS user lalu menjalankan `config.pterodactyl.panelCommand`. Pesan password otomatis dihapus bot dan **tidak disimpan**. Kredensial admin panel dibuat acak dan dikirim ke user setelah selesai.

- **Uji dulu di VPS percobaan.** Perintah default memakai mode variabel lingkungan dari skrip komunitas `pterodactyl-installer`; nama variabel bisa berbeda antar versi skrip, sesuaikan di `config.js` bila perlu.
- Syarat: VPS bersih (Ubuntu/Debian), port 22 terbuka, A record domain panel sudah mengarah ke IP VPS (untuk SSL Let's Encrypt).
- Pemasangan **Wings** tidak otomatis secara default (butuh token node dari panel). Isi `wingsCommand` bila punya skrip sendiri.
- Gunakan fitur ini hanya untuk VPS milik sendiri / yang sudah diizinkan pemiliknya.

## Keamanan & Operasional

- Jangan commit `config.js` berisi token. Pakai env `BOT_TOKEN` di server.
- Backup `database/data.json` secara berkala (berisi saldo, stok akun, riwayat).
- Jalankan dengan process manager: `pm2 start index.js --name autoorder`.
- State input (menunggu ketikan user) ada di memori, jadi hilang saat bot restart; data order/saldo tetap aman.
- Database JSON cocok untuk skala kecil-menengah. Untuk traffic besar, pindahkan `database/db.js` ke SQLite/PostgreSQL (antarmuka `db.data` dipakai di seluruh handler).

## Tampilan Halaman (Rich Message Bot API 10.1+)

Semua halaman memakai gaya yang sama: **banner → header `✦ BRAND — HALAMAN ✦` → isi (tabel/blok lipat asli) → tombol berwarna**.

- Dikirim lewat `sendRichMessage`, di-edit lewat `editMessageText` + `rich_message` (dipanggil dengan `callApi` karena Telegraf 4.16 belum punya wrapper-nya).
- Urutan otomatis: **Rich Message → foto+caption → teks**. Bila Telegram menolak satu mode, bot turun ke mode berikutnya (lihat log `[Tampilan:...]`).
- `config.richMessage = false` untuk memaksa mode lama.
- Banner: paling stabil isi `config.banner.url` (link HTTPS gambar). Bila hanya `banner.file`, bot mengunggahnya ke Owner saat start (pesan uji dihapus) — Owner harus sudah pernah /start bot.
- Statistik Home Menu (user, pendapatan, produk, uptime, update) = tabel asli di dalam blok lipat.
- Pesan proses/loading (tanpa tombol) tetap teks agar bisa diedit saat berjalan.

## Animasi /start (step by step)

Saat user menekan **Start**, bot mengirim 1 pesan Rich Message lalu meng-edit-nya bertahap (centang ✅ per langkah + progress bar ▰▰▰▱▱), terakhir berubah menjadi Home Menu.

- Teks langkah, jeda, dan on/off ada di `config.startSequence` (`enabled`, `delayMs`, `steps`).
- Kode: `runStartSequence()` di `index.js`, helper `rm.live()` & template `rm.t.startStep()` di `handlers/richMessage.js`.
- Bila gagal di tengah jalan, bot otomatis langsung menampilkan Home Menu.

## Force Join (Akses Dikunci)

- Halaman "Akses Dikunci" menampilkan semua channel di `config.forceJoin` (nama + @username) dengan tombol **Join ...** dan **Saya Sudah Join**.
- Setelah menekan **Saya Sudah Join** tapi belum lengkap, tiap channel ditandai ✅ / ❌ dan muncul alert berisi channel yang belum di-join.
- **Syarat:** bot harus **admin** di setiap channel wajib join. Owner (`ownerIds`) otomatis lolos force join, jadi tes pakai akun non-owner yang belum join.
- Owner bisa menjalankan `/cekjoin` untuk memeriksa status bot di tiap channel; masalah akses juga dikirim otomatis ke owner (maks 1x/30 menit per channel) dan dicatat di log saat bot start.

## Free Panel Trial (1 user 1x klaim, 3 hari)

Diatur di `config.js` → `freeTrial` (`enabled`, `profile`, `days`, `ram/disk/cpu` — 0 = unlimited, `maxActive`, `remindHoursBefore`).
- Tombol **Free Panel 3 Hari** muncul di menu utama. User pilih mode → ketik username → panel dibuat otomatis.
- 1 akun Telegram = 1x klaim selamanya (tersimpan di `db.data.trials`). Klaim yang gagal dibuat tidak terpakai.
- Timer menghapus server + user panel otomatis saat habis, mengirim pengingat H-24 jam, dan memproses sisa trial setelah bot restart.
- Owner: `/trial` (statistik & daftar aktif), `/resettrial ID_USER` (hapus panel aktif & izinkan klaim ulang).

## Auto Backup
`config.js` → `autoBackup`: database disalin ke `backups/` (simpan `keepLocal` terbaru) dan dikirim ke semua owner tiap `intervalHours` jam. `/backup` = backup manual. `config.js` (token/API key) tidak ikut dikirim. Restore: hentikan bot, ganti file database dengan file backup, jalankan lagi.

## Broadcast Terjadwal
Control Admin → **Broadcast** → kirim pesan → **Jadwalkan** → isi waktu WIB (`20:30`, `25/12 20:30`, `+2j`) → pilih sekali / harian / mingguan.
Lihat & batalkan di Control Admin → **Broadcast Terjadwal**. Owner dapat laporan tiap broadcast terkirim. Jangan hapus pesan asli yang dijadikan broadcast.
Bot mati saat jadwal lewat: tetap dikirim bila terlambat ≤ `scheduledBroadcast.graceHours` (6 jam), selebihnya dilewati.

## Nokos Otomatis (nomor virtual OTP)
`config.js` → `nokos`. Isi `apiKey` (atau env `NOKOS_API_KEY`), **cocokkan `paths`/`authHeader`/`bodyKey` dengan dokumentasi API provider**, atur margin, lalu set `enabled: true`.
Alur: pelanggan pilih layanan → saldo dipotong → nomor dibeli → OTP diteruskan otomatis. OTP tidak masuk / provider batal / gagal beli → saldo kembali otomatis.
Owner: `/nokos` (saldo provider, jumlah order, omzet & estimasi untung). Provider lain: cukup sesuaikan `providers/nokosProvider.js`.

## /myip (owner)
Menampilkan IP publik IPv4 tempat bot berjalan — dipakai untuk kolom "IP Server" saat membuat API key provider (mis. NOKOS.ID). Bot pindah server → buat API key baru.

## Fitur & API (ubah config dari bot)
Control Admin → Pengaturan Bot → **Fitur & API**: ubah pengaturan Nokos (API key, path, margin, batas), Panel Gratis, Auto Backup, dan Broadcast Terjadwal langsung dari bot — berlaku seketika tanpa restart. Nilai disimpan di database dan menimpa `config.js`; tombol **Reset ke config.js** mengembalikan, atau kirim `-` saat mengubah satu nilai.
Nokos punya tombol **Tes Koneksi** (cek saldo & daftar layanan). Token bot & daftar owner tetap hanya di `config.js`.

## Tools: Buat Subdomain (Cloudflare)
User bisa membuat subdomain sendiri (mis. `budi.domainmu.com`) yang diarahkan ke IP / domain pilihan mereka lewat Menu Tools → **Buat Subdomain**.

**Setup**
1. Domain harus aktif di Cloudflare.
2. Cloudflare → My Profile → API Tokens → Create Token → template **Edit zone DNS** (Zone:DNS:Edit) untuk domain kamu.
3. Isi `config.cloudflare` (`apiToken`, `domains`) atau env `CF_API_TOKEN` dan `CF_DOMAINS="domain1.com,domain2.com"`.
4. Jalankan `/cekcf` di bot (owner) untuk mengecek token & akses zone. Tombol hanya muncul jika token + domain terisi.

**Fitur**: jenis record A / AAAA / CNAME, cek ketersediaan nama, kelola (ubah target / hapus) di *Subdomain Saya*, batas per user (`maxPerUser`), harga opsional dari saldo (`price`, dikembalikan otomatis jika gagal), `proxied` & `ttl`.
**Anti-penyalahgunaan**: nama dicadangkan (www, mail, admin, …), kata merek/phishing diblokir (tambah lewat `reserved` / `blocked`), IP privat/lokal ditolak, CNAME ke diri sendiri ditolak.
**Owner**: `/cekcf` (tes koneksi), `/delsub nama.domain.com` (hapus subdomain siapa pun; user diberi tahu).

## Bagikan Kode Promo
Control Admin → Kelola Promo → tombol **Bagikan <KODE>** (juga muncul setelah membuat promo). Bot mengirim postingan promo rapi (teks biasa + kutipan + emoji premium) sebagai pesan terpisah yang bersih, jadi tinggal **Teruskan** ke channel / status. Isi `promoChannel` di `config.js` ('@channel' atau '-100…', bot harus admin) agar muncul tombol **Kirim ke Channel** untuk posting otomatis. Postingan memuat kode, hadiah (saldo / diskon), sisa kuota, cara klaim, dan tombol "Klaim di Bot".

## Tampilan Log Konsol (Panel Hosting)
Log di konsol panel kini rapi & berwarna: `10:32:05 │ INFO │ Order │ LUNAS • #ORD-12 • Panel 1GB • Rp25.000 • pakasir • user 555`.
- Banner awal + ringkasan fitur aktif (Pakasir, Cloudflare, Struk, Panel, Maintenance).
- Kolom level (INFO/WARN/ERROR) & tag (Order, User, Pakasir, …); error merah, peringatan kuning.
- Aktivitas user dicatat ringkas (tombol/perintah/jumlah karakter teks) — isi pesan **tidak** dicatat.
- Status order (LUNAS / GAGAL / BATAL / DITOLAK) tercatat satu baris.
- Env: `LOG_COLOR=0` (tanpa warna), `LOG_ACTIVITY=0` (sembunyikan aktivitas user).

## Nokos Telegram — Jual Akun + OTP Otomatis
Kategori **Nokos Telegram** (`tgacc: true` di config) kini menjual akun Telegram: kamu simpan akun di bot, pembeli login sendiri, OTP dikirim otomatis oleh bot.

**Setup**
1. Buat API ID & API HASH di https://my.telegram.org → *API development tools*. Isi `config.tgAccounts` atau env `TG_API_ID`, `TG_API_HASH`.
2. `npm install` (menambah library `telegram` / GramJS).
3. (Disarankan) set env `TG_SECRET` (kata sandi bebas) → session & 2FA dienkripsi di `database/data.json` (& backup).
4. Kelola Produk → Nokos Telegram → buat produk (harga) → **Login Akun TG** (kirim nomor, lalu teruskan kode login & 2FA ke bot) atau **Impor Session** (StringSession, format `SESSION` atau `+62xxx|SESSION|2FA`, banyak baris).

**Alur pembeli**: bayar (saldo / QRIS / transfer seperti produk biasa) → bot kirim nomor + 2FA → pembeli memasukkan nomor di aplikasi Telegram → tekan **Ambil OTP** → bot membaca kode login dari akun & mengirimkannya → **Selesai**.
**Keamanan**: OTP hanya bisa diambil pemilik order; hanya kode yang masuk *setelah* pembelian yang dikirim; batas `otpWindowMin` (30 menit) & `maxOtpPerAccount`. Setelah Selesai / waktu habis, bot **LogOut dari sesinya** sehingga tidak ada akses tersisa (sesi pembeli tidak terpengaruh).
**Owner**: `/tgakun` (ringkasan), *Daftar Akun TG* di produk (hapus akun stok). Pembeli: `/akunku` membuka lagi akun aktif.
**Catatan**: jual-beli akun bertentangan dengan ketentuan Telegram & akun baru yang sering login dari server bisa dibatasi — pakai dengan risiko sendiri. Jangan beri akses session ke orang lain.

## Kode Referral
Tiap user punya link `t.me/<bot>?start=ref_<id>` (tombol **Kode Referral** di menu utama atau `/referral`). Teman **baru** yang masuk lewat link terikat ke pengundang; saat teman belanja (produk terkirim & lunas), pengundang dapat **bonus saldo** otomatis dan diberi notifikasi.
- Pengaturan di `config.referral` — atau ubah langsung dari bot: Control Admin → Pengaturan Bot → Fitur & API → **Kode Referral** (persen, nominal tetap, batas per order, minimal order, berlaku N order pertama, bonus sambutan teman).
- Anti-curang: hanya user baru (belum pernah order, <10 menit sejak daftar) yang terikat, sekali saja, tidak bisa ke diri sendiri; bonus hanya dari order lunas bernilai ≥ `minOrder`, dibatasi `maxBonusPerOrder` dan `rewardOrders`.
- User: halaman referral (link, jumlah teman, total bonus), Daftar Teman (nama disamarkan). Owner: `/topref` (peringkat & total bonus dibayar).


## Kelola Kategori Produk Utama (tanpa edit kode)

Kategori produk utama (Script Bot, Script Bug, Nokos, dst) kini tersimpan di database dan dikelola dari bot:

**Control Admin → Kelola Produk → Tambah Kategori Baru**
1. Kirim nama kategori (mis. `VPS DigitalOcean`, `VPS Legal`).
2. Pilih tipe pengiriman: **File**, **Link**, **Stok** (VPS/akun/nomor), atau **Panel Pterodactyl**.
3. Pilih emoji → kategori langsung tampil di menu produk user.

Buka kategori → **Kelola Kategori** untuk ubah nama, emoji, label link, ubah tipe, atau hapus.
Ubah tipe & hapus hanya bisa jika kategori belum berisi produk. Daftar `categories` di `config.js` hanya dipakai sebagai isi awal.

## Fitur Kontrol Cepat (Control Admin)

- **Tambah Cepat** — di dalam kategori, tekan *Tambah Cepat* lalu kirim banyak produk sekaligus, satu baris satu produk: `Nama | Harga | Deskripsi` (harga boleh `25rb`, `25k`, `25.000`). Kategori Link: `Nama | Harga | Link | Deskripsi`.
- **Pindah Kategori & Duplikat** — di menu produk (pindah hanya ke kategori bertipe sama). Duplikat tidak menyalin stok.
- **Sembunyikan** produk / kategori — tidak tampil dan tidak bisa dibeli user, tanpa dihapus. Kategori juga bisa **digeser naik/turun** (Kelola Kategori).
- **Stok dari File .txt** — produk bertipe stok: kirim file `.txt` (1 baris = 1 item), baris ganda otomatis dilewati.
- **Ubah Harga Massal** — Kelola Kategori → `+10%`, `-5%`, `+5000`, `-2000`, `=25000`; ada pratinjau dan tombol *Batalkan Perubahan*.
- **Notifikasi & Laporan** — laporan harian otomatis (jam WIB bisa diatur) + peringatan stok menipis (batas bisa diatur) ke owner. Atur di Control Admin → Notifikasi & Laporan.
- **Kelola Staff** — admin tambahan (user harus sudah /start bot). Staff hanya bisa kelola produk & menyetujui/menolak order, serta ikut menerima notifikasi order & stok. Tidak bisa: saldo, ban, broadcast, promo, pengaturan.


## Jual VPS Otomatis (DigitalOcean)

Kategori **VPS DigitalOcean** (`type: 'vps'`) menjual VPS yang dibuat otomatis lewat API DigitalOcean setelah order lunas / disetujui Owner.

1. Isi `vpsStore.apiToken` di `config.js` (atau env `DO_API_TOKEN`) — token **read & write** dari cloud.digitalocean.com/account/api/tokens.
2. Atur paket di `vpsStore.plans` (`slug` = ukuran resmi DigitalOcean). Saat bot start, tiap paket otomatis jadi produk `vps_<id>`; **harga/nama/sembunyikan** yang diubah dari bot tidak ditimpa, sedangkan slug & spesifikasi selalu mengikuti `config.js`.
3. Region, OS image, dan buka/tutup penjualan diubah dari bot: **Control Admin → Pengaturan Bot → VPS DigitalOcean** (juga cek status API & saldo, daftar VPS buatan bot, hapus VPS dengan konfirmasi).
4. Alur pembeli: pilih paket → kirim **hostname** → checkout (Saldo / Transfer / QRIS / Pakasir) → setelah lunas/disetujui bot membuat Droplet, menunggu IP, lalu mengirim **IP, username `root`, password acak**. Pintasan: `/vps`.
5. Gagal membuat VPS: order saldo otomatis di-refund; order yang butuh persetujuan tetap tertahan dan Owner bisa menekan **Setujui** lagi (Droplet yang sudah terbentuk tidak dibuat ganda).

> Password root dikirim ke pembeli & tersimpan di `database/data.json` (order). Jaga file ini dan backup-nya.
