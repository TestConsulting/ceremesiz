const { randomUUID, createHash } = require('node:crypto');
const { cleanPath } = require('../fibu/onedrive');
const { projectUrl, visitApplications } = require('./freelancermap');
const { workbook, xlsxType } = require('./recruiting-workbook');

const error = (message, status = 400) => Object.assign(new Error(message), { status });
const minute = 60_000;
const questions = {
  remote: 'Ihren Remote-Stundensatz in EUR pro Stunde',
  onsite: 'Ihren Vor-Ort-Stundensatz in EUR pro Stunde',
  available: 'Ihre Verfügbarkeit (frühester Starttermin)',
};
const fileSafe = value => String(value).replace(/[<>:"/\\|?*#%\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 100);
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
    'job TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(job,id));');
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
      return { id: row.id, name: job.name, project: job.project, folder: job.folder, interval: job.interval,
        next: row.next, status: job.status, last: job.last, count: candidates.all(row.id).length,
        issues: job.issues || [], workbook: job.workbook };
    });
  }

  function create(owner, body) {
    const project = projectUrl(body.project);
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 130) : '';
    const folder = cleanPath(typeof body.folder === 'string' ? body.folder.trim() : '');
    const interval = Number(body.interval);
    const requirements = typeof body.requirements === 'string'
      ? body.requirements.split(/\r?\n/).map(line => line.trim().slice(0, 120)).filter(Boolean).slice(0, 30) : [];
    if (!name || !project || !Number.isInteger(interval) || interval < 15 || interval > 10080 ||
        /[<>\"|?*#%]/.test(folder)) throw error('Name, freelancermap-Projektlink, OneDrive-Pfad und Intervall ab 15 Minuten prüfen.');
    if (all.all(owner).some(row => { const existing = parse(row); return existing.project === project || existing.folder.toLowerCase() === folder.toLowerCase(); })) {
      throw error('Für dieses Projekt oder Ablageverzeichnis existiert bereits ein Job.', 409);
    }
    const id = randomUUID();
    const job = { name, project, folder, interval, requirements, status: 'Bereit', workbook: 'Bewerberbewertung.xlsx' };
    db.prepare('INSERT INTO sales_recruiting_jobs VALUES(?,?,?,NULL,NULL)').run(id, owner, encode(job));
    return { id };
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
    if (!drive) throw error('OneDrive für Vertrieb ist auf dem Server nicht verfügbar.', 409);
    if (!vault.ready || !vault.get('sales', 'freelancermap')) throw error('Zugang in der Vertriebskonfiguration hinterlegen.', 409);
    if (action === 'start') job.enabled = true;
    job.status = 'Geplant';
    save.run(encode(job), Date.now(), null, id);
    void tick();
  }

  async function processCandidate(row, job, application, issues) {
    const state = candidate.get(row.id, application.id);
    const item = state ? parse(state) : { id: application.id, files: {}, asked: [] };
    item.name = application.name;
    const history = application.messages.join('\n');
    const folder = fileSafe(application.name);
    if (!folder || folder === '.' || folder === '..') throw Error('Bewerbername kann nicht als Ordner verwendet werden.');
    for (const file of application.files) {
      if (item.files[file.name]) continue;
      const bytes = await file.download();
      const pdf = /\.pdf$/i.test(file.name);
      const text = pdf ? (await require('../fibu/pdf').extract(bytes)).text : require('./word-text')(bytes);
      await drive.cv(row.owner, job.folder, folder, digest(application.id + file.name + digest(bytes)).slice(0, 12) +
        '-' + fileSafe(file.name.replace(/\.[^.]+$/, '')) + (pdf ? '.pdf' : '.docx'), bytes);
      item.files[file.name] = text.slice(0, 40000);
      upsert.run(row.id, item.id, encode(item));
    }
    const cv = Object.values(item.files).join('\n');
    const { remote, onsite, available } = extractDetails(cv + '\n' + history);
    Object.assign(item, { remote: remote ?? item.remote, onsite: onsite ?? item.onsite, available: available ?? item.available });
    const missing = Object.keys(questions).filter(key => item[key] == null);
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
    let etag = job.etag;
    try {
      await drive.check(row.owner, job.folder, job.workbook, etag);
      await visit(job, vault.get('sales', 'freelancermap'), async application => {
        if (!parse(get.get(row.id, row.owner)).enabled && job.enabled) return false;
        try {
          await processCandidate(row, job, application, issues);
          return true;
        } catch {
          issues.push('Bewerbung ' + application.id + ': Verarbeitung oder Versandstatus prüfen.');
          return false;
        }
      }, async () => {
        const entries = candidates.all(row.id).map(parse);
        etag = await drive.xlsx(row.owner, job.folder, job.workbook, workbook(entries), xlsxType, etag);
      });
      job.status = issues.length ? 'Hinweise prüfen' : 'Abgeschlossen';
    } catch (failure) {
      job.status = 'Prüfung erforderlich';
      issues.push(failure.status && failure.status < 500 ? failure.message :
        'Portalabruf oder OneDrive-Ablage konnte nicht abgeschlossen werden.');
    } finally {
      const current = parse(get.get(row.id, row.owner));
      job.enabled = current.enabled;
      job.issues = issues.slice(0, 50);
      job.etag = etag;
      job.last = Date.now();
      save.run(encode(job), job.enabled ? job.last + job.interval * minute : null, null, row.id);
      running = false;
    }
  }

  if (drive) {
    const timer = setInterval(() => { void tick().catch(() => {}); }, 15000);
    timer.unref();
    db.prepare('UPDATE sales_recruiting_jobs SET next=?,started=NULL WHERE started IS NOT NULL').run(Date.now());
  }
  return { list, create, schedule };
};
