/* Wrap the vendored MIT library into an Apps Script HTML include.
   Runs once locally; the output is committed as gas-kas-qris/qr-lib.html. */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'qrcode-generator', 'package.json'), 'utf8'));
const lib = fs.readFileSync(path.join(root, 'node_modules', 'qrcode-generator', 'dist', 'qrcode.js'), 'utf8');

const header = `<!--
  qrcode-generator v${pkg.version} (MIT License)
  (c) Kazuhiko Arase - https://github.com/kazuhikoarase/qrcode-generator
  Di-vendor secara lokal supaya halaman tetap bisa membuat QR tanpa koneksi internet.
  Jangan diedit langsung; regenerate dengan: node tools/vendor-qr.js
-->
<script>
`;

const out = header + lib + '\n</script>\n';
const dest = path.join(root, 'gas-kas-qris', 'qr-lib.html');
fs.writeFileSync(dest, out, 'utf8');
console.log('Ditulis: gas-kas-qris/qr-lib.html  (' + out.length + ' karakter, ' + lib.length + ' baris library)');
console.log('Lisensi: ' + pkg.license + ', author ' + pkg.author);
