const express = require('express');
const crypto = require('node:crypto');
const { requireAuthApi } = require('../middleware/auth');
const { requireCsrf, requireSameOriginJson, requireSameOrigin } = require('../middleware/csrf');
const { parseContract, contractPdf } = require('../freelancer-contracts');
const { compile, contractTemplates, contractTypes, docxType, maxTemplateSize } = require('../contract-templates');
const contractHistory = require('../contract-history');

const DAY = 86400000;
const fields = {
  firstName: 100, lastName: 100, email: 254, phone: 50, company: 180,
  street: 180, postcode: 20, city: 100, country: 100,
  accountHolder: 180, iban: 42, taxNumber: 40,
};
const optional = new Set(['phone', 'company', 'taxNumber']);
const digest = token => crypto.createHash('sha256').update(token).digest('hex');

function validIban(iban) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban) || (iban.startsWith('DE') && !/^DE\d{20}$/.test(iban))) return false;
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, c => String(c.charCodeAt(0) - 55));
  return BigInt(digits) % 97n === 1n;
}

function parseDetails(body) {
  const result = {};
  for (const [field, max] of Object.entries(fields)) {
    const raw = body?.[field] ?? '';
    if (typeof raw !== 'string' || raw.length > max || /[\x00-\x1f\x7f]/.test(raw)) return null;
    result[field] = raw.trim();
    if (!result[field] && !optional.has(field)) return null;
  }
  result.email = result.email.toLowerCase();
  result.iban = result.iban.replace(/\s/g, '').toUpperCase();
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailPattern.test(result.email) && validIban(result.iban) ? result : null;
}

module.exports = function freelancers({ db, allowedOrigins, secret, publicUrl }) {
  const router = express.Router();
  const sameOrigin = requireSameOriginJson(allowedOrigins);
  const templates = contractTemplates(db);
  const contracts = contractHistory(db, secret);
  const key = Buffer.from(crypto.hkdfSync('sha256', secret, '', 'freelancer-record-v1', 32));
  db.exec(`
    CREATE TABLE IF NOT EXISTS freelancer_invites (
      digest TEXT PRIMARY KEY, expires INTEGER NOT NULL, used INTEGER
    );
    CREATE TABLE IF NOT EXISTS freelancer_records (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL,
      received INTEGER NOT NULL, reviewed INTEGER, payload TEXT NOT NULL
    );
  `);
  const findInvite = db.prepare('SELECT expires, used FROM freelancer_invites WHERE digest = ?');
  const consumeInvite = db.prepare('UPDATE freelancer_invites SET used = ? WHERE digest = ? AND used IS NULL AND expires > ?');
  const addRecord = db.prepare('INSERT INTO freelancer_records (id, name, email, received, payload) VALUES (?, ?, ?, ?, ?)');
  const findRecord = db.prepare('SELECT * FROM freelancer_records WHERE id = ?');
  function decryptRecord(row) {
    const data = Buffer.from(row.payload, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
    decipher.setAAD(Buffer.from(row.id)).setAuthTag(data.subarray(12, 28));
    const details = JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8'));
    delete details.invoiceEmail;
    return details;
  }
  const submit = db.transaction((token, details, now) => {
    if (!consumeInvite.run(now, digest(token), now).changes) return false;
    const id = crypto.randomUUID();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(id));
    const data = Buffer.concat([cipher.update(JSON.stringify(details)), cipher.final()]);
    const payload = Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
    addRecord.run(id, details.firstName + ' ' + details.lastName, details.email, now, payload);
    return true;
  });
  const tokenOk = token => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);
  const invalidInvite = (res, code = 404) => res.status(code).json({ error: 'Dieser Link ist ungültig, abgelaufen oder wurde bereits verwendet.' });
  router.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' });
    next();
  });
  router.post('/public/check', sameOrigin, (req, res) => {
    const invite = tokenOk(req.body?.token) && findInvite.get(digest(req.body.token));
    if (!invite || invite.used || invite.expires <= Date.now()) return invalidInvite(res);
    res.json({ ok: true });
  });
  router.post('/public/submit', sameOrigin, (req, res) => {
    if (!tokenOk(req.body?.token)) return invalidInvite(res);
    const details = parseDetails(req.body);
    if (!details) return res.status(400).json({ error: 'Bitte prüfe die Pflichtfelder, die Kontakt-E-Mail und die IBAN.' });
    if (!submit(req.body.token, details, Date.now())) return invalidInvite(res, 409);
    res.status(201).json({ ok: true });
  });
  router.use(requireAuthApi);
  router.post('/invites', sameOrigin, requireCsrf, (req, res) => {
    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    const expires = now + 7 * DAY;
    db.prepare('DELETE FROM freelancer_invites WHERE expires <= ? OR used IS NOT NULL').run(now);
    db.prepare('INSERT INTO freelancer_invites (digest, expires) VALUES (?, ?)').run(digest(token), expires);
    const url = new URL(publicUrl || '/fragebogen', `${req.protocol}://${req.get('host')}`);
    url.hash = token;
    res.status(201).json({ link: url.href, expires });
  });
  router.get('/records', (req, res) => {
    res.json(db.prepare('SELECT id, name, email, received, reviewed FROM freelancer_records ORDER BY received DESC').all());
  });
  const countPending = db.prepare('SELECT COUNT(*) AS pending FROM freelancer_records WHERE reviewed IS NULL');
  router.get('/inbox-count', (req, res) => res.json(countPending.get()));
  router.get('/records/:id', (req, res) => {
    const row = findRecord.get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Akte nicht gefunden.' });
    const { payload, ...entry } = row;
    res.json({ ...entry, details: decryptRecord(row) });
  });
  router.post('/records/:id/contracts/:type', sameOrigin, requireCsrf, async (req, res, next) => {
    const { id, type } = req.params;
    const values = parseContract(type, req.body);
    if (!values) return res.status(400).json({ error: 'Bitte prüfe Dokumenttyp, Pflichtfelder, Projektzeitraum und Konditionen.' });
    const row = findRecord.get(id);
    if (!row) return res.status(404).json({ error: 'Akte nicht gefunden.' });
    try {
      const pdf = await contractPdf(type, values, decryptRecord(row));
      const saved = contracts.archive(type, id, values, 'pdf', pdf, req.body?.roleId);
      res.attachment(saved.filename).type('pdf').send(pdf);
    } catch (error) {
      if (error.status === 422) return res.status(422).json({ error: error.message });
      next(error);
    }
  });
  router.get('/contract-config/:type', (req, res) => {
    if (!contractTypes.includes(req.params.type)) return res.sendStatus(404);
    res.json(contracts.getConfig(req.params.type));
  });
  router.put('/contract-config/:type', sameOrigin, requireCsrf, (req, res) => {
    const { type } = req.params;
    const config = req.body;
    const validRoles = Array.isArray(config?.roles) && config.roles.length <= 30 &&
      config.roles.every(role => role && typeof role.id === 'string' && /^[\w-]{1,64}$/.test(role.id) &&
        typeof role.name === 'string' && role.name.trim().length > 0 && role.name.length <= 100 &&
        contractHistory.validValues(role.values)) &&
      new Set(config.roles.map(role => role.id)).size === config.roles.length;
    if (!contractTypes.includes(type) || !Number.isSafeInteger(config?.version) || config.version < 0 ||
        !contractHistory.validValues(config.defaults) || !validRoles) {
      return res.status(400).json({ error: 'Die Einstellungen oder Rollenvorlagen sind ungültig.' });
    }
    const saved = contracts.saveConfig(type, config);
    if (!saved) return res.status(409).json({ error: 'Die Konfiguration wurde geändert. Bitte neu laden.' });
    res.json(saved);
  });
  router.get('/contract-history', (req, res) => {
    const { type } = req.query, offset = Number(req.query.offset ?? 0);
    if (!contractTypes.includes(type) || !Number.isSafeInteger(offset) || offset < 0) return res.status(400).json({ error: 'Ungültige Historienabfrage.' });
    const documents = contracts.list(type, offset);
    res.json({ documents: documents.slice(0, 50), next: documents.length > 50 ? offset + 50 : null });
  });
  router.get('/contract-history/:id', (req, res) => {
    const row = contracts.get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Dokument nicht gefunden.' });
    res.json({ recordId: row.record_id, format: row.filename.endsWith('.docx') ? 'docx' : 'pdf', ...contracts.values(row) });
  });
  router.get('/contract-history/:id/download', (req, res) => {
    const row = contracts.get(req.params.id);
    if (!row) return res.sendStatus(404);
    res.attachment(row.filename).type(row.filename.endsWith('.docx') ? docxType : 'pdf').send(contracts.document(row));
  });
  router.get('/templates/:type', (req, res) => {
    if (!contractTypes.includes(req.params.type)) return res.sendStatus(404);
    res.json({ template: templates.metadata(templates.find.get(req.params.type)) || null });
  });
  router.get('/templates/:type/download', (req, res) => {
    const row = templates.find.get(req.params.type);
    if (!row) return res.sendStatus(404);
    res.attachment(row.name).type(docxType).send(row.content);
  });
  router.put('/templates/:type',
    requireSameOrigin(allowedOrigins, docxType, 'Bitte eine DOCX-Datei senden.'), requireCsrf,
    express.raw({ type: docxType, limit: maxTemplateSize, inflate: false }), (req, res) => {
      const { type } = req.params;
      const name = req.query.name;
      const version = Number(req.query.version);
      if (!contractTypes.includes(type) || typeof name !== 'string' || name.length > 150 ||
          /[\\/\x00-\x1f\x7f]/.test(name) || !/\.docx$/i.test(name) ||
          !Number.isSafeInteger(version) || version < 0 || !Buffer.isBuffer(req.body)) {
        return res.status(400).json({ error: 'Dateiname, Dateityp oder Vorlagenversion ist ungültig.' });
      }
      let variables;
      try { ({ variables } = compile(req.body)); }
      catch { return res.status(422).json({ error: 'Die DOCX-Vorlage konnte nicht gelesen werden. Verwende einfache Platzhalter wie {{Firma}} und eine Datei ohne Makros, eingebettete Objekte oder externe Inhalte.' }); }
      const result = templates.replace(type, version, name, req.body, variables);
      if (!result) return res.status(409).json({ error: 'Die Vorlage wurde zwischenzeitlich geändert. Bitte neu laden.' });
      res.json({ template: result });
    });
  router.post('/records/:id/templates/:type', sameOrigin, requireCsrf, (req, res) => {
    const row = findRecord.get(req.params.id);
    const template = templates.find.get(req.params.type);
    if (!row || !template) return res.status(404).json({ error: 'Akte oder Vorlage wurde nicht gefunden.' });
    if (template.version !== req.body?.version) return res.status(409).json({ error: 'Die Vorlage wurde geändert. Bitte neu laden.' });
    const { doc, variables } = compile(template.content);
    const input = req.body?.values;
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).length !== variables.length ||
        variables.some(key => !Object.hasOwn(input, key) || typeof input[key] !== 'string' || input[key].length > 5000 ||
          /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(input[key]))) {
      return res.status(400).json({ error: 'Die Eingaben passen nicht zur aktuellen Vorlage.' });
    }
    doc.render(input);
    const bytes = doc.toBuffer();
    const saved = contracts.archive(req.params.type, row.id, input, 'docx', bytes, req.body?.roleId);
    res.attachment(saved.filename).type(docxType).send(bytes);
  });
  router.post('/records/:id/review', sameOrigin, requireCsrf, (req, res) => {
    const result = db.prepare('UPDATE freelancer_records SET reviewed = COALESCE(reviewed, ?) WHERE id = ?').run(Date.now(), req.params.id);
    if (!result.changes) return res.status(404).json({ error: 'Akte nicht gefunden.' });
    res.json({ ok: true });
  });
  return router;
};
