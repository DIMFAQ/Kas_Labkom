const GAS_URL = process.env.GAS_URL || 'https://script.google.com/macros/s/AKfycbwTmDYga-6sMUb9ARdCi18h1qR41fEjVbZsaZ1e-cR_9lxL1Y05AXBDH80xr2OnVMVl/exec';

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch (e) {
        body = {};
      }
    }
    body = body || {};

    const action = req.query.action || body.action || '';
    const payload = { action, ...body };

    const response = await fetch(GAS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow',
    });

    const text = await response.text();
    try {
      const data = JSON.parse(text);
      return res.status(200).json(data);
    } catch (e) {
      return res.status(200).send(text);
    }
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || String(err) });
  }
};
