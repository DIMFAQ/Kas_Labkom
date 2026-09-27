/* Local dev server: runs the real gas-kas-qris/Code.gs inside the mocked
   Apps Script runtime (see apps-script-mock.js) and serves the real Page.html /
   Admin.html, so the whole flow can be clicked through in a browser before
   anything is pasted into Apps Script.

   Usage:  node tools/dev-server.js [port]
   Then open http://localhost:8123  (admin: /admin)                      */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { loadCodeGs } = require('./apps-script-mock');

const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'gas-kas-qris');
const FIXTURES = path.join(__dirname, 'fixtures');
const PORT = Number(process.argv[2]) || 8123;

/* Only these may be reached over HTTP. Prevents anything destructive or
   unrelated from being invoked by a stray request. */
const ALLOW = new Set([
  'apiAwal', 'apiDaftar', 'apiKonfirmasi', 'apiSimpanBukti', 'apiRiwayat',
  'apiAdminMasuk', 'apiAdminTunggu', 'apiVerifikasi', 'apiBatal', 'apiHapusKode',
  'apiAdminGetPengaturan', 'apiAdminSimpanPengaturan',
]);

const G = loadCodeGs(FIXTURES);

/* ---- shim yang menggantikan google.script.run di halaman ---- */
const SHIM = `<script>
(function () {
  function makeRunner() {
    var ok = null, err = null;
    var api = new Proxy({}, {
      get: function (t, prop) {
        if (prop === 'withSuccessHandler') return function (f) { ok = f; return api; };
        if (prop === 'withFailureHandler') return function (f) { err = f; return api; };
        if (typeof prop !== 'string') return undefined;
        return function () {
          var args = Array.prototype.slice.call(arguments);
          fetch('/api', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fn: prop, args: args })
          })
            .then(function (r) { return r.json(); })
            .then(function (d) {
              if (d && d.__error) { if (err) err(new Error(d.__error)); }
              else if (ok) ok(d);
            })
            .catch(function (e) { if (err) err(e); else console.error(e); });
        };
      }
    });
    return api;
  }
  window.google = { script: { run: makeRunner(), host: { close: function () {} } } };
  window.__DEV__ = true;
})();
</script>`;

function page(file) {
  let html = fs.readFileSync(path.join(APP, file), 'utf8');
  // resolve Apps Script's <?!= include('x'); ?> templating
  html = html.replace(/<\?!?=?\s*include\('([^']+)'\)\s*;?\s*\?>/g, (_, name) => {
    const p = path.join(APP, name + '.html');
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '<!-- include ' + name + ' tidak ditemukan -->';
  });
  return html.replace(/<\?=\s*[^?]*\?>/g, '');
}

const send = (res, code, type, body) => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname === '/api' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 12e6) req.destroy(); });
    req.on('end', () => {
      let fn, args;
      try { ({ fn, args } = JSON.parse(body || '{}')); }
      catch (e) { return send(res, 400, 'application/json', JSON.stringify({ __error: 'JSON rusak' })); }
      if (!ALLOW.has(fn)) {
        return send(res, 403, 'application/json', JSON.stringify({ __error: 'fungsi tidak diizinkan: ' + fn }));
      }
      if (process.env.KAS_DEV_VERBOSE !== '0') console.log('  -> ' + fn + '(' + JSON.stringify(args).slice(0, 120) + ')');
      try {
        const out = G[fn](...(Array.isArray(args) ? args : []));
        send(res, 200, 'application/json', JSON.stringify(out === undefined ? null : out));
      } catch (e) {
        console.log('  !! ' + fn + ' melempar: ' + e.message);
        send(res, 200, 'application/json', JSON.stringify({ __error: e.message }));
      }
    });
    return;
  }

  if (url.pathname === '/save-qr' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 12e6) req.destroy(); });
    req.on('end', () => {
      const out = path.join(require('os').tmpdir(), 'kas-qr-canvas.png');
      fs.writeFileSync(out, Buffer.from(body.replace(/^data:image\/png;base64,/, ''), 'base64'));
      console.log('  -> /save-qr  ditulis: ' + out);
      send(res, 200, 'application/json', JSON.stringify({ ok: true, path: out }));
    });
    return;
  }

  /* Simpan teks apa pun ke folder fixtures. Dipakai untuk memindahkan hasil
     pengukuran dari browser (misalnya daftar pasangan warna) ke file supaya
     bisa dihitung ulang oleh skrip node. Body-nya JSON {nama, teks}. */
  if (url.pathname === '/simpan' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 12e6) req.destroy(); });
    req.on('end', () => {
      let nama = 'browser.json', teks = body;
      try {
        const j = JSON.parse(body);
        if (j && typeof j.nama === 'string' && /^[a-z0-9._-]+$/i.test(j.nama)) nama = j.nama;
        if (j && j.teks !== undefined) teks = String(j.teks);
      } catch (e) { /* body bukan JSON, simpan mentah */ }
      const out = path.join(FIXTURES, nama);
      fs.writeFileSync(out, teks);
      console.log('  -> /simpan  ditulis: ' + out + ' (' + Buffer.byteLength(teks) + ' byte)');
      send(res, 200, 'application/json', JSON.stringify({ ok: true, path: out, byte: Buffer.byteLength(teks) }));
    });
    return;
  }

  if (url.pathname === '/logo.png' || url.pathname.endsWith('/logo.png')) {
    const p = path.join(APP, 'logo.png');
    if (fs.existsSync(p)) {
      return send(res, 200, 'image/png', fs.readFileSync(p));
    }
    const pRoot = path.join(ROOT, 'LOGO NO BG.png');
    if (fs.existsSync(pRoot)) {
      return send(res, 200, 'image/png', fs.readFileSync(pRoot));
    }
  }

  const pageParam = url.searchParams.get('page');
  if (pageParam === 'admin') {
    return send(res, 200, 'text/html; charset=utf-8', SHIM + page('Admin.html'));
  }
  if (pageParam === 'page') {
    return send(res, 200, 'text/html; charset=utf-8', SHIM + page('Page.html'));
  }
  if (url.pathname === '/admin') {
    return send(res, 200, 'text/html; charset=utf-8', SHIM + page('Admin.html'));
  }
  if (url.pathname === '/' || url.pathname === '/index.html') {
    return send(res, 200, 'text/html; charset=utf-8', SHIM + page('Page.html'));
  }
  if (url.pathname === '/sempit') {
    /* Memuat halaman sungguhan di iframe selebar HP, supaya layout sempit
       bisa diukur tanpa device emulation. */
    const q = url.searchParams;
    const file = q.get('halaman') === 'admin' ? 'Admin.html' : 'Page.html';
    const lebar = [320, 375, 414].map((w) =>
      '<figure><figcaption>' + w + 'px</figcaption>' +
      '<iframe src="/' + (q.get('halaman') === 'admin' ? 'admin' : '') + '" width="' + w +
      '" height="900" data-w="' + w + '"></iframe></figure>').join('');
    return send(res, 200, 'text/html; charset=utf-8',
      '<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>Uji layar sempit</title><style>' +
      'body{margin:0;background:#39414A;color:#EDF2F7;font:13px system-ui;display:flex;gap:18px;padding:12px;align-items:flex-start}' +
      'figure{margin:0}figcaption{padding:4px 2px;font-weight:600}' +
      'iframe{border:1px solid #6B7683;background:#fff;border-radius:6px;display:block}</style></head><body>' +
      lebar + '</body></html>');
  }

  if (url.pathname === '/health') {
    const r = G.ringkasan_();
    return send(res, 200, 'application/json', JSON.stringify({
      ok: true,
      anggota: r.jumlahAnggota,
      kasMasuk: r.kasMasuk,
      kasPerBulan: r.kasPerBulan,
      bulan: r.bulan,
    }, null, 2));
  }
  send(res, 404, 'text/plain', '404');
});

server.listen(PORT, () => {
  const r = G.ringkasan_();
  console.log('');
  console.log('  KAS LabKom QRIS - server dev lokal');
  console.log('  ---------------------------------');
  console.log('  halaman anggota : http://localhost:' + PORT + '/');
  console.log('  halaman admin   : http://localhost:' + PORT + '/admin   (PIN: 1234)');
  console.log('  health          : http://localhost:' + PORT + '/health');
  console.log('');
  console.log('  data: ' + r.jumlahAnggota + ' anggota, kas masuk ' +
    'Rp' + r.kasMasuk.toLocaleString('id-ID') + ', ' + r.kasPerBulan.toLocaleString('id-ID') + '/bulan');
  console.log('  Ctrl+C untuk menghentikan. Semua perubahan hanya di memori.');
  console.log('');
});
