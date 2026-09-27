# Sistem Pembayaran Kas QRIS — LabKom Teknik Komputer

Anggota bayar kas lewat QRIS, lalu pembayarannya masuk ke
[spreadsheet Tracking Keuangan](https://docs.google.com/spreadsheets/d/1kyhnzakbV7c4z0EWMUtxRNwq_nW_HGGwTo-SE_UPryc/edit?usp=sharing)
tanpa bendahara mengetik manual.

## Isi folder

```
gas-kas-qris/          <- inilah yang di-paste ke Apps Script
  Code.gs               backend: QRIS, pembacaan sheet, verifikasi
  Page.html             halaman anggota (pilih nama -> pilih bulan -> QR)
  Admin.html            halaman bendahara (verifikasi)
  qr-lib.html           library QR (MIT, di-vendor lokal)
  appsscript.json       manifest

qriss.jpeg             QRIS statis asli (sumber payload)
tools/                  perkakas pengembangan & pengujian (tidak perlu diunggah)
```

## Cara kerja

```
Anggota                          Sistem                        Bendahara
   |                                |                              |
   | pilih nama + bulan             |                              |
   |------------------------------->| sisipkan tag 54 (nominal)     |
   |                                | hitung ulang CRC16            |
   |   QR + nominal terkunci        |                              |
   |<-------------------------------|                              |
   | scan QR, bayar di DANA/GoPay   |                              |
   | tekan "Sudah Bayar"            | status -> MENUNGGU            |
   | (+ unggah bukti, opsional)     |                              |
   |--------------------------------|----------------------------->|
   |                                |          buka mutasi DANA    |
   |                                |<-----------------------------|
   |                                |   klik "Verifikasi" + PIN    |
   |                                | sel bulan anggota terisi      |
   |                                | Dashboard & Rekap ikut update |
```

Alur status satu pembayaran: `DIBUAT` → `MENUNGGU` → `LUNAS` (atau `BATAL`).

## Dua hal yang perlu dipahami

**1. Kenapa pembayarannya ditulis ke sheet `Pembayaran Kas`, bukan `Transaksi Pemasukan`?**

Dashboard menghitung dua sumber secara terpisah:

| Angka Dashboard | Sumber |
|---|---|
| TOTAL PEMASUKAN KAS ANGGOTA (790.000) | jumlah kolom bulan di `Pembayaran Kas` |
| TOTAL PEMASUKAN LAINNYA (1.902.425) | total baris di `Transaksi Pemasukan` |

Kalau pembayaran anggota ditulis ke `Transaksi Pemasukan`, nilainya masuk ke
"pemasukan lainnya" **dan** kolom bulan sekaligus — aka dihitung dua kali dan
saldo jadi salah. Karena itu sistem hanya mengisi sel bulan anggota
(misal `C4` s.d. `L28`). Semua angka lain di sheet — Total, Sisa, Status, baris
TOTAL, Dashboard, Rekap Bulanan — semuanya sudah berbasis rumus, jadi ikut
ter-update sendiri.

**2. Kenapa tidak "otomatis 100%" tanpa bendahara?**

QRIS statis tidak punya webhook. Aplikasi DANA tidak memberi tahu spreadsheet
bahwa uang masuk. Satu-satunya sumber notifikasi adalah aplikasi DANA
merchant, yang tidak punya API publik untuk akun pribadi.

Jadi sistem ini menghapus bagian yang melelahkan (bendahara tidak perlu
mengetik nama, memilih bulan, atau menghitung nominal — semuanya dari QR),
dan menyisakan **satu klik verifikasi** setelah mencocokkan mutasi.

Kalau nanti mau benar-benar tanpa verifikasi sama sekali, daftarkan QRIS
ke gateway berbayar (BOQris, Casaku, TemanQRIS, Pastopay, Xendit, dst).
`Code.gs` sudah menyediakan `doPost()` sebagai endpoint webhook untuk itu.

## Pemasangan (10 menit)

1. Buka spreadsheetnya di browser.
2. **Extensions → Apps Script**.
3. Hapus isi `Code.gs` yang ada, lalu **paste seluruh isi**
   `gas-kas-qris/Code.gs`.
4. **File → New → HTML file**, beri nama `Page`, paste `Page.html`.
   Ulangi untuk `Admin.html` dan `qr-lib.html`.
   > Nama file **harus persis** `Page`, `Admin`, `qr-lib` (tanpa `.html`).
5. **Project Settings → Show "appsscript.json"**, lalu paste
   `gas-kas-qris/appsscript.json`.
6. **Simpan** (Ctrl+S), lalu reload spreadsheet.
7. Muncul menu **Kas QRIS** di toolbar →
   - **Test koneksi & QRIS** — pastikan tidak ada error. seharusnya muncul
     `25 anggota`, `kas per bulan Rp20.000`, `target Rp200.000`, `10 bulan aktif`.
   - **Set PIN admin** — ganti PIN dari `1234`.
8. **Deploy → New deployment → Web app**
   - Description: `kas-qris`
   - Execute as: **Me**
   - Who has access: **Anyone** (agar anggota bisa akses tanpa login Google)
9. Bagikan link `/exec` ke grup anggota. Link admin adalah link yang sama
   dengan `?page=admin` di akhirnya.

## Larangan penting

- **Jangan diedit** sel yang berisi rumus (Total, Sisa, Status, baris TOTAL,
  sheet Dashboard, Rekap Bulanan). Sistem hanya mengisi sel bulan.
- Jangan mengubah nama sheet `Pembayaran Kas` dan `Rekap Bulanan`.
- Kalau menambah anggota, cukup tambahkan baris **sebelum** baris `TOTAL`;
  semua indeks kolom dideteksi otomatis saat runtime.

## Fitur Terbaru & Pembaruan Sistem

1. **Nominal Pas Murni (Tanpa Kode Unik)**:
   - Nominal pembayaran kas selalu bulat murni kelipatan kas bulanan (misal 1 bulan = Rp20.000, 2 bulan = Rp40.000, 3 bulan = Rp60.000, dst).
   - Tidak ada penambahan angka acak atau kode rupiah lain.

2. **Panel Admin Multi-Tab Lengkap**:
   - **Tab 1: Antrean Verifikasi**: Menampilkan daftar pembayaran yang menunggu verifikasi beserta kartu rincian dan akses cepat ke bukti transfer.
   - **Tab 2: Riwayat Transaksi**: Live search nama/kode pembayaran, filter status, dan riwayat audit lengkap.
   - **Tab 3: Rekap Seluruh Anggota**: Ringkasan status kas seluruh 25 anggota secara instan, lengkap dengan tombol **"Salin Format WA"** untuk menyalin rekap langsung ke grup WhatsApp laboratorium.
   - **Tab 4: Pengaturan Spreadsheet & PIN**: Bendahara dapat mengganti URL / ID Google Spreadsheet kapan saja langsung dari formulir web admin tanpa perlu mengedit skrip kode program. Di tab ini bendahara juga dapat mengubah PIN keamanan.

3. **Logo Resmi LabKom**:
   - Terintegrasi logo resmi Laboratorium Komputer Teknik Komputer (`LOGO NO BG.png`) di header halaman pembayaran anggota maupun halaman admin.

4. **Koneksi Repository GitHub**:
   - Repositori tersinkronisasi di: `https://github.com/DIMFAQ/Kas_Labkom.git`


## Tampilan

Arah visualnya "biru teknik": resemble panel instrumen dan gambar teknik, bukan
dasbor bolt-on. Tujuannya:

- **Piring QR** selalu putih polos, bukan `--surface`, supaya QR tetap discan
  apa pun tema yang aktif. Tidak ada gradien, glow, atau bayangan di dalam
  halaman.
- Tema terang/gelap lewat tombol di header, disimpan di `localStorage`
  (dibungkus `try/catch` karena iframe Apps Script kadang memblokir storage).
- Di halaman anggota, hanya **nominal dan QR** yang besar di langkah 3. Langkah
  lain sengaja kecil supaya layar tidak ramai.
- Halaman bendahara memakai **kartu, bukan tabel**, untuk daftar yang menunggu.
  Tugas bendahara hanya mencocokkan satu angka dengan mutasi DANA, jadi
  nominalnya yang dominan.
- Tombol Verifikasi/Batalkan membuka dialog di dalam halaman (bukan
  `confirm()`/`prompt()` bawaan). `Esc` menutup, fokus balik ke tombol pemicu,
  dan fokus tidak pernah jatuh ke `<body>`.
- Galat tampil di kotak merah di dalam halaman, bukan `alert()`. `alert()`
  memblokir seluruh layar, dan di tengah proses bayar itu terasa seperti
  aplikasi yang hang.

Semua target sentuh minimal 44px, kontras teks lolos WCAG AA di kedua tema,
dan tidak ada overflow horizontal di lebar 320px.

## Mengganti QRIS

Kalau QRIS statis berubah, cukup ganti string di `KAS.QRIS_BASE`.
Atau decode otomatis dari gambar QRIS baru:

```bash
npm i jpeg-js jsqr
node -e "const j=require('jpeg-js'),q=require('jsqr');const i=j.decode(require('fs').readFileSync('qris-baru.jpg'),{useTArray:true});console.log(q(i.data,i.width,i.height,{inversionAttempts:'attemptBoth'}).data)"
```

Gaya perhitungan CRC (dihitung sampai `6304` atau tidak) **deteksi otomatis**
dari payload acuan, jadi aman untuk PJP lain.

## Pengujian

```bash
npm install
npm test
```

- `tools/lint.js` — cek statis: semua file bisa di-parse, manifest benar,
  setiap API yang dipanggil halaman benar-benar ada di `Code.gs`, halaman
  anggota tidak bisa memanggil API admin, library QR benar-benar jalan.
- `tools/verify.js` — menguji mesin QRIS dengan mengambil langsung region
  `QRIS CORE START/END` dari `Code.gs`, lalu me-render QR sungguhan dan
  **mendecode ulang pikselnya** untuk memastikan QR benar-benar valid.
  Termasuk invarian: `qrisBuild_(QRIS_BASE, null)` harus mengembalikan
  payload asli byte per byte.
- `tools/e2e.js` — menjalankan `Code.gs` sungguhan di dalam runtime Apps
  Script tiruan, melawan layout spreadsheet asli dari
  `tools/fixtures/`, lalu menelusuri alur anggota → QR → konfirmasi →
  verifikasi → sel terisi, plus semua guard rail.
- `tools/fetch-fixtures.js` — mengunduh ulang fixture spreadsheet.

Total 262 pemeriksaan, semuanya lulus: 63 (lint) + 122 (mesin QRIS) +
77 (alur end-to-end).

### Yang tidak diuji `npm test`

Tiga hal ini butuh browser sungguhan, jadi dipakai manual saat server dev
berjalan (`node tools/dev-server.js 8123`):

| Alat | Untuk apa |
|---|---|
| `http://localhost:8123/sempit` | memuat halaman asli di iframe 320/375/414px untuk cek overflow dan target sentuh |
| `tools/decode-qr-from-browser.js` | ambil `<canvas id="qr">` dari halaman, decode pikselnya, lalu buktikan tag 54 dan CRC16-nya benar |
| `tools/contrast-check.js` | hitung rasio kontras WCAG dari pasangan warna yang dikumpulkan di browser |

Untuk decode QR dari browser:

```javascript
// di konsol halaman anggota, setelah QR tampil
await fetch('/save-qr', { method: 'POST', body: document.getElementById('qr').toDataURL('image/png') });
```

```bash
node tools/decode-qr-from-browser.js "$TEMP/kas-qr-canvas.png" 60017
```

## Batasan yang perlu diketahui

- Halaman web publik, jadi **siapa pun yang punya link bisa membuat
  permintaan**. Ini tidak merusak data: hanya `Verifikasi` (ber-PIN) yang
  menulis ke sheet. Kalau ini ingin dihindari, deploy dengan akses
  **Anyone with Google account** untuk menutup lubang tersebut.
- Bukti transfer diunggah ke folder Google Drive milik pemilik script dan
  dibagikan *anyone with link* agar bendahara bisa membukanya.
- Sheet `Riwayat QRIS` dibuat otomatis saat pertama kali dipakai.
