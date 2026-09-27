/* Minimal in-memory implementation of the Apps Script services that Code.gs
   touches, so the real script can be executed offline against the real sheet
   layout captured in tools/fixtures/. */

/* ---------------- SpreadsheetApp ---------------- */
class Range {
  constructor(sheet, row, col, numRows, numCols) {
    this.sh = sheet; this.r = row; this.c = col; this.nr = numRows; this.nc = numCols;
  }
  _bounds() {
    return [this.r - 1, this.c - 1, this.nr, this.nc];
  }
  getValues() {
    const [r0, c0, nr, nc] = this._bounds();
    const out = [];
    for (let i = 0; i < nr; i++) {
      const row = [];
      for (let j = 0; j < nc; j++) {
        const src = this.sh.data[r0 + i];
        row.push(src ? (src[c0 + j] !== undefined ? src[c0 + j] : '') : '');
      }
      out.push(row);
    }
    return out;
  }
  getValue() { return this.getValues()[0][0]; }
  setValues(vals) {
    const [r0, c0, nr, nc] = this._bounds();
    if (vals.length !== nr || vals.some((r) => r.length !== nc)) {
      throw new Error('setValues ukuran tidak cocok: dapat ' + vals.length + 'x' +
        (vals[0] || []).length + ', diminta ' + nr + 'x' + nc);
    }
    for (let i = 0; i < nr; i++) {
      for (let j = 0; j < nc; j++) {
        while (this.sh.data.length < r0 + i + 1) this.sh.data.push([]);
        const row = this.sh.data[r0 + i];
        while (row.length < c0 + j + 1) row.push('');
        row[c0 + j] = vals[i][j];
      }
    }
    this.sh._touch(r0 + nr, c0 + nc);
    if (this.sh.onWrite) this.sh.onWrite();
    return this;
  }
  setValue(v) { return this.setValues([[v]]); }
  setFontWeight() { return this; }
  setBackground() { return this; }
  setFontColor() { return this; }
}

class Sheet {
  constructor(name, data) {
    this.name = name;
    this.data = (data || []).map((r) => r.slice());
    this.onWrite = null;
  }
  _touch(rows, cols) {
    while (this.data.length < rows) this.data.push([]);
    for (const r of this.data) while (r.length < cols) r.push('');
  }
  getName() { return this.name; }
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) {
      if (this.data[i].some((v) => v !== '' && v !== null && v !== undefined)) return i + 1;
    }
    return 0;
  }
  getLastColumn() {
    let m = 0;
    for (const r of this.data) for (let i = 0; i < r.length; i++) {
      if (r[i] !== '' && r[i] !== null && r[i] !== undefined) m = Math.max(m, i + 1);
    }
    return m;
  }
  getRange(a, b, c, d) {
    if (c === undefined) return new Range(this, a, b, 1, 1);
    return new Range(this, a, b, c, d);
  }
  setFrozenRows() { return this; }
  setColumnWidth() { return this; }
  deleteRow(rowIdx) { this.data.splice(rowIdx - 1, 1); if (this.onWrite) this.onWrite(); return this; }
}

class Spreadsheet {
  constructor(sheets) { this.sheets = sheets; }
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  insertSheet(n) { const s = new Sheet(n, [[]]); this.sheets.push(s); return s; }
}

/* ---------------- Utilities ---------------- */
const TZ = 'Asia/Jakarta';
const Utilities = {
  formatDate(date, tz, fmt) {
    if (fmt === 'yyMMdd') {
      const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: '2-digit', month: '2-digit', day: '2-digit' });
      const m = p.formatToParts(date);
      const g = (t) => m.find((x) => x.type === t).value;
      return g('year') + g('month') + g('day');
    }
    const p = new Intl.DateTimeFormat('id-ID', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    });
    const parts = p.formatToParts(date);
    const g = (t) => parts.find((x) => x.type === t).value;
    return g('day') + '/' + g('month') + '/' + g('year') + ' ' + g('hour') + ':' + g('minute') + ':' + g('second');
  },
  formatString(f, v) {
    return f.replace(/%0?(\d*)d/g, (_, w) => String(v).padStart(w ? +w : 1, '0'));
  },
  base64Decode(s) { return Buffer.from(s, 'base64').toString('binary'); },
  newBlob(data, type, name) { return { data, type, name, bytes: Buffer.byteLength(data) }; },
};

/* ---------------- services ---------------- */
const propsStore = new Map();
const PropertiesService = {
  getScriptProperties() {
    return {
      getProperty: (k) => (propsStore.has(k) ? propsStore.get(k) : null),
      setProperty: (k, v) => { propsStore.set(k, v); },
      deleteProperty: (k) => { propsStore.delete(k); },
    };
  },
};

let lockCount = 0;
const LockService = {
  getScriptLock() {
    return {
      waitLock() { lockCount++; },
      releaseLock() { lockCount--; },
    };
  },
};

const SpreadsheetApp = {
  getActiveSpreadsheet() { return ACTIVE; },
  openById(id) { return ACTIVE; },
  flush() { /* recalc hooks run on write */ },
  getUi() { throw new Error('getUi() tidak dipakai di jalur API'); },
};
let ACTIVE = null;

const Session = { getActiveUser: () => ({ getEmail: () => 'bendahara@labkom.test' }) };

const ContentService = {
  MimeType: { JSON: 'application/json' },
  createTextOutput: (t) => ({ setMimeType: () => ({ text: t }) }),
};

const HtmlService = {
  createHtmlOutputFromFile: () => {
    const o = {
      setTitle: () => o,
      setWidth: () => o,
      addMetaTag: () => o,
      showModalDialog: () => o,
      getContent: () => '',
    };
    return o;
  },
  createTemplateFromFile: () => ({
    evaluate: () => HtmlService.createHtmlOutputFromFile(),
  }),
};

let driveCounter = 0;
const mkFile = () => ({
  getId: () => 'f' + (++driveCounter),
  setSharing: function () { return this; },
});
const DriveApp = {
  Access: { ANYONE_WITH_LINK: 'anyoneWithLink' },
  Permission: { VIEW: 'view' },
  getFolderById(id) { return { getId: () => id, createFile: () => mkFile() }; },
  createFolder(name) { return { getId: () => 'folder-' + name, createFile: () => mkFile() }; },
};

/* ---------------- loader ---------------- */

/**
 * The CSV export yields FORMATTED values ("Rp20.000"), but in the real
 * spreadsheet those cells hold numbers with a currency number-format, so
 * getValue() returns 20000. Convert so the mock matches real behaviour.
 */
function coerce(v) {
  if (typeof v !== 'string') return v;
  const s = v.trim();
  let m = s.match(/^(-?)Rp([\d.,]+)$/);
  if (m) {
    const n = Number(m[2].replace(/\./g, '').replace(/,/g, '.'));
    if (!Number.isNaN(n)) return m[1] ? -n : n;
    return v;
  }
  m = s.match(/^-?\d+(\.\d+)?%$/);
  if (m) return Number(s.replace('%', '')) / 100;
  return v;
}

function loadCodeGs(fixturesDir) {
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'gas-kas-qris', 'Code.gs'), 'utf8');

  const map = {
    'Pembayaran_Kas': 'Pembayaran Kas',
    'Rekap_Bulanan': 'Rekap Bulanan',
    'Transaksi_Pemasukan': 'Transaksi Pemasukan',
    'Transaksi_Pengeluaran': 'Transaksi Pengeluaran',
    'Dashboard': 'Dashboard',
  };
  const sheets = [];
  for (const [file, name] of Object.entries(map)) {
    const p = path.join(fixturesDir, file + '.json');
    if (!fs.existsSync(p)) continue;
    const rows = JSON.parse(fs.readFileSync(p, 'utf8')).map((r) => r.map(coerce));
    sheets.push(new Sheet(name, rows));
  }
  ACTIVE = new Spreadsheet(sheets);
  propsStore.clear();
  driveCounter = 0;

  /* Reproduce the sheet's own formulas so the downstream chain is exercised:
       M = SUM(C..L)  N = target  O = N - M  P = IF(O<=0,"LUNAS","BELUM LUNAS")
     plus the TOTAL row column sums. In the real sheet these are formulas, so
     they recalculate the moment a month cell is written. */
  const pk = ACTIVE.getSheetByName('Pembayaran Kas');
  if (pk) {
    const num = (r, c) => {
      const v = pk.data[r - 1] ? pk.data[r - 1][c - 1] : '';
      return typeof v === 'number' ? v : Number(v) || 0;
    };
    const put = (r, c, v) => {
      while (pk.data.length < r) pk.data.push([]);
      while (pk.data[r - 1].length < c) pk.data[r - 1].push('');
      pk.data[r - 1][c - 1] = v;
    };
    let first = 0, last = 0, totalRow = 0;
    for (let r = 1; r <= pk.data.length; r++) {
      if (pk.data[r - 1].some((v) => String(v).trim().toLowerCase() === 'nama anggota')) first = r + 1;
      if (String(pk.data[r - 1][1] || '').trim().toUpperCase() === 'TOTAL') totalRow = r;
    }
    last = totalRow - 1;
    const targetUmum = num(first, 14) || num(first - 1, 9) || 0;
    const recalc = () => {
      if (!first || !last) return;
      for (let r = first; r <= last; r++) {
        let sum = 0;
        for (let c = 3; c <= 12; c++) sum += num(r, c);
        const target = num(r, 14) || targetUmum;
        const sisa = target - sum;
        put(r, 13, sum);
        put(r, 14, target);
        put(r, 15, sisa);
        put(r, 16, sisa <= 0 ? 'LUNAS' : 'BELUM LUNAS');
      }
      if (totalRow) {
        for (let c = 3; c <= 15; c++) {
          let sum = 0;
          for (let r = first; r <= last; r++) sum += num(r, c);
          put(totalRow, c, sum);
        }
      }
    };
    pk.onWrite = recalc;
    recalc();
  }

  const sandbox = {
    SpreadsheetApp, Utilities, PropertiesService, LockService, Session, ContentService,
    HtmlService, DriveApp, console, JSON, Math, Date, Number, String, Array, Object,
    RegExp, Error, isNaN, isFinite, parseInt, parseFloat, Boolean, Map, Set,
  };
  const names = Object.keys(sandbox);
  const fn = new Function(...names, src + '\n;return {' + [
    'apiAwal', 'apiDaftar', 'apiKonfirmasi', 'apiSimpanBukti', 'apiRiwayat', 'apiAdminMasuk',
    'apiAdminTunggu', 'apiVerifikasi', 'apiBatal', 'apiHapusKode', 'ringkasan_', 'anggota_',
    'layout_', 'bulan_', 'qrisBuild_', 'qrisGetTag_', 'qrisCrc16_', 'qrisParse_',
    'qrisCrcIncludesLengthTag_', 'doGet', 'doPost', 'sheetRiwayat_',
    'apiAdminGetPengaturan', 'apiAdminSimpanPengaturan',
  ].join(',') + '};');
  return fn(...names.map((n) => sandbox[n]));
}

module.exports = { loadCodeGs, Sheet, Spreadsheet, Range };
