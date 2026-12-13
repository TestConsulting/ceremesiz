const crypto = require('node:crypto');
const { validKey } = require('./contract-templates');

const names = { framework: 'Rahmenvertrag', project: 'Projekteinzelvertrag', service: 'Leistungsnachweis' };
const validValues = values => values && typeof values === 'object' && !Array.isArray(values) &&
  Object.keys(values).length <= 100 && Object.entries(values).every(([key, value]) =>
    validKey(key) && typeof value === 'string' && value.length <= 5000 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value));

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
  function archive(type, recordId, values, format, bytes, roleId, existing, templateVersion, name) {
    const id = existing?.id || crypto.randomUUID();
    const created = existing?.created || new Date().toISOString();
    const filename = name || existing?.filename || names[type] + '.' + format;
    const payload = { values, roleId: typeof roleId === 'string' ? roleId.slice(0, 64) : '' };
    if (Number.isSafeInteger(templateVersion)) payload.templateVersion = templateVersion;
    db.prepare('INSERT INTO freelancer_contract_history VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET filename=excluded.filename, payload=excluded.payload, document=excluded.document')
      .run(id, type, recordId, created, filename, encrypt(id, 'values', JSON.stringify(payload)), encrypt(id, 'document', bytes));
    return { id, filename };
  }
  const list = (type, offset) => db.prepare(`SELECT h.id, h.type, h.record_id AS recordId, h.created, h.filename, r.name AS freelancer
    FROM freelancer_contract_history h JOIN freelancer_records r ON h.record_id=r.id
    WHERE h.type=? ORDER BY h.created DESC,h.rowid DESC LIMIT 51 OFFSET ?`).all(type, offset);
  const get = id => db.prepare('SELECT * FROM freelancer_contract_history WHERE id = ?').get(id);
  return { getConfig, saveConfig, archive, list, get,
    values: row => JSON.parse(decrypt(row.id, 'values', row.payload)),
    document: row => decrypt(row.id, 'document', row.document),
  };
};
module.exports.validValues = validValues;
