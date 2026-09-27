const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pub = path.join(root, 'public');

if (!fs.existsSync(pub)) {
  fs.mkdirSync(pub, { recursive: true });
}

// 1. Copy logo
const logoSrc = path.join(root, 'gas-kas-qris', 'logo.png');
if (fs.existsSync(logoSrc)) {
  fs.copyFileSync(logoSrc, path.join(pub, 'logo.png'));
}

// 2. Build index.html from Page.html
const pagePath = path.join(root, 'gas-kas-qris', 'Page.html');
const qrPath = path.join(root, 'gas-kas-qris', 'qr-lib.html');
let pageHtml = fs.readFileSync(pagePath, 'utf8');
const qrHtml = fs.readFileSync(qrPath, 'utf8');

// Replace GAS template include with actual QR library content
pageHtml = pageHtml.replace(/<\?!\s*include\('qr-lib'\);\s*\?>/g, qrHtml);
fs.writeFileSync(path.join(pub, 'index.html'), pageHtml, 'utf8');

// 3. Build admin.html from Admin.html
const adminPath = path.join(root, 'gas-kas-qris', 'Admin.html');
const adminHtml = fs.readFileSync(adminPath, 'utf8');
fs.writeFileSync(path.join(pub, 'admin.html'), adminHtml, 'utf8');

console.log('Build Vercel selesai: public/index.html & public/admin.html berhasil dibuat.');
