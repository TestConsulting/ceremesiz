const { randomUUID, createHash } = require('node:crypto');
const { projectUrl, visitApplications } = require('./freelancermap');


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
    'CREATE TABLE IF NOT EXISTS sales_recruiting_documents (job TEXT NOT NULL, candidate TEXT NOT NULL, id TEXT NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(job,candidate,id));');
  const get = db.prepare('SELECT * FROM sales_recruiting_jobs WHERE id=? AND owner=?');
  const all = db.prepare('SELECT * FROM sales_recruiting_jobs WHERE owner=? ORDER BY rowid DESC');
  const due = db.prepare('SELECT * FROM sales_recruiting_jobs WHERE next<=? AND started IS NULL ORDER BY next LIMIT 1');
  const save = db.prepare('UPDATE sales_recruiting_jobs SET payload=?,next=?,started=? WHERE id=?');
  const candidate = db.prepare('SELECT payload FROM sales_recruiting_candidates WHERE job=? AND id=?');
  const candidates = db.prepare('SELECT payload FROM sales_recruiting_candidates WHERE job=? ORDER BY rowid');
  const upsert = db.prepare('INSERT INTO sales_recruiting_candidates VALUES(?,?,?) ON CONFLICT(job,id) DO UPDATE SET payload=excluded.payload');
  const parse = row => JSON.parse(row.payload);
  const encode = JSON.stringify;
  let running = false;

  function list(owner) {
    return all.all(owner).map(row => {
      const job = parse(row);
      return { id: row.id, name: job.name, project: job.project, interval: job.interval,
        next: row.next, status: job.status, last: job.last, count: candidates.all(row.id).map(parse).filter(item => !item.removed).length,
        issues: job.issues || [] };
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
    if (all.all(owner).some(row => parse(row).project === project)) throw error('Für dieses Projekt existiert bereits ein Job.', 409);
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
    if (!row) throw error('Job nicht gefunden.', 404);
    return row;
  }

  function detail(owner, id) {
    const row = owned(owner, id);
    const job = parse(row);
    const ad = db.prepare('SELECT name FROM sales_recruiting_ads WHERE job=?').get(id);
    return { description: job.description || '', attachment: ad?.name,
      requirements: job.requirements || [], attachmentReadable: job.attachmentReadable,
      candidates: candidates.all(id).map(parse).filter(item => !item.removed).map(item => {
        const { id, name, remote, onsite, available, fit, reason, next, signal, documents, manual } = item;
        return { id, name, remote, onsite, available, fit, reason, next, signal, ...manual,
          documents: Object.entries(documents || {}).map(([key, file]) => ({ key, name: file.name })) };
      }) };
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
      return;
    }
    const manual = { ...item.manual };
    for (const field of ['name','remote','onsite','available','cost','sale','feedback','meeting','next','signal','fit','reason']) {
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
    const row = get.get(id, owner);
    if (!row) throw error('Job nicht gefunden.', 404);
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

  async function processCandidate(row, job, application, issues) {
    const state = candidate.get(row.id, application.id);
    const item = state ? parse(state) : { id: application.id, files: {}, asked: [] };
    if (item.removed) return false;
    item.name = application.name;
    item.documents ||= {};
    const history = application.messages.join('\n');
    for (const file of application.files) {
      if (Object.values(item.documents).some(entry => entry.name === file.name)) continue;
      const bytes = await file.download();
      const pdf = /\.pdf$/i.test(file.name);
      const text = pdf ? (await require('../fibu/pdf').extract(bytes)).text : require('./word-text')(bytes);
      const fileKey = digest(application.id + file.name + digest(bytes)).slice(0, 12);
      db.prepare('INSERT OR IGNORE INTO sales_recruiting_documents VALUES(?,?,?,?)').run(row.id, item.id, fileKey, bytes);
      item.documents[fileKey] = { name: file.name };
      item.files[file.name] = text.slice(0, 40000);
      upsert.run(row.id, item.id, encode(item));
    }
    const cv = Object.values(item.files).join('\n');
    const { remote, onsite, available } = extractDetails(cv + '\n' + history);
    Object.assign(item, { remote: remote ?? item.remote, onsite: onsite ?? item.onsite, available: available ?? item.available });
    const missing = Object.keys(questions).filter(key => !(item.manual?.[key] ?? item[key]));
    const unsent = missing.filter(key => !item.asked.includes(key));
    const review = /budget|preisrahmen|obergrenze|\?/i.test(application.messages.at(-1) || '');
    const evidence = (cv + '\n' + history).toLocaleLowerCase('de');
    const matches = job.requirements.filter(requirement => evidence.includes(requirement.toLocaleLowerCase('de')));
    item.fit = job.requirements.length && evidence.trim() ? Math.max(1, Math.round(10 * matches.length / job.requirements.length)) : '';
    item.reason = job.requirements.length ? 'Begriffstreffer ' + matches.length + '/' + job.requirements.length +
      (matches.length ? ': ' + matches.join(', ') : '') : 'Keine Prüfkriterien hinterlegt.';
    item.next = review ? 'Nachricht prüfen' : missing.length ? 'Angaben offen' : 'Fachlich prüfen';
    item.signal = missing.length || review ? 'Gelb' : 'Grün';
    if (review || !cv) issues.push('Bewerbung ' + item.id + ': ' + (review ? 'Nachricht prüfen.' : 'Kein auswertbarer Lebenslauf.'));
    upsert.run(row.id, item.id, encode(item));
    if (unsent.length && !item.sendUncertain) {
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
    return true;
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
        if (!parse(get.get(row.id, row.owner)).enabled && job.enabled) return false;
        try {
          return await processCandidate(row, job, application, issues);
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
  db.prepare('UPDATE sales_recruiting_jobs SET next=?,started=NULL WHERE started IS NOT NULL').run(Date.now());
  return { list, create, schedule, detail, updateAd, ad, editCandidate, document };
};
