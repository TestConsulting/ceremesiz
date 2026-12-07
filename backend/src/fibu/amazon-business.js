const { gunzipSync, inflateRawSync, crc32 } = require('node:zlib');
const { setTimeout: delay } = require('node:timers/promises');
const { hash } = require('./core');

const API = 'https://eu.business-api.amazon.com';
const TOKEN_URL = 'https://api.amazon.com/auth/o2/token';
const MARKETPLACE = 'A1PA6795UKMFR9';
const REPORTS = '/reports/2021-09-30';
const LIMIT = 32 * 1024 * 1024;
const PDF = Buffer.from('%PDF-');
const zipError = () => Error('Amazon-Bericht enthält kein unterstütztes ZIP-Archiv.');

function extractPdfs(bytes, compression) {
  if (compression && compression !== 'GZIP') throw Error('Amazon meldet eine unbekannte Berichtskompression.');
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes, { maxOutputLength: LIMIT });
  if (bytes.subarray(0, 5).equals(PDF)) return { pdfs: [bytes], skipped: 0 };
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > bytes.length || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length
      || bytes.readUInt32LE(end + 4) !== 0) throw zipError();
  const count = bytes.readUInt16LE(end + 10);
  const central = bytes.readUInt32LE(end + 16);
  if (count > 200 || count !== bytes.readUInt16LE(end + 8) || central + bytes.readUInt32LE(end + 12) !== end) throw zipError();
  let cursor = central, size = 0, skipped = 0;
  const pdfs = [];
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50) throw zipError();
    const flags = bytes.readUInt16LE(cursor + 8);
    const method = bytes.readUInt16LE(cursor + 10);
    const checksum = bytes.readUInt32LE(cursor + 16);
    const packed = bytes.readUInt32LE(cursor + 20);
    const unpacked = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const offset = bytes.readUInt32LE(cursor + 42);
    const name = bytes.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    cursor += 46 + nameLength + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
    if (cursor > end) throw zipError();
    if (!/\.pdf$/i.test(name)) { if (!name.endsWith('/')) skipped++; continue; }
    size += unpacked;
    if (size > LIMIT || !unpacked || flags & 1 || offset + 30 > central || bytes.readUInt32LE(offset) !== 0x04034b50) throw zipError();
    const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28);
    if (start + packed > central || ![0, 8].includes(method)) throw zipError();
    const chunk = bytes.subarray(start, start + packed);
    const pdf = method === 0 ? chunk : inflateRawSync(chunk, { maxOutputLength: unpacked });
    if (pdf.length !== unpacked || crc32(pdf) !== checksum || !pdf.subarray(0, 5).equals(PDF)) throw zipError();
    pdfs.push(pdf);
  }
  if (cursor !== end || !pdfs.length) throw Error('Amazon-Bericht enthält keine lesbare PDF.');
  return { pdfs, skipped };
}

function monthRange(month) {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw Error('Ungültiger Amazon-Prüfmonat.');
  const formatter = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Berlin', timeZoneName: 'longOffset' });
  const first = new Date(month + '-01T00:00:00Z');
  const next = new Date(first);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const boundary = date => {
    const offset = formatter.formatToParts(date).find(part => part.type === 'timeZoneName').value.slice(3);
    return new Date(date.toISOString().slice(0, 19) + offset).getTime();
  };
  return { feedStartDate: new Date(boundary(first)).toISOString(), feedEndDate: new Date(boundary(next) - 1).toISOString() };
}

async function boundedBody(response, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > max) throw Error('Amazon-Antwort überschreitet das Größenlimit.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function amazonBusiness(env = process.env, { fetcher = fetch, wait = delay } = {}) {
  if (env.FIBU_AMAZON_TC_ENABLED !== 'true') return null;
  const credentials = {
    grant_type: 'refresh_token', client_id: env.FIBU_AMAZON_CLIENT_ID,
    client_secret: env.FIBU_AMAZON_CLIENT_SECRET, refresh_token: env.FIBU_AMAZON_REFRESH_TOKEN,
  };
  let access, validUntil = 0;
  const lastRequest = new Map();
  async function request(url, options = {}, max = 4 * 1024 * 1024) {
    const response = await fetcher(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) {
      await response.body?.cancel();
      const error = Error('Amazon Business HTTP ' + response.status + '.');
      error.httpStatus = response.status;
      throw error;
    }
    return boundedBody(response, max);
  }
  async function token() {
    if (Date.now() < validUntil) return access;
    if (Object.values(credentials).some(value => !value)) throw Error('Amazon-Zugangsdaten fehlen.');
    const data = JSON.parse(await request(TOKEN_URL, { method: 'POST', body: new URLSearchParams(credentials) }));
    if (typeof data.access_token !== 'string' || !Number.isFinite(data.expires_in)) throw Error('Amazon-Anmeldung lieferte kein gültiges Zugriffstoken.');
    access = data.access_token;
    validUntil = Date.now() + Math.max(0, data.expires_in - 60) * 1000;
    return access;
  }
  async function api(route, operation, body) {
    const method = body === undefined ? 'GET' : 'POST';
    const interval = operation === 'poll' ? 15000 : 10000;
    for (let attempt = 0; ; attempt++) {
      await wait(Math.max(0, (lastRequest.get(operation) || 0) + interval - Date.now()));
      lastRequest.set(operation, Date.now());
      try {
        return JSON.parse(await request(API + route, {
          method, headers: { 'x-amz-access-token': await token(), 'Content-Type': 'application/json', Accept: 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        }));
      } catch (error) {
        if (error.httpStatus !== 429 || attempt >= 2) throw error;
      }
    }
  }
  const id = value => {
    if (typeof value !== 'string' || !/^[\w-]{1,200}$/.test(value)) throw Error('Amazon meldet eine ungültige Berichtskennung.');
    return value;
  };
  return async function collect(month, accept, checkpoint = async () => {}) {
    const query = new URLSearchParams(monthRange(month));
    const orders = new Set(), pages = new Set(), seen = new Set();
    let skipped = 0, imported = 0;
    do {
      await checkpoint();
      const page = await api('/reconciliation/2021-01-08/transactions?' + query, 'transactions');
      if (!Array.isArray(page.transactions)) throw Error('Amazon lieferte keine Transaktionsliste.');
      for (const transaction of page.transactions) {
        if (transaction.marketplaceId !== MARKETPLACE) continue;
        for (const item of transaction.transactionLineItems || []) {
          if (/^\d{3}-\d{7}-\d{7}$/.test(item.orderId)) orders.add(item.orderId);
        }
      }
      if (!page.nextPageToken) break;
      if (typeof page.nextPageToken !== 'string' || pages.has(page.nextPageToken) || pages.size >= 99) throw Error('Amazon-Transaktionsseiten konnten nicht vollständig gelesen werden.');
      pages.add(page.nextPageToken);
      query.set('nextPageToken', page.nextPageToken);
    } while (true);

    for (const orderId of orders) {
      await checkpoint();
      try {
        const report = await api(REPORTS + '/reports', 'create', {
          reportType: 'GET_AB_INVOICE_PDF', marketplaceIds: [MARKETPLACE], reportOptions: { orderId },
        });
        let reportDocumentId;
        for (let poll = 0; poll < 6; poll++) {
          await checkpoint();
          const status = await api(REPORTS + '/reports/' + id(report.reportId), 'poll');
          if (status.processingStatus === 'DONE') { reportDocumentId = id(status.reportDocumentId); break; }
          if (!['IN_QUEUE', 'IN_PROGRESS'].includes(status.processingStatus)) break;
        }
        if (!reportDocumentId) { skipped++; continue; }
        const document = await api(REPORTS + '/documents/' + reportDocumentId, 'document');
        const url = new URL(document.url);
        if (url.protocol !== 'https:' || url.username || url.password || url.port ||
            !/^[a-z0-9-]+\.cloudfront\.net$/.test(url.hostname)) throw Error('Amazon-Berichtsziel ist nicht freigegeben.');
        const { pdfs, skipped: other } = extractPdfs(await request(url, {}, LIMIT), document.compressionAlgorithm);
        skipped += other;
        for (const pdf of pdfs) {
          const digest = hash(pdf);
          if (seen.has(digest)) continue;
          await accept(pdf, digest);
          seen.add(digest);
          imported++;
        }
      } catch (error) {
        await checkpoint();
        if ([401, 403, 429].includes(error.httpStatus)) throw error;
        skipped++;
      }
    }
    return { imported, skipped, orders: orders.size };
  };
}

module.exports = { amazonBusiness, extractPdfs, monthRange };
