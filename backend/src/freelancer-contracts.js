const fs = require('node:fs');
const path = require('node:path');

const company = ['TestConsulting CC GmbH', 'Rheinpromenade 13', '40789 Monheim am Rhein'];
const framework = fs.readFileSync(path.join(__dirname, 'freelancer-framework.txt'), 'utf8').trim().split(/\r?\n\s*\r?\n/);
const logoBytes = fs.readFileSync(path.join(__dirname, '..', 'private', 'fragebogen-logo.png'));
const projectFields = {
  reference: 80, client: 180, clientAddress: 240, project: 180, start: 10, end: 10,
  hourlyRate: 16, duties: 5000,
};
const fields = {
  framework: {},
  project: { ...projectFields, contact: 180, notice: 120, dailyRate: 16 },
  service: { ...projectFields, role: 180, scope: 240, frameworkReference: 240, extension: 240 },
};
const optional = new Set(['dailyRate', 'extension']);
const titles = {
  framework: 'Rahmenvertrag für Subunternehmer-Leistungen',
  project: 'Anlage 1: Konditionen des Projektes / Einzelauftrag für den Projektpartner',
  service: 'Leistungsschein',
};
const dates = value => value.split('-').reverse().join('.');
const euro = value => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(Number(value.replace(',', '.')));

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number(value.slice(0, 4)) < 1900) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function parseContract(type, input) {
  if (!Object.hasOwn(fields, type)) return null;
  const values = {};
  for (const [field, length] of Object.entries(fields[type])) {
    const raw = input?.[field] ?? '';
    if (typeof raw !== 'string' || raw.length > length || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(raw)) return null;
    const value = raw.trim().normalize('NFC');
    if (!value && !optional.has(field)) return null;
    if (field.endsWith('Rate') && value && (!/^\d{1,8}(?:[.,]\d{1,2})?$/.test(value) || Number(value.replace(',', '.')) <= 0)) return null;
    values[field] = value;
  }
  if (type !== 'framework' && (!isDate(values.start) || !isDate(values.end) || values.end < values.start)) return null;
  return values;
}

async function contractPdf(type, input, person) {
  const { PDFDocument, StandardFonts, rgb } = await import('../vendor/pdf-lib.mjs');
  const doc = await PDFDocument.create();
  doc.setTitle(titles[type]);
  doc.setAuthor(company[0]);
  const bodyFont = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const logo = await doc.embedPng(logoBytes);
  const supported = new Set(bodyFont.getCharacterSet());
  const blue = rgb(0, .30, .49);
  const gray = rgb(.33, .40, .45);
  const ink = rgb(.10, .16, .21);
  const width = 595.28;
  const left = 44;
  const right = width - left;
  let page, y;
  const draw = (value, x, at, font, size, color = ink) => page.drawText(value, { x, y: at, font, size, color });
  const line = (at, start = left, end = right) => page.drawLine({
    start: { x: start, y: at }, end: { x: end, y: at }, thickness: .6, color: rgb(.72, .79, .84),
  });
  function newPage() {
    page = doc.addPage([width, 841.89]);
    page.drawImage(logo, { x: left, y: 792, ...logo.scale(.27) });
    draw('testconsulting.de', right - 82, 799, bodyFont, 9, gray);
    line(787);
    draw('Rheinpromenade 13 · 40789 Monheim am Rhein · Amtsgericht Düsseldorf · HRB 104452', left, 32, bodyFont, 8, gray);
    draw(String(doc.getPageCount()), right - 12, 32, bold, 8, gray);
    y = 764;
  }
  function wrap(text, font, size, maxWidth) {
    const value = String(text).normalize('NFC').replaceAll('\t', ' ');
    if ([...value].some(char => char !== '\n' && char !== '\r' && !supported.has(char.codePointAt(0)))) {
      throw Object.assign(new Error('Mindestens ein Zeichen kann in der PDF-Schrift nicht dargestellt werden.'), { status: 422 });
    }
    const lines = [];
    for (const paragraph of value.split(/\r?\n/)) {
      let row = '';
      for (const word of paragraph.split(/ +/)) {
        const joined = row ? row + ' ' + word : word;
        if (font.widthOfTextAtSize(joined, size) <= maxWidth) { row = joined; continue; }
        if (row) lines.push(row);
        row = '';
        for (const char of word) {
          if (font.widthOfTextAtSize(row + char, size) > maxWidth) { lines.push(row); row = ''; }
          row += char;
        }
      }
      lines.push(row);
    }
    return lines;
  }
  function write(text, { font = bodyFont, size = 10.5, color = ink, space = 6, keepNext = 0 } = {}) {
    const lines = wrap(text, font, size, right - left);
    const height = size * 1.4;
    if (y - lines.length * height - keepNext < 62 && lines.length * height < 650) newPage();
    for (const row of lines) {
      if (y < 62) newPage();
      if (row) draw(row, left, y, font, size, color);
      y -= height;
    }
    y -= space;
  }
  const heading = title => write(title, { font: bold, size: 12, color: blue, keepNext: 32 });
  const rows = entries => {
    for (const [label, value] of entries) {
      if (!value) continue;
      write(label, { font: bold, size: 9, color: gray, space: 1, keepNext: 20 });
      write(value);
    }
  };
  function pairedRows(pairs) {
    const gap = 22;
    const column = (right - left - gap) / 2;
    for (const pair of pairs) {
      const cells = pair.map(([label, value]) => ({
        labels: wrap(label, bold, 9, column), lines: wrap(value || '—', bodyFont, 10.5, column),
      }));
      const labelHeight = Math.max(...cells.map(cell => cell.labels.length)) * 12;
      const height = labelHeight + Math.max(...cells.map(cell => cell.lines.length)) * 14 + 10;
      if (y - height < 62) newPage();
      cells.forEach((cell, index) => {
        const x = left + index * (column + gap);
        cell.labels.forEach((label, index) => draw(label, x, y - index * 12, bold, 9, gray));
        cell.lines.forEach((value, index) => draw(value, x, y - labelHeight - index * 14, bodyFont, 10.5));
      });
      y -= height;
      line(y + 5);
    }
  }
  function signatures(first, second) {
    const mid = width / 2;
    const sides = [[left, mid - 12, first], [mid + 12, right, second]].map(([x, end, label]) =>
      [x, end, wrap(label, bold, 10, end - x)]);
    if (y < 140 + Math.max(...sides.map(([, , labels]) => labels.length)) * 13) newPage();
    for (const [x, end, labels] of sides) {
      line(y - 47, x, end);
      draw('Ort, Datum und Unterschrift', x, y - 61, bodyFont, 9, gray);
      let rowY = y - 76;
      for (const row of labels) {
        draw(row, x, rowY, bold, 10);
        rowY -= 13;
      }
    }
  }

  const name = person.firstName + ' ' + person.lastName;
  const partner = [person.company, name, person.street, person.postcode + ' ' + person.city, person.country].filter(Boolean);
  newPage();
  write(titles[type], { font: bold, size: 21, color: blue, space: 18 });
  if (type === 'framework') {
    rows([['TestConsulting CC', company.join('\n')], ['Auftragnehmer', partner.join('\n')]]);
    write('Nachfolgend gemeinsam „Parteien“ genannt.');
    for (const [index, block] of framework.entries()) {
      const lastSection = index >= framework.length - 2;
      if (block.startsWith('§')) {
        write(block, { font: bold, size: 12, color: blue, keepNext: lastSection ? 220 : 32 });
      } else write(block);
    }
    signatures('TestConsulting CC GmbH', person.company || name);
  } else {
    const period = dates(input.start) + ' bis ' + dates(input.end);
    if (type === 'project') {
      pairedRows([
        [['TestConsulting Ansprechpartner', company.join('\n')], ['Projektpartner', partner.join('\n')]],
        [['Ansprechpartner', input.contact], ['Eingesetzter Berater', name]],
        [['Beginn des Auftrags', dates(input.start)], ['Ende des Auftrags', dates(input.end)]],
        [['TestConsulting-Projektnummer', input.reference], ['Kündigungsfrist', input.notice]],
        [['Tagessatz (zzgl. USt.)', input.dailyRate && euro(input.dailyRate)], ['Endkunde', input.client]],
        [['Stundensatz (zzgl. USt.)', euro(input.hourlyRate)], ['Adresse des Endkunden', input.clientAddress]],
      ]);
    } else {
      rows([
        ['Leistungsschein-Nr.', input.reference], ['Auftraggeber', input.client + '\n' + input.clientAddress],
        ['Auftragnehmer', company.join('\n')], ['Projektbeginn und -ende', [period, input.extension].filter(Boolean).join(' · ')],
        ['Projektumfang', input.scope], ['Rolle', input.role], ['Mitarbeiter', name],
        ['Konditionen', 'Stundensatz: ' + euro(input.hourlyRate) + ' zzgl. USt.'],
      ]);
    }
    heading('Projekt');
    write(input.project);
    heading(type === 'service' ? 'Projektbeschreibung' : 'Aufgaben');
    write(input.duties);
    if (type === 'service') write('Grundlage und Bestandteil dieses Angebots ist der zwischen den Parteien geschlossene Rahmenvertrag ' + input.frameworkReference + '.');
    signatures(type === 'service' ? input.client : company[0], type === 'service' ? company[0] : person.company || name);
  }
  return Buffer.from(await doc.save());
}

module.exports = { parseContract, contractPdf };
