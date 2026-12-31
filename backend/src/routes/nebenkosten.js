const express = require('express');
const { requireCsrf, requireSameOrigin } = require('../middleware/csrf');
const { fail } = require('../fibu/core');
const { extractReceipt, receiptMetadata } = require('../fibu/pdf');

const properties = new Map([
  ['reichsweg', '01. Reichsweg 5/07. Nebenkostenabrechnung/2026_Nebenkostenabrechnung/Belege'],
  ['stolberg', '01. Prattelsackstraße - Schwarzer Weg 2,4/05. Nebenkostenabrechnung/2026_Nebenkostenabrechnung/Belege'],
]);
const fileTypes = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

function extension(name) {
  return name.split('.').at(-1).toLowerCase();
}

function filename(value) {
  if (typeof value !== 'string' || value.length > 200 || /[\\/:*?"<>|\x00-\x1f]/.test(value) ||
      !value.includes('.') || !Object.hasOwn(fileTypes, extension(value))) {
    fail('Bitte einen PDF-, PNG- oder JPEG-Beleg auswählen.', 400);
  }
  return value;
}

function readPeriod(text) {
  const pattern = /(?:abrechnungszeitraum|leistungszeitraum|lieferzeitraum|verbrauchszeitraum)\s*:?\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\s*(?:bis|[-–—])\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/gi;
  const iso = (day, month, year) => {
    const value = year + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0');
    const date = new Date(value);
    return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value ? value : '';
  };
  const periods = new Map();
  for (const [, day, month, year, endDay, endMonth, endYear] of text.matchAll(pattern)) {
    const from = iso(day, month, year);
    const to = iso(endDay, endMonth, endYear);
    if (from && to && from <= to) periods.set(from + to, { from, to });
  }
  return periods.size === 1 ? periods.values().next().value : null;
}

module.exports = function registerNebenkosten(router, { drive, company, canWrite, allowedOrigins }) {
  const base = '/nebenkosten/:property';
  const context = req => {
    const folder = properties.get(req.params.property);
    if (!folder) fail('Objekt nicht gefunden.', 404);
    const config = company(req.user);
    if (!drive) fail('OneDrive für AC Immo Invest ist nicht eingerichtet.', 503);
    return { folder, config, owner: req.user.id };
  };
  router.get(base, async (req, res) => {
    const { folder, owner } = context(req);
    const files = await drive.list(owner, 'immo', folder);
    res.json({ files: files.filter(file => file.file && Object.hasOwn(fileTypes, extension(file.name)))
      .map(({ name, size, eTag }) => ({ name, size, revision: eTag || null })) });
  });
  router.get(base + '/document', async (req, res) => {
    const { folder, owner } = context(req);
    const name = filename(req.query.name);
    const { bytes } = await drive.download(owner, 'immo', folder + '/' + name);
    res.attachment(name).send(bytes);
  });
  router.post(base + '/upload', requireSameOrigin(allowedOrigins, 'application/octet-stream', 'Datei erwartet.'),
    requireCsrf, express.raw({ type: 'application/octet-stream', limit: '15mb' }), async (req, res) => {
      const { folder, owner } = context(req);
      const name = filename(req.query.name), ext = extension(name);
      const bytes = req.body;
      const signature = { pdf: '255044462d', png: '89504e470d0a1a0a', jpg: 'ffd8ff', jpeg: 'ffd8ff' }[ext];
      if (!Buffer.isBuffer(bytes) || !bytes.subarray(0, 8).toString('hex').startsWith(signature)) {
        fail('Dateiinhalt passt nicht zum Dateityp.', 400);
      }
      if (!canWrite(owner)) fail('Bitte OneDrive für AC Immo Invest mit Schreibzugriff verbinden.', 409);
      await drive.putReceiptFile(owner, 'immo', folder + '/' + name, bytes, folder);
      res.status(201).json({ name });
    });
  router.post(base + '/inspect', requireSameOrigin(allowedOrigins, 'application/json', 'Nur JSON erlaubt.'),
    requireCsrf, async (req, res) => {
      const { folder, owner, config } = context(req);
      const name = filename(req.body.name);
      const { bytes } = await drive.download(owner, 'immo', folder + '/' + name);
      const result = await extractReceipt(bytes, extension(name) === 'pdf', { ocr: true });
      const metadata = receiptMetadata(result, config);
      res.json({ period: readPeriod(result.text), total: metadata.amounts.length === 1 ? metadata.amounts[0] : null,
        hasText: Boolean(result.text.trim()), ocr: Boolean(result.ocr) });
    });
};
