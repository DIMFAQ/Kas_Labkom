/* Downloads the live spreadsheet as CSV fixtures so the offline harness can
   exercise the Apps Script code against the real sheet layout. */
const fs = require('fs');
const path = require('path');

const ID = '1kyhnzakbV7c4z0EWMUtxRNwq_nW_HGGwTo-SE_UPryc';
const SHEETS = ['Pembayaran Kas', 'Rekap Bulanan', 'Transaksi Pemasukan', 'Transaksi Pengeluaran', 'Dashboard', 'Riwayat QRIS'];
const OUT = path.join(__dirname, 'fixtures');

/** Minimal RFC-4180 CSV parser (handles quotes, escaped quotes, CRLF). */
function parseCsv(s) {
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; }
        else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const name of SHEETS) {
    const url = `https://docs.google.com/spreadsheets/d/${ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(name)}`;
    const r = await fetch(url);
    if (!r.ok) { console.log('GAGAL  ' + name + '  HTTP ' + r.status); continue; }
    const rows = parseCsv(await r.text());
    const file = path.join(OUT, name.replace(/[^\w]+/g, '_') + '.json');
    fs.writeFileSync(file, JSON.stringify(rows, null, 0), 'utf8');
    console.log('OK     ' + name.padEnd(22) + rows.length + ' baris x ' +
      Math.max(...rows.map((x) => x.length)) + ' kolom -> ' + path.basename(file));
  }
})();
