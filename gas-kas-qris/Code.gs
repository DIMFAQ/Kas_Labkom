/**
 * KAS LABORATORIUM TEKNIK KOMPUTER — Sistem Pembayaran QRIS
 * ---------------------------------------------------------------
 * Web app Google Apps Script (bound to spreadsheet).
 *
 * Alur:
 *   1. Anggota buka halaman, pilih namanya, centang bulan yang dibayar.
 *   2. Sistem membuat QRIS dengan nominal terkunci (tag 54 + CRC16 dihitung ulang).
 *   3. Anggota scan QR, bayar lewat aplikasi apa pun (DANA/GoPay/OVO/ShopeePay/m-banking).
 *   4. Anggota tekan "Sudah Bayar" + unggah bukti (opsional) -> status MENUNGGU.
 *   5. Bendahara buka halaman admin, cocokkan dengan mutasi DANA, lalu "Verifikasi".
 *   6. Sel bulan anggota di sheet "Pembayaran Kas" terisi -> Dashboard & Rekap
 *      ikut ter-update karena semuanya berbasis rumus.
 *
 * CATATAN PENTING: pembayaran anggota TIDAK ditulis ke sheet "Transaksi Pemasukan".
 * Dashboard menjumlahkan kolom bulan "Pembayaran Kas" sebagai "KAS ANGGOTA" dan
 * menjumlahkan "Transaksi Pemasukan" secara terpisah sebagai "PEMASUKAN LAINNYA".
 * Menulis ke Transaksi Pemasukan akan membuat kas anggota terhitung dua kali.
 */

/* ==================================================================
 * KONFIGURASI
 * ================================================================== */

const KAS = {
  SPREADSHEET_ID: '1kyhnzakbV7c4z0EWMUtxRNwq_nW_HGGwTo-SE_UPryc',
  SPREADSHEET_URL: 'https://docs.google.com/spreadsheets/d/1kyhnzakbV7c4z0EWMUtxRNwq_nW_HGGwTo-SE_UPryc/edit?usp=sharing',

  SHEET_PASCA_BAYAR: 'Pembayaran Kas',
  SHEET_REKAP: 'Rekap Bulanan',
  SHEET_RIWAYAT: 'Riwayat QRIS',

  ANGGOTA_FOLDER: 'Bukti Transfer QRIS LabKom',

  // Alur status satu pembayaran:
  //   DIBUAT   -> QR sudah dibuat, anggota belum menekan "sudah bayar"
  //   MENUNGGU -> anggota sudah bayar, menunggu dicocokkan bendahara
  //   LUNAS    -> sudah diverifikasi, sel bulan sudah terisi di "Pembayaran Kas"
  //   BATAL    -> dibatalkan bendahara
  STATUS_DIBUAT: 'DIBUAT',
  STATUS_MENUNGGU: 'MENUNGGU',
  STATUS_LUNAS: 'LUNAS',
  STATUS_BATAL: 'BATAL',

  // QRIS statis hasil decode qriss.jpeg. Nominal tidak ada di dalamnya (kode statis).
  // Tag 54 disisipkan saat runtime lalu CRC16 dihitung ulang.
  QRIS_BASE:
    '00020101021126570011ID.DANA.WWW011893600915303535371102090353537110303UMI' +
    '51440014ID.CO.QRIS.WWW0215ID10266008341250303UMI5204899953033605802ID5916' +
    'Antique Platform6015Kab. Ogan Komer61053211263046ED6',
};

/* ==================================================================
 * QRIS CORE START (region di bawah ini diuji otomatis oleh tools/verify.js)
 * ================================================================== */

function qrisPad2_(n) {
  n = String(n);
  return n.length < 2 ? '0' + n : n;
}

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF). Dipakai QRIS tag 63. */
function qrisCrc16_(str) {
  var crc = 0xffff;
  for (var i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (var b = 0; b < 8; b++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  var hex = crc.toString(16).toUpperCase();
  while (hex.length < 4) hex = '0' + hex;
  return hex;
}

/**
 * Parse payload QRIS menjadi daftar field TLV.
 * Return null bila payload tidak valid (rusak / bukan TLV).
 */
function qrisParse_(s) {
  var out = [];
  var i = 0;
  while (i + 4 <= s.length) {
    var tag = s.substr(i, 2);
    var lenStr = s.substr(i + 2, 2);
    if (!/^\d{2}$/.test(lenStr)) return null;
    var len = parseInt(lenStr, 10);
    if (i + 4 + len > s.length) return null;
    out.push({ tag: tag, value: s.substr(i + 4, len) });
    i += 4 + len;
  }
  return i === s.length ? out : null;
}

/** Ambil nilai satu tag dari payload QRIS. */
function qrisGetTag_(payload, tag) {
  var fields = qrisParse_(payload);
  if (!fields) return null;
  for (var i = 0; i < fields.length; i++) {
    if (fields[i].tag === tag) return fields[i].value;
  }
  return null;
}

/**
 * Deteksi gaya perhitungan CRC yang dipakai payload QRIS acuan.
 *
 * EMVCoID: sebagian PJP menghitung CRC atas seluruh pesan termasuk tag+panjang
 * field CRC ("6304"), sebagian lagi hanya sampai sebelum "6304". Payload DANA
 * yang dipakai di sini memakai gaya PERTAMA. Gaya dideteksi otomatis dari
 * payload acuan supaya tetap benar bila QRIS diganti ke PJP lain.
 *
 * @return {boolean} true bila CRC dihitung atas body + '6304'
 */
function qrisCrcIncludesLengthTag_(basePayload) {
  var base = String(basePayload || '');
  var m = base.match(/63(\d{2})([0-9A-Fa-f]+)$/);
  if (!m) return true;
  var len = parseInt(m[1], 10);
  var tagStart = base.length - (4 + len);
  if (tagStart < 0) return true;
  var prefix = base.substring(0, tagStart);
  var embedded = m[2].toUpperCase();
  if (qrisCrc16_(prefix + '6304') === embedded) return true;   // gaya: body + "6304"
  if (qrisCrc16_(prefix) === embedded) return false;          // gaya: body saja
  return true;                                                 // tidak terdeteksi -> gaya umum
}

/**
 * Bangun payload QRIS dengan nominal terkunci.
 * - field 63 (CRC) lama dibuang, field 54 lama dibuang
 * - field 54 baru disisipkan tepat sebelum 63
 * - CRC16 dihitung ulang mengikuti gaya payload acuan
 *
 * amount: null/undefined/0 -> QRIS tanpa nominal (kode statis asli)
 */
function qrisBuild_(basePayload, amount) {
  var base = String(basePayload || '');
  var crcIncludesTag = qrisCrcIncludesLengthTag_(base);

  var body = '';
  var fields = qrisParse_(base);
  if (fields) {
    for (var i = 0; i < fields.length; i++) {
      if (fields[i].tag === '63') continue;
      if (fields[i].tag === '54') continue;
      body += fields[i].tag + qrisPad2_(fields[i].value.length) + fields[i].value;
    }
  } else {
    // cadangan: buang field CRC di ekor (63 + panjang + nilai)
    var mm = base.match(/63(\d{2})[0-9A-Fa-f]+$/);
    body = mm ? base.substring(0, mm.index) : base;
  }

  var nominal = Number(amount);
  if (amount !== null && amount !== undefined && amount !== '' && isFinite(nominal) && nominal > 0) {
    var amt = String(Math.round(nominal));
    body += '54' + qrisPad2_(amt.length) + amt;
  }

  return body + '6304' + qrisCrc16_(crcIncludesTag ? body + '6304' : body);
}

/* ==================================================================
 * QRIS CORE END
 * ================================================================== */

/* ==================================================================
 * UTILITAS
 * ================================================================== */

function getSpreadsheetId_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  return id || KAS.SPREADSHEET_ID;
}

function getSpreadsheetUrl_() {
  var url = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_URL');
  return url || KAS.SPREADSHEET_URL;
}

function ss_() {
  var customId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (customId && typeof SpreadsheetApp.openById === 'function') {
    try {
      return SpreadsheetApp.openById(customId);
    } catch (e) {
      // fallback jika gagal membuka openById
    }
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) return ss;
  if (KAS.SPREADSHEET_ID && typeof SpreadsheetApp.openById === 'function') {
    try {
      return SpreadsheetApp.openById(KAS.SPREADSHEET_ID);
    } catch (e2) {}
  }
  return ss;
}

function sh_(name) {
  return ss_().getSheetByName(name);
}

function rp_(n) {
  return 'Rp' + Number(n || 0).toLocaleString('id-ID');
}

function bersihNominal_(val) {
  if (typeof val === 'number') return isFinite(val) ? val : 0;
  if (!val) return 0;
  var s = String(val).replace(/[^\d]/g, '');
  return Number(s) || 0;
}

function now_() {
  return Utilities.formatDate(new Date(), 'Asia/Jakarta', 'dd/MM/yyyy HH:mm:ss');
}

/** administered: true bila PIN benar. PIN disimpan di ScriptProperties. */
function pinAman_(candidate) {
  var pin = PropertiesService.getScriptProperties().getProperty('ADMIN_PIN');
  if (!pin) pin = '1234';
  return String(candidate || '') === String(pin);
}

function actor_() {
  return Session.getActiveUser().getEmail() || 'anonim';
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/* ==================================================================
 * MEMBACA LAYOUT SPREADSHEET (deteksi otomatis, tidak hardcode baris)
 * ================================================================== */

function layout_() {
  var sh = sh_(KAS.SHEET_PASCA_BAYAR);
  if (!sh) throw new Error('Sheet "' + KAS.SHEET_PASCA_BAYAR + '" tidak ditemukan.');

  // cari baris berlabel "Nama Anggota"
  var lastRow = sh.getLastRow();
  var lastCol = Math.max(sh.getLastColumn(), 16);
  var found = null;
  for (var r = 1; r <= lastRow && !found; r++) {
    var vals = sh.getRange(r, 1, 1, lastCol).getValues()[0];
    for (var c = 0; c < vals.length; c++) {
      if (String(vals[c]).trim().toLowerCase() === 'nama anggota') {
        found = { headerRow: r, nameCol: c + 1 };
        break;
      }
    }
  }
  if (!found) throw new Error('Baris "Nama Anggota" tidak ditemukan di sheet ' + KAS.SHEET_PASCA_BAYAR);

  var headerRow = found.headerRow;
  var nameCol = found.nameCol;

  // kolom "Status" di baris header yang sama
  var statusCol = 0;
  for (var c2 = 1; c2 <= lastCol; c2++) {
    var v = sh.getRange(headerRow, c2).getValue();
    if (String(v).trim().toLowerCase() === 'status') { statusCol = c2; break; }
  }
  if (!statusCol) throw new Error('Kolom "Status" tidak ditemukan di baris ' + headerRow);

  // Total = 3 kolom sebelum Status (Total, Target, Sisa)
  var totalCol = statusCol - 3;
  var targetCol = totalCol + 1;
  var sisaCol = totalCol + 2;
  var monthCols = [];
  for (var m = nameCol + 1; m < totalCol; m++) monthCols.push(m);

  // baris TOTAL
  var totalRow = 0;
  for (var r2 = headerRow + 1; r2 <= lastRow; r2++) {
    if (String(sh.getRange(r2, nameCol).getValue()).trim().toUpperCase() === 'TOTAL') { totalRow = r2; break; }
  }
  if (!totalRow) throw new Error('Baris "TOTAL" tidak ditemukan.');

  var firstDataRow = headerRow + 1;
  var lastDataRow = totalRow - 1;

  // nominal per bulan: cari di baris pengaturan di atas header
  var kasPerBulan = 0;
  if (headerRow > 1) {
    var rRow = sh.getRange(headerRow - 1, 1, 1, Math.min(lastCol, 16)).getValues()[0];
    for (var rc = 0; rc < rRow.length; rc++) {
      var nVal = bersihNominal_(rRow[rc]);
      if (nVal >= 5000 && nVal <= 100000) {
        kasPerBulan = nVal;
        break;
      }
    }
  }
  if (!kasPerBulan) kasPerBulan = 20000;

  // target per anggota. Baris pengaturan tidak punya label per kolom, jadi
  // lebih aman: pakai nilai non-nol pertama di kolom Target, kalau kosong
  // turunkan dari kas per bulan x jumlah bulan.
  var target = 0;
  if (lastDataRow >= firstDataRow) {
    var colVals = sh.getRange(firstDataRow, targetCol, lastDataRow - firstDataRow + 1, 1).getValues();
    for (var t = 0; t < colVals.length; t++) {
      var v = bersihNominal_(colVals[t][0]);
      if (v > 0) { target = v; break; }
    }
  }
  if (!target && kasPerBulan) target = kasPerBulan * monthCols.length;

  return {
    sheet: sh,
    headerRow: headerRow,
    nameCol: nameCol,
    totalCol: totalCol,
    targetCol: targetCol,
    sisaCol: sisaCol,
    statusCol: statusCol,
    monthCols: monthCols,
    totalRow: totalRow,
    firstDataRow: firstDataRow,
    lastDataRow: lastDataRow,
    kasPerBulan: kasPerBulan,
    targetPerAnggota: target,
  };
}

/** Nama bulan dari sheet Rekap Bulanan; fallback ke daftar bawaan. */
function bulan_() {
  var fallback = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  var sh = sh_(KAS.SHEET_REKAP);
  if (!sh) return fallback;
  var lastRow = sh.getLastRow();
  var bulanCol = 0;
  var headerRow = 0;
  for (var r = 1; r <= lastRow; r++) {
    for (var c = 1; c <= 6; c++) {
      if (String(sh.getRange(r, c).getValue()).trim().toLowerCase() === 'bulan') { bulanCol = c; headerRow = r; break; }
    }
    if (bulanCol) break;
  }
  if (!bulanCol) return fallback;
  var out = [];
  for (var r2 = headerRow + 1; r2 <= lastRow; r2++) {
    var v = String(sh.getRange(r2, bulanCol).getValue()).trim();
    if (!v) break;
    if (v.toUpperCase() === 'TOTAL') break;
    out.push(v);
  }
  return out.length ? out : fallback;
}

/**
 * Daftar anggota + status pembayaran per bulan.
 *
 * @param {boolean} onlyBelumBayar true = hanya anggota yang belum lunas
 */
function anggota_(onlyBelumBayar) {
  var L = layout_();
  var bln = bulan_();
  var n = L.lastDataRow - L.firstDataRow + 1;
  if (n <= 0) return [];
  var vals = L.sheet.getRange(L.firstDataRow, 1, n, L.sisaCol).getValues();
  var out = [];
  for (var i = 0; i < n; i++) {
    var row = vals[i];
    var name = String(row[L.nameCol - 1]).trim();
    if (!name) continue;
    var bulanBayar = [];
    var tot = 0;
    for (var k = 0; k < L.monthCols.length; k++) {
      var v = bersihNominal_(row[L.monthCols[k] - 1]);
      tot += v;
      if (v >= L.kasPerBulan && L.kasPerBulan > 0) {
        bulanBayar.push({ index: k, nama: bln[k] || ('Bulan ' + (k + 1)) });
      }
    }
    // sisa dihitung sendiri dari sel bulan, bukan dari kolom Sisa, supaya
    // tetap benar walau rumus di sheet belum selesai dihitung.
    var sisaKolom = bersihNominal_(row[L.sisaCol - 1]);
    var sisa = L.targetPerAnggota > 0 ? L.targetPerAnggota - tot : sisaKolom;
    if (sisa < 0) sisa = 0;
    if (onlyBelumBayar && sisa <= 0) continue;
    out.push({
      no: i + 1,
      row: L.firstDataRow + i,
      nama: name,
      kode: i + 1,
      total: tot,
      target: bersihNominal_(row[L.targetCol - 1]) || L.targetPerAnggota,
      sisa: sisa || 0,
      status: String(row[L.statusCol - 1]).trim(),
      bulanBayar: bulanBayar,
      belum: bulanBayar.map(function (b) { return b.index; }),
    });
  }
  return out;
}

function ringkasan_() {
  var L = layout_();
  var list = anggota_(false);
  var lunas = 0;
  var belum = 0;
  var kasMasuk = 0;
  for (var i = 0; i < list.length; i++) {
    if (list[i].sisa > 0) belum++; else lunas++;
    kasMasuk += list[i].total;
  }
  return {
    jumlahAnggota: list.length,
    lunas: lunas,
    belum: belum,
    kasMasuk: kasMasuk,
    kasPerBulan: L.kasPerBulan,
    targetPerAnggota: L.targetPerAnggota,
    bulan: bulan_().slice(0, L.monthCols.length),
    totalBulan: L.monthCols.length,
  };
}

/* ==================================================================
 * SHEET RIWAYAT (log pembayaran)
 * ================================================================== */

const RIWAYAT_HEADERS = [
  'Kode', 'Waktu Daftar', 'Waktu Konfirmasi', 'Nama', 'Bulan Dibayar',
  'Jumlah Bulan', 'Nominal', 'Status', 'Waktu Verifikasi', 'Dicatat Oleh',
  'Catatan', 'Bukti URL',
];

function sheetRiwayat_() {
  var sh = sh_(KAS.SHEET_RIWAYAT);
  if (sh) return sh;
  sh = ss_().insertSheet(KAS.SHEET_RIWAYAT);
  sh.getRange(1, 1, 1, RIWAYAT_HEADERS.length).setValues([RIWAYAT_HEADERS]);
  sh.getRange(1, 1, 1, RIWAYAT_HEADERS.length).setFontWeight('bold').setBackground('#1f3b57').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  sh.setColumnWidth(1, 130);
  sh.setColumnWidth(2, 150);
  sh.setColumnWidth(3, 150);
  sh.setColumnWidth(4, 220);
  sh.setColumnWidth(5, 240);
  sh.setColumnWidth(9, 150);
  sh.setColumnWidth(10, 200);
  sh.setColumnWidth(11, 200);
  sh.setColumnWidth(12, 220);
  return sh;
}

function buatKode_(row) {
  var d = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyMMdd');
  var rand = Math.floor(Math.random() * 9000 + 1000);
  return 'KAS-' + d + '-' + Utilities.formatString('%02d', row) + rand;
}

/* ==================================================================
 * API — dipanggil dari halaman anggota
 * ================================================================== */

/** Halaman awal: data untuk merender UI. */
function apiAwal() {
  try {
    return {
      ok: true,
      ringkasan: ringkasan_(),
      anggota: anggota_(false),
    };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

/**
 * Anggota membuat permintaan bayar -> QR dengan nominal terkunci.
 * Status awal DIBUAT (belum dianggap menunggu bendahara).
 *
 * bulan: array index bulan (0-based) yang dipilih
 * uniq: true -> nominal diberi kode unik per anggota (bantu rekonsiliasi mutasi)
 */
function apiDaftar(pilihan) {
  pilihan = pilihan || {};
  var nama = String(pilihan.nama || '').trim();
  var bulanIdx = Array.isArray(pilihan.bulan) ? pilihan.bulan : [];
  var uniq = pilihan.uniq === true;

  if (!nama) return { ok: false, error: 'Nama belum dipilih.' };
  if (!bulanIdx.length) return { ok: false, error: 'Pilih minimal satu bulan.' };

  try {
    return withLock_(function () {
      var L = layout_();
      var list = anggota_(false);
      var orang = null;
      for (var i = 0; i < list.length; i++) if (list[i].nama === nama) { orang = list[i]; break; }
      if (!orang) return { ok: false, error: 'Nama tidak ditemukan di daftar anggota.' };

      // hanya bulan yang belum lunas
      var valid = bulanIdx.filter(function (idx) {
        return typeof idx === 'number' && idx >= 0 && idx < L.monthCols.length && orang.belum.indexOf(idx) === -1;
      });
      if (!valid.length) {
        return { ok: false, error: 'Tidak ada bulan yang bisa dibayar (sudah lunas atau tidak valid).' };
      }
      valid.sort(function (a, b) { return a - b; });

      var bln = bulan_();
      var namaBulan = valid.map(function (i2) { return bln[i2] || ('Bulan ' + (i2 + 1)); });
      var gabung = namaBulan.join(', ');

      // jangan buat permintaan ganda untuk bulan yang sama
      var sh = sheetRiwayat_();
      var lastRow = Math.max(sh.getLastRow(), 1);
      var ada = sh.getRange(2, 1, Math.max(lastRow - 1, 1), 8).getValues();
      for (var j = 0; j < ada.length; j++) {
        var st = String(ada[j][7]).trim();
        if (st !== KAS.STATUS_DIBUAT && st !== KAS.STATUS_MENUNGGU) continue;
        if (String(ada[j][3]).trim() !== nama) continue;
        if (String(ada[j][4]).trim() !== gabung) continue;
        return {
          ok: false,
          error: 'Sudah ada permintaan aktif untuk bulan tersebut (kode ' + String(ada[j][0]) +
            '). Selesaikan atau batalkan dulu di bendahara.',
        };
      }

      var total = L.kasPerBulan * valid.length;
      if (uniq) total += orang.kode;

      var kode = buatKode_(orang.kode);
      sh.getRange(lastRow + 1, 1, 1, RIWAYAT_HEADERS.length).setValues([[
        kode, now_(), '', nama, gabung, valid.length, total,
        KAS.STATUS_DIBUAT, '', '', '', '',
      ]]);

      return {
        ok: true,
        kode: kode,
        nama: nama,
        bulan: namaBulan,
        jumlahBulan: valid.length,
        kasPerBulan: L.kasPerBulan,
        kodeAnggota: orang.kode,
        total: total,
        uniq: uniq,
        qrText: qrisBuild_(KAS.QRIS_BASE, total),
      };
    });
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

/**
 * Anggota menekan "Saya sudah bayar" -> status jadi MENUNGGU.
 * Dipisah dari apiDaftar supaya baris tidak tercatat ganda.
 */
function apiKonfirmasi(kode) {
  try {
    return withLock_(function () {
      var sh = sheetRiwayat_();
      var last = sh.getLastRow();
      for (var i = 2; i <= last; i++) {
        if (String(sh.getRange(i, 1).getValue()) !== String(kode)) continue;
        var st = String(sh.getRange(i, 8).getValue()).trim();
        if (st === KAS.STATUS_LUNAS) return { ok: true, status: st, info: 'Sudah terverifikasi.' };
        if (st === KAS.STATUS_MENUNGGU) return { ok: true, status: st, info: 'Sudah terkirim ke bendahara.' };
        sh.getRange(i, 3).setValue(now_());
        sh.getRange(i, 8).setValue(KAS.STATUS_MENUNGGU);
        return { ok: true, status: KAS.STATUS_MENUNGGU, info: 'Terkirim ke bendahara.' };
      }
      return { ok: false, error: 'Kode "' + kode + '" tidak ditemukan.' };
    });
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

/** Simpan bukti transfer (base64) ke Drive lalu tautkan ke kode pembayaran. */
function apiSimpanBukti(kode, namaFile, base64) {
  try {
    if (!base64) return { ok: false, error: 'File kosong.' };
    var folder = DriveApp.getFolderById(getFolderId_());
    var blob = Utilities.newBlob(Utilities.base64Decode(base64), 'image/jpeg', String(namaFile || 'bukti.jpg'));
    var file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    var url = 'https://drive.google.com/file/d/' + file.getId() + '/view';

    var sh = sheetRiwayat_();
    var last = sh.getLastRow();
    for (var i = 2; i <= last; i++) {
      if (String(sh.getRange(i, 1).getValue()) === String(kode)) {
        sh.getRange(i, 12).setValue(url);
        break;
      }
    }
    return { ok: true, url: url };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

function getFolderId_() {
  var id = PropertiesService.getScriptProperties().getProperty('FOLDER_ID');
  if (id) {
    try {
      return DriveApp.getFolderById(id).getId();
    } catch (e) {
      // folder terhapus -> buat ulang
    }
  }
  var folder = DriveApp.createFolder(KAS.ANGGOTA_FOLDER);
  PropertiesService.getScriptProperties().setProperty('FOLDER_ID', folder.getId());
  return folder.getId();
}

/** Semua baris riwayat, terbaru dulu. */
function apiRiwayat() {
  try {
    var sh = sheetRiwayat_();
    var last = sh.getLastRow();
    if (last < 2) return { ok: true, rows: [] };
    var rows = sh.getRange(2, 1, last - 1, RIWAYAT_HEADERS.length).getValues();
    var out = [];
    for (var i = rows.length - 1; i >= 0; i--) {
      var r = rows[i];
      if (!String(r[0]).trim()) continue;
      out.push({
        row: i + 2,
        kode: String(r[0]),
        waktuDaftar: String(r[1]),
        waktuKonfirmasi: String(r[2]),
        nama: String(r[3]),
        bulan: String(r[4]),
        jumlahBulan: Number(r[5]) || 0,
        nominal: Number(r[6]) || 0,
        status: String(r[7]),
        waktuVerifikasi: String(r[8]),
        dicatatOleh: String(r[9]),
        catatan: String(r[10]),
        bukti: String(r[11]),
      });
    }
    return { ok: true, rows: out };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

/** Menghapus satu baris riwayat. Memerlukan PIN admin. */
function apiHapusKode(kode, pin) {
  if (!pinAman_(pin)) return { ok: false, error: 'PIN salah.' };
  try {
    var sh = sheetRiwayat_();
    var last = sh.getLastRow();
    var found = 0;
    for (var r = 2; r <= last; r++) {
      if (String(sh.getRange(r, 1).getValue()) === String(kode)) { found = r; break; }
    }
    if (found) sh.deleteRow(found);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

/* ==================================================================
 * API — dipanggil dari halaman admin (butuh PIN)
 * ================================================================== */

function apiAdminMasuk(pin) {
  if (!pinAman_(pin)) return { ok: false, error: 'PIN salah.' };
  return {
    ok: true,
    ringkasan: ringkasan_(),
    anggota: anggota_(false),
    spreadsheetId: getSpreadsheetId_(),
    spreadsheetUrl: getSpreadsheetUrl_(),
  };
}

/** Ambil pengaturan spreadsheet & akun admin. */
function apiAdminGetPengaturan(pin) {
  if (!pinAman_(pin)) return { ok: false, error: 'PIN salah.' };
  return {
    ok: true,
    spreadsheetId: getSpreadsheetId_(),
    spreadsheetUrl: getSpreadsheetUrl_(),
  };
}

/** Simpan pembaruan link spreadsheet atau PIN bendahara. */
function apiAdminSimpanPengaturan(data, pin) {
  if (!pinAman_(pin)) return { ok: false, error: 'PIN lama salah.' };
  data = data || {};
  var props = PropertiesService.getScriptProperties();

  if (data.spreadsheetUrl) {
    var raw = String(data.spreadsheetUrl).trim();
    var match = raw.match(/\/d\/([a-zA-Z0-9-_]+)/);
    var id = match ? match[1] : (raw.length > 20 && !raw.includes('/') ? raw : '');
    if (!id) return { ok: false, error: 'Link Google Spreadsheet tidak valid.' };

    if (typeof SpreadsheetApp.openById === 'function') {
      try {
        var testSs = SpreadsheetApp.openById(id);
        if (testSs && !testSs.getSheetByName(KAS.SHEET_PASCA_BAYAR)) {
          return { ok: false, error: 'Spreadsheet baru tidak memiliki sheet "' + KAS.SHEET_PASCA_BAYAR + '".' };
        }
      } catch (err) {
        return { ok: false, error: 'Gagal menghubungkan ke spreadsheet: ' + (err.message || err) };
      }
    }
    props.setProperty('SPREADSHEET_ID', id);
    props.setProperty('SPREADSHEET_URL', raw.startsWith('http') ? raw : ('https://docs.google.com/spreadsheets/d/' + id + '/edit'));
  }

  if (data.pinBaru) {
    var p = String(data.pinBaru).trim();
    if (p.length < 4) return { ok: false, error: 'PIN baru minimal 4 digit.' };
    props.setProperty('ADMIN_PIN', p);
  }

  return {
    ok: true,
    message: 'Pengaturan berhasil disimpan.',
    spreadsheetId: getSpreadsheetId_(),
    spreadsheetUrl: getSpreadsheetUrl_(),
    ringkasan: ringkasan_(),
  };
}

/** Daftar permintaan yang menunggu verifikasi. */
function apiAdminTunggu() {
  try {
    var res = apiRiwayat();
    if (!res.ok) return res;
    var rows = res.rows.filter(function (r) { return r.status === KAS.STATUS_MENUNGGU; });
    return { ok: true, rows: rows };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

/**
 * Verifikasi -> tulis sel bulan di "Pembayaran Kas".
 * Idempoten: kalau sudah LUNAS tidak menulis apa-apa.
 */
function apiVerifikasi(kode, catatan, pin) {
  if (!pinAman_(pin)) return { ok: false, error: 'PIN salah.' };
  try {
    return withLock_(function () {
      var L = layout_();
      var sh = sheetRiwayat_();
      var last = sh.getLastRow();
      var r = 0;
      for (var i = 2; i <= last; i++) {
        if (String(sh.getRange(i, 1).getValue()) === String(kode)) { r = i; break; }
      }
      if (!r) return { ok: false, error: 'Kode "' + kode + '" tidak ditemukan.' };

      var status = String(sh.getRange(r, 8).getValue()).trim();
      if (status === KAS.STATUS_LUNAS) return { ok: false, error: 'Sudah diverifikasi sebelumnya.' };

      var nama = String(sh.getRange(r, 4).getValue()).trim();
      var bulanTxt = String(sh.getRange(r, 5).getValue()).trim();
      var bln = bulan_();
      var idx = [];
      var parts = bulanTxt.split(',');
      for (var j = 0; j < parts.length; j++) {
        var pos = bln.indexOf(parts[j].trim());
        if (pos >= 0 && pos < L.monthCols.length) idx.push(pos);
      }
      if (!idx.length) return { ok: false, error: 'Bulan tidak dikenali: "' + bulanTxt + '".' };

      // cari baris anggota
      var list = anggota_(false);
      var rowAnggota = 0;
      for (var k = 0; k < list.length; k++) if (list[k].nama === nama) { rowAnggota = list[k].row; break; }
      if (!rowAnggota) return { ok: false, error: 'Anggota "' + nama + '" tidak ditemukan.' };

      var ditulis = [];
      for (var m = 0; m < idx.length; m++) {
        var col = L.monthCols[idx[m]];
        var v = Number(L.sheet.getRange(rowAnggota, col).getValue()) || 0;
        if (v < L.kasPerBulan) {
          L.sheet.getRange(rowAnggota, col).setValue(L.kasPerBulan);
          ditulis.push(bln[idx[m]]);
        }
      }

      sh.getRange(r, 8).setValue(KAS.STATUS_LUNAS);
      sh.getRange(r, 9).setValue(now_());
      sh.getRange(r, 10).setValue(actor_());
      if (catatan) sh.getRange(r, 11).setValue(String(catatan));

      // pastikan rumus di sheet selesai dihitung sebelum dibaca ulang
      try { SpreadsheetApp.flush(); } catch (e2) { /* abaikan, tidak tersedia di semua konteks */ }

      var sisaBaru = 0;
      var segar = anggota_(false);
      for (var t = 0; t < segar.length; t++) if (segar[t].nama === nama) sisaBaru = segar[t].sisa;

      return {
        ok: true,
        nama: nama,
        bulan: ditulis.length ? ditulis : ['(sel sudah terisi, tidak ada perubahan)'],
        sisa: sisaBaru,
        ringkasan: ringkasan_(),
      };
    });
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

function apiBatal(kode, alasan, pin) {
  if (!pinAman_(pin)) return { ok: false, error: 'PIN salah.' };
  try {
    var sh = sheetRiwayat_();
    var last = sh.getLastRow();
    for (var i = 2; i <= last; i++) {
      if (String(sh.getRange(i, 1).getValue()) === String(kode)) {
        sh.getRange(i, 8).setValue(KAS.STATUS_BATAL);
        if (alasan) sh.getRange(i, 11).setValue(String(alasan));
        return { ok: true };
      }
    }
    return { ok: false, error: 'Kode tidak ditemukan.' };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

/* ==================================================================
 * WEB APP ENTRY POINTS
 * ================================================================== */

function doGet(e) {
  var action = e && e.parameter && e.parameter.action;
  if (action === 'apiAwal') return json_(apiAwal());
  if (action === 'apiRiwayat') return json_(apiRiwayat());

  var page = e && e.parameter && e.parameter.page === 'admin' ? 'Admin' : 'Page';
  return HtmlService.createTemplateFromFile(page)
    .evaluate()
    .setTitle(page === 'Admin' ? 'Admin Kas | LabKom Teknik Komputer' : 'Bayar Kas | LabKom Teknik Komputer')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1');
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Endpoint POST untuk REST API Vercel / Gateway eksternal.
 */
function doPost(e) {
  try {
    var body = {};
    if (e && e.postData && e.postData.contents) {
      try {
        body = JSON.parse(e.postData.contents);
      } catch (errJson) {
        body = {};
      }
    }
    var action = body.action || (e && e.parameter && e.parameter.action);
    var a = Array.isArray(body.args) ? body.args : [];

    if (action === 'apiAwal') return json_(apiAwal());
    if (action === 'apiRiwayat') return json_(apiRiwayat());
    if (action === 'apiDaftar') return json_(apiDaftar(body.pilihan || a[0]));
    if (action === 'apiKonfirmasi') return json_(apiKonfirmasi(body.kode || a[0]));
    if (action === 'apiSimpanBukti') return json_(apiSimpanBukti(body.kode || a[0], body.namaFile || a[1], body.base64 || a[2]));
    if (action === 'apiAdminMasuk') return json_(apiAdminMasuk(a[0] !== undefined ? a[0] : body.pin));
    if (action === 'apiAdminGetPengaturan') return json_(apiAdminGetPengaturan(a[0] !== undefined ? a[0] : body.pin));
    if (action === 'apiAdminSimpanPengaturan') return json_(apiAdminSimpanPengaturan(a[0] !== undefined ? a[0] : body.pengaturan, a[1] !== undefined ? a[1] : body.pin));
    if (action === 'apiVerifikasi') return json_(apiVerifikasi(a[0] !== undefined ? a[0] : body.kode, a[1] !== undefined ? a[1] : body.catatan, a[2] !== undefined ? a[2] : body.pin));
    if (action === 'apiBatal') return json_(apiBatal(a[0] !== undefined ? a[0] : body.kode, a[1] !== undefined ? a[1] : body.alasan, a[2] !== undefined ? a[2] : body.pin));
    if (action === 'apiHapusKode') return json_(apiHapusKode(a[0] !== undefined ? a[0] : body.kode, a[1] !== undefined ? a[1] : body.pin));

    var token = PropertiesService.getScriptProperties().getProperty('WEBHOOK_TOKEN') || '';
    if (!token || (e && e.parameter && e.parameter.token !== token)) {
      return json_({ ok: false, error: 'Unauthorized' });
    }
    return json_({ ok: true, received: true });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

/* ==================================================================
 * MENU
 * ================================================================== */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Kas QRIS')
    .addItem('Buka halaman bayar anggota', 'bukaAnggota')
    .addItem('Buka halaman admin', 'bukaAdmin')
    .addSeparator()
    .addItem('Set PIN admin', 'setPin')
    .addItem('Test koneksi & QRIS', 'tesKoneksi')
    .addToUi();
}

function bukaAnggota() {
  HtmlService.createHtmlOutputFromFile('Page').setTitle('Bayar Kas').setWidth(420)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1').showModalDialog();
}

function bukaAdmin() {
  HtmlService.createHtmlOutputFromFile('Admin').setTitle('Admin Kas').setWidth(900)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1').showModalDialog();
}

function setPin() {
  var ui = SpreadsheetApp.getUi();
  var pin = ui.prompt('PIN admin (angka, minimal 4 karakter)', ui.ButtonSet.OK_CANCEL);
  if (pin.getSelectedButton() !== ui.Button.OK) return;
  var v = String(pin.getResponseText() || '').trim();
  if (v.length < 4) { ui.alert('PIN terlalu pendek (minimal 4 karakter).'); return; }
  PropertiesService.getScriptProperties().setProperty('ADMIN_PIN', v);
  ui.alert('PIN admin disimpan.');
}

function tesKoneksi() {
  var ui = SpreadsheetApp.getUi();
  var out = [];
  try {
    var r = ringkasan_();
    out.push('Sheet Pembayaran Kas  : OK');
    out.push('Jumlah anggota         : ' + r.jumlahAnggota);
    out.push('Kas per bulan         : ' + rp_(r.kasPerBulan));
    out.push('Target per anggota    : ' + rp_(r.targetPerAnggota));
    out.push('Jumlah bulan aktif    : ' + r.totalBulan);
    out.push('Bulan                 : ' + r.bulan.join(', '));
    out.push('Lunas / belum         : ' + r.lunas + ' / ' + r.belum);
    out.push('Masuk kas anggota     : ' + rp_(r.kasMasuk));
    out.push('');
    out.push('QRIS test (Rp20.000):');
    out.push(qrisBuild_(KAS.QRIS_BASE, 20000));
    ui.alert('TES KONEKSI\n\n' + out.join('\n'));
  } catch (e) {
    ui.alert('GAGAL: ' + e.message);
  }
}
