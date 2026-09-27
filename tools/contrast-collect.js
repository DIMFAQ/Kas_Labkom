/* Borongan pengumpulan data kontras untuk kedua halaman sekaligus.
   Jalankan script ini lewat browser.evaluate, lalu salin hasilnya ke file
   JSON, lalu:  node tools/contrast-check.js --dari hasil.json

   PENTING: transisi dimatikan dulu. Tanpa itu getComputedStyle bisa dibaca
   di tengah animasi warna sehingga angka kontras yang keluar salah.     */
window.__kontras = async function () {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await sleep(900);

  const st = document.createElement('style');
  st.textContent = '*{transition:none!important;animation:none!important}';
  document.head.appendChild(st);

  const rgb = (s) => {
    const m = String(s).match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?/);
    return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
  };
  /* Berhenti di leluhur opaque pertama. Kalau terus naik, latar yang tidak
     terlihat ikut terukur dan hasilnya jadi bohong. */
  const latar = (el) => {
    let n = el;
    while (n && n !== document.documentElement) {
      const cs = getComputedStyle(n);
      const stops = Array.from(cs.backgroundImage.matchAll(/rgba?\([^)]+\)/g), (m) => m[0]);
      if (stops.length) {
        const cols = stops.map(rgb).filter(Boolean);
        if (cols.length && cols.every((c) => c.a >= 1)) return { bg: cols[0], bg2: cols[cols.length - 1] };
      }
      const c = rgb(cs.backgroundColor);
      if (c && c.a >= 1) return { bg: c, bg2: null };
      n = n.parentElement;
    }
    return { bg: rgb(getComputedStyle(document.body).backgroundColor), bg2: null };
  };
  const str = (c) => 'rgba(' + c.r + ', ' + c.g + ', ' + c.b + ', ' + c.a + ')';

  const PICK = ['p', 'span', 'b', 'label', 'a', 'h1', 'h2', 'h3', 'small', 'li', 'div',
    'button', 'code', 'td', 'th', 'option', 'figcaption', 'u', 'strong', 'legend'];
  const out = [];

  for (const tema of ['day', 'night']) {
    document.documentElement.setAttribute('data-theme', tema);
    await sleep(250);
    for (const e of document.querySelectorAll('*')) {
      if (PICK.indexOf(e.tagName.toLowerCase()) < 0) continue;
      const teks = Array.from(e.childNodes)
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent.trim()).join(' ').trim();
      if (!teks || teks.length < 2) continue;
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) continue;
      const r = e.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const l = latar(e);
      out.push({
        tema,
        tag: e.tagName.toLowerCase(),
        cls: String(e.className).slice(0, 20),
        color: cs.color,
        bg: str(l.bg),
        bg2: l.bg2 ? str(l.bg2) : null,
        size: parseFloat(cs.fontSize),
        weight: +cs.fontWeight,
        teks: teks.slice(0, 28),
      });
    }
  }
  st.remove();
  return out;
};
'jalankan: await window.__kontras()'
