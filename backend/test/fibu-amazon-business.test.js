const test = require('node:test');
const assert = require('node:assert/strict');
const { gzipSync } = require('node:zlib');
const { Zlib: { Zip } } = require('zlibjs/bin/zip.min.js');
const { amazonBusiness, extractPdfs, monthRange } = require('../src/fibu/amazon-business');

const credentials = {
  FIBU_AMAZON_TC_ENABLED: 'true', FIBU_AMAZON_CLIENT_ID: 'test',
  FIBU_AMAZON_CLIENT_SECRET: 'test', FIBU_AMAZON_REFRESH_TOKEN: 'test',
};
const invoice = Buffer.from('%PDF-1.7 synthetic invoice');
const credit = Buffer.from('%PDF-1.7 synthetic credit');
function archive(...entries) {
  const zip = new Zip();
  for (const [name, data] of entries) zip.addFile(data, { filename: Buffer.from(name) });
  return gzipSync(Buffer.from(zip.compress()));
}

test('Amazon source is opt-in and uses German accounting month boundaries', () => {
  assert.equal(amazonBusiness({}), null);
  assert.deepEqual(monthRange('2026-10'), {
    feedStartDate: '2026-09-30T22:00:00.000Z', feedEndDate: '2026-10-31T22:59:59.999Z',
  });
  assert.throws(() => monthRange('2026-13'));
});

test('Amazon ZIP decoding keeps PDF content in memory and rejects invalid payloads', () => {
  const result = extractPdfs(archive(['file.pdf', invoice], ['credit.pdf', credit], ['error.json', Buffer.from('{}')]), 'GZIP');
  assert.deepEqual(result, { pdfs: [invoice, credit], skipped: 1 });
  assert.throws(() => extractPdfs(archive(['false.pdf', Buffer.from('not a pdf')])), /ZIP/);
  assert.throws(() => extractPdfs(archive(['error.json', Buffer.from('{}')])), /keine lesbare PDF/);
});

test('Amazon pages, async report and signed download provide unique PDFs without forwarding credentials', async () => {
  let tokenCalls = 0, polls = 0, creates = 0;
  const orderId = '123-1234567-1234567';
  const entry = { marketplaceId: 'A1PA6795UKMFR9', transactionLineItems: [{ orderId }] };
  const collect = amazonBusiness(credentials, {
    wait: async () => {},
    async fetcher(input, options) {
      const url = new URL(input);
      assert.equal(options.redirect, 'error');
      if (url.hostname === 'api.amazon.com') {
        tokenCalls++;
        assert.equal(options.body.get('grant_type'), 'refresh_token');
        return Response.json({ access_token: 'fixture-token', expires_in: 3600 });
      }
      if (url.hostname.endsWith('.cloudfront.net')) {
        assert.equal(options.headers, undefined);
        return new Response(archive(['invoice.pdf', invoice], ['copy.pdf', invoice], ['credit.pdf', credit]));
      }
      assert.equal(url.hostname, 'eu.business-api.amazon.com');
      assert.equal(options.headers['x-amz-access-token'], 'fixture-token');
      if (url.pathname.endsWith('/transactions')) {
        return Response.json(url.searchParams.get('nextPageToken') === 'b/+'
          ? { transactions: [entry, { ...entry, marketplaceId: 'other' }] }
          : { transactions: [entry], nextPageToken: 'b/+' });
      }
      if (url.pathname.endsWith('/reports')) {
        creates++;
        assert.deepEqual(JSON.parse(options.body), {
          reportType: 'GET_AB_INVOICE_PDF', marketplaceIds: ['A1PA6795UKMFR9'], reportOptions: { orderId },
        });
        return Response.json({ reportId: 'report-id' });
      }
      if (url.pathname.endsWith('/report-id')) {
        return Response.json(++polls === 1 ? { processingStatus: 'IN_PROGRESS' } :
          { processingStatus: 'DONE', reportDocumentId: 'document-id' });
      }
      assert.match(url.pathname, /\/documents\/document-id$/);
      return Response.json({ url: 'https://test.cloudfront.net/signed', compressionAlgorithm: 'GZIP' });
    },
  });
  const received = [];
  assert.deepEqual(await collect('2026-10', async pdf => received.push(pdf)), { imported: 2, skipped: 0, orders: 1 });
  assert.deepEqual(received, [invoice, credit]);
  assert.equal(tokenCalls, 1);
  assert.equal(creates, 1);
  assert.equal(polls, 2);
});

test('Amazon source reaches the existing matching and monthly OneDrive publication flow', async () => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const os = require('node:os');
  const Database = require('better-sqlite3');
  const { PDFDocument } = await import('../vendor/pdf-lib.mjs');
  const { hash } = require('../src/fibu/core');
  const { createStore } = require('../src/fibu/store');
  const { engine } = require('../src/fibu/engine');
  const { cloudWorker } = require('../src/fibu/cloud');
  async function pdf(lines) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([900, 842]);
    lines.forEach((text, i) => page.drawText(text, { x: 30, y: 790 - i * 25, size: 11 }));
    return Buffer.from(await doc.save());
  }
  const bank = await pdf(['TestConsulting CC GmbH', 'DE02120300000000202051',
    'Auszugszeitraum: 01.11.2026 bis 30.11.2026', '12.11.2026 Amazon | INV12345 -100,00 EUR']);
  const receipt = await pdf(['TestConsulting CC GmbH', 'Rechnungssteller: Amazon',
    'Rechnungsnummer: INV12345', 'Gesamtbetrag: 100,00 EUR']);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'astra-amazon-'));
  const db = new Database(':memory:');
  try {
    const store = createStore(db);
    const selected = 'Fibu/2026/11';
    const published = [];
    const ms = {
      connected: () => true, list: async () => [],
      driveList: async () => [{ file: true, name: 'Bank.pdf', size: bank.length }],
      driveDownload: async () => ({ bytes: bank, source: { id: 'bank', eTag: 'fixture' } }),
      async publishReceipts(job) {
        published.push({ folder: job.sourceMonthPath, matched: job.transactions[0].receipts.map(r => r.hash) });
      },
    };
    const worker = engine({ store, config: { mode: 'cloud' }, ms });
    const cloud = cloudWorker({ store, worker, ms, async amazon(month, accept) {
      assert.equal(month, '2026-11');
      await accept(receipt, hash(receipt));
      await accept(receipt, hash(receipt));
      return { imported: 2, skipped: 0, orders: 1 };
    } });
    const c = { root, accountHolder: 'TestConsulting CC GmbH', documentCompanyName: 'TestConsulting CC GmbH',
      iban: 'DE02120300000000202051', cloud: { rootPath: 'Company' } };
    const job = store.enqueue(1, { companyId: 'tc', month: '2026-11', sourceMonthPath: selected, sourceBankName: 'Bank.pdf' });
    await cloud.run(job.id, 1, c);
    assert.deepEqual(published, [{ folder: selected, matched: [hash(receipt)] }]);
    assert.equal(store.get(1, job.id).documents.length, 1);
  } finally {
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
