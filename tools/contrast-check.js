/* Pemeriksa kontras WCAG AA.
   Menghitung rasio dengan rumus resmi, bukan dikira-kira.

   Dapatkan data warna dari DOM sungguhan memakai tools/contrast-collect.js
   (jalankan lewat browser.evaluate pada halaman anggota), lalu:

     node tools/contrast-check.js --dari hasil.json

   Aturan main:
     - teks biasa  >= 4.5:1
     - teks besar  >= 3:1   (>= 18px, atau >= 14px dengan weight >= 700)
     - latar dihitung sampai leluhur pertama yang opaque. Kalau diteruskan,
       latar di bawah yang tidak terlihat ikut terukur dan angkanya bohong.
     - transisi harus dimatikan saat mengumpulkan data, kalau tidak
       getComputedStyle bisa dibaca di tengah animasi warna.             */
const fs = require('fs');

function parse(c) {
  const m = String(c).match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?/);
  if (!m) return null;
  return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
}
/* komposit di atas latar, untuk warna transparan */
function atas(fg, bg) {
  if (fg.a >= 1) return fg;
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  };
}
function lum(c) {
  const f = (v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
function rasio(a, b) {
  const la = lum(a), lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const i = process.argv.indexOf('--dari');
if (i < 0) {
  console.error('Pakai: node tools/contrast-check.js --dari <file.json>');
  process.exit(2);
}
let data;
try { data = JSON.parse(fs.readFileSync(process.argv[i + 1], 'utf8')); }
catch (e) { console.error('file tidak bisa dibaca: ' + e.message); process.exit(2); }

if (!data.length) { console.log('  data kosong, tidak ada yang diperiksa'); process.exit(1); }

let fails = 0, tipis = 0;
const uniq = new Map();
for (const d of data) {
  const fg0 = parse(d.color);
  if (!fg0) continue;
  const besar = d.size >= 18 || (d.size >= 14 && d.weight >= 700);
  const butuh = besar ? 3 : 4.5;
  let worst = Infinity;
  for (const bgSrc of [d.bg, d.bg2].filter(Boolean)) {
    const bg = parse(bgSrc);
    if (!bg) continue;
    const n = rasio(atas(fg0, bg), bg);
    if (n < worst) worst = n;
  }
  if (!isFinite(worst)) continue;
  const kunci = [d.tema, d.cls, d.color, d.bg, d.size, d.weight, d.teks].join('|');
  if (uniq.has(kunci)) continue;
  uniq.set(kunci, { ...d, r: Math.round(worst * 100) / 100, butuh });
}

const arr = [...uniq.values()];
console.log('  rasio  butuh  tema  tag.kelas        ukuran   contoh teks');
console.log('  ' + '-'.repeat(74));
for (const d of arr) {
  const tanda = d.r < d.butuh ? '[GAGAL]' : d.r < d.butuh + 0.7 ? '[tipis]' : '[  ok ]';
  if (d.r < d.butuh) fails++; else if (d.r < d.butuh + 0.7) tipis++;
  console.log('  ' + tanda + ' ' + d.r.toFixed(2).padStart(5) + ':1 ' +
    String(d.butuh).padStart(3) + '  ' + d.tema.padEnd(5) + ' ' +
    (d.tag + '.' + d.cls).slice(0, 16).padEnd(17) +
    (d.size + 'px/' + d.weight).padStart(9) + '  "' + d.teks + '"');
}
console.log('\n  ' + arr.length + ' pasangan unik. ' +
  (arr.length - fails - tipis) + ' aman, ' + tipis + ' lulus tipis, ' + fails + ' gagal.');
console.log(fails === 0
  ? '  HASIL: semua pasangan memenuhi WCAG AA.'
  : '  HASIL: ' + fails + ' PASANGAN GAGAL ambang AA.');
process.exit(fails === 0 ? 0 : 1);
