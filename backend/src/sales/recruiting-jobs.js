const { randomUUID, createHash } = require('node:crypto');
const { projectUrl, visitApplications } = require('./freelancermap');
const columnConfig = require('./recruiting-columns');


const error = (message, status = 400) => Object.assign(new Error(message), { status });
const minute = 60_000;
const questions = {
  remote: 'Ihren Remote-Stundensatz in EUR pro Stunde',
  onsite: 'Ihren Vor-Ort-Stundensatz in EUR pro Stunde',
  available: 'Ihre Verfügbarkeit (frühester Starttermin)',
};
const digest = value => createHash('sha256').update(value).digest('hex');

function extractDetails(input) {
  function rate(label) {
    const matches = [...input.matchAll(new RegExp('(?:^|\\n|[;|])\\s*(?:Stundensatz\\s+)?(?:' + label + ')' +
      '(?:[- ]Stundensatz)?\\s*[:=–-]?\\s*(\\d{1,4}(?:[.,]\\d{1,2})?)\\s*(?:€|EUR)(?:\\s*[/ ]\\s*(?:h|Std\\.?|Stunde))?', 'giu'))];
    const value = Number(matches.at(-1)?.[1]?.replace(',', '.'));
    return value > 0 && value <= 3000 ? value : null;
  }
  const available = [...input.matchAll(/(?:^|\n|[;|])\s*(?:Verfügbarkeit|verfügbar|Starttermin)\s*:?\s*(?:ab\s+)?(sofort|\d{1,2}\.\d{1,2}\.\d{4}|\d{4}-\d{2}-\d{2})/giu)].at(-1)?.[1];
  return { remote: rate('remote'), onsite: rate('vor\\s+ort|onsite'), available };
}

module.exports = function createJobs({ db, vault, drive, visit = visitApplications }) {
  db.exec('CREATE TABLE IF NOT EXISTS sales_recruiting_jobs (' +
    'id TEXT PRIMARY KEY, owner INTEGER NOT NULL, payload TEXT NOT NULL, next INTEGER, started INTEGER);' +
    'CREATE TABLE IF NOT EXISTS sales_recruiting_candidates (' +
    'job TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(job,id));' +
    'CREATE TABLE IF NOT EXISTS sales_recruiting_ads (job TEXT PRIMARY KEY, name TEXT NOT NULL, bytes BLOB NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS sales_recruiting_documents (job TEXT NOT NULL, candidate TEXT NOT NULL, id TEXT NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(job,candidate,id));' +
    'CREATE TABLE IF NOT EXISTS sales_recruiting_columns (owner INTEGER PRIMARY KEY, payload TEXT NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS sales_recruiting_updates (seq INTEGER PRIMARY KEY AUTOINCREMENT, job TEXT NOT NULL, candidate TEXT NOT NULL, kind TEXT NOT NULL, UNIQUE(job,candidate));' +
    'CREATE TABLE IF NOT EXISTS sales_recruiting_seen (job TEXT PRIMARY KEY, seq INTEGER NOT NULL);');
  const get = db.prepare('SELECT * FROM sales_recruiting_jobs WHERE id=? AND owner=?');
  const all = db.prepare('SELECT * FROM sales_recruiting_jobs WHERE owner=? ORDER BY rowid DESC');
  const due = db.prepare("SELECT * FROM sales_recruiting_jobs WHERE next<=? AND started IS NULL AND json_extract(payload,'$.archived') IS NOT 1 ORDER BY next LIMIT 1");
  const save = db.prepare('UPDATE sales_recruiting_jobs SET payload=?,next=?,started=? WHERE id=?');
  const candidate = db.prepare('SELECT payload FROM sales_recruiting_candidates WHERE job=? AND id=?');
  const candidates = db.prepare('SELECT payload FROM sales_recruiting_candidates WHERE job=? ORDER BY rowid');
  const upsert = db.prepare('INSERT INTO sales_recruiting_candidates VALUES(?,?,?) ON CONFLICT(job,id) DO UPDATE SET payload=excluded.payload');
  const parse = row => JSON.parse(row.payload);
  const encode = JSON.stringify;
  const seenCursor = db.prepare('SELECT seq FROM sales_recruiting_seen WHERE job=?');
  const unseen = db.prepare('SELECT seq, candidate, kind FROM sales_recruiting_updates WHERE job=? AND seq>? ORDER BY seq');
  const recordUpdate = db.prepare('INSERT OR REPLACE INTO sales_recruiting_updates (job,candidate,kind) VALUES(?,?,?)');
  const getColumns = owner => columnConfig.columns(db, owner);
  const updates = id => unseen.all(id, seenCursor.get(id)?.seq || 0);
  let running = false;

  function list(owner) {
    return all.all(owner).filter(row => !parse(row).archived).map(row => {
      const job = parse(row);
      return { id: row.id, name: job.name, project: job.project, interval: job.interval,
        next: row.next, status: job.status, last: job.last, count: candidates.all(row.id).map(parse).filter(item => !item.removed).length,
        issues: job.issues || [], unread: updates(row.id).length };
    });
  }

  const create = db.transaction((owner, body, advertisement) => {
    const project = projectUrl(body.project);
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 130) : '';
    const interval = Number(body.interval);
    const requirements = advertisement?.requirements || [];
    if (!name || !project || !Number.isInteger(interval) || interval < 15 || interval > 10080) {
      throw error('Name, freelancermap-Projektlink und Intervall ab 15 Minuten prüfen.');
    }
    const existing = all.all(owner).find(row => { const job = parse(row); return !job.archived && job.project === project; });
    if (existing) return { id:existing.id, name:parse(existing).name, existing:true };
    const id = randomUUID();
    const job = { name, project, interval, requirements, description: advertisement?.description || '',
      attachmentReadable: advertisement?.attachmentReadable, status: 'Bereit' };
    db.prepare('INSERT INTO sales_recruiting_jobs VALUES(?,?,?,NULL,NULL)').run(id, owner, encode(job));
    if (advertisement?.attachment) {
      db.prepare('INSERT INTO sales_recruiting_ads VALUES(?,?,?)').run(id, advertisement.attachment.name, advertisement.attachment.bytes);
    }
    return { id };
  });

  function owned(owner, id) {
    const row = get.get(id, owner);
    if (!row || parse(row).archived) throw error('Job nicht gefunden.', 404);
    return row;
  }

  function detail(owner, id) {
    const row = owned(owner, id);
    const job = parse(row);
    const ad = db.prepare('SELECT name FROM sales_recruiting_ads WHERE job=?').get(id);
    const changes = updates(id);
    const byCandidate = new Map(changes.map(change => [change.candidate, change]));
    return { description: job.description || '', attachment: ad?.name,
      columns: getColumns(owner), hiddenColumns: job.hiddenColumns || [], unread: changes.length,
      requirements: job.requirements || [], attachmentReadable: job.attachmentReadable,
      candidates: candidates.all(id).map(parse).filter(item => !item.removed).map(item => {
        const { id, name, remote, onsite, available, fit, reason, next, signal, documents, manual, extra, communication } = item;
        const update = byCandidate.get(id);
        return { id, name, remote, onsite, available, fit, reason, next, signal, ...extra, ...manual,
          communication: communication ?? (next === 'Nachricht prüfen'), update: update?.kind, updateSeq: update?.seq,
          documents: Object.entries(documents || {}).map(([key, file]) => ({ key, name: file.name })) };
      }) };
  }

  const importCandidates = db.transaction((owner, id, project, entries) => {
    const row = owned(owner, id);
    if (row.started) throw error('Bitte warte, bis der laufende Job beendet ist.', 409);
    if (projectUrl(project) !== parse(row).project) throw error('Das Importpaket gehört zu einem anderen Projekt.', 409);
    for (const entry of entries) {
      const existing = candidate.get(id, entry.id);
      if (existing && parse(existing).removed) throw error('Eine Bewerbung im Import wurde zuvor entfernt.', 409);
      if (existing) continue;
      upsert.run(id, entry.id, encode({ ...entry, files:{}, documents:{}, asked:[] }));
      recordUpdate.run(id, entry.id, 'new');
    }
  });

  function createCandidate(owner, id, rawName) {
    if (owned(owner, id).started) throw error('Bitte warte, bis der laufende Job beendet ist.', 409);
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    if (!name || name.length > 150) throw error('Bitte einen Bewerbernamen mit maximal 150 Zeichen eingeben.');
    const key = 'manual-' + randomUUID();
    upsert.run(id, key, encode({ id: key, name, files: {}, documents: {}, asked: [] }));
    return { id: key, name };
  }

  function markSeen(owner, id, candidateId, seq) {
    owned(owner, id);
    if (!Number.isSafeInteger(seq) || seq < 1) throw error('Ungültiger Stand.');
    const removed = db.prepare('DELETE FROM sales_recruiting_updates WHERE job=? AND candidate=? AND seq=?')
      .run(id, candidateId, seq).changes;
    return { unread: updates(id).length, acknowledged: removed === 1 };
  }

  const markUnread = db.transaction((owner, id, key) => {
    candidateFor(owner, id, key);
    const previous = updates(id).find(change => change.candidate === key);
    if (!previous) recordUpdate.run(id, key, 'manual');
    const changes = updates(id);
    return { unread: changes.length, update: changes.find(change => change.candidate === key) };
  });

  function archive(owner, id) {
    const row = owned(owner, id);
    save.run(encode({ ...parse(row), enabled: false, archived: true }), null, row.started, id);
  }

  function editJob(owner, id, body) {
    const row = owned(owner, id);
    if (row.started) throw error('Bitte warte, bis der laufende Job beendet ist.', 409);
    const job = parse(row);
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 130) : '';
    const project = projectUrl(body.project);
    const interval = Number(body.interval);
    const hiddenColumns = body.hiddenColumns;
    const validColumns = new Set(getColumns(owner).map(column => column.id));
    if (!name || !project || !Number.isInteger(interval) || interval < 15 || interval > 10080 ||
        !Array.isArray(hiddenColumns) || hiddenColumns.some(column => column === 'name' || !validColumns.has(column))) {
      throw error('Bitte Jobname, Projektlink, Intervall und Spalten prüfen.');
    }
    if (project !== job.project && (row.next != null || candidates.all(id).length)) {
      throw error('Für ein anderes Projekt bitte einen neuen Job anlegen.', 409);
    }
    if (all.all(owner).some(other => other.id !== id && !parse(other).archived && parse(other).project === project)) {
      throw error('Für dieses Projekt existiert bereits ein Job.', 409);
    }
    Object.assign(job, { name, project, interval, hiddenColumns: [...new Set(hiddenColumns)] });
    const next = job.enabled && row.next != null ? Date.now() + interval * minute : row.next;
    save.run(encode(job), next, null, id);
  }

  const updateAd = db.transaction((owner, id, description, attachment, analysis) => {
    const row = owned(owner, id);
    const job = parse(row);
    job.description = description;
    if (analysis) Object.assign(job, analysis);
    if (attachment) db.prepare('INSERT OR REPLACE INTO sales_recruiting_ads VALUES(?,?,?)').run(id, attachment.name, attachment.bytes);
    save.run(encode(job), row.next, row.started, id);
  });

  function ad(owner, id) {
    owned(owner, id);
    const file = db.prepare('SELECT name, bytes FROM sales_recruiting_ads WHERE job=?').get(id);
    if (!file) throw error('Keine Ausschreibung hinterlegt.', 404);
    return { name: file.name, bytes: Buffer.from(file.bytes) };
  }

  function candidateFor(owner, id, key) {
    owned(owner, id);
    const item = candidate.get(id, key);
    if (!item || parse(item).removed) throw error('Bewerbung nicht gefunden.', 404);
    return parse(item);
  }

  function editCandidate(owner, id, key, values, remove) {
    const row = owned(owner, id);
    if (row.started) throw error('Bitte warte, bis der laufende Job beendet ist.', 409);
    const item = candidateFor(owner, id, key);
    if (remove) {
      upsert.run(id, key, encode({ id: key, removed: true }));
      db.prepare('DELETE FROM sales_recruiting_updates WHERE job=? AND candidate=?').run(id, key);
      return;
    }
    const manual = { ...item.manual };
    const editable = getColumns(owner).map(column => column.id).filter(field => !['margin','documents','communication','actions'].includes(field));
    for (const field of editable) {
      if (!Object.hasOwn(values, field)) continue;
      const value = values[field];
      if (typeof value !== 'string' || value.length > 2000) throw error('Ungültiger Tabellenwert.');
      if (['remote','onsite','cost','sale','fit'].includes(field) && value !== '') {
        const number = Number(value.replace(',', '.'));
        if (!Number.isFinite(number) || number < 0 || (field === 'fit' && (!Number.isInteger(number) || number < 1 || number > 10))) {
          throw error('Stundensatz oder Fit prüfen.');
        }
        manual[field] = number;
      } else manual[field] = value.trim();
    }
    upsert.run(id, key, encode({ ...item, manual }));
    return Object.fromEntries(Object.keys(values).filter(field => editable.includes(field)).map(field => [field, manual[field]]));
  }

  async function readCv(name, bytes) {
    try {
      const text = /\.pdf$/i.test(name) ? (await require('../fibu/pdf').extract(bytes)).text : require('./word-text')(bytes);
      return text.slice(0, 40000);
    } catch { return ''; }
  }

  const storedDocument = db.prepare('SELECT 1 FROM sales_recruiting_documents WHERE job=? AND candidate=? AND id=?');
  const storeDocument = db.transaction((job, item, file, text, manual) => {
    const key = digest(item.id + file.name + digest(file.bytes)).slice(0, 12);
    item.documents ||= {};
    item.files ||= {};
    db.prepare('INSERT OR IGNORE INTO sales_recruiting_documents VALUES(?,?,?,?)').run(job, item.id, key, file.bytes);
    item.documents[key] = { name:file.name, manual, reviewed: Boolean(text.trim()) };
    item.files[file.name] = text;
    upsert.run(job, item.id, encode(item));
    return { key, name:file.name };
  });

  async function uploadDocument(owner, id, key, file) {
    candidateFor(owner, id, key);
    const text = await readCv(file.name, file.bytes);
    if (owned(owner, id).started) throw error('Bitte warte, bis der laufende Job beendet ist.', 409);
    return storeDocument(id, candidateFor(owner, id, key), file, text, true);
  }

  async function document(owner, id, key, fileKey) {
    const item = candidateFor(owner, id, key);
    const file = Object.hasOwn(item.documents || {}, fileKey) ? item.documents[fileKey] : null;
    if (!file) throw error('Dokument nicht verfügbar.', 404);
    const local = db.prepare('SELECT bytes FROM sales_recruiting_documents WHERE job=? AND candidate=? AND id=?').get(id, key, fileKey);
    if (local) return { name: file.name, bytes: Buffer.from(local.bytes) };
    if (drive && file.path) return { name: file.name, bytes: await drive.download(owner, file.path) };
    throw error('Dokument nicht verfügbar.', 404);
  }

  function schedule(owner, id, action) {
    const row = owned(owner, id);
    const job = parse(row);
    if (action === 'pause') {
      job.enabled = false;
      if (!row.started) job.status = 'Pausiert';
      save.run(encode(job), null, row.started, id);
      return;
    }
    if (row.started) throw error('Der Job läuft bereits.', 409);
    if (!vault.ready || !vault.get('sales', 'freelancermap')) throw error('Zugang in der Vertriebskonfiguration hinterlegen.', 409);
    if (action === 'start') job.enabled = true;
    job.status = 'Geplant';
    save.run(encode(job), Date.now(), null, id);
    void tick();
  }

  async function processCandidate(row, job, application, issues, { reply = true, reuseReviewed = true, checkActive = () => {} } = {}) {
    const state = candidate.get(row.id, application.id);
    const item = state ? parse(state) : { id: application.id, files: {}, asked: [] };
    if (item.removed) return false;
    const before = state ? parse(state) : null;
    item.name = application.name;
    item.documents ||= {};
    const history = application.messages.join('\n');
    let readyToMark = application.files.length > 0;
    const attachmentCounts = new Map();
    for (const { name } of application.files) {
      attachmentCounts.set(name, (attachmentCounts.get(name) || 0) + 1);
    }
    for (const file of application.files) {
      const checked = Object.entries(item.documents).some(([key, entry]) =>
        entry.name === file.name && !entry.manual && entry.reviewed && storedDocument.get(row.id, item.id, key));
      if (reuseReviewed && checked && attachmentCounts.get(file.name) === 1) continue;
      try {
        const bytes = await file.download();
        const text = await readCv(file.name, bytes);
        checkActive();
        storeDocument(row.id, item, { name: file.name, bytes }, text, false);
        if (!text.trim()) {
          readyToMark = false;
          issues.push('Bewerbung ' + item.id + ': Ein Anhang enthält keinen auswertbaren Text.');
        }
      } catch {
        readyToMark = false;
        issues.push('Bewerbung ' + item.id + ': Ein Anhang konnte nicht übernommen werden.');
      }
    }
    checkActive();
    const cv = Object.values(item.files).join('\n');
    const { remote, onsite, available } = extractDetails(cv + '\n' + history);
    const extraFields = columnConfig.readExtraFields(cv + '\n' + history, getColumns(row.owner));
    Object.assign(item, { remote: extraFields.remote ?? remote ?? item.remote,
      onsite: extraFields.onsite ?? onsite ?? item.onsite, available: extraFields.available ?? available ?? item.available });
    item.extra = { ...item.extra, ...Object.fromEntries(Object.entries(extraFields).filter(([field]) => field.startsWith('custom-'))) };
    const missing = Object.keys(questions).filter(key => !(item.manual?.[key] ?? item[key]));
    const unsent = missing.filter(key => !item.asked.includes(key));
    const review = /budget|preisrahmen|obergrenze|\?|können sie mir|bitte um (auskunft|informationen)/i.test(application.messages.at(-1) || '');
    item.communication = review;
    const evidence = (cv + '\n' + history).toLocaleLowerCase('de');
    const matches = job.requirements.filter(requirement => evidence.includes(requirement.toLocaleLowerCase('de')));
    item.fit = job.requirements.length && evidence.trim() ? Math.max(1, Math.round(10 * matches.length / job.requirements.length)) : '';
    item.reason = job.requirements.length ? 'Begriffstreffer ' + matches.length + '/' + job.requirements.length +
      (matches.length ? ': ' + matches.join(', ') : '') : 'Keine Prüfkriterien hinterlegt.';
    item.next = review ? 'Nachricht prüfen' : missing.length ? 'Angaben offen' : 'Fachlich prüfen';
    item.signal = missing.length || review ? 'Gelb' : 'Grün';
    if (review || !cv) issues.push('Bewerbung ' + item.id + ': ' + (review ? 'Nachricht prüfen.' : 'Kein auswertbarer Lebenslauf.'));
    item.messageDigest = digest(history);
    const signature = value => encode([value.name, value.remote, value.onsite, value.available, value.fit, value.reason,
      value.next, value.signal, value.communication ?? (value.next === 'Nachricht prüfen'), value.extra || {}, Object.keys(value.documents || {}), value.messageDigest]);
    db.transaction(() => {
      upsert.run(row.id, item.id, encode(item));
      if (!before || signature(before) !== signature(item)) {
        const previous = updates(row.id).find(update => update.candidate === item.id);
        recordUpdate.run(row.id, item.id, !before || previous?.kind === 'new' ? 'new' : 'updated');
      }
    })();
    if (reply && unsent.length && !item.sendUncertain && !parse(get.get(row.id, row.owner)).archived) {
      const message = 'Guten Tag, vielen Dank für Ihre Bewerbung. Bitte teilen Sie uns noch Folgendes mit: ' +
        unsent.map(key => questions[key]).join('; ') + '. Vielen Dank! Ihr TestConsulting-Team';
      item.sendUncertain = true;
      upsert.run(row.id, item.id, encode(item));
      await application.reply(message);
      item.asked.push(...unsent);
      item.sendUncertain = false;
      upsert.run(row.id, item.id, encode(item));
    }
    if (item.sendUncertain) issues.push('Bewerbung ' + item.id + ': Versandstatus im Portal prüfen.');
    return readyToMark;
  }

  function beginGuided(owner, id) {
    const row = owned(owner, id);
    if (row.started) throw error('Der Job läuft bereits.', 409);
    const job = parse(row);
    const started = Date.now();
    save.run(encode({ ...job, status: 'Wartet auf Windows-Helfer', issues: [] }), null, started, id);
    return { project: job.project, started };
  }

  function guidedRow(owner, id, started) {
    const row = owned(owner, id);
    if (row.started !== started) throw error('Der geführte Lauf ist abgelaufen.', 409);
    return row;
  }

  function guidedStatus(owner, id, started, status, issues) {
    const row = guidedRow(owner, id, started);
    const job = parse(row);
    const done = Array.isArray(issues);
    save.run(encode({ ...job, status, ...(done ? { last: Date.now(), issues } : {}) }),
      done && job.enabled ? Date.now() + job.interval * minute : null, done ? null : started, id);
  }

  function guidedCandidate(owner, id, started, application, issues) {
    const checkActive = () => guidedRow(owner, id, started);
    const row = checkActive();
    return processCandidate(row, parse(row), application, issues, { reply: false, reuseReviewed: false, checkActive });
  }

  async function tick() {
    if (running) return;
    const row = due.get(Date.now());
    if (!row) return;
    running = true;
    const job = parse(row);
    job.status = 'Läuft';
    save.run(encode(job), null, Date.now(), row.id);
    const issues = [];
    job.issues = issues;
    try {
      await visit(job, vault.get('sales', 'freelancermap'), async application => {
        const current = parse(get.get(row.id, row.owner));
        if (current.archived || (!current.enabled && job.enabled)) return false;
        try {
          const finished = await processCandidate(row, job, application, issues);
          return finished && !parse(get.get(row.id, row.owner)).archived;
        } catch {
          issues.push('Bewerbung ' + application.id + ': Verarbeitung oder Versandstatus prüfen.');
          return false;
        }
      });
      job.status = issues.length ? 'Hinweise prüfen' : 'Abgeschlossen';
    } catch (failure) {
      job.status = 'Prüfung erforderlich';
      issues.push(failure.status && failure.status < 500 ? failure.message :
        'Portalabruf konnte nicht abgeschlossen werden.');
    } finally {
      const current = parse(get.get(row.id, row.owner));
      job.enabled = current.enabled;
      job.archived = current.archived;
      job.issues = issues.slice(0, 50);
      job.description = current.description;
      job.requirements = current.requirements;
      job.attachmentReadable = current.attachmentReadable;
      job.last = Date.now();
      save.run(encode(job), job.enabled ? job.last + job.interval * minute : null, null, row.id);
      running = false;
    }
  }

  const timer = setInterval(() => { void tick().catch(() => {}); }, 15000);
  timer.unref();
  db.prepare("UPDATE sales_recruiting_jobs SET payload=CASE WHEN json_extract(payload,'$.status') IN ('Wartet auf Windows-Helfer','Wartet auf Anmeldung','Import läuft') THEN json_set(payload,'$.status','Prüfung erforderlich','$.issues',json_array('Der geführte Lauf wurde durch einen Serverneustart unterbrochen.')) ELSE payload END,next=CASE WHEN json_extract(payload,'$.archived')=1 OR json_extract(payload,'$.enabled') IS NOT 1 THEN NULL ELSE ? END,started=NULL WHERE started IS NOT NULL").run(Date.now());
  function configure(owner, entries) {
    const saved = columnConfig.saveColumns(db, owner, entries);
    if (!saved) throw error('Ungültige Spaltenkonfiguration. Bewerber muss sichtbar bleiben.');
    return saved;
  }
  function reorder(owner, ids) {
    const current = getColumns(owner);
    if (!Array.isArray(ids) || ids.length !== current.length || new Set(ids).size !== current.length) {
      throw error('Spaltenkonfiguration wurde geändert. Bitte neu laden.', 409);
    }
    const byId = new Map(current.map(column => [column.id, column]));
    if (ids.some(id => !byId.has(id))) throw error('Unbekannte Spalte.');
    return configure(owner, ids.map(id => byId.get(id)));
  }
  return { list, create, schedule, detail, updateAd, ad, createCandidate, editCandidate, document, uploadDocument, importCandidates, editJob, markSeen, markUnread, archive, getColumns, configure, reorder, beginGuided, guidedStatus, guidedCandidate };
};
