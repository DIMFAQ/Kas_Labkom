/* Memeriksa QR yang benar-benar dirender BROWSER: ambil canvas dari halaman,
   decode pikselnya, lalu cek tag 54 + CRC16.

   Cara pakai:
     node tools/decode-qr-from-browser.js <dataUrl> [expectedAmount]
     node tools/decode-qr-from-browser.js <file.png> [expectedAmount]

   Bentuk file.png tersedia karena dataUrl dari browser panjangnya ribuan
   karakter dan melewati batas command line Windows.

   Ambil PNG-nya di browser:
     const u = document.getElementById('qr').toDataURL('image/png');
     await fetch('/save-qr', { method: 'POST', body: u });   // server dev lokal  */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const jsQR = require('jsqr');

/* --- minimal PNG decoder (8-bit RGB/RGBA, no interlace) --- */
function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('bukan PNG');
  let off = 8, w = 0, h = 0, depth = 0, ctype = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      depth = data[8]; ctype = data[9];
      if (depth !== 8) throw new Error('bit depth harus 8, dapat ' + depth);
      if (data[12] !== 0) throw new Error('interlace tidak didukung');
    } else if (type === 'IDAT') idat.push(Buffer.from(data));
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[ctype];
  if (!ch) throw new Error('tipe warna tidak didukung: ' + ctype);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  const out = Buffer.alloc(h * stride);
  let pos = 0;
  for (let y = 0; y < h; y++) {
    const filter = raw[pos++];
    const line = raw.subarray(pos, pos + stride); pos += stride;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    const prev = y ? out.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? cur[x - ch] : 0, b = prev[x], c = x >= ch ? prev[x - ch] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
      }
      cur[x] = v & 0xff;
    }
  }
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, j = 0; i < w * h; i++) {
    rgba[j++] = out[i * ch];
    rgba[j++] = ch >= 3 ? out[i * ch + 1] : out[i * ch];
    rgba[j++] = ch >= 3 ? out[i * ch + 2] : out[i * ch];
    rgba[j++] = 255;
  }
  return { width: w, height: h, data: rgba };
}

function crc16(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
function getTag(payload, tag) {
  let i = 0;
  while (i + 4 <= payload.length) {
    const t = payload.substr(i, 2);
    const len = parseInt(payload.substr(i + 2, 2), 10);
    if (!/^\d{2}$/.test(payload.substr(i + 2, 2))) return null;
    const v = payload.substr(i + 4, len);
    if (t === tag) return v;
    i += 4 + len;
  }
  return null;
}

let fails = 0;
const check = (l, c, e) => { console.log((c ? '  [OK]   ' : '  [FAIL] ') + l + (e ? '  {' + e + '}' : '')); if (!c) fails++; };

const arg = process.argv[2];
if (!arg) {
  console.error('Pakai: node tools/decode-qr-from-browser.js <dataUrl|file.png> [expectedAmount]');
  process.exit(2);
}
const expected = process.argv[3] ? Number(process.argv[3]) : null;

/* Argumen bisa berupa dataUrl langsung atau path file PNG. */
let b64;
if (arg.startsWith('data:')) {
  b64 = arg.replace(/^data:image\/png;base64,/, '');
  console.log('Sumber: dataUrl langsung');
} else {
  if (!fs.existsSync(arg)) { console.error('File tidak ada: ' + arg); process.exit(2); }
  b64 = fs.readFileSync(arg).toString('base64');
  console.log('Sumber: file ' + arg + ' (' + fs.statSync(arg).size + ' byte)');
}
const img = decodePng(Buffer.from(b64, 'base64'));
console.log('Gambar dari browser : ' + img.width + ' x ' + img.height + ' px');

const dec = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
check('QR hasil render browser berhasil di-decode', !!dec);
if (!dec) { console.log('\n' + fails + ' GAGAL'); process.exit(1); }

const p = dec.data;
console.log('');
console.log('Payload (' + p.length + ' karakter):');
console.log('  ' + p);
console.log('');
check('payload diawali "000201"', p.startsWith('000201'), p.slice(0, 6));
check('merchant "Antique Platform" utuh', p.includes('Antique Platform'));
check('acquirer ID.DANA.WWW utuh', p.includes('ID.DANA.WWW'));
const nominal = getTag(p, '54');
check('ada tag 54 (nominal terkunci)', nominal !== null, nominal);
if (nominal !== null) {
  check('nominal berupa angka bulat', /^\d+$/.test(nominal), nominal);
  console.log('  nominal di dalam QR : Rp' + Number(nominal).toLocaleString('id-ID'));
  if (expected !== null) check('nominal = yang diharapkan (Rp' + expected.toLocaleString('id-ID') + ')', Number(nominal) === expected, nominal);
}
const m = p.match(/63(\d{2})([0-9A-Fa-f]+)$/);
check('field CRC ada', !!m);
if (m) {
  const prefix = p.substring(0, p.length - (4 + parseInt(m[1], 10)));
  const embedded = m[2].toUpperCase();
  check('CRC valid gaya "body + 6304" (aturan DANA)', crc16(prefix + '6304') === embedded, embedded);
  // Gaya "body saja" sengaja tidak dihitung sebagai pemeriksaan gagal.
  // Aturan DANA memang menghitung CRC di atas body + "6304", jadi gaya
  // body-saja memang tidak akan cocok. Yang dicek di sini hanya kebetulan:
  // kalau ternyata cocok, berarti QG ini berasal dari PJP dengan aturan
  // lain, dan info itu berguna untuk memasang QRIS yang berbeda.
  const gayaBody = crc16(prefix) === embedded;
  console.log('  gaya "body saja"    : ' + (gayaBody
    ? 'cocok (berarti PJP ini memakai aturan CRC lain)'
    : 'tidak cocok, sesuai aturan DANA'));
  check('field 63 hanya sekali', (p.match(/63\d{2}[0-9A-F]{4}$/g) || []).length === 1);
}

console.log('\n' + (fails === 0 ? 'QR YANG DIRENDER BROWSER VALID' : fails + ' PEMERIKSAAN GAGAL'));
process.exit(fails === 0 ? 0 : 1);
