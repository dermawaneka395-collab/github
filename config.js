/**
 * ============================================================
 *  config.js  —  PUSAT PENGATURAN BOT
 * ============================================================
 *  Edit nilai di bawah ini (atau isi lewat environment variable).
 *  Semua file lain membaca pengaturan dari sini.
 */

module.exports = {
  // ---------- Identitas Bot ----------
  botToken: '9277156350:AAG8xNvRm1LnVllp565IchVTO4D2WpdD2sg',
  botName: 'Auto Order Hamster',
  storeName: 'Auto Order Hamster',

  // ---------- Animasi saat /start ----------
  // Pesan Rich Message yang di-edit bertahap (progress + centang), lalu berubah jadi Home Menu.
  // Ubah teks langkah sesukamu (tambah/kurangi baris). enabled:false = langsung ke Home Menu.
  startSequence: {
    enabled: true,
    delayMs: 800, // jeda antar langkah (ms); jangan di bawah ~500 agar tidak kena limit edit
    steps: [
      'Memeriksa akun kamu',
      'Memuat katalog produk',
      'Menyiapkan metode pembayaran',
      'Menyinkronkan saldo & promo',
      'Membuka Home Menu',
    ],
  },

  // ---------- Banner Halaman ----------
  // Gambar yang tampil di ATAS setiap halaman (seperti robot "FIKRI ORDER BOT" di contoh).
  // Ganti file assets/banner.jpg dengan desainmu sendiri (disarankan rasio 16:9 / 1280x720),
  // ATAU isi `url` dengan link gambar langsung (https://...jpg).
  // Rich Message paling stabil memakai `url` (HTTPS). Bila hanya `file`, bot mengunggahnya otomatis
  // ke Owner saat start untuk mengambil file_id (pesan uji langsung dihapus).
  // Kosongkan keduanya bila ingin tampilan teks saja.
  // Mode tampilan: true = pakai Rich Message (sendRichMessage, Bot API 10.1+) dengan tabel & blok lipat asli.
  // Otomatis turun ke foto+caption / teks bila Telegram menolak. false = paksa mode lama.
  richMessage: true,

  banner: {
    file: 'assets/banner.jpg',
    url: '',
  },

  // ---------- Owner / Admin ----------
  // ID Telegram numerik (cek lewat @userinfobot). Boleh lebih dari satu.
  ownerIds: ('7642317196')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter(Boolean),

  // ---------- Force Join ----------
  // Bot WAJIB jadi admin di channel/grup yang dicantumkan agar bisa cek member.
  // id   : @username channel publik, atau ID numerik (-100xxxxxxxxxx) untuk channel privat
  // name : nama tampilan
  // url  : link join
  // Kosongkan array ([]) bila tidak ingin memakai force join.
  forceJoin: [
    { id: '@maklogaguna', name: 'Channel Utama', url: 'https://t.me/maklogaguna' },
    { id: '@fsgn12', name: 'Channel Testimoni', url: 'https://t.me/fsgn12' },
  ],

  // ---------- Link ----------
  links: {
    testimoni: 'https://t.me/fsgn12',
    produk: 'https://t.me/maklogaguna',
    owner: 'https://t.me/fsgn12',
  },

  // ---------- PEMBAYARAN (semua pengaturan pembayaran ada di sini) ----------
  // Rekening/e-wallet & QRIS manual ditampilkan saat "Bayar Manual" dan "Top Up Saldo".
  // Pakasir (QRIS otomatis) ada di dalam blok ini juga.
  payment: {
    methods: [
      { name: 'DANA', number: '085189826650', holder: '' },
      { name: 'GOPAY', number: '089672452409', holder: '' },
    ],
    // (opsional) URL gambar QRIS. Kosongkan jika tidak ada.
    qrisImageUrl: 'https://catbox.meymell.com/f/enTG.jpg',
    minTopup: 5000,
    maxTopup: 5000000,

    // ---------- Pakasir (QRIS otomatis, tanpa webhook) ----------
    // Daftar & buat Proyek di https://pakasir.com lalu isi project + apiKey. Kosong = fitur nonaktif.
    pakasir: {
      enabled: true,
      project: '', // slug proyek, mis. 'wins-store'
      apiKey: '', // API key proyek
      baseUrl: 'https://app.pakasir.com',
      method: 'qris',
      pollMs: 8000, // jeda cek status (ms), minimal 4000
      timeoutMs: 20000,
    },
  },

  // ---------- Struk Belanja Otomatis ke Channel ----------
  // Setiap order LUNAS, bot memposting struk bergambar (kartu ala profil) ke channel ini.
  // channel : '@usernamechannel' (publik) ATAU ID numerik '-100xxxxxxxxxx' (privat). Kosong = nonaktif.
  //           Bot WAJIB jadi admin channel tersebut dengan izin "Kirim Pesan".
  //           Bisa juga diatur lewat Control Admin -> Pengaturan Bot -> Channel Struk (menimpa nilai di sini).
  receipt: {
    enabled: true,
    channel: '@fsgn12', // contoh: '@winsofc'  atau  '-1001234567890'
    maskBuyer: true, // true = nama & @username pembeli disensor sebagian (Bu** Sa*****)
    showAvatar: true, // true = tampilkan foto profil Telegram pembeli (bila ada) di struk
    topup: false, // true = struk top up saldo juga diposting
    footer: 'Terima kasih sudah berbelanja',
  },

  // ---------- Kategori Produk (menu Produk) ----------
  // type = cara pengiriman produk setelah Owner menyetujui order:
  //   'file'  : Owner upload file (zip/apk/dll) saat tambah produk -> dikirim sebagai dokumen
  //   'link'  : Owner mengisi link (channel/grup) saat tambah produk -> dikirim sebagai link
  //   'stock' : Owner mengisi stok per baris (akun/nomor) -> 1 baris = 1 item, stok berkurang tiap order
  //   'panel' : akun + server Pterodactyl DIBUAT OTOMATIS lewat API (lihat panelStore di bawah)
  // Daftar ini hanya DEFAULT AWAL: dipakai sekali untuk mengisi database saat bot pertama kali jalan.
  // Setelah itu kategori dikelola LEWAT BOT: Control Admin -> Kelola Produk -> Tambah Kategori Baru
  // (tambah / ubah nama, emoji, tipe / hapus). Mengedit daftar ini setelah bot berjalan tidak lagi berpengaruh.
  categories: [
    { id: 'admin_channel', name: 'Admin Channel', emoji: 'channel', type: 'link', linkLabel: 'link channel' },
    { id: 'script_bot', name: 'Script Bot', emoji: 'tools', type: 'file' },
    { id: 'script_bug', name: 'Script Bug', emoji: 'fire', type: 'file' },
    { id: 'apps_bug', name: 'Apps Bug', emoji: 'download', type: 'file' },
    { id: 'role_ptero', name: 'Role Pterodactyl', emoji: 'admin', type: 'link', linkLabel: 'link grup' },
    { id: 'panel_ptero', name: 'Panel Pterodactyl', emoji: 'server', type: 'panel' },
    { id: 'vps_do', name: 'VPS DigitalOcean', emoji: 'server', type: 'vps' }, // VPS dibuat otomatis lewat API DigitalOcean (lihat vpsStore)
    { id: 'nokos_tg', name: 'Nokos Telegram', emoji: 'broadcast', type: 'stock', tgacc: true }, // tgacc: stok = akun Telegram (login & OTP otomatis lewat bot)
    { id: 'nokos_wa', name: 'Nokos WhatsApp', emoji: 'ping', type: 'stock' },
  ],

  // ---------- Menu Produk Link (atas -> bawah) ----------
  // Dipakai SETIAP bot nyala: kategori & produk di sini dibuat/diperbarui lalu diurutkan sesuai urutan ini.
  // Kategori lain yang tidak tercantum tetap tampil di bawahnya.
  //   emoji       : key dari emoji.js (mis. 'diamond', 'rocket'). Isi ID premium-nya di emoji.js.
  //   unavailable : true -> tombol tampil, diberi label "Tidak Tersedia", dan tidak bisa dibuka.
  // Nama, emoji, tipe & unavailable kategori di sini diikuti dari sini (menimpa Control Admin saat restart).
  menuCategories: [
    { id: 'pt_func_blutz_otax', name: 'PT Func Blutz x Otax', emoji: 'diamond', type: 'link', linkLabel: 'link grup' },
    { id: 'pt_func_kxa', name: 'PT Func KXA', emoji: 'rocket', type: 'link', linkLabel: 'link grup' },
    { id: 'app_otax', name: 'App Otax', emoji: 'app', type: 'link', linkLabel: 'link grup' },
    { id: 'base_otax', name: 'Base Otax', emoji: 'base', type: 'file' },
    { id: 'app_xfar', name: 'App Xfar', emoji: 'bolt', type: 'link', linkLabel: 'link grup' },
    { id: 'admin_channel', name: 'Admin Channel', emoji: 'channel', type: 'link', linkLabel: 'link channel' },
    { id: 'app_darkverse', name: 'App Darkverse', emoji: 'dark', type: 'link', linkLabel: 'link grup', unavailable: true },
  ],

  // Produk di tiap kategori di atas. Satu kategori boleh punya banyak produk (mis. tier/paket).
  // Isi link tiap produk (bisa sama atau beda per tier). Produk tanpa link belum bisa dibeli.
  //   price   : harga (Rp). 0 = belum diisi -> produk tidak bisa dibeli.
  //   link    : link grup/channel yang dikirim otomatis ke pembeli. Kosong = belum siap dibeli.
  //   instant : true -> pembelian pakai saldo langsung terkirim (tanpa menunggu Setujui owner);
  //             owner tetap menerima notifikasi pembelian. Bayar transfer/QRIS tetap menunggu Setujui.
  // Isi price & link lalu restart bot. Daftar Harga otomatis mengikuti nilai di sini.
  menuProducts: [
    { id: 'blutz_partner', category: 'pt_func_blutz_otax', name: 'PT Func Blutz - Partner', description: 'Akses PT Func Blutz x Otax - Partner', price: 7000, link: 'https://t.me/+Re-Xbr7ySvEyNmRl', type: 'link', instant: true },
    { id: 'blutz_staf', category: 'pt_func_blutz_otax', name: 'PT Func Blutz - Staf', description: 'Akses PT Func Blutz x Otax - Staf', price: 14000, link: 'https://t.me/+Re-Xbr7ySvEyNmRl', type: 'link', instant: true },
    { id: 'blutz_high_staf', category: 'pt_func_blutz_otax', name: 'PT Func Blutz - High Staf', description: 'Akses PT Func Blutz x Otax - High Staf', price: 20000, link: 'https://t.me/+Re-Xbr7ySvEyNmRl', type: 'link', instant: true },
    { id: 'blutz_moderator', category: 'pt_func_blutz_otax', name: 'PT Func Blutz - Moderator', description: 'Akses PT Func Blutz x Otax - Moderator', price: 28000, link: 'https://t.me/+Re-Xbr7ySvEyNmRl', type: 'link', instant: true },
    { id: 'blutz_all_akses', category: 'pt_func_blutz_otax', name: 'PT Func Blutz - All Akses', description: 'Akses PT Func Blutz x Otax - All Akses', price: 38000, link: 'https://t.me/+Re-Xbr7ySvEyNmRl', type: 'link', instant: true },
    { id: 'kxa_partner', category: 'pt_func_kxa', name: 'PT Func KXA - Partner', description: 'Akses PT Func KXA - Partner function', price: 15000, link: 'https://t.me/+2jGj9ry1srtlNzg1', type: 'link', instant: true },
    { id: 'kxa_staf', category: 'pt_func_kxa', name: 'PT Func KXA - Staf', description: 'Akses PT Func KXA - Staf function', price: 25000, link: 'https://t.me/+2jGj9ry1srtlNzg1', type: 'link', instant: true },
    { id: 'kxa_high_staf', category: 'pt_func_kxa', name: 'PT Func KXA - High Staf', description: 'Akses PT Func KXA - High Staf function', price: 35000, link: 'https://t.me/+2jGj9ry1srtlNzg1', type: 'link', instant: true },
    { id: 'mp_app_otax', category: 'app_otax', name: 'App Otax', description: 'Akses grup App Otax', price: 0, link: 'https://t.me/+CAf3_irL1DM2MDRl', type: 'link', instant: true },
    { id: 'mp_base_otax', category: 'base_otax', name: 'Base Otax', description: 'File Base Otax (zip)', price: 35000, type: 'file', instant: true },
    { id: 'xfar_member', category: 'app_xfar', name: 'App Xfar - Member', description: 'Promo Akhir Tahun X Far - Member. Normal Rp15.000', price: 5000, link: 'https://t.me/+BIm4iAbsSOdlZWQ9', type: 'link', instant: true },
    { id: 'xfar_owner', category: 'app_xfar', name: 'App Xfar - Owner', description: 'Promo Akhir Tahun X Far - Owner. Normal Rp40.000', price: 12000, link: 'https://t.me/+BIm4iAbsSOdlZWQ9', type: 'link', instant: true },
    { id: 'xfar_developer', category: 'app_xfar', name: 'App Xfar - Developer', description: 'Promo Akhir Tahun X Far - Developer. Normal Rp70.000', price: 20000, link: 'https://t.me/+BIm4iAbsSOdlZWQ9', type: 'link', instant: true },
    { id: 'xfar_vip', category: 'app_xfar', name: 'App Xfar - VIP', description: 'Promo Akhir Tahun X Far - VIP. Normal Rp80.000', price: 30000, link: 'https://t.me/+BIm4iAbsSOdlZWQ9', type: 'link', instant: true },
    { id: 'xfar_core', category: 'app_xfar', name: 'App Xfar - Core', description: 'Promo Akhir Tahun X Far - Core. Normal Rp110.000', price: 25000, link: 'https://t.me/+BIm4iAbsSOdlZWQ9', type: 'link', instant: true },
    { id: 'xfar_all_akses', category: 'app_xfar', name: 'App Xfar - All Akses', description: 'Promo Akhir Tahun X Far - All Akses. Normal Rp200.000', price: 40000, link: 'https://t.me/+BIm4iAbsSOdlZWQ9', type: 'link', instant: true },
    { id: 'xfar_staff', category: 'app_xfar', name: 'App Xfar - Staff', description: 'Promo Akhir Tahun X Far - Staff. Normal Rp300.000', price: 80000, link: 'https://t.me/+BIm4iAbsSOdlZWQ9', type: 'link', instant: true },
    { id: 'mp_admin_channel', category: 'admin_channel', name: 'Admin Channel', description: 'Akses channel Admin. Hubungi @fsgnnt', price: 2000, link: 'https://t.me/Fsgnnt', type: 'link', instant: true },
    { id: 'mp_darkverse', category: 'app_darkverse', name: 'App Darkverse', description: 'Akses grup App Darkverse', price: 0, link: '', type: 'link', instant: true },
  ],

  // ---------- Daftar Harga (tombol "Daftar Harga" di Home Menu) ----------
  // Harga & status diambil otomatis dari menuProducts di atas.
  priceList: {
    enabled: true,
    title: 'Daftar Harga',
    note: 'Harga dapat berubah sewaktu-waktu. Hubungi owner untuk info lebih lanjut.',
  },

  // true  = SEMUA order (termasuk bayar saldo) menunggu tombol Setujui/Tolak dari Owner.
  //         Saldo dipotong saat order dibuat, dikembalikan otomatis bila Owner menolak.
  // false = bayar saldo langsung terkirim otomatis (perilaku lama); transfer manual tetap perlu Setujui.
  confirmSaldoOrders: true,

  // Channel untuk posting Code Promo (tombol "Kirim ke Channel" di Kelola Promo). '@channel' atau '-100...'. Kosong = hanya tombol bagikan manual.
  promoChannel: '@markettwins',

  // ---------- Program Kode Referral ----------
  // Link: t.me/<bot>?start=ref_<id>. Bonus saldo untuk pengundang saat teman BARU belanja. Bisa diubah dari bot
  // (Control Admin > Pengaturan Bot > Fitur & API > Referral).
  referral: {
    enabled: true,
    bonusPercent: 5, // % dari nilai order teman (setelah diskon)
    bonusFixed: 0, // + nominal tetap per order (Rp), 0 = tidak
    maxBonusPerOrder: 10000, // batas bonus per order (Rp), 0 = tanpa batas
    minOrder: 10000, // order di bawah ini tidak memberi bonus (Rp)
    rewardOrders: 1, // bonus hanya dari N order pertama teman (1 = order pertama saja, 0 = semua order)
    inviteeBonus: 0, // bonus sambutan untuk teman di order pertamanya (Rp), 0 = tidak
  },

  // ---------- Nokos Telegram: jual akun + OTP otomatis (kategori dengan tgacc: true) ----------
  // 1) Ambil API ID & API HASH di https://my.telegram.org (API development tools). 2) npm install telegram
  // 3) Kelola Produk > Nokos Telegram > produk > "Login Akun TG" / "Impor Session".
  // Env: TG_API_ID, TG_API_HASH, TG_SECRET (opsional: enkripsi session & 2FA di database/data.json).
  tgAccounts: {
    enabled: true,
    apiId: '34558551',
    apiHash: '6ed567af42394d25040b972ed196f3cb',
    otpWindowMin: 30, // pembeli boleh ambil OTP selama ini sejak pembelian; lewat itu sesi bot di akun ditutup (LogOut)
    maxOtpPerAccount: 10, // batas pengambilan OTP per akun
    waitSec: 120, // lama bot menunggu kode login masuk tiap kali "Ambil OTP" ditekan
  },

  // ---------- Tools: Buat Subdomain (Cloudflare DNS) ----------
  // 1) Domain kamu harus aktif di Cloudflare. 2) Buat API Token: My Profile > API Tokens > Create Token
  //    > template "Edit zone DNS" (izin Zone:DNS:Edit) untuk zone domain di bawah. 3) Isi token + domain, lalu /cekcf di bot.
  // Kosong = tombol "Buat Subdomain" tidak muncul. Bisa lewat env: CF_API_TOKEN, CF_DOMAINS="domain1.com,domain2.com"
  cloudflare: {
    enabled: true,
    apiToken: '',
    domains: ('').split(',').map((s) => s.trim()).filter(Boolean).map((name) => ({ name })),
    // contoh manual: domains: [{ name: 'winsofficial.my.id' }, { name: 'contoh.com', zoneId: 'ID_ZONE_OPSIONAL' }],
    proxied: false, // true = lewat proxy Cloudflare (oranye); false = DNS only (cocok untuk IP game/panel/bot non-HTTP)
    ttl: 1, // 1 = otomatis
    maxPerUser: 3, // batas subdomain aktif per user
    price: 0, // 0 = gratis; >0 = dipotong dari saldo user (dikembalikan bila gagal)
    reserved: [], // nama tambahan yang dilarang, mis. ['wins', 'toko']
    blocked: [], // kata tambahan yang dilarang ada di dalam nama (anti-phishing)
    timeoutMs: 20000,
  },

  // ---------- Panel Pterodactyl Otomatis ----------
  // Dipakai kategori bertipe 'panel'. Ada 2 profil: 'legal' dan 'ilegal'. Tiap profil punya domain,
  // PLTA, PLTC, egg & lokasi sendiri, jadi boleh memakai panel/node yang berbeda.
  // Produk (nama, harga, deskripsi, RAM/Disk/CPU) ditambah lewat Control Admin -> Kelola Produk -> Panel Pterodactyl,
  // lalu memilih profil Legal / Ilegal. Setelah Owner menyetujui order, bot membuat user + server dan mengirim login.
  // Cek koneksi semua profil dengan perintah /cekpanel (owner).
  panelStore: {
    emailDomain: 'panel.local', // email user panel dibuat otomatis: <username>@<emailDomain>
    autoStart: true, // nyalakan server otomatis setelah instalasi selesai (butuh PLTC)
    timeoutMs: 30000,
    profiles: {
      legal: {
        label: 'Panel Legal',
        // type: 'reviactyl', // opsional: 'reviactyl' | 'pterodactyl'. Kosong = otomatis (kunci rtla_/rtlc_ = Reviactyl, ptla_/ptlc_ = Pterodactyl)
        domain: 'https://alfa-store-officials.alfamarket2.my.id', // contoh: https://panel.domainmu.com
        plta: 'alfa_Aes2x3R5AkYFx4IyG1L3M31r11tgVqm09jtDW4rH4jZ', // Application API key  (Admin > Application API) -> ptla_xxx
        pltc: 'alfac_yGExTEZvwXy3Xua1hIsBpGyXFsHNvbLDW0QPP5SNb1', // Client API key (Account > API Credentials)     -> ptlc_xxx (boleh dikosongkan)
        nestId: 5, // ID nest  (Admin > Nests)
        eggId: 19, // ID egg   (Admin > Nests > pilih egg, mis. NodeJS) — docker image, startup & variabel diambil otomatis dari egg
        locationIds: [1], // ID lokasi node tempat server dibuat (Admin > Locations)
        dockerImage: '', // kosong = ikut egg
        startup: '', // kosong = ikut egg
        environment: {}, // timpa variabel egg bila perlu, mis. { JS_FILE: 'index.js' }
        // Pilihan MODE yang bisa dipilih pembeli (Node.js / Python / dst). Tiap mode = 1 egg berbeda.
        // Mode dengan eggId 0 / kosong otomatis TIDAK ditampilkan ke pembeli. Hapus seluruh blok `modes`
        // bila tidak ingin ada pilihan mode (perilaku lama: pakai nestId/eggId profil di atas).
        // Cari ID egg lewat perintah /cekegg (owner). dockerImage/startup kosong = ikut egg.
        modes: {
          nodejs: { label: 'Node.js', emoji: 'tools', nestId: 5, eggId: 19, dockerImage: '', startup: '', environment: {} },
          python: { label: 'Python', emoji: 'tools', nestId: 5, eggId: 0, dockerImage: '', startup: '', environment: {} }, // <- ISI eggId Python
          // golang: { label: 'Golang', nestId: 5, eggId: 0 },
          // java:   { label: 'Java',   nestId: 5, eggId: 0 },
          // php:    { label: 'PHP',    nestId: 5, eggId: 0 },
          // bun:    { label: 'Bun.js', nestId: 5, eggId: 0 },
        },
        featureLimits: { databases: 1, backups: 1, allocations: 1 },
      },
      ilegal: {
        label: 'Panel Ilegal',
        domain: 'https://wins.smasnug.web.id',
        plta: 'ptla_bysanobotzX5VGShi8Qnus24wtMBRk6nZ6IC64752U7',
        pltc: 'ptlc_bysanobotzX5CV7dQuOvWnkY46SRD9cAF6RtRagGZcN',
        nestId: 5,
        eggId: 15,
        locationIds: [1],
        dockerImage: '',
        startup: '',
        environment: {},
        // Pilihan MODE yang bisa dipilih pembeli (Node.js / Python / dst). Tiap mode = 1 egg berbeda.
        // Mode dengan eggId 0 / kosong otomatis TIDAK ditampilkan ke pembeli. Hapus seluruh blok `modes`
        // bila tidak ingin ada pilihan mode (perilaku lama: pakai nestId/eggId profil di atas).
        // Cari ID egg lewat perintah /cekegg (owner). dockerImage/startup kosong = ikut egg.
        modes: {
          nodejs: { label: 'Node.js', emoji: 'tools', nestId: 5, eggId: 15, dockerImage: '', startup: '', environment: {} },
          python: { label: 'Python', emoji: 'tools', nestId: 5, eggId: 0, dockerImage: '', startup: '', environment: {} }, // <- ISI eggId Python
          // golang: { label: 'Golang', nestId: 5, eggId: 0 },
          // java:   { label: 'Java',   nestId: 5, eggId: 0 },
          // php:    { label: 'PHP',    nestId: 5, eggId: 0 },
          // bun:    { label: 'Bun.js', nestId: 5, eggId: 0 },
        },
        featureLimits: { databases: 1, backups: 1, allocations: 1 },
      },
    },
  },

  // ---------- Nokos Otomatis (nomor virtual OTP) ----------
  // Beli nomor dari provider lewat API, jual ke pelanggan dengan saldo bot. OTP diteruskan otomatis; bila OTP tidak masuk
  // sampai batas waktu, order dibatalkan di provider dan saldo pelanggan dikembalikan.
  // WAJIB: cocokkan `paths`, `authHeader`, dan `bodyKey` dengan dokumentasi API provider (NOKOS.ID: https://nokos.id/api-docs).
  nokos: {
    enabled: false, // ubah ke true setelah apiKey & paths benar
    baseUrl: 'https://nokos.id',
    apiKey: 'ISI_API_KEY_NOKOS',
    authHeader: 'X-API-Key', // nama header API key menurut dokumentasi
    authPrefix: '', // mis. 'Bearer ' bila memakai Authorization
    bodyKey: 'serviceId', // nama field id layanan pada body createOrder
    cancelMethod: 'POST',
    paths: {
      services: '/api/services', // <- cocokkan
      balance: '/api/balance', // <- cocokkan
      createOrder: '/api/orders', // <- cocokkan
      otp: '/api/orders/{id}/otp', // terbukti dari halaman NOKOS.ID
      cancel: '/api/orders/{id}/cancel', // <- cocokkan
    },
    currencyRate: 1, // pengali harga modal ke Rupiah (provider USD: isi kurs, mis. 16000)
    marginPercent: 30, // untung % di atas modal
    marginMin: 300, // untung minimum (Rp) per nomor
    roundTo: 100, // pembulatan harga jual ke atas (Rp)
    otpTimeoutMin: 20, // batas tunggu OTP sebelum dibatalkan & direfund
    pollSeconds: 6, // interval cek OTP
    maxActivePerUser: 3, // order menunggu OTP bersamaan per user
    dailyLimitPerUser: 30, // maks order per user per hari
    perPage: 8,
    timeoutMs: 20000,
  },

  // ---------- Jual VPS Otomatis (DigitalOcean) ----------
  // Kategori 'VPS DigitalOcean' (type: 'vps'): setelah order lunas / disetujui Owner, bot membuat Droplet lewat API
  // DigitalOcean lalu mengirim IP, username & password root ke pembeli. Paket di bawah otomatis menjadi produk
  // (id: vps_<id paket>); harga bisa diubah dari bot (Control Admin -> Kelola Produk). Spesifikasi/slug selalu
  // mengikuti file ini. Region, OS & buka/tutup penjualan bisa diubah dari bot (Pengaturan Bot -> VPS DigitalOcean).
  vpsStore: {
    apiToken: 'ISI_API_TOKEN_DIGITALOCEAN', // cloud.digitalocean.com/account/api/tokens (scope: read & write)
    defaultRegion: 'sgp1', // sgp1 = Singapore (tercepat untuk Indonesia)
    defaultImage: 'ubuntu-24-04-x64', // OS bawaan VPS
    pollTries: 12, // menunggu IP publik aktif: pollTries x pollIntervalMs
    pollIntervalMs: 5000,
    plans: [
      { id: '2gb', name: 'VPS 2GB • 1 Core', slug: 's-1vcpu-2gb', specs: '2GB RAM | 1 vCPU | 50GB NVMe', price: 35000 },
      { id: '4gb', name: 'VPS 4GB • 2 Core', slug: 's-2vcpu-4gb', specs: '4GB RAM | 2 vCPU | 80GB NVMe', price: 65000 },
      { id: '8gb', name: 'VPS 8GB • 4 Core', slug: 's-4vcpu-8gb', specs: '8GB RAM | 4 vCPU | 160GB NVMe', price: 120000 },
      { id: '16gb', name: 'VPS 16GB • 2 Core', slug: 'm-2vcpu-16gb', specs: '16GB RAM | 2 vCPU | 50GB NVMe', price: 185000 },
    ],
  },

  // ---------- Broadcast Terjadwal ----------
  // Control Admin -> Broadcast -> Jadwalkan (waktu WIB; sekali / harian / mingguan).
  scheduledBroadcast: {
    enabled: true,
    graceHours: 6, // bot mati saat jadwal lewat: tetap kirim bila terlambat <= sekian jam, selebihnya dilewati
    checkIntervalMs: 30000,
  },

  // ---------- Auto Backup Database ----------
  // Database (user, saldo, order, produk, trial) disalin ke folder backups/ dan dikirim ke semua owner via Telegram.
  // config.js tidak ikut dikirim. Perintah manual: /backup (owner).
  autoBackup: {
    enabled: true,
    intervalHours: 6, // backup tiap sekian jam
    keepLocal: 10, // jumlah salinan lokal terbaru yang disimpan
    sendToOwners: true, // kirim file ke owner via Telegram
    onStart: true, // backup sekali ±15 detik setelah bot menyala
  },

  // ---------- Free Panel Trial ----------
  // Tiap user Telegram hanya bisa klaim 1x (selamanya). Panel dibuat otomatis di profil `profile`,
  // lalu dihapus otomatis setelah `days` hari. ram/disk/cpu = 0 -> unlimited di Pterodactyl.
  freeTrial: {
    enabled: true,
    profile: 'ilegal', // kunci profil di panelStore.profiles
    name: 'Free Panel Trial',
    days: 3,
    ram: 0, // MB, 0 = unlimited
    disk: 0, // MB, 0 = unlimited
    cpu: 0, // %, 0 = unlimited
    maxActive: 0, // batas trial aktif bersamaan (0 = tanpa batas) — jaga beban node
    remindHoursBefore: 24, // kirim pengingat sekian jam sebelum habis (0 = nonaktif)
    checkIntervalMs: 60000, // interval pengecekan kedaluwarsa
  },

  // ---------- Katalog Produk Default ----------
  // Dipakai SEKALI untuk mengisi database saat pertama dijalankan.
  // Selanjutnya kelola lewat Control Admin. `stock` berisi 1 item = 1 data akun / 1 baris produk.
  // Dikosongkan: produk sekarang ditambah per kategori lewat Control Admin -> Kelola Produk.
  defaultProducts: [],

  // ---------- API Tools ----------
  api: {
    // TikTok (no watermark) — https://www.tikwm.com
    tiktok: 'https://www.tikwm.com/api/',

    // YouTube & Instagram memakai API kompatibel Cobalt (https://github.com/imputnet/cobalt).
    // Pasang instance sendiri (disarankan) atau isi URL + API key instance yang kamu punya akses.
    cobalt: {
      apiUrl: 'https://api.cobalt.tools/',
      apiKey: '', // "Api-Key xxxx" dikirim otomatis bila diisi
    },

    // Info IP / Domain — https://ip-api.com (gratis, HTTP, limit 45 req/menit)
    ipInfo: 'http://ip-api.com/json/',

    timeoutMs: 30000,
  },

  // ---------- Auto Install Pterodactyl ----------
  // Perintah dijalankan via SSH sebagai root di VPS user.
  // Placeholder: {PANEL_DOMAIN} {NODE_DOMAIN} {EMAIL} {ADMIN_USER} {ADMIN_PASS} {DB_PASS}
  // SESUAIKAN dengan installer yang kamu pakai & uji dulu di VPS percobaan.
  pterodactyl: {
    sshPort: 22,
    readyTimeoutMs: 20000,
    maxRunMs: 45 * 60 * 1000, // batas waktu instalasi 45 menit
    timezone: 'Asia/Jakarta',
    // Instalasi panel (unattended, mode variabel lingkungan dari pterodactyl-installer).
    panelCommand:
      'export DEBIAN_FRONTEND=noninteractive; ' +
      'export FQDN="{PANEL_DOMAIN}" MYSQL_DB="panel" MYSQL_USER="pterodactyl" MYSQL_PASSWORD="{DB_PASS}" ' +
      'timezone="{TZ}" email="{EMAIL}" user_email="{EMAIL}" user_username="{ADMIN_USER}" ' +
      'user_firstname="Admin" user_lastname="Panel" user_password="{ADMIN_PASS}" ' +
      'ASSUME_SSL=false CONFIGURE_LETSENCRYPT=true CONFIGURE_FIREWALL=true; ' +
      'bash <(curl -sSL https://raw.githubusercontent.com/pterodactyl-installer/pterodactyl-installer/master/installers/panel.sh)',
    // Perintah tambahan untuk node/wings (boleh dikosongkan). Dijalankan hanya bila user mengisi domain node.
    wingsCommand: '',
  },

  // ---------- Database ----------
  // Pengaturan log & rahasia (sebelumnya dari environment, sekarang di sini)
  log: { color: true, timezone: 'Asia/Jakarta', activity: true },
  tgSecret: '', // kunci enkripsi akun Telegram (kosong = pakai secret dari tgAccounts)
  dbFile: 'database/data.json',

  // Cache cek force-join (detik) agar tidak spam API Telegram
  joinCacheSeconds: 45,
};
