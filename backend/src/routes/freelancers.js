const express = require('express');
const crypto = require('node:crypto');
const { requireAuthApi } = require('../middleware/auth');
const { requireCsrf, requireSameOriginJson, requireSameOrigin } = require('../middleware/csrf');
const { parseContract, contractPdf } = require('../freelancer-contracts');
const { compile, renderContractDocx, openDocx, contractTemplates, contractTypes, docxType, maxTemplateSize } = require('../contract-templates');
const contractHistory = require('../contract-history');
const previewPdf = require('../contract-preview');
const fs = require('node:fs');
const path = require('node:path');
const defaultNames = { framework: 'Rahmenvertrag', project: 'Projekteinzelvertrag', service: 'Leistungsschein' };
const defaultTemplates = Object.fromEntries(contractTypes.map(type => {
  const content = fs.readFileSync(path.join(__dirname, '../contract-defaults', type + '.docx'));
  return [type, { content, name: defaultNames[type] + '_Template.docx', variables: compile(content).variables, version: 0 }];
}));

function documentFilename(input, extension) {
  if (typeof input !== 'string') return null;
  const name = input.normalize('NFC').trim().replace(/\.(docx|pdf)$/i, '').trim();
  if (!name || name.length > 120 || /[<>:"/\\|?*\p{Cc}\p{Cf}]/u.test(name) || /[. ]$/.test(name) ||
      /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) return null;
  return name + '.' + extension;
}

const pdfType = 'application/pdf';
const documentTypes = [pdfType, docxType];
const DAY = 86400000;
const fields = {
  firstName: 100, lastName: 100, email: 254, phone: 50, company: 180,
  street: 180, postcode: 20, city: 100, country: 100,
  accountHolder: 180, iban: 42, taxNumber: 40,
};
const editableFields = { ...fields, companyEmail: 254, companyContact: 180 };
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

module.exports = function freelancers({ db, allowedOrigins, secret, publicUrl, contractDrive }) {
  const router = express.Router();
  const sameOrigin = requireSameOriginJson(allowedOrigins);
  const templates = contractTemplates(db);
  const contracts = contractHistory(db, secret);
  const key = Buffer.from(crypto.hkdfSync('sha256', secret, '', 'freelancer-record-v1', 32));
  db.exec(`
    CREATE TABLE IF NOT EXISTS freelancer_contract_onedrive (
      id TEXT PRIMARY KEY NOT NULL REFERENCES freelancer_contract_history(id) ON DELETE CASCADE,
      folder TEXT NOT NULL, filename TEXT NOT NULL, revision BLOB NOT NULL, uploaded_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS freelancer_contract_order (
      id TEXT PRIMARY KEY REFERENCES freelancer_contract_history(id) ON DELETE CASCADE,
      position INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS freelancer_contract_uploads (
      id TEXT PRIMARY KEY REFERENCES freelancer_contract_history(id)
    );
    CREATE TABLE IF NOT EXISTS freelancer_project_signatures (
      word_id TEXT PRIMARY KEY NOT NULL REFERENCES freelancer_contract_history(id) ON DELETE CASCADE,
      pdf_id TEXT UNIQUE NOT NULL REFERENCES freelancer_contract_history(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS freelancer_employment (
      record_id TEXT PRIMARY KEY, category TEXT NOT NULL
    );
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
  function encryptRecord(id, details) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(id));
    const data = Buffer.concat([cipher.update(JSON.stringify(details)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }
  function createRecord(details, now, reviewed) {
    const id = crypto.randomUUID();
    addRecord.run(id, details.firstName + ' ' + details.lastName, details.email, now, encryptRecord(id, details));
    if (reviewed) db.prepare('UPDATE freelancer_records SET reviewed=? WHERE id=?').run(now, id);
    return id;
  }
  const submit = db.transaction((token, details, now) => {
    if (!consumeInvite.run(now, digest(token), now).changes) return false;
    return createRecord(details, now, false);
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
  const employment = db.prepare('SELECT category FROM freelancer_employment WHERE record_id=?');
  router.get('/records', (req, res) => {
    res.json(db.prepare(`SELECT r.id, r.name, r.email, r.received, r.reviewed, COALESCE(e.category, 'freelancer') AS category
      FROM freelancer_records r LEFT JOIN freelancer_employment e ON e.record_id=r.id ORDER BY r.received DESC`).all());
  });
  const countPending = db.prepare('SELECT COUNT(*) AS pending FROM freelancer_records WHERE reviewed IS NULL');
  router.get('/inbox-count', (req, res) => res.json(countPending.get()));
  router.get('/records/:id', (req, res) => {
    const row = findRecord.get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Akte nicht gefunden.' });
    const { payload, ...entry } = row;
    res.json({ ...entry, deletion: recordDeletion(row.id), category: employment.get(row.id)?.category || 'freelancer', details: decryptRecord(row) });
  });
  router.put('/records/:id', sameOrigin, requireCsrf, (req, res) => {
    const row = findRecord.get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Akte nicht gefunden.' });
    const details = decryptRecord(row);
    for (const [field, raw] of Object.entries(req.body || {})) {
      if (!Object.hasOwn(editableFields, field) || typeof raw !== 'string' || raw.length > editableFields[field] || /[\x00-\x1f\x7f]/.test(raw)) {
        return res.status(400).json({ error: 'Bitte prüfe die Eingaben.' });
      }
      let value = raw.trim();
      if ((field === 'email' || field === 'companyEmail') && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        return res.status(400).json({ error: field === 'companyEmail' ? 'Bitte gib eine gültige Firmen-E-Mail-Adresse ein.' : 'Bitte gib eine gültige E-Mail-Adresse ein.' });
      }
      if (field === 'iban') {
        value = value.replace(/\s/g, '').toUpperCase();
        if (value && !validIban(value)) return res.status(400).json({ error: 'Bitte gib eine gültige IBAN ein.' });
      }
      details[field] = value;
    }
    if (!details.firstName || !details.lastName) {
      return res.status(400).json({ error: 'Vor- und Nachname sind erforderlich.' });
    }
    db.prepare('UPDATE freelancer_records SET name=?, email=?, payload=? WHERE id=?')
      .run(details.firstName + ' ' + details.lastName, details.email || '', encryptRecord(row.id, details), row.id);
    res.json({ ok: true });
  });
  function recordDocuments(id) {
    return db.prepare(`SELECT h.id, w.status='draft' AND u.id IS NULL AS draft
      FROM freelancer_contract_history h LEFT JOIN freelancer_contract_workflow w ON w.id=h.id
      LEFT JOIN freelancer_contract_uploads u ON u.id=h.id WHERE h.record_id=?`).all(id);
  }
  function recordDeletion(id) {
    const documents = recordDocuments(id);
    return { drafts: documents.filter(doc => doc.draft).length, protected: documents.some(doc => !doc.draft) };
  }
  const deleteEmployment = db.prepare('DELETE FROM freelancer_employment WHERE record_id=?');
  const deleteRecord = db.prepare('DELETE FROM freelancer_records WHERE id=?');
  const removeRecord = db.transaction((id, includeDrafts) => {
    if (!findRecord.get(id)) return 404;
    const documents = recordDocuments(id);
    if (documents.some(doc => !doc.draft)) return 'protected';
    if (documents.length && !includeDrafts) return 'drafts';
    for (const doc of documents) removeDocument(doc.id);
    deleteEmployment.run(id);
    deleteRecord.run(id);
    return 200;
  });
  router.delete('/records/:id', sameOrigin, requireCsrf, (req, res) => {
    const result = removeRecord(req.params.id, req.body?.includeDrafts === true);
    if (result === 404) return res.status(404).json({ error: 'Akte nicht gefunden.' });
    if (result === 'protected' || result === 'drafts') return res.status(409).json({
      error: result === 'protected'
        ? 'Die Akte enthält hochgeladene oder bereits erstellte Vertragsdokumente. Öffne die Vertragsverwaltung, um die Dokumente zu prüfen.'
        : 'Die Akte enthält Entwürfe. Öffne den Dialog erneut und bestätige, dass diese mitgelöscht werden sollen.',
    });
    res.json({ ok: true });
  });
  router.post('/records/:id/contracts/:type', sameOrigin, requireCsrf, async (req, res, next) => {
    const { id, type } = req.params;
    const values = parseContract(type, req.body);
    if (!values) return res.status(400).json({ error: 'Bitte prüfe Dokumenttyp, Pflichtfelder, Projektzeitraum und Konditionen.' });
    const row = findRecord.get(id);
    if (!row) return res.status(404).json({ error: 'Akte nicht gefunden.' });
    try {
      const pdf = await contractPdf(type, values, decryptRecord(row));
      if (!findRecord.get(id)) return res.status(404).json({ error: 'Akte nicht gefunden.' });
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
  const statuses = ['draft', 'complete', 'sent', 'signed'];
  const workflow = db.prepare(`INSERT INTO freelancer_contract_workflow VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET status=excluded.status, done=excluded.done`);
  const selectWorkflow = db.prepare('SELECT status, done FROM freelancer_contract_workflow WHERE id=?');
  const uploaded = db.prepare('SELECT id FROM freelancer_contract_uploads WHERE id=?');
  const recordUpload = db.prepare('INSERT INTO freelancer_contract_uploads VALUES (?)');
  const signatureForWord = db.prepare('SELECT pdf_id FROM freelancer_project_signatures WHERE word_id=?');
  const signatureForPdf = db.prepare('SELECT word_id FROM freelancer_project_signatures WHERE pdf_id=?');
  const addSignature = db.prepare('INSERT INTO freelancer_project_signatures VALUES (?, ?)');
  function availableSignatureWord(id, recordId, type) {
    const row = contracts.get(id);
    return row?.type === type && row.record_id === recordId && row.filename.toLowerCase().endsWith('.docx') &&
      !signatureForWord.get(id);
  }
  router.put('/workspace/documents/:id/signature', sameOrigin, requireCsrf, (req, res) => {
    const wordId = req.params.id;
    const { pdfId } = req.body;
    const link = db.transaction(() => {
      const current = signatureForWord.get(wordId);
      if (pdfId === null) {
        if (!current) return false;
        db.prepare('DELETE FROM freelancer_project_signatures WHERE word_id=?').run(wordId);
        return true;
      }
      if (typeof pdfId !== 'string') return false;
      if (current?.pdf_id === pdfId) return true;
      const pdf = contracts.get(pdfId);
      if (!contractTypes.includes(pdf?.type) || !pdf.filename.toLowerCase().endsWith('.pdf') ||
          !uploaded.get(pdfId) || signatureForPdf.get(pdfId) || !availableSignatureWord(wordId, pdf.record_id, pdf.type)) return false;
      addSignature.run(wordId, pdfId);
      workflow.run(pdfId, 'signed', selectWorkflow.get(pdfId)?.done ?? 0);
      return true;
    });
    if (!link.immediate()) return res.status(409).json({ error: 'Wähle ein freies Word-Dokument und ein hochgeladenes PDF aus derselben Mitarbeiterakte.' });
    res.json({ ok: true });
  });
  const laneIds = db.prepare(`SELECT h.id FROM freelancer_contract_history h
    LEFT JOIN freelancer_contract_order o ON o.id=h.id WHERE h.record_id=? AND h.type=?
    ORDER BY o.position IS NULL, o.position, h.created DESC, h.rowid DESC`);
  const setPosition = db.prepare(`INSERT INTO freelancer_contract_order VALUES (?, ?)
    ON CONFLICT(id) DO UPDATE SET position=excluded.position`);
  const moveDocument = db.transaction((recordId, type, id, anchor, before) => {
    const ids = laneIds.all(recordId, type).map(row => row.id);
    const from = ids.indexOf(id);
    if (from === -1 || !ids.includes(anchor)) return null;
    ids.splice(from, 1);
    ids.splice(ids.indexOf(anchor) + Number(!before), 0, id);
    ids.forEach((value, position) => setPosition.run(value, position));
    return ids;
  });
  const templateOptions = type => {
    if (!contractTypes.includes(type)) return [];
    const custom = templates.find.get(type);
    return [...(custom ? [custom] : []), defaultTemplates[type]];
  };
  router.get('/workspace', (req, res) => {
    const records = db.prepare(`SELECT r.id, r.name, r.email, COALESCE(e.category, 'freelancer') AS category
      FROM freelancer_records r LEFT JOIN freelancer_employment e ON e.record_id=r.id ORDER BY r.name COLLATE NOCASE`).all();
    const documents = db.prepare(`SELECT h.id, h.type, h.record_id AS recordId, h.created, h.filename, h.payload,
      od.folder AS driveFolder, od.filename AS driveFilename, od.uploaded_at AS driveUploadedAt,
      (od.filename=h.filename AND od.revision=substr(h.document,1,12)) AS driveCurrent,
      COALESCE(w.status, 'complete') AS status, COALESCE(w.done, 0) AS done, u.id IS NOT NULL AS uploaded, o.position, s.pdf_id AS signedPdfId, p.word_id AS signedForId
      FROM freelancer_contract_history h LEFT JOIN freelancer_contract_workflow w ON w.id=h.id
      LEFT JOIN freelancer_contract_uploads u ON u.id=h.id
      LEFT JOIN freelancer_contract_order o ON o.id=h.id
      LEFT JOIN freelancer_project_signatures s ON s.word_id=h.id
      LEFT JOIN freelancer_project_signatures p ON p.pdf_id=h.id
      LEFT JOIN freelancer_contract_onedrive od ON od.id=h.id
      ORDER BY h.created DESC, h.rowid DESC`).all().map(row => {
      const { payload, ...entry } = row;
      return { ...entry, ...contracts.details(row) };
    });
    res.json({ records, documents });
  });
  function driveFolder(value) {
    return typeof value === 'string' && value.length < 1500 &&
      (value === '' || value.split('/').every(part => part && part !== '.' && part !== '..' &&
        !/[\\:*?"<>|\p{Cc}]/u.test(part))) ? value : null;
  }
  function driveError(error, res, next) {
    if (error.graphStatus === 404) return res.status(404).json({ error: 'Dieser OneDrive-Ordner wurde nicht gefunden.' });
    if (error.graphStatus === 403) return res.status(403).json({ error: 'Kein Zugriff auf den Zielordner in OneDrive.' });
    if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: error.message });
    if (error.graphStatus) return res.status(502).json({ error: 'OneDrive ist gerade nicht erreichbar oder die Microsoft-Anmeldung muss erneuert werden.' });
    next(error);
  }
  router.get('/workspace/onedrive/folders', async (req, res, next) => {
    const folder = driveFolder(req.query.folder ?? '');
    if (folder === null) return res.status(400).json({ error: 'Ungültiger OneDrive-Ordner.' });
    if (!contractDrive) return res.status(503).json({ error: 'OneDrive für TestConsulting ist nicht eingerichtet.' });
    try {
      res.json({ folders: await contractDrive.folders(req.user, folder) });
    } catch (error) { driveError(error, res, next); }
  });

  const saveDriveReceipt = db.prepare(`
    INSERT INTO freelancer_contract_onedrive VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET folder=excluded.folder, filename=excluded.filename,
      revision=excluded.revision, uploaded_at=excluded.uploaded_at`);
  router.post('/workspace/documents/:id/onedrive', sameOrigin, requireCsrf, async (req, res, next) => {
    const folder = driveFolder(req.body?.folder);
    if (folder === null || req.body?.confirmed !== true) return res.status(400).json({ error: 'Bitte Zielordner und Upload bestätigen.' });
    if (!contractDrive) return res.status(503).json({ error: 'OneDrive für TestConsulting ist nicht eingerichtet.' });
    const row = contracts.get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Dokument nicht gefunden.' });
    const pdf = /\.pdf$/i.test(row.filename);
    if (documentFilename(row.filename, pdf ? 'pdf' : 'docx') !== row.filename) {
      return res.status(400).json({ error: 'Bitte zuerst einen gültigen Dateinamen vergeben.' });
    }
    try {
      await contractDrive.upload(req.user, folder, row.filename, contracts.document(row), pdf ? pdfType : docxType);
      const current = contracts.get(row.id);
      if (!current) return res.status(409).json({ error: 'Die Datei wurde während des Uploads aus der Vertragsverwaltung entfernt.' });
      saveDriveReceipt.run(row.id, folder, row.filename, row.document.subarray(0, 12), new Date().toISOString());
      res.json({ uploaded: true, current: current.filename === row.filename &&
        current.document.subarray(0, 12).equals(row.document.subarray(0, 12)) });
    } catch (error) { driveError(error, res, next); }
  });

  router.post('/workspace/records', sameOrigin, requireCsrf, (req, res) => {
    const { category } = req.body;
    if (!['freelancer', 'employee'].includes(category)) return res.sendStatus(400);
    const details = {};
    for (const [key, max] of Object.entries(fields)) {
      const raw = req.body[key] ?? '';
      if (typeof raw !== 'string' || raw.length > max || /[\x00-\x1f\x7f]/.test(raw)) {
        return res.status(400).json({ error: 'Bitte prüfe die Eingaben.' });
      }
      details[key] = raw.trim();
    }
    if (!details.firstName || !details.lastName || (details.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email))) {
      return res.status(400).json({ error: 'Bitte prüfe Namen und E-Mail.' });
    }
    const id = db.transaction(() => {
      const recordId = createRecord(details, Date.now(), true);
      db.prepare('INSERT INTO freelancer_employment VALUES (?, ?)').run(recordId, category);
      return recordId;
    })();
    res.status(201).json({ id });
  });
  router.put('/workspace/records/:id', sameOrigin, requireCsrf, (req, res) => {
    const { category } = req.body;
    if (!['freelancer', 'employee'].includes(category)) return res.sendStatus(400);
    if (!findRecord.get(req.params.id)) return res.sendStatus(404);
    db.prepare(`INSERT INTO freelancer_employment VALUES (?, ?)
      ON CONFLICT(record_id) DO UPDATE SET category=excluded.category`).run(req.params.id, category);
    res.json({ category });
  });
  router.put('/workspace/records/:id/:type/order', sameOrigin, requireCsrf, (req, res) => {
    const { id, type } = req.params;
    const { documentId, anchor, before } = req.body;
    if (!contractTypes.includes(type) || typeof documentId !== 'string' || typeof anchor !== 'string' ||
        documentId === anchor || typeof before !== 'boolean') {
      return res.status(400).json({ error: 'Ungültige Sortierung.' });
    }
    const ids = moveDocument(id, type, documentId, anchor, before);
    if (!ids) return res.status(409).json({ error: 'Die Dokumente liegen nicht mehr in derselben Spur. Bitte neu laden.' });
    res.json({ ids });
  });
  router.get('/workspace/templates/:type', (req, res) => {
    res.json(templateOptions(req.params.type).map(row => ({
      name: row.name, version: row.version, variables: Array.isArray(row.variables) ? row.variables : templates.metadata(row).variables,
    })));
  });
  const documentExists = db.prepare('SELECT id FROM freelancer_contract_history WHERE id=?');
  const removeDocument = db.transaction(id => {
    if (!documentExists.get(id)) return 404;
    if (!uploaded.get(id) && selectWorkflow.get(id)?.status !== 'draft') return 409;
    db.prepare('DELETE FROM freelancer_project_signatures WHERE word_id=? OR pdf_id=?').run(id, id);
    db.prepare('DELETE FROM freelancer_contract_uploads WHERE id=?').run(id);
    db.prepare('DELETE FROM freelancer_contract_workflow WHERE id=?').run(id);
    db.prepare('DELETE FROM freelancer_contract_order WHERE id=?').run(id);
    db.prepare('DELETE FROM freelancer_contract_history WHERE id=?').run(id);
    return 200;
  });
  router.delete('/workspace/documents/:id', sameOrigin, requireCsrf, (req, res) => {
    const result = removeDocument(req.params.id);
    if (result === 404) return res.status(404).json({ error: 'Dokument nicht gefunden.' });
    if (result === 409) return res.status(409).json({ error: 'Nur hochgeladene Dateien und erstellte Entwürfe können gelöscht werden.' });
    res.json({ ok: true });
  });
  router.put('/workspace/documents/:id', sameOrigin, requireCsrf, (req, res) => {
    const row = contracts.get(req.params.id);
    if (!row) return res.sendStatus(404);
    const { status, done } = req.body;
    if (!statuses.includes(status) || typeof done !== 'boolean') return res.sendStatus(400);
    workflow.run(row.id, status, Number(done));
    res.json({ status, done });
  });
  router.put('/workspace/documents/:id/name', sameOrigin, requireCsrf, (req, res) => {
    const row = contracts.get(req.params.id);
    if (!row) return res.sendStatus(404);
    const filename = documentFilename(req.body?.filename, row.filename.endsWith('.pdf') ? 'pdf' : 'docx');
    if (!filename) return res.status(400).json({ error: 'Bitte gib einen gültigen Dateinamen ein.' });
    db.prepare('UPDATE freelancer_contract_history SET filename=? WHERE id=?').run(filename, row.id);
    res.json({ filename });
  });
  router.put('/workspace/documents/:id/details', sameOrigin, requireCsrf, (req, res) => {
    const row = contracts.get(req.params.id);
    if (!row) return res.sendStatus(404);
    const filename = documentFilename(req.body?.filename, row.filename.endsWith('.pdf') ? 'pdf' : 'docx');
    if (!filename) return res.status(400).json({ error: 'Bitte gib einen gültigen Dateinamen ein.' });
    const { start, end } = req.body;
    if ((start !== '' && (!start || contractHistory.calendarDate(start) !== start)) ||
        (end !== '' && (!end || contractHistory.calendarDate(end) !== end)) || (start && end && end < start)) {
      return res.status(400).json({ error: 'Bitte prüfe Beginn und Ende des Vertragszeitraums.' });
    }
    const { serviceNumber } = req.body;
    if (serviceNumber !== undefined && (row.type !== 'service' || typeof serviceNumber !== 'string' ||
        serviceNumber.length > 120 || /[\p{Cc}\p{Cf}]/u.test(serviceNumber))) {
      return res.status(400).json({ error: 'Bitte prüfe die Leistungsscheinnummer.' });
    }
    res.json(contracts.updateDetails(row, filename, start || end ? { start, end } : null, serviceNumber?.trim()));
  });
  router.get('/workspace/documents/:id/pdf', async (req, res, next) => {
    const row = contracts.get(req.params.id);
    if (!row) return res.sendStatus(404);
    try {
      const content = contracts.document(row);
      res.type('pdf').send(row.filename.endsWith('.pdf') ? content : await previewPdf(content));
    } catch (error) {
      if (error.status === 503) return res.status(503).json({ error: error.message });
      next(error);
    }
  });
  router.post('/workspace/templates/:type/preview', sameOrigin, requireCsrf, async (req, res, next) => {
    try {
      const bytes = renderWorkspaceDocument(req.params.type, req.body);
      if (!bytes) return res.status(400).json({ error: 'Vorlage oder Eingabefelder sind ungültig. Bitte neu laden.' });
      res.type('pdf').send(await previewPdf(bytes));
    } catch (error) {
      if (error.status === 503) return res.status(503).json({ error: error.message });
      next(error);
    }
  });
  function renderWorkspaceDocument(type, input) {
    const template = templateOptions(type).find(row => row.version === input?.version);
    if (!template || !contractHistory.validValues(input.values)) return null;
    const { doc, variables } = compile(template.content);
    if (Object.keys(input.values).length !== variables.length || variables.some(key => !Object.hasOwn(input.values, key))) return null;
    return renderContractDocx(type, doc, input.values);
  }
  router.post('/workspace/records/:id/:type/upload',
    requireSameOrigin(allowedOrigins, documentTypes, 'Bitte eine PDF- oder DOCX-Datei senden.'), requireCsrf,
    express.raw({ type: documentTypes, limit: maxTemplateSize, inflate: false }), async (req, res) => {
      const { id, type } = req.params;
      const extension = req.is(pdfType) ? 'pdf' : 'docx';
      const filename = documentFilename(req.query.name, extension);
      if (!contractTypes.includes(type) || !findRecord.get(id)) return res.sendStatus(404);
      if (!filename || !Buffer.isBuffer(req.body) || !req.body.length ||
          !req.query.name.toLowerCase().endsWith('.' + extension)) {
        return res.status(400).json({ error: 'Dateiname oder Dateityp ist ungültig.' });
      }
      try {
        if (extension === 'pdf') {
          if (req.body.subarray(0, 5).toString('ascii') !== '%PDF-') throw Error('PDF-Kopf fehlt.');
          const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
          const task = getDocument({ data: new Uint8Array(req.body), isEvalSupported: false, verbosity: 0 });
          try {
            const pdf = await task.promise;
            if (!pdf.numPages) throw Error('PDF enthält keine Seiten.');
          } finally {
            await task.destroy();
          }
        } else {
          openDocx(req.body);
        }
      } catch (error) {
        if (error.name === 'PasswordException') {
          return res.status(422).json({ error: 'Dieses PDF benötigt zum Öffnen ein Kennwort. Bitte eine ohne Kennwort lesbare PDF-Datei auswählen.' });
        }
        return res.status(422).json({ error: 'Die Datei konnte nicht gelesen werden. Bitte eine gültige PDF- oder DOCX-Datei auswählen.' });
      }
      if (!findRecord.get(id)) return res.status(404).json({ error: 'Akte nicht gefunden.' });
      const wordId = req.query.signedFor;
      const saved = db.transaction(() => {
        if (wordId !== undefined && (typeof wordId !== 'string' || extension !== 'pdf' ||
            !availableSignatureWord(wordId, id, type))) return null;
        const document = contracts.archive(type, id, {}, extension, req.body, '', undefined, undefined, filename);
        recordUpload.run(document.id);
        workflow.run(document.id, wordId ? 'signed' : 'complete', 0);
        if (wordId) addSignature.run(wordId, document.id);
        return document;
      }).immediate();
      if (!saved) return res.status(409).json({ error: 'Für diesen Vertrag kann kein signiertes PDF hinzugefügt werden.' });
      res.status(201).json(saved);
    });
  router.post('/workspace/records/:id/:type', sameOrigin, requireCsrf, (req, res) => {
    const { id, type } = req.params;
    if (!findRecord.get(id)) return res.sendStatus(404);
    const { documentId, status } = req.body;
    if (!['draft', 'complete'].includes(status)) return res.sendStatus(400);
    const existing = documentId && contracts.get(documentId);
    const previousWorkflow = existing && selectWorkflow.get(existing.id);
    if (documentId && (!existing || existing.record_id !== id || existing.type !== type ||
        !existing.filename.toLowerCase().endsWith('.docx') ||
        uploaded.get(existing.id))) {
      return res.status(409).json({ error: 'Dieses Dokument kann hier nicht bearbeitet werden.' });
    }
    const filename = req.body.filename === undefined ? undefined : documentFilename(req.body.filename, 'docx');
    if (filename === null) return res.status(400).json({ error: 'Bitte gib einen gültigen Dateinamen ein.' });
    const bytes = renderWorkspaceDocument(type, req.body);
    if (!bytes) return res.status(400).json({ error: 'Vorlage oder Eingabefelder sind ungültig. Bitte neu laden.' });
    const saved = db.transaction(() => {
      const previous = existing ? contracts.values(existing) : null;
      const values = { ...previous?.values, ...req.body.values };
      const result = contracts.archive(type, id, values, 'docx', bytes, req.body.roleId ?? previous?.roleId,
        existing, req.body.version, filename);
      const previousStatus = previousWorkflow?.status ?? 'complete';
      workflow.run(result.id, existing && previousStatus !== 'draft' ? previousStatus : status, previousWorkflow?.done ?? 0);
      return result;
    })();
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
    const bytes = renderContractDocx(req.params.type, doc, input);
    if (!bytes) return res.status(400).json({ error: 'Die Projektbeschreibung enthält eine ungültige Formatierung.' });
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
