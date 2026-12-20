const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { word } = require('../src/sales/documents');
const createJobs = require('../src/sales/recruiting-jobs');
const { advertisementRequirements } = require('../src/sales/recruiting-requirements');

test('Anforderungen werden aus E-Mail-Text und Word-Anhang zusammengeführt', async () => {
  const ad = { name: 'DBA.docx', bytes: word('Kenntnisse: IBM Db2 LUW, PostgreSQL, MQ') };
  const result = await advertisementRequirements('Projekt mit PostgreSQL und Linux', ad);
  assert.deepEqual(result, { requirements: ['IBM Db2 LUW', 'PostgreSQL', 'Linux', 'MQ'], attachmentReadable: true });
});

test('Recruiting-Job fragt fehlende Angaben einmal nach und bewahrt manuelle Tabellenänderungen', async () => {
  const db = new Database(':memory:');
  const sent = [];
  let incoming = 'Remote: 95 EUR/h\nWie hoch ist das Budget?';
  const cv = word('DB2-Datenbankverwaltung');
  const sequence = [];
  const jobs = createJobs({
    db,
    vault: { ready: true, get: () => ({ username: 'test', password: 'test' }) },
    visit: async (job, account, process) => {
      const completed = await process({
        id: '4711', name: 'Test Kandidat', files: [{ name: 'CV.docx', download: async () => cv }],
        messages: [incoming],
        reply: async message => sent.push(message),
      });
      if (completed) sequence.push('flag');
    },
  });
  const { id } = jobs.create(1, {
    name: 'DBA', project: 'https://www.freelancermap.de/projekt/dba', interval: 60,
  }, { description: 'Originalanzeige', attachment: { name: 'Original.docx', bytes: cv } });
  assert.deepEqual(jobs.create(1, { name:'Duplikat', project:'https://www.freelancermap.de/projekt/dba/?tracking=1', interval:60 },
    { description:'Andere Anzeige' }), { id, name:'DBA', existing:true });
  assert.equal(jobs.list(1).length, 1);
  assert.equal(jobs.detail(1, id).description, 'Originalanzeige');
  assert.deepEqual(jobs.ad(1, id).bytes, cv);
  assert.throws(() => jobs.schedule(2, id, 'run'), { status: 404 });
  const custom = 'custom-00000000-0000-0000-0000-000000000001';
  const columns = jobs.getColumns(1);
  jobs.configure(1, [...columns, { id: custom, label: 'Standort', hint: 'Wohnort | Einsatzbasis', enabled: true }]);
  jobs.editJob(1, id, { name: 'DBA Entwicklung', project:'https://www.freelancermap.de/projekt/dba',
    interval: 90, hiddenColumns: ['feedback'] });
  assert.equal(jobs.list(1)[0].name, 'DBA Entwicklung');
  assert.deepEqual(jobs.detail(1, id).hiddenColumns, ['feedback']);
  async function run() {
    jobs.schedule(1, id, 'run');
    for (let i = 0; i < 50 && jobs.list(1)[0].status === 'Läuft'; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(jobs.list(1)[0].status, 'Hinweise prüfen');
  }
  await run();
  jobs.updateAd(1, id, 'DBA Ausschreibung', { name: 'Ausschreibung.docx', bytes: cv });
  assert.equal(jobs.detail(1, id).description, 'DBA Ausschreibung');
  assert.deepEqual(jobs.ad(1, id).bytes, cv);
  const [original] = jobs.detail(1, id).candidates;
  assert.equal(original.remote, 95);
  assert.equal(original.update, 'new');
  assert.equal(jobs.list(1)[0].unread, 1);
  const originalSeq = original.updateSeq;
  assert.equal(original.communication, true);
  assert.deepEqual(jobs.markSeen(1, id, '4711', originalSeq), { unread: 0, acknowledged: true });
  assert.equal(jobs.list(1)[0].unread, 0);
  assert.equal(original.next, 'Nachricht prüfen');
  assert.deepEqual((await jobs.document(1, id, '4711', original.documents[0].key)).bytes, cv);
  const attachment = { name:'Ergänzung.docx', bytes:word('Zusätzlicher Lebenslauf') };
  await assert.rejects(jobs.uploadDocument(2, id, '4711', attachment), { status:404 });
  const manual = await jobs.uploadDocument(1, id, '4711', attachment);
  assert.deepEqual(await jobs.uploadDocument(1, id, '4711', attachment), manual);
  assert.deepEqual(await jobs.document(1, id, '4711', manual.key), attachment);
  jobs.editCandidate(1, id, '4711', { remote: '98,50', feedback: 'Geprüft' });
  await run();
  assert.equal(jobs.detail(1, id).candidates[0].documents.length, 2);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Vor-Ort-Stundensatz.*Verfügbarkeit/);
  assert.doesNotMatch(sent[0], /Remote-Stundensatz|Budget/);
  assert.equal(jobs.detail(1, id).candidates[0].remote, 98.5);
  assert.equal(jobs.detail(1, id).candidates[0].feedback, 'Geprüft');
  assert.equal(jobs.list(1)[0].unread, 0);
  incoming += '\nWohnort: Neuss';
  await run();
  assert.equal(jobs.detail(1, id).candidates[0][custom], 'Neuss');
  assert.equal(jobs.detail(1, id).candidates[0].update, 'updated');
  assert.deepEqual(jobs.markSeen(1, id, '4711', originalSeq), { unread: 1, acknowledged: false });
  assert.equal(jobs.list(1)[0].unread, 1);
  assert.deepEqual(jobs.markSeen(1, id, '4711', jobs.detail(1, id).candidates[0].updateSeq), { unread: 0, acknowledged: true });
  const reversed = jobs.getColumns(1).map(column => column.id).reverse();
  assert.deepEqual(jobs.reorder(1, reversed).map(column => column.id), reversed);
  assert.deepEqual(jobs.detail(1, id).columns.map(column => column.id), reversed);
  assert.deepEqual(sequence, ['flag', 'flag', 'flag']);
  jobs.editCandidate(1, id, '4711', {}, true);
  jobs.schedule(1, id, 'run');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(jobs.list(1)[0].count, 0);
  assert.deepEqual(sequence, ['flag', 'flag', 'flag']);
  jobs.archive(1, id);
  assert.deepEqual(jobs.list(1), []);
  assert.throws(() => jobs.schedule(1, id, 'run'), { status: 404 });
});

test('Portalflag erst nach erfolgreicher CV-Prüfung und Speicherung, auch bei erneutem Abruf', async () => {
  const db = new Database(':memory:');
  const cv = word('Projektleitung und IT-Infrastruktur');
  const marked = [];
  let available = false;
  const jobs = createJobs({
    db,
    vault: { ready: true, get: () => ({}) },
    visit: async (job, account, process) => {
      const entries = [
        ['1', []],
        ['2', [{ name: 'CV.docx', download: async () => Buffer.from('unlesbar') }]],
        ['3', [{ name: 'CV.docx', download: async () => {
          if (!available) throw Error('Download fehlgeschlagen');
          return cv;
        } }]],
      ];
      for (const [id, files] of entries) {
        const ready = await process({ id, name: 'Test ' + id, files, messages: [], reply: async () => {} });
        if (ready) {
          const [document] = jobs.detail(1, jobId).candidates.find(entry => entry.id === id).documents;
          assert.deepEqual((await jobs.document(1, jobId, id, document.key)).bytes, cv);
          marked.push(id);
        }
      }
    },
  });
  const { id: jobId } = jobs.create(1, {
    name: 'CV-Prüfung', project: 'https://www.freelancermap.de/projekt/cv-pruefung', interval: 60,
  });
  async function run() {
    jobs.schedule(1, jobId, 'run');
    for (let i = 0; i < 50 && jobs.list(1)[0].status === 'Läuft'; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(jobs.list(1)[0].status, 'Hinweise prüfen');
  }
  await run();
  assert.deepEqual(marked, []);
  assert.equal(jobs.detail(1, jobId).candidates.length, 3);
  available = true;
  await run();
  assert.deepEqual(marked, ['3']);
});

test('Windows-Helfer erhält die Markierungsfreigabe erst nach abgeschlossenem CV-Import', async t => {
  const db = new Database(':memory:');
  const jobs = createJobs({ db, vault: {} });
  const doc = word('Lebenslauf mit Projektleitung und Ausbildung');
  const guided = require('../src/sales/guided-recruiting')(jobs, ({ name, content }) => ({
    attachment: typeof content === 'string' ? { name, bytes: Buffer.from(content, 'base64') } : undefined,
  }));
  const express = require('express');
  const app = express();
  app.use('/guided', guided.router);
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await require('node:events').once(server, 'listening');
  const { id } = jobs.create(1, {
    name: 'Geführt', project: 'https://www.freelancermap.de/projekt/gefuehrt', interval: 60,
  });
  const { launchUrl } = guided.start(1, id);
  const authorization = 'Bearer ' + new URL(launchUrl).pathname.slice(1);
  function post(action, body, auth = authorization) {
    return fetch('http://127.0.0.1:' + server.address().port + '/guided/' + action, {
      method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
  }
  assert.equal((await post('claim', {}, 'Bearer invalid')).status, 401);
  assert.equal((await post('claim', {})).status, 200);
  assert.equal((await post('claim', {})).status, 409);
  assert.equal((await post('ready', {})).status, 200);
  const entry = { id: '4711', name: 'Testperson', messages: [], files: [] };
  assert.deepEqual(await (await post('candidate', entry)).json(), { mark: false });
  entry.files = [{ name: 'CV.docx', content: doc.toString('base64') }];
  assert.deepEqual(await (await post('candidate', { ...entry, missingAttachments: true })).json(), { mark: false });
  assert.deepEqual(await (await post('candidate', entry)).json(), { mark: true });
  const [cv] = jobs.detail(1, id).candidates[0].documents;
  assert.deepEqual((await jobs.document(1, id, '4711', cv.key)).bytes, doc);
  assert.equal((await post('finish', {})).status, 200);
  assert.equal((await post('candidate', entry)).status, 401);
});

test('Manuelle Bewerber sind im gewählten Job bearbeitbar', () => {
  const jobs = createJobs({ db: new Database(':memory:'), vault: {} });
  const { id } = jobs.create(1, {
    name: 'Manuell', project: 'https://www.freelancermap.de/projekt/manuell', interval: 60,
  });
  assert.throws(() => jobs.createCandidate(1, id, '   '), { status: 400 });
  assert.throws(() => jobs.createCandidate(2, id, 'Testperson'), { status: 404 });
  const person = jobs.createCandidate(1, id, '  Testperson  ');
  assert.match(person.id, /^manual-/);
  assert.deepEqual(jobs.editCandidate(1, id, person.id, { fit: '8', next: 'Termin klären' }),
    { fit: 8, next: 'Termin klären' });
  assert.throws(() => jobs.markUnread(2, id, person.id), { status: 404 });
  const marked = jobs.markUnread(1, id, person.id);
  assert.equal(marked.update.kind, 'manual');
  assert.equal(marked.unread, 1);
  assert.deepEqual(jobs.markUnread(1, id, person.id), marked);
  assert.equal(jobs.detail(1, id).candidates[0].update, 'manual');
  assert.deepEqual(jobs.markSeen(1, id, person.id, marked.update.seq), { unread: 0, acknowledged: true });
  assert.deepEqual(jobs.detail(1, id).candidates.map(entry => [entry.name, entry.fit, entry.documents]), [
    ['Testperson', 8, []],
  ]);
});
