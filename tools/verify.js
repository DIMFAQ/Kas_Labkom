/* Test harness for the QRIS engine.
   Loads the QRIS region + QRIS_BASE straight out of gas-kas-qris/Code.gs so we
   test the shipped code, renders real QR images, and decodes the pixels back
   to prove each generated QR is valid and scannable. */
const fs = require('fs');
const path = require('path');
const jsQR = require('jsqr');
const qrcode = require('qrcode-generator');

const CODE_GS = path.join(__dirname, '..', 'gas-kas-qris', 'Code.gs');
const src = fs.readFileSync(CODE_GS, 'utf8');

const regionM = src.match(
  /\/\* ={5,}[^\n]*\n \* QRIS CORE START[\s\S]*?\*\/([\s\S]*?)\/\* ={5,}[^\n]*\n \* QRIS CORE END/
);
if (!regionM) { console.error('Region "QRIS CORE START/END" tidak ditemukan di Code.gs'); process.exit(2); }
const region = regionM[1];

const baseM = src.match(/QRIS_BASE:([\s\S]*?);/);
if (!baseM) { console.error('QRIS_BASE tidak ditemukan di Code.gs'); process.exit(2); }
const BASE = [...baseM[1].matchAll(/'([^']*)'/g)].map((x) => x[1]).join('');

console.log('Region QRIS : ' + (region.match(/^function /gm) || []).length + ' fungsi diambil dari Code.gs');
console.log('QRIS_BASE   : ' + BASE.length + ' karakter, CRC ' + BASE.slice(-4));
if (BASE.length !== 198) { console.error('QRIS_BASE harusnya 198 karakter, dapat ' + BASE.length); process.exit(2); }
console.log('');

const API = new Function(
  'BASE_IN',
  region + '\nreturn { qrisPad2_, qrisCrc16_, qrisParse_, qrisGetTag_, qrisBuild_, qrisCrcIncludesLengthTag_ };'
)(BASE);
const { qrisCrc16_, qrisBuild_, qrisParse_, qrisGetTag_, qrisPad2_, qrisCrcIncludesLengthTag_ } = API;

/** CRC benar hanya jika salah satu aturan menghasilkan CRC tertanam. */
function crcValid(payload) {
  const m = payload.match(/63(\d{2})([0-9A-Fa-f]+)$/);
  if (!m) return false;
  const len = parseInt(m[1], 10);
  const prefix = payload.substring(0, payload.length - (4 + len));
  const embedded = m[2].toUpperCase();
  return qrisCrc16_(prefix) === embedded || qrisCrc16_(prefix + '6304') === embedded;
}

/* ---------- helpers ---------- */
let fails = 0;
const check = (label, cond, extra) => {
  console.log((cond ? '  [OK]   ' : '  [FAIL] ') + label + (extra !== undefined && extra !== '' ? '  {' + extra + '}' : ''));
  if (!cond) fails++;
};
const section = (t) => console.log('\n--- ' + t + ' ---');
const rp = (n) => 'Rp' + Number(n).toLocaleString('id-ID');

function decodeQR(text, scale) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const size = n * scale;
  const data = Buffer.alloc(size * size * 4, 255);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (!qr.isDark(r, c)) continue;
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const o = ((r * scale + dy) * size + (c * scale + dx)) * 4;
      data[o] = 0; data[o + 1] = 0; data[o + 2] = 0; data[o + 3] = 255;
    }
  }
  const d = jsQR(new Uint8ClampedArray(data), size, size, { inversionAttempts: 'attemptBoth' });
  return { ok: !!d && d.data === text, version: (n - 17) / 4, modules: n, got: d && d.data };
}

/* =============== tests =============== */

section('1. CRC-16/CCITT-FALSE');
check('known vector "123456789" = 0x29B1', qrisCrc16_('123456789') === '29B1', qrisCrc16_('123456789'));
check('empty string = 0xFFFF', qrisCrc16_('') === 'FFFF', qrisCrc16_(''));
check('always 4 uppercase hex chars', /^[0-9A-F]{4}$/.test(qrisCrc16_('a')), qrisCrc16_('a'));
check('padding works', qrisPad2_(5) === '05' && qrisPad2_('123') === '123', qrisPad2_(5));

section('2. Payload dasar dari Code.gs');
const baseFields = qrisParse_(BASE);
check('TLV ter-parse penuh', baseFields !== null, (baseFields ? baseFields.length : 0) + ' field');
check('CRC tertanam valid (atas salah satu aturan)', crcValid(BASE), BASE.slice(-4));
check('gaya CRC terdeteksi: body + "6304"', qrisCrcIncludesLengthTag_(BASE) === true);
check('INVARIAN: build tanpa nominal == payload asli, byte per byte',
  qrisBuild_(BASE, null) === BASE, qrisBuild_(BASE, null) === BASE ? 'identik' : 'BERBEDA: ' + qrisBuild_(BASE, null).slice(-8) + ' vs ' + BASE.slice(-8));
check('tanpa tag 54 (kode statis)', qrisGetTag_(BASE, '54') === null);
check('tag 59 nama merchant', qrisGetTag_(BASE, '59') === 'Antique Platform', qrisGetTag_(BASE, '59'));
check('tag 58 negara = ID', qrisGetTag_(BASE, '58') === 'ID', qrisGetTag_(BASE, '58'));
check('tag 53 mata uang = 360 (IDR)', qrisGetTag_(BASE, '53') === '360', qrisGetTag_(BASE, '53'));
check('tag 61 kode pos = 32112', qrisGetTag_(BASE, '61') === '32112', qrisGetTag_(BASE, '61'));
check('tag 52 MCC = 8999', qrisGetTag_(BASE, '52') === '8999', qrisGetTag_(BASE, '52'));
check('acquirer DANA ada', BASE.includes('ID.DANA.WWW'));

section('3. Bangun payload dengan nominal terkunci');
const cases = [
  [20000, '1 bulan'], [60000, '3 bulan'], [200000, 'lunas 10 bulan'],
  [20001, '1 bulan + kode unik 1'], [200025, '1 bulan + kode unik 25'],
  [1, 'nilai minimum'], [999999999, 'nilai besar'], [null, 'tanpa nominal'],
];
for (const [amt, label] of cases) {
  const p = amt === null ? qrisBuild_(BASE, null) : qrisBuild_(BASE, amt);
  const expectLen = (BASE.length - 8) + (amt === null ? 0 : 4 + String(amt).length) + 8;
  console.log('  ' + rp(amt === null ? 0 : amt) + '  (' + label + ')');
  check('  CRC16 valid', crcValid(p), p.slice(-4));
  check('  CRC dihitung dengan gaya yang terdeteksi',
    p.slice(-4) === qrisCrc16_((p.slice(0, -8)) + '6304'), p.slice(-4));
  check('  tag 54 tepat', amt === null ? qrisGetTag_(p, '54') === null : qrisGetTag_(p, '54') === String(amt),
    amt === null ? 'tidak ada, sesuai harapan' : qrisGetTag_(p, '54'));
  check('  panjang sesuai hitungan', p.length === expectLen, p.length + ' vs ' + expectLen);
  check('  ditutup 6304+CRC', p.slice(-8, -4) === '6304', p.slice(-8));
  check('  CRC lama tidak nyangkut', p.slice(0, -8).indexOf(BASE.slice(-4)) === -1);
  check('  field 63 hanya satu', (p.match(/63\d{2}[0-9A-F]{4}$/g) || []).length === 1);
  check('  nama merchant utuh', p.includes('Antique Platform'));
  check('  acquirer utuh', p.includes('ID.DANA.WWW'));
  check('  TLV valid (bisa parse ulang)', qrisParse_(p) !== null);
  const d = decodeQR(p, 5);
  check('  QR render + decode balik identik', d.ok, 'v' + d.version + ' ' + d.modules + 'x' + d.modules);
  if (!d.ok && d.got) { console.log('        got: ' + d.got); console.log('        exp: ' + p); }
}

section('4. Properti, idempotensi, ketahanan input');
check('deterministik', qrisBuild_(BASE, 60000) === qrisBuild_(BASE, 60000));
check('rebuild tidak menggandakan tag 54', qrisBuild_(qrisBuild_(BASE, 60000), 60000) === qrisBuild_(BASE, 60000),
  'len=' + qrisBuild_(qrisBuild_(BASE, 60000), 60000).length + ' vs ' + qrisBuild_(BASE, 60000).length);
check('nominal berbeda menghasilkan payload berbeda', qrisBuild_(BASE, 60000) !== qrisBuild_(BASE, 60001));
check('prefix payload dipertahankan', qrisBuild_(BASE, 60000).indexOf(BASE.slice(0, 12)) === 0);
check('tidak throw untuk payload rusak', (() => { try { qrisBuild_('BUKAN-TLV', 1000); return true; } catch (e) { return false; } })());
check('tidak throw untuk string kosong', (() => { try { qrisBuild_('', 1000); return true; } catch (e) { return false; } })());
check('tidak throw untuk nominal string', (() => { try { qrisBuild_(BASE, '60000'); return true; } catch (e) { return false; } })());
check('nominal pecahan dibulatkan ke bawah', qrisGetTag_(qrisBuild_(BASE, 20000.4), '54') === '20000', qrisGetTag_(qrisBuild_(BASE, 20000.4), '54'));
check('nominal string "60000" jadi tag 54', qrisGetTag_(qrisBuild_(BASE, '60000'), '54') === '60000');
check('nominal 0 -> tanpa tag 54', qrisGetTag_(qrisBuild_(BASE, 0), '54') === null);
check('nominal negatif -> tanpa tag 54', qrisGetTag_(qrisBuild_(BASE, -5000), '54') === null);
check('nominal NaN -> tanpa tag 54', qrisGetTag_(qrisBuild_(BASE, 'abc'), '54') === null);
check('build tanpa nominal tetap valid untuk payload hasil build',
  crcValid(qrisBuild_(qrisBuild_(BASE, 60000), null)));
check('gaya CRC tetap terdeteksi pada payload hasil build',
  qrisCrcIncludesLengthTag_(qrisBuild_(BASE, 60000)) === true);
check('CRC valid jika gaya lain (payload contoh gaya body-only)',
  (() => {
    // payload body-only: crc dihitung tanpa '6304'
    const body = BASE.slice(0, -8);
    const p = body + '6304' + qrisCrc16_(body);
    return crcValid(p) && qrisCrcIncludesLengthTag_(p) === false;
  })(), 'gaya lain terdeteksi sebagai false');

section('5. Skenario nyata: 25 anggota, 5 bulan dipilih, nominal terkunci + kode unik');
const kas = 20000, dipilih = [0, 1, 2, 3, 4];
let tabrakan = 0, salah = 0;
const seen = {};
for (let kode = 1; kode <= 25; kode++) {
  const total = kas * dipilih.length + kode;
  const p = qrisBuild_(BASE, total);
  if (qrisGetTag_(p, '54') !== String(total)) salah++;
  if (seen[total]) tabrakan++;
  seen[total] = kode;
}
check('semua tag 54 benar', salah === 0, salah + ' salah');
check('25 nominal unik, tidak ada tabrakan', tabrakan === 0, tabrakan + ' tabrakan');
check('tidak ada nominal yang pas kelipatan Rp20.000', Object.keys(seen).every((n) => Number(n) % kas !== 0));
const qrAsli = decodeQR(qrisBuild_(BASE, kas * dipilih.length + 7), 5);
check('QR skenario nyata bisa di-decode', qrAsli.ok, 'v' + qrAsli.version + ' ' + qrAsli.modules + 'x' + qrAsli.modules);

console.log('\n' + (fails === 0 ? 'SEMUA PEMERIKSAAN LULUS' : fails + ' PEMERIKSAAN GAGAL'));
process.exit(fails === 0 ? 0 : 1);
