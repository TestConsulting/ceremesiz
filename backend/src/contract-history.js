const crypto = require('node:crypto');
const { validKey } = require('./contract-templates');

const names = { framework: 'Rahmenvertrag', project: 'Projekteinzelvertrag', service: 'Leistungsnachweis' };
const validValues = values => values && typeof values === 'object' && !Array.isArray(values) &&
  Object.keys(values).length <= 100 && Object.entries(values).every(([key, value]) =>
    validKey(key) && typeof value === 'string' && value.length <= 5000 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value));

function calendarDate(input) {
  if (typeof input !== 'string') return '';
  const value = input.trim();
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
  const iso = german ? german[3] + '-' + german[2].padStart(2, '0') + '-' + german[1].padStart(2, '0') : value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const time = new Date(iso);
  return Number.isFinite(time.valueOf()) && time.toISOString().slice(0, 10) === iso ? iso : '';
}

function periodFromPayload(payload) {
  if (payload.period) return { ...payload.period, manual: true };
  const values = payload.values;
  const from = keys => keys.map(key => calendarDate(values[key])).find(Boolean) || '';
  const combined = values.Leistungsschein_Projektbeginn_Projektende || values.Projektzeitraum || values.Zeitraum || '';
  const range = combined.match(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4})\b/g) || [];
  const start = from(['Freelancer_Beginn_des_Auftrages', 'Datum_Auftragsbeginn', 'Beginn_des_Auftrages', 'Auftragsbeginn', 'Datum_Auftragsstart', 'Projektbeginn', 'start'])
    || (range.length === 2 ? calendarDate(range[0]) : '');
  const end = from(['Freelancer_Ende_des_Auftrages', 'Datum_Auftragsende', 'Ende_des_Auftrages', 'Auftragsende', 'Projektende', 'end'])
    || (range.length === 2 ? calendarDate(range[1]) : '');
  return start && end && start > end ? { start: '', end: '', manual: false } : { start, end, manual: false };
}

function documentDetails(type, payload) {
  const period = periodFromPayload(payload);
  if (type !== 'service') return { period };
  const keys = ['Leistungsschein_Nummer', 'Leistungsnachweis_Nummer', 'Leistungsschein_Nr', 'Leistungsscheinnummer', 'reference'];
  const automatic = keys.map(key => payload.values[key]?.trim()).find(Boolean) || '';
  return { period, serviceNumber: payload.serviceNumber || automatic, serviceNumberManual: Boolean(payload.serviceNumber) };
}

module.exports = function contractHistory(db, secret) {
  const key = Buffer.from(crypto.hkdfSync('sha256', secret, '', 'freelancer-contract-history-v1', 32));
  db.exec(`
    CREATE TABLE IF NOT EXISTS freelancer_contract_config (
      type TEXT PRIMARY KEY, version INTEGER NOT NULL, payload BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS freelancer_contract_history (
      id TEXT PRIMARY KEY, type TEXT NOT NULL, record_id TEXT NOT NULL, created TEXT NOT NULL,
      filename TEXT NOT NULL, payload BLOB NOT NULL, document BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS freelancer_contract_workflow (
      id TEXT PRIMARY KEY REFERENCES freelancer_contract_history(id),
      status TEXT NOT NULL, done INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS freelancer_contract_history_type ON freelancer_contract_history(type, created DESC);
  `);
  function encrypt(id, purpose, bytes) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(id + ':' + purpose));
    const content = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), content]);
  }
  function decrypt(id, purpose, data) {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
    decipher.setAAD(Buffer.from(id + ':' + purpose)).setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
  }
  const getConfig = type => {
    const row = db.prepare('SELECT version, payload FROM freelancer_contract_config WHERE type = ?').get(type);
    return row ? { version: row.version, ...JSON.parse(decrypt(type, 'config', row.payload)) } : { version: 0, defaults: {}, roles: [] };
  };
  const saveConfig = db.transaction((type, input) => {
    const old = getConfig(type);
    if (old.version !== input.version) return null;
    const version = old.version + 1;
    const config = { defaults: input.defaults, roles: input.roles };
    db.prepare(`INSERT INTO freelancer_contract_config VALUES (?, ?, ?)
      ON CONFLICT(type) DO UPDATE SET version=excluded.version, payload=excluded.payload`)
      .run(type, version, encrypt(type, 'config', JSON.stringify(config)));
    return { version, ...config };
  });
  const readValues = row => JSON.parse(decrypt(row.id, 'values', row.payload));
  function updateDetails(row, filename, period, serviceNumber) {
    const payload = readValues(row);
    if (period) payload.period = period;
    else delete payload.period;
    if (serviceNumber) payload.serviceNumber = serviceNumber;
    else if (serviceNumber === '') delete payload.serviceNumber;
    db.prepare('UPDATE freelancer_contract_history SET filename=?, payload=? WHERE id=?')
      .run(filename, encrypt(row.id, 'values', JSON.stringify(payload)), row.id);
    return { filename, ...documentDetails(row.type, payload) };
  }
  function archive(type, recordId, values, format, bytes, roleId, existing, templateVersion, name) {
    const id = existing?.id || crypto.randomUUID();
    const created = existing?.created || new Date().toISOString();
    const filename = name || existing?.filename || names[type] + '.' + format;
    const payload = { values, roleId: typeof roleId === 'string' ? roleId.slice(0, 64) : '' };
    if (Number.isSafeInteger(templateVersion)) payload.templateVersion = templateVersion;
    if (existing) {
      const { period, serviceNumber } = readValues(existing);
      if (period) payload.period = period;
      if (serviceNumber) payload.serviceNumber = serviceNumber;
    }
    db.prepare('INSERT INTO freelancer_contract_history VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET filename=excluded.filename, payload=excluded.payload, document=excluded.document')
      .run(id, type, recordId, created, filename, encrypt(id, 'values', JSON.stringify(payload)), encrypt(id, 'document', bytes));
    return { id, filename };
  }
  const list = (type, offset) => db.prepare(`SELECT h.id, h.type, h.record_id AS recordId, h.created, h.filename, r.name AS freelancer
    FROM freelancer_contract_history h JOIN freelancer_records r ON h.record_id=r.id
    WHERE h.type=? ORDER BY h.created DESC,h.rowid DESC LIMIT 51 OFFSET ?`).all(type, offset);
  const get = id => db.prepare('SELECT * FROM freelancer_contract_history WHERE id = ?').get(id);
  return { getConfig, saveConfig, archive, list, get, updateDetails,
    values: readValues, details: row => documentDetails(row.type, readValues(row)),
    document: row => decrypt(row.id, 'document', row.document),
  };
};
module.exports.validValues = validValues;
module.exports.calendarDate = calendarDate;
