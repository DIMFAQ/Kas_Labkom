/* End-to-end harness: runs the real Code.gs against the real spreadsheet layout
   (fixtures) inside a mocked Apps Script runtime, and checks the whole
   members -> QR -> confirm -> verify -> sheet flow plus the guard rails. */
const path = require('path');
const { loadCodeGs } = require('./apps-script-mock');

const FIX = path.join(__dirname, 'fixtures');
let G = loadCodeGs(FIX);

let fails = 0;
const check = (label, cond, extra) => {
  console.log((cond ? '  [OK]   ' : '  [FAIL] ') + label + (extra !== undefined && extra !== '' ? '  {' + extra + '}' : ''));
  if (!cond) fails++;
};
const section = (t) => console.log('\n--- ' + t + ' ---');
const rp = (n) => 'Rp' + Number(n || 0).toLocaleString('id-ID');
const L = () => G.layout_();
const cell = (row, col) => G.anggota_(false) && readCell(row, col);
function readCell(row, col) {
  const sh = L().sheet;
  return Number(sh.getRange(row, col).getValue()) || 0;
}
const bulanIdx = (nama) => G.anggota_(false).find((a) => a.nama === nama);
const reset = () => { G = loadCodeGs(FIX); };

/* ============ 1. deteksi layout ============ */
section('1. Deteksi layout sheet "Pembayaran Kas"');
const lay = L();
console.log('  headerRow=' + lay.headerRow + '  nameCol=' + lay.nameCol + '  monthCols=[' +
  lay.monthCols.join(',') + ']  totalCol=' + lay.totalCol + '  targetCol=' + lay.targetCol +
  '  sisaCol=' + lay.sisaCol + '  statusCol=' + lay.statusCol);
console.log('  dataRows=' + lay.firstDataRow + '..' + lay.lastDataRow + '  totalRow=' + lay.totalRow +
  '  kasPerBulan=' + rp(lay.kasPerBulan) + '  target=' + rp(lay.targetPerAnggota));
check('headerRow = 3 (baris "Nama Anggota")', lay.headerRow === 3, lay.headerRow);
check('nameCol = B', lay.nameCol === 2, lay.nameCol);
check('10 kolom bulan terdeteksi C..L', lay.monthCols.length === 10 && lay.monthCols[0] === 3 && lay.monthCols[9] === 12, lay.monthCols.join(','));
check('totalCol = M (13)', lay.totalCol === 13, lay.totalCol);
check('targetCol = N (14)', lay.targetCol === 14, lay.targetCol);
check('sisaCol = O (15)', lay.sisaCol === 15, lay.sisaCol);
check('statusCol = P (16)', lay.statusCol === 16, lay.statusCol);
check('baris anggota 4..28 (25 orang)', lay.firstDataRow === 4 && lay.lastDataRow === 28, lay.firstDataRow + '..' + lay.lastDataRow);
check('baris TOTAL = 29', lay.totalRow === 29, lay.totalTotalRow || lay.totalRow);
check('kas per bulan terbaca Rp20.000', lay.kasPerBulan === 20000, lay.kasPerBulan);
check('target per anggota Rp200.000', lay.targetPerAnggota === 200000, lay.targetPerAnggota);

const bln = G.bulan_();
console.log('  bulan: ' + bln.join(', '));
check('10 bulan terbaca dari Rekap Bulanan', bln.length === 10, bln.length);
check('bulan pertama Agustus, terakhir Juni', bln[0] === 'Agustus' && bln[9] === 'Juni', bln[0] + '..' + bln[9]);

const R = G.ringkasan_();
console.log('  ringkasan: ' + R.jumlahAnggota + ' anggota, lunas ' + R.lunas + ', belum ' + R.belum +
  ', kasMasuk ' + rp(R.kasMasuk));
check('25 anggota terbaca', R.jumlahAnggota === 25, R.jumlahAnggota);
check('kas masuk awal Rp790.000', R.kasMasuk === 790000, R.kasMasuk);
check('0 lunas / 25 belum (sesuai data asli)', R.lunas === 0 && R.belum === 25, R.lunas + '/' + R.belum);

const azmi = bulanIdx('M. Azmi Edfa Alhafizh');
check('Azmi belum bayar bulan apa pun', azmi.bulanBayar.length === 0, JSON.stringify(azmi.bulanBayar));
const sidiq = bulanIdx('M. Sidiq Firdaus');
check('Sidiq sudah bayar Agustus (kolom C)', sidiq.bulanBayar.some((b) => b.index === 0), JSON.stringify(sidiq.bulanBayar.map((b) => b.nama)));
check('Sidiq belum lunas, sisa Rp170.000', sidiq.sisa === 170000, rp(sidiq.sisa));
check('kode anggota = nomor urut (Sidiq = 2)', sidiq.kode === 2, sidiq.kode);

/* ============ 2. halaman anggota ============ */
section('2. Halaman anggota: apiAwal');
const awal = G.apiAwal();
check('apiAwal ok', awal.ok === true, awal.error || '');
check('mengembalikan 25 anggota', awal.anggota.length === 25, awal.anggota.length);
check('ringkasan ikut tersedia', awal.ringkasan && awal.ringkasan.jumlahAnggota === 25);

/* ============ 3. buat QR ============ */
section('3. Anggota buat QR (Agustus + September, kode unik)');
const d1 = G.apiDaftar({ nama: 'M. Azmi Edfa Alhafizh', bulan: [0, 1], uniq: true });
check('apiDaftar ok', d1.ok === true, d1.error || '');
check('2 bulan dipilih', d1.jumlahBulan === 2, d1.jumlahBulan);
check('nominal = 2x20.000 + kode 1 = Rp40.001', d1.total === 40001, rp(d1.total));
check('bulan terkirim', d1.bulan.join(',') === 'Agustus,September', d1.bulan.join(','));
check('kode dibuat', /^KAS-\d{6}-01\d{4}$/.test(d1.kode), d1.kode);

const qrAmt = G.qrisGetTag_(d1.qrText, '54');
check('tag 54 pada QR = nominal terkunci', qrAmt === '40001', qrAmt);
const m = d1.qrText.match(/63(\d{2})([0-9A-Fa-f]+)$/);
const prefix = d1.qrText.slice(0, d1.qrText.length - 8);
check('CRC QR valid (gaya terdeteksi)', G.qrisCrc16_(prefix + '6304') === m[2].toUpperCase(), m[2]);
check('nama merchant masih ada', d1.qrText.includes('Antique Platform'));
console.log('  QR (' + d1.qrText.length + ' karakter): ' + d1.qrText);

section('4. Guard rail');
const g1 = G.apiDaftar({ nama: '', bulan: [0] });
check('nama kosong ditolak', g1.ok === false, g1.error);
const g2 = G.apiDaftar({ nama: 'M. Azmi Edfa Alhafizh', bulan: [] });
check('tanpa bulan ditolak', g2.ok === false, g2.error);
const g3 = G.apiDaftar({ nama: 'Orang Ngawur', bulan: [0] });
check('nama tidak dikenal ditolak', g3.ok === false, g3.error);
const g4 = G.apiDaftar({ nama: 'M. Sidiq Firdaus', bulan: [0] });
check('bulan yang sudah lunas ditolak', g4.ok === false, g4.error);
const g5 = G.apiDaftar({ nama: 'M. Azmi Edfa Alhafizh', bulan: [0, 1] });
check('permintaan ganda untuk bulan sama ditolak', g5.ok === false, g5.error);
check('pesan penolakan informatif', String(g5.error).includes('KAS-'), g5.error);
const g6 = G.apiDaftar({ nama: 'M. Azmi Edfa Alhafizh', bulan: [99] });
check('index bulan di luar jangkauan ditolak', g6.ok === false, g6.error);
const sebelum = G.apiRiwayat();
check('hanya 1 baris riwayat dibuat (DIBUAT)', sebelum.rows.length === 1 && sebelum.rows[0].status === 'DIBUAT',
  sebelum.rows.length + ' baris, status ' + (sebelum.rows[0] || {}).status);

/* ============ 5. konfirmasi & bukti ============ */
section('5. Anggota konfirmasi "sudah bayar" + unggah bukti');
const k1 = G.apiKonfirmasi(d1.kode);
check('apiKonfirmasi ok', k1.ok === true, k1.error || '');
check('status jadi MENUNGGU', k1.status === 'MENUNGGU', k1.status);
const k2 = G.apiKonfirmasi(d1.kode);
check('konfirmasi ulang idempoten (tidak error)', k2.ok === true, k2.error || '');
const b1 = G.apiSimpanBukti(d1.kode, 'bukti.jpg', Buffer.from('fakejpeg').toString('base64'));
check('bukti tersimpan & tertaut', b1.ok === true && String(G.apiRiwayat().rows[0].bukti).includes('drive.google.com'),
  b1.error || b1.url);
check('waktu konfirmasi terisi', String(G.apiRiwayat().rows[0].waktuKonfirmasi).length > 5,
  G.apiRiwayat().rows[0].waktuKonfirmasi);

/* ============ 6. admin ============ */
section('6. Admin');
check('PIN salah ditolak', G.apiAdminMasuk('0000').ok === false);
check('PIN benar diterima', G.apiAdminMasuk('1234').ok === true);
const tunggu = G.apiAdminTunggu();
check('1 permintaan menunggu', tunggu.ok && tunggu.rows.length === 1, (tunggu.rows || []).length);
check('verifikasi tanpa PIN ditolak', G.apiVerifikasi(d1.kode, '', '9999').ok === false);

const rowAzmi = bulanIdx('M. Azmi Edfa Alhafizh').row;
const beforeC = readCell(rowAzmi, 3), beforeD = readCell(rowAzmi, 4);
console.log('  sel ' + rowAzmi + ': C=' + beforeC + ' D=' + beforeD + ' -> sebelum verifikasi');
const v1 = G.apiVerifikasi(d1.kode, '', '1234');
check('verifikasi berhasil', v1.ok === true, v1.error || '');
check('bulan terisi: Agustus, September', v1.bulan.join(',') === 'Agustus,September', v1.bulan.join(','));
check('sel C terisi 20000', readCell(rowAzmi, 3) === 20000, readCell(rowAzmi, 3));
check('sel D terisi 20000', readCell(rowAzmi, 4) === 20000, readCell(rowAzmi, 4));
check('sisa anggota turun ke Rp160.000', v1.sisa === 160000, rp(v1.sisa));
check('status riwayat jadi LUNAS', G.apiRiwayat().rows[0].status === 'LUNAS');
check('waktu verifikasi terisi', String(G.apiRiwayat().rows[0].waktuVerifikasi).length > 5,
  G.apiRiwayat().rows[0].waktuVerifikasi);

const v2 = G.apiVerifikasi(d1.kode, '', '1234');
check('verifikasi kedua ditolak (idempoten)', v2.ok === false, v2.error);

section('7. Kas masuk anggota naik, Transaksi Pemasukan tidak tersentuh');
check('total kas anggota naik sesuai 2 bulan', G.ringkasan_().kasMasuk === 790000 + 40000,
  rp(G.ringkasan_().kasMasuk));
check('jumlah belum lunas tetap 25 (sisa kas, bukan status lunas)', G.ringkasan_().belum === 25, G.ringkasan_().belum);

/* ============ 8. skenario nyata: anggota bayar 4 bulan ============ */
section('8. Skenario nyata: Nabila Alya Chalisa bayar 4 bulan lagi');
reset();
const nabila = bulanIdx('Nabila Alya Chalisa');
console.log('  sudah bayar: ' + nabila.bulanBayar.map((b) => b.nama).join(', '));
const blm = [];
for (let i = 0; i < 10; i++) if (!nabila.bulanBayar.some((b) => b.index === i)) blm.push(i);
const pilih4 = blm.slice(0, 4);
const d2 = G.apiDaftar({ nama: nabila.nama, bulan: pilih4, uniq: true });
check('apiDaftar ok', d2.ok === true, d2.error || '');
check('nominal 4x20.000 + kode 17 = Rp80.017', d2.total === 80017, rp(d2.total));
check('4 bulan dipilih', d2.jumlahBulan === 4, d2.jumlahBulan);
G.apiKonfirmasi(d2.kode);
const v3 = G.apiVerifikasi(d2.kode, 'cek mutasi DANA', '1234');
check('verifikasi ok', v3.ok === true, v3.error || '');
const after = bulanIdx('Nabila Alya Chalisa');
console.log('  sekarang sudah bayar: ' + after.bulanBayar.map((b) => b.nama).join(', '));
check('jumlah bulan lunas bertambah 4', after.bulanBayar.length === nabila.bulanBayar.length + 4,
  nabila.bulanBayar.length + ' -> ' + after.bulanBayar.length);
check('sisa = 200.000 - 9x20.000 = Rp20.000', after.sisa === 20000, rp(after.sisa));
check('kode unik 17 -> nominal bukan kelipatan 20.000', d2.total % 20000 !== 0, d2.total % 20000);

/* ============ 9. pembatalan & hapus ============ */
section('9. Batalkan & hapus riwayat');
const d3 = G.apiDaftar({ nama: 'Riski Jaya Putra', bulan: [0, 1], uniq: true });
check('permintaan baru dibuat', d3.ok === true, d3.error || '');
G.apiKonfirmasi(d3.kode);
const b = G.apiBatal(d3.kode, 'anggota batal', '1234');
check('batal berhasil', b.ok === true, b.error || '');
check('status BATAL', G.apiRiwayat().rows.find((r) => r.kode === d3.kode).status === 'BATAL');
check('alasan tersimpan', G.apiRiwayat().rows.find((r) => r.kode === d3.kode).catatan === 'anggota batal');
const rowRiski = bulanIdx('Riski Jaya Putra').row;
check('sel bulan anggota BATAL tidak ikut terisi', readCell(rowRiski, 3) === 0, readCell(rowRiski, 3));
check('hapus tanpa PIN ditolak', G.apiHapusKode(d3.kode, '0000').ok === false);
const h = G.apiHapusKode(d3.kode, '1234');
check('hapus berhasil', h.ok === true, h.error || '');
check('baris hilang dari riwayat', !G.apiRiwayat().rows.some((r) => r.kode === d3.kode));

/* ============ 10. doGet / doPost ============ */
section('10. Entry point web app');
check('doGet halaman anggota', !!G.doGet({}), '');
check('doGet halaman admin', !!G.doGet({ parameter: { page: 'admin' } }), '');
const postTanpaToken = G.doPost({ parameter: {} });
check('doPost tanpa token ditolak', JSON.parse(postTanpaToken.text).ok === false, postTanpaToken.text);
check('doPost dengan token salah ditolak',
  JSON.parse(G.doPost({ parameter: { token: 'salah' } }).text).ok === false);

console.log('\n' + (fails === 0 ? 'SEMUA PEMERIKSAAN LULUS' : fails + ' PEMERIKSAAN GAGAL'));
process.exit(fails === 0 ? 0 : 1);
