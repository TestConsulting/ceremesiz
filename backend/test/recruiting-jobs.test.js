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
  const cv = word('DB2-Datenbankverwaltung');
  const sequence = [];
  const jobs = createJobs({
    db,
    vault: { ready: true, get: () => ({ username: 'test', password: 'test' }) },
    visit: async (job, account, process) => {
      const completed = await process({
        id: '4711', name: 'Test Kandidat', files: [{ name: 'CV.docx', download: async () => cv }],
        messages: ['Remote: 95 EUR/h\nWie hoch ist das Budget?'],
        reply: async message => sent.push(message),
      });
      if (completed) sequence.push('flag');
    },
  });
  const { id } = jobs.create(1, {
    name: 'DBA', project: 'https://www.freelancermap.de/projekt/dba', interval: 60,
  }, { description: 'Originalanzeige', attachment: { name: 'Original.docx', bytes: cv } });
  assert.equal(jobs.detail(1, id).description, 'Originalanzeige');
  assert.deepEqual(jobs.ad(1, id).bytes, cv);
  assert.throws(() => jobs.schedule(2, id, 'run'), { status: 404 });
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
  assert.equal(original.next, 'Nachricht prüfen');
  assert.deepEqual((await jobs.document(1, id, '4711', original.documents[0].key)).bytes, cv);
  jobs.editCandidate(1, id, '4711', { remote: '98,50', feedback: 'Geprüft' });
  await run();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Vor-Ort-Stundensatz.*Verfügbarkeit/);
  assert.doesNotMatch(sent[0], /Remote-Stundensatz|Budget/);
  assert.equal(jobs.detail(1, id).candidates[0].remote, 98.5);
  assert.equal(jobs.detail(1, id).candidates[0].feedback, 'Geprüft');
  assert.deepEqual(sequence, ['flag', 'flag']);
  jobs.editCandidate(1, id, '4711', {}, true);
  jobs.schedule(1, id, 'run');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(jobs.list(1)[0].count, 0);
  assert.deepEqual(sequence, ['flag', 'flag']);
});
