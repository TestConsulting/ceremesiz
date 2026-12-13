const { randomUUID } = require('node:crypto');
const PizZip = require('pizzip');
const Docxtemplater = require('docxtemplater');
const inspectModule = require('docxtemplater/js/inspect-module');

const contractTypes = ['framework', 'project', 'service'];
const maxTemplateSize = 5 * 1024 * 1024;
const docxType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const validKey = key => /^[\p{L}][\p{L}\p{N}_]{0,59}$/u.test(key)
  && !['constructor', 'prototype'].includes(key);
const combinedName = 'Freelancer_Vorname, Freelancer_Nachname';
const nameKeys = ['Freelancer_Vorname', 'Freelancer_Nachname'];
const canonicalKey = key => /^eingesetzter_lunde$/i.test(key) ? 'Eingesetzter_Kunde' : key;

function checkZip(bytes) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > bytes.length || bytes.readUInt32LE(end + 4) !== 0 ||
      end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length) throw Error('Ungültiges DOCX-Archiv.');
  const count = bytes.readUInt16LE(end + 10);
  let cursor = bytes.readUInt32LE(end + 16), size = 0;
  if (count > 500 || count !== bytes.readUInt16LE(end + 8) ||
      cursor + bytes.readUInt32LE(end + 12) !== end) throw Error('Ungültiges DOCX-Archiv.');
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50) throw Error('Ungültiges DOCX-Archiv.');
    size += bytes.readUInt32LE(cursor + 24);
    if (size > 32 * 1024 * 1024) throw Error('Die entpackte Vorlage ist zu groß.');
    cursor += 46 + bytes.readUInt16LE(cursor + 28) + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
  }
  if (cursor !== end) throw Error('Ungültiges DOCX-Archiv.');
}

function openDocx(bytes) {
  checkZip(bytes);
  const zip = new PizZip(bytes);
  if (!zip.file('word/document.xml') ||
      !zip.file('[Content_Types].xml')?.asText().includes('application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml') ||
      Object.keys(zip.files).some(name => /vbaProject|^word\/(?:embeddings|activeX)\//i.test(name))) {
    throw Error('Bitte eine DOCX-Datei ohne Makros oder eingebettete Objekte hochladen.');
  }
  for (const rel of zip.file(/\.rels$/i)) {
    for (const tag of rel.asText().matchAll(/<(?:\w+:)?Relationship\b[^>]*>/gi)) {
      if (/\bTargetMode\s*=\s*["']External["']/i.test(tag[0]) &&
          !/\bType\s*=\s*["']http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/hyperlink["']/i.test(tag[0])) {
        throw Error('Die Vorlage enthält extern nachgeladene Dokumentbestandteile.');
      }
    }
  }
  return zip;
}

function compile(bytes) {
  const zip = openDocx(bytes);
  const inspector = inspectModule();
  const doc = new Docxtemplater(zip, {
    delimiters: { start: '{{', end: '}}' }, linebreaks: true, errorLogging: false, modules: [inspector],
    parser(tag) {
      if (tag.trim() === combinedName) return { get: data => nameKeys.map(key => data[key] || '').filter(Boolean).join(' ') };
      const key = canonicalKey(tag.trim());
      if (!validKey(key)) throw Error('Platzhalter müssen die Form {{Firma}} haben.');
      return { get: data => Object.hasOwn(data, key) ? data[key] : '' };
    },
  });
  const tags = inspector.getStructuredTags();
  if (tags.some(tag => tag.module || (tag.value?.trim() !== combinedName && !validKey(tag.value?.trim() || '')))) throw Error('Nur einfache Platzhalter wie {{Firma}} werden unterstützt.');
  const variables = [...new Set(tags.flatMap(tag => tag.value.trim() === combinedName ? nameKeys : [canonicalKey(tag.value.trim())]))];
  if (!variables.length || variables.length > 100) throw Error('Die Vorlage muss 1 bis 100 unterschiedliche Platzhalter enthalten.');
  return { doc, variables };
}

const serviceRichPrefix = 'astra-service:1:';
const serviceDescriptionKeys = new Set(['leistungsscheinprojektbeschreibung', 'projektbeschreibung', 'leistungsbeschreibung', 'scope']);

function richServiceBlocks(value) {
  try {
    const blocks = JSON.parse(value.slice(serviceRichPrefix.length));
    if (Array.isArray(blocks) && blocks.every(block =>
      Array.isArray(block) && ['', 'ul', 'ol'].includes(block[0]) &&
      block.slice(1).every(run => Array.isArray(run) && run.length === 2 &&
        Number.isInteger(run[0]) && run[0] >= 0 && run[0] <= 3 &&
        typeof run[1] === 'string' && !/[\x00-\x1f\x7f\ufffe\uffff]/.test(run[1])))) return blocks;
  } catch { /* Eingabeformat wird vom Aufrufer geprüft. */ }
  return null;
}

function renderContractDocx(type, doc, values) {
  const input = { ...values };
  const formatted = new Map();
  if (type === 'service') {
    for (const [key, value] of Object.entries(input)) {
      if (!serviceDescriptionKeys.has(key.toLowerCase().replace(/[^a-z]/g, '')) || !value.startsWith(serviceRichPrefix)) continue;
      const blocks = richServiceBlocks(value);
      if (!blocks) return null;
      const marker = 'ASTRARICH' + randomUUID().replaceAll('-', '');
      formatted.set(marker, blocks);
      input[key] = marker;
    }
  }
  doc.render(input);
  if (!formatted.size) return doc.toBuffer();

  const zip = doc.getZip();
  const escapeXml = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  for (const part of zip.file(/^word\/.*\.xml$/)) {
    const original = part.asText();
    if (![...formatted.keys()].some(marker => original.includes(marker))) continue;
    const rendered = original.replace(/<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g, run => {
      const match = [...formatted.keys()].find(marker => run.includes(marker));
      if (!match) return run;
      const originalProps = run.match(/<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0] || '';
      const base = originalProps.replace(/^<w:rPr>|<\/w:rPr>$/g, '').replace(/<w:(?:b|bCs|i|iCs)\b[^>]*\/>/g, '');
      const formattedRun = (style, body) => '<w:r><w:rPr>' + base +
        '<w:b w:val="' + Number(Boolean(style & 1)) + '"/><w:i w:val="' + Number(Boolean(style & 2)) +
        '"/></w:rPr>' + body + '</w:r>';
      const textRun = (style, value) => formattedRun(style, '<w:t xml:space="preserve">' + escapeXml(value) + '</w:t>');
      let number = 0;
      const fragment = formatted.get(match).map(([list, ...runs], index) => {
        if (list !== 'ol') number = 0;
        const prefix = list === 'ul' ? '• ' : list === 'ol' ? (++number + '. ') : '';
        return (index ? formattedRun(0, '<w:br/>') : '') + (prefix ? textRun(0, prefix) : '') +
          runs.map(([style, value]) => textRun(style, value)).join('');
      }).join('');
      return run.replace(match, () => '</w:t></w:r>' + fragment + '<w:r>' + originalProps + '<w:t xml:space="preserve">');
    });
    zip.file(part.name, rendered);
  }
  return doc.toBuffer();
}

function contractTemplates(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS freelancer_contract_templates (
    type TEXT PRIMARY KEY, version INTEGER NOT NULL, name TEXT NOT NULL, updated TEXT NOT NULL,
    variables TEXT NOT NULL, content BLOB NOT NULL
  )`);
  const find = db.prepare('SELECT * FROM freelancer_contract_templates WHERE type = ?');
  const save = db.prepare(`INSERT INTO freelancer_contract_templates VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(type) DO UPDATE SET version=excluded.version, name=excluded.name,
    updated=excluded.updated, variables=excluded.variables, content=excluded.content`);
  const readVariables = row => [...new Set(JSON.parse(row.variables).map(canonicalKey))];
  const metadata = row => row && { version: row.version, name: row.name, updated: row.updated, variables: readVariables(row) };
  const replace = db.transaction((type, expected, name, bytes, variables) => {
    const old = find.get(type);
    if ((old?.version || 0) !== expected) return null;
    const version = expected + 1, updated = new Date().toISOString();
    save.run(type, version, name, updated, JSON.stringify(variables), bytes);
    const previous = old ? readVariables(old) : [];
    return { version, name, updated, variables, added: variables.filter(key => !previous.includes(key)),
      removed: previous.filter(key => !variables.includes(key)) };
  });
  return { find, metadata, replace };
}

module.exports = { compile, renderContractDocx, openDocx, contractTemplates, contractTypes, docxType, maxTemplateSize, validKey };
