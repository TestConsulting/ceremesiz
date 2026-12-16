const PizZip = require('pizzip');

const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const headers = ['ID', 'Bewerber', 'Remote €/h', 'Vor Ort €/h', 'TC Einkauf', 'Verkauf', 'Marge',
  'Feedback Taner', 'Marge', 'Gespräch geführt?', 'Nächster Schritt', 'Ampel',
  'Fit (1–10)', 'Bewertung / Begründung', 'Verfügbarkeit'];
const namespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relations = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const xml = value => String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function workbook(candidates) {
  const zip = new PizZip();
  const rel = (target, type) => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="' + relations + '/' + type + '" Target="' + target + '"/></Relationships>';
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="' + xlsxType + '.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>');
  zip.file('_rels/.rels', rel('xl/workbook.xml', 'officeDocument'));
  zip.file('xl/_rels/workbook.xml.rels', rel('worksheets/sheet1.xml', 'worksheet'));
  zip.file('xl/workbook.xml', '<workbook xmlns="' + namespace + '" xmlns:r="' + relations +
    '"><sheets><sheet name="Bewerber" sheetId="1" r:id="rId1"/></sheets></workbook>');
  const row = (index, values) => '<row r="' + index + '">' + values.map((value, col) => {
    const ref = String.fromCharCode(65 + col) + index;
    if (col === 8 && index > 1) return '<c r="' + ref + '"><f>IF(AND(ISNUMBER(F' + index +
      '),ISNUMBER(C' + index + ')),F' + index + '-C' + index + ',&quot;&quot;)</f></c>';
    if (typeof value === 'number') return '<c r="' + ref + '"><v>' + value + '</v></c>';
    return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xml(value ?? '') + '</t></is></c>';
  }).join('') + '</row>';
  const rows = candidates.map((candidate, i) => row(i + 2, [
    candidate.id, candidate.name, candidate.remote ?? 'Offen', candidate.onsite ?? 'Offen', '', '', '', '', '', '',
    candidate.next, candidate.signal, candidate.fit, candidate.reason, candidate.available || 'Offen',
  ]));
  zip.file('xl/worksheets/sheet1.xml', '<worksheet xmlns="' + namespace + '">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<cols><col min="1" max="1" width="13" customWidth="1"/><col min="2" max="2" width="26" customWidth="1"/>' +
    '<col min="3" max="13" width="17" customWidth="1"/><col min="14" max="14" width="65" customWidth="1"/>' +
    '<col min="15" max="15" width="24" customWidth="1"/></cols><sheetData>' + row(1, headers) + rows.join('') +
    '</sheetData><autoFilter ref="A1:O' + (rows.length + 1) + '"/></worksheet>');
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { workbook, xlsxType };
