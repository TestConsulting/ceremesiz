const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const PizZip = require('pizzip');
const createJobs = require('../src/sales/recruiting-jobs');

test('Recruiting-Job fragt fehlende Angaben einmal nach und markiert erst nach der Excel-Ablage', async () => {
  const db = new DatabaseSync(':memory:');
  const sent = [];
  let published;
  const sequence = [];
  const jobs = createJobs({
    db,
    vault: { ready: true, get: () => ({ username: 'test', password: 'test' }) },
    drive: {
      check: async () => {},
      cv: async () => {},
      xlsx: async (owner, folder, name, bytes) => {
        assert.equal(folder, 'Vertrieb/DBA');
        assert.equal(name, 'Bewerberbewertung.xlsx');
        published = new PizZip(bytes).file('xl/worksheets/sheet1.xml').asText();
        sequence.push('excel');
        return '"version"';
      },
    },
    visit: async (job, account, process, finish) => {
      const completed = await process({
        id: '4711', name: 'Test Kandidat', files: [],
        messages: ['Remote: 95 EUR/h\nWie hoch ist das Budget?'],
        reply: async message => sent.push(message),
      });
      await finish();
      if (completed) sequence.push('flag');
    },
  });
  const { id } = jobs.create(1, {
    name: 'DBA', project: 'https://www.freelancermap.de/projekt/dba', folder: 'Vertrieb/DBA', interval: 60,
  });
  assert.throws(() => jobs.schedule(2, id, 'run'), { status: 404 });
  async function run() {
    jobs.schedule(1, id, 'run');
    for (let i = 0; i < 50 && jobs.list(1)[0].status === 'Läuft'; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(jobs.list(1)[0].status, 'Hinweise prüfen');
  }
  await run();
  await run();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Vor-Ort-Stundensatz.*Verfügbarkeit/);
  assert.doesNotMatch(sent[0], /Remote-Stundensatz|Budget/);
  assert.match(published, /<c r="C2"><v>95<\/v><\/c>/);
  assert.match(published, /Nachricht prüfen/);
  assert.deepEqual(sequence, ['excel', 'flag', 'excel', 'flag']);
  assert.equal(jobs.list(1)[0].count, 1);
});
