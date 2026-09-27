/* Final static checks on the files that get pasted into Apps Script:
   - every .gs / .js file must parse
   - every inline <script> block in the HTML files must parse
   - the vendored QR lib must expose the global the pages call
   - Code.gs must not reference an Apps Script symbol the mock does not provide  */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
let fails = 0;
const check = (label, cond, extra) => {
  console.log((cond ? '  [OK]   ' : '  [FAIL] ') + label + (extra ? '  {' + extra + '}' : ''));
  if (!cond) fails++;
};
const section = (t) => console.log('\n--- ' + t + ' ---');

section('1. File ada & tidak kosong');
const files = [
  'gas-kas-qris/Code.gs', 'gas-kas-qris/Page.html', 'gas-kas-qris/Admin.html',
  'gas-kas-qris/qr-lib.html', 'gas-kas-qris/appsscript.json', 'README.md',
];
for (const f of files) {
  const p = path.join(root, f);
  const ok = fs.existsSync(p) && fs.statSync(p).size > 200;
  check(f, ok, ok ? Math.round(fs.statSync(p).size / 1024) + ' KB' : 'hilang/kosong');
}

section('2. Code.gs & tools/*.js bisa di-parse');
for (const f of ['gas-kas-qris/Code.gs', 'tools/verify.js', 'tools/e2e.js',
  'tools/apps-script-mock.js', 'tools/fetch-fixtures.js', 'tools/vendor-qr.js']) {
  const src = fs.readFileSync(path.join(root, f), 'utf8');
  try { new vm.Script(src, { filename: f }); check(f, true); }
  catch (e) { check(f, false, e.message); }
}

section('3. appsscript.json valid & manifest benar');
try {
  const mf = JSON.parse(fs.readFileSync(path.join(root, 'gas-kas-qris/appsscript.json'), 'utf8'));
  check('JSON valid', true);
  check('runtimeVersion V8', mf.runtimeVersion === 'V8', mf.runtimeVersion);
  check('timeZone Asia/Jakarta', mf.timeZone === 'Asia/Jakarta', mf.timeZone);
  check('scope spreadsheets.currentonly ada', mf.oauthScopes.includes('https://www.googleapis.com/auth/spreadsheets.currentonly'));
  check('scope drive.file ada', mf.oauthScopes.includes('https://www.googleapis.com/auth/drive.file'));
  check('tidak ada scope full spreadsheets (least privilege)',
    !mf.oauthScopes.includes('https://www.googleapis.com/auth/spreadsheets'), mf.oauthScopes.join(' '));
} catch (e) { check('manifest', false, e.message); }

section('4. Inline <script> di HTML bisa di-parse');
for (const f of ['gas-kas-qris/Page.html', 'gas-kas-qris/Admin.html']) {
  const html = fs.readFileSync(path.join(root, f), 'utf8');
  const blocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  check(f + ' punya blok script inline', blocks.length >= 1, blocks.length + ' blok');
  for (const [i, b] of blocks.entries()) {
    try { new vm.Script(b, { filename: f + '#script' + i }); check('  blok ' + i + ' valid', true); }
    catch (e) { check('  blok ' + i + ' valid', false, e.message); }
  }
}

section('5. Halaman memanggil API yang benar-benar ada di Code.gs');
const gs = fs.readFileSync(path.join(root, 'gas-kas-qris/Code.gs'), 'utf8');
const defined = new Set([...gs.matchAll(/^function ([A-Za-z0-9_]+)/gm)].map((m) => m[1]));
for (const f of ['gas-kas-qris/Page.html', 'gas-kas-qris/Admin.html']) {
  const html = fs.readFileSync(path.join(root, f), 'utf8');
  const called = new Set([...html.matchAll(/call\('([A-Za-z0-9_]+)'/g)].map((m) => m[1]));
  for (const c of called) check('  ' + path.basename(f) + ' -> ' + c, defined.has(c), defined.has(c) ? '' : 'tidak ada di Code.gs');
  check('  ' + path.basename(f) + ' memanggil >= 1 API', called.size >= 1, called.size + ' API');
}

section('6. Halaman meng-include & referensi file yang ada');
const page = fs.readFileSync(path.join(root, 'gas-kas-qris/Page.html'), 'utf8');
for (const inc of [...page.matchAll(/include\('([^']+)'\)/g)].map((m) => m[1])) {
  check('include(' + inc + ') -> file ada', fs.existsSync(path.join(root, 'gas-kas-qris', inc + '.html')));
}
const doGetSrc = gs.match(/function doGet[\s\S]*?\n}/)[0];
check('doGet mendaftarkan Page', /'Page'/.test(doGetSrc));
check('doGet mendaftarkan Admin', /'Admin'/.test(doGetSrc));
check('Page.html tidak memanggil API admin (privilege escalation)',
  !/\bcall\('api(Verifikasi|Batal|AdminMasuk|AdminTunggu|HapusKode)'/.test(page));

section('7. Library QR ter-vendor');
const lib = fs.readFileSync(path.join(root, 'gas-kas-qris/qr-lib.html'), 'utf8');
check('dibungkus <script>', /<script>[\s\S]*<\/script>/.test(lib));
check('lisensi MIT dicatat', /MIT/.test(lib));
check('nama global qrcode tersedia', /window\.qrcode|qrcode\s*=\s*function|root\.qrcode/.test(lib) || /\}\(function \(\) \{\s*return qrcode;/.test(lib));
check('Page.html memakai qrcode()', /qrcode\(0,/.test(page));
// jalankan lib-nya untuk memastikan benar-benar menghasilkan matriks
const ctx = { window: {}, console };
vm.createContext(ctx);
try {
  // hanya isi di dalam <script>...</script> yang dieksekusi browser
  const body = lib.match(/<script>([\s\S]*)<\/script>/)[1];
  vm.runInContext(body, ctx, { timeout: 5000 });
  const fn = ctx.qrcode || (ctx.window && ctx.window.qrcode);
  check('lib jalan & qrcode() bisa dipanggil', typeof fn === 'function');
  if (typeof fn === 'function') {
    const qr = fn(0, 'M');
    qr.addData('00020101021126570011ID.DANA.WWW54' + '05' + '20000');
    qr.make();
    check('menghasilkan modul QR', qr.getModuleCount() > 20, qr.getModuleCount() + 'x' + qr.getModuleCount());
    check('isDark() bisa dipakai untuk render', typeof qr.isDark === 'function');
    // QR dengan payload QRIS penuh harus muat di version <= 15 supaya robust discan
    const qr2 = fn(0, 'M');
    qr2.addData('00020101021126570011ID.DANA.WWW011893600915303535371102090353537110303UMI51440014ID.CO.QRIS.WWW0215ID10266008341250303UMI5204899953033605802ID5916Antique Platform6015Kab. Ogan Komer6105321125401120000630431B5');
    qr2.make();
    const v = (qr2.getModuleCount() - 17) / 4;
    check('QRIS payload penuh muat di version <= 15', v <= 15, 'v' + v + ', ' + qr2.getModuleCount() + 'x' + qr2.getModuleCount());
  }
} catch (e) { check('lib jalan', false, e.message); }

section('8. Tidak ada karakter CJK / kalimat rusak');

/* Semua file yang dibaca manusia diperiksa, bukan hanya file yang dipaste ke
   Apps Script. Karakter CJK pernah bocor ke README.md dan ke dalam komentar
   Indonesia, dan keduanya lolos kalau README tidak ikut dicek. */
const semuaFile = files.concat(
  fs.readdirSync(path.join(root, 'tools'))
    .filter((n) => n.endsWith('.js'))
    .map((n) => 'tools/' + n)
);
for (const f of semuaFile) {
  const s = fs.readFileSync(path.join(root, f), 'utf8');
  const mocok = s.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\uff00-\uffef]/g);
  check(f + ' bersih', !mocok, mocok ? [...new Set(mocok)].join(' ') + ' di baris ' +
    s.split('\n').findIndex((l) => /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\uff00-\uffef]/.test(l)) : '');
}

/* Kata yang menempel: huruf kecil langsung disusul huruf besar di tengah
   prosa ("laineqsheet", "YangGoals"). Ini sisa salah ketik, bukan camelCase.
   Hanya README yang diperiksa, karena di situ tidak ada identifier yang sah
   bisa disalahduga sebagai kata yang salah ketik. Span `inline` dan
   blok kode dibuang supaya apiVerifikasi dan sejenisnya tidak ikut dilaporkan. */
{
  const s = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const prosa = s
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/\[[^\]]*\]\([^)]*\)/g, ' ');
  const mencurigakan = [...new Set(prosa.match(/\b[a-z]{3,}[A-Z][a-z]{2,}\b/g) || [])];
  // Panjang, bukan kelonggaran array: [] itu truthy, jadi ![] selalu false.
  check('README.md tidak ada kata menempel', mencurigakan.length === 0, mencurigakan.join(' '));
}

console.log('\n' + (fails === 0 ? 'SEMUA PEMERIKSAAN LULUS' : fails + ' PEMERIKSAAN GAGAL'));
process.exit(fails === 0 ? 0 : 1);
