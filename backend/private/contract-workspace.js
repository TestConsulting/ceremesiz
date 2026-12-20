/* global BOOT, esc, head, contractKey, contractPersonKeys, contractRecordValues, contractRecord, manualEmployeeForm, bindManualEmployeeForm, bdApplyFormat, bdFormats */
'use strict';

const workspaceTypes = { framework: 'Rahmenvertrag', project: 'Projekteinzelvertrag', service: 'Leistungsschein' };
const workspaceStatuses = { draft: 'Entwurf', complete: 'Erledigt', sent: 'Zur Signatur versandt', signed: 'Signiert' };
const serviceNumberOrder = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
const workspacePerson = {
  Freelancer_Firmenname: 'company', Freelancer_Vorname: 'firstName', Freelancer_Nachname: 'lastName',
  Freelancer_Strasse_Hausnummer: 'street', Freelancer_Ort: 'city', Freelancer_PLZ: 'postcode',
};
const workspaceLegacy = {
  Freelancer_Beginn_des_Auftrages: ['Datum_Auftragsbeginn', 'Beginn_des_Auftrages', 'Auftragsbeginn', 'Datum_Auftragsstart', 'Projektbeginn', 'start'],
  Freelancer_Ende_des_Auftrages: ['Datum_Auftragsende', 'Ende_des_Auftrages', 'Auftragsende', 'Projektende', 'end'],
  Freelancer_Stundensatz: ['Stundensatz', 'hourlyRate'],
  Freelancer_Tagessatz: ['Tagessatz', 'dailyRate'],
  Freelancer_Projektbeschreibung: ['Projektbeschreibung', 'project'],
  Freelancer_Aufgaben: ['Aufgaben', 'duties'],
  Endkunde_Firmenname: ['Eingesetzter_Kunde', 'Eingesetzter_Lunde', 'Endkunde', 'client'],
  Endkunde_Strasse_Hausnummer: ['Kunde_Adresse', 'Adresse_des_Endkunden', 'clientAddress'],
  Endkunde_PLZ: ['Kunde_PLZ'],
  Endkunde_Ort: ['Kunde_Ort'],
  Projektnummer: ['TestConsulting_Projektnummer', 'reference'],
  Leistungsschein_Nummer: ['Leistungsnachweis_Nummer', 'Leistungsschein_Nr', 'Leistungsscheinnummer', 'referenz', 'reference'],
  Leistungsschein_Projekt: ['Projekt', 'Projektbezeichnung'],
  Leistungsschein_Projektbeschreibung: ['Projektbeschreibung', 'Leistungsbeschreibung', 'scope'],
  Leistungsschein_Projektbeginn_Projektende: ['Projektzeitraum', 'Zeitraum'],
  Leistungsschein_Rolle: ['Rolle', 'role'],
  Leistungsschein_Konditionen: ['Konditionen'],
  Leistungsschein_Datum: ['Datum', 'Ausstellungsdatum'],
};
function workspaceFieldId(type, key) {
  const normalized = contractKey(key);
  const person = workspacePerson[key] || contractPersonKeys[normalized];
  if (person) return 'person:' + person;
  const legacy = Object.entries(workspaceLegacy).find(([field, aliases]) =>
    (type === 'service' ? !field.startsWith('Freelancer_') && field !== 'Projektnummer' : !field.startsWith('Leistungsschein_')) &&
    [field, ...aliases].some(alias => contractKey(alias) === normalized));
  return legacy ? contractKey(legacy[0]) : normalized;
}

function workspaceValue(type, key, values) {
  if (!values) return undefined;
  if (Object.hasOwn(values, key)) return values[key];
  const id = workspaceFieldId(type, key);
  const alias = Object.keys(values).find(source => workspaceFieldId(type, source) === id);
  return alias === undefined ? undefined : values[alias];
}

const workspaceLabel = key => key.replaceAll('_', ' ');
const serviceCopyReview = new Set([
  'leistungsscheinnummer', 'leistungsscheinprojektbeginnprojektende', 'leistungsscheindatum',
  'leistungsscheinprojektbeginn', 'leistungsscheinprojektende', 'projektbeginn', 'projektende', 'start', 'end',
]);

function serviceCopyValues(values) {
  return {
    ...Object.fromEntries(Object.entries(values).filter(([key]) => workspaceFieldId('service', key) !== 'leistungsscheinnummer')),
    Leistungsschein_Nummer: '',
  };
}
const reusableProjectFields = new Set(Object.keys(workspaceLegacy)
  .filter(key => !key.startsWith('Leistungsschein_')).map(contractKey));

const reusableServiceFields = new Set([...Object.keys(workspaceLegacy)
  .filter(key => key.startsWith('Leistungsschein_') || key.startsWith('Endkunde_')), 'Endkunde_Kurzname'].map(contractKey));

const contractDate = iso => iso.split('-').reverse().join('.');

function periodLabel(period) {
  if (period?.start && period.end) return contractDate(period.start) + ' – ' + contractDate(period.end);
  if (period?.start) return 'ab ' + contractDate(period.start);
  if (period?.end) return 'bis ' + contractDate(period.end);
  return 'Zeitraum offen';
}

function latestServiceDocument(documents) {
  return documents.filter(doc => doc.type === 'service').sort((a, b) => {
    const latestA = a.period?.end || a.period?.start || '';
    const latestB = b.period?.end || b.period?.start || '';
    return latestB.localeCompare(latestA) ||
      (b.period?.start || '').localeCompare(a.period?.start || '') ||
      b.created.localeCompare(a.created);
  })[0];
}
const serviceRichPrefix = 'astra-service:1:';
const serviceTextTools = [0, 1, 4, 5];

function serviceDescriptionHtml(value) {
  let blocks;
  if (value.startsWith(serviceRichPrefix)) {
    try {
      const parsed = JSON.parse(value.slice(serviceRichPrefix.length));
      if (Array.isArray(parsed) && parsed.every(block => Array.isArray(block) &&
          block.slice(1).every(run => Array.isArray(run) && typeof run[1] === 'string'))) blocks = parsed;
    } catch { /* Alte Klartextwerte bleiben bearbeitbar. */ }
  }
  if (!Array.isArray(blocks)) {
    blocks = value.split(/\r?\n/).map(line => {
      const match = /^\s*([•-]|\d+\.)[ \t]+(.*)$/.exec(line);
      return match ? [/^\d/.test(match[1]) ? 'ol' : 'ul', [0, match[2]]] : ['', [0, line]];
    });
  }
  let html = '', openList = '';
  for (const [kind, ...runs] of blocks) {
    const list = kind === 'ul' || kind === 'ol' ? kind : '';
    if (list !== openList) {
      if (openList) html += '</' + openList + '>';
      if (list) html += '<' + list + '>';
      openList = list;
    }
    const text = runs.map(([style, value]) => {
      let result = esc(value);
      if (style & 1) result = '<strong>' + result + '</strong>';
      if (style & 2) result = '<em>' + result + '</em>';
      return result;
    }).join('');
    html += list ? '<li>' + (text || '<br>') + '</li>' : '<div>' + (text || '<br>') + '</div>';
  }
  return html + (openList ? '</' + openList + '>' : '');
}

function serviceDescriptionValue(input) {
  const blocks = [];
  let runs = [], kind = '';
  function flush() {
    blocks.push([kind, ...runs]);
    runs = [];
  }
  function visit(node, style = 0, list = '') {
    if (node.nodeType === Node.TEXT_NODE) {
      const lines = node.nodeValue.replace(/\r/g, '').split('\n');
      lines.forEach((line, index) => {
        if (index) flush();
        const text = line.replace(/\t/g, ' ').replace(/[\x00-\x1f\x7f]/g, '');
        if (!text) return;
        const previous = runs.at(-1);
        if (previous?.[0] === style) previous[1] += text;
        else runs.push([style, text]);
      });
      return;
    }
    const tag = node.nodeName;
    if (tag === 'BR') { flush(); return; }
    if (tag === 'UL' || tag === 'OL') {
      if (runs.length) flush();
      for (const child of node.childNodes) visit(child, style, tag.toLowerCase());
      return;
    }
    const block = ['LI', 'DIV', 'P'].includes(tag);
    if (block && runs.length) flush();
    const previousKind = kind, length = blocks.length;
    if (tag === 'LI') kind = list;
    if (tag === 'B' || tag === 'STRONG') style |= 1;
    if (tag === 'I' || tag === 'EM') style |= 2;
    for (const child of node.childNodes) visit(child, style, list);
    if (block && (runs.length || blocks.length === length)) flush();
    kind = previousKind;
  }
  for (const child of input.childNodes) visit(child);
  if (runs.length) flush();
  while (blocks.length && blocks.at(-1).length === 1) blocks.pop();
  return blocks.length ? serviceRichPrefix + JSON.stringify(blocks) : '';
}

function formatTaskLines(input, numbered) {
  const { value, selectionStart, selectionEnd } = input;
  const start = selectionStart === 0 ? 0 : value.lastIndexOf('\n', selectionStart - 1) + 1;
  const endOfLine = value.indexOf('\n', Math.max(start, selectionEnd - Number(selectionEnd > selectionStart)));
  const end = endOfLine === -1 ? value.length : endOfLine;
  const original = value.slice(start, end).split('\n');
  let index = 0;
  const result = original.map(line => {
    if (!line.trim() && original.length > 1) return '';
    const prefix = numbered ? (++index + '. ') : '• ';
    return prefix + line.replace(/^\s*(?:(?:[•*–-]|\d+\.)[ \t]+)/, '');
  }).join('\n');
  if (value.length - (end - start) + result.length > input.maxLength) return;
  input.setRangeText(result, start, end, 'select');
  input.focus();
  if (!value.slice(start, end)) input.setSelectionRange(start + result.length, start + result.length);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const workspaceOptions = (options, selected) => Object.entries(options).map(([id, name]) =>
  '<option value="' + esc(id) + '"' + (id === selected ? ' selected' : '') + '>' + esc(name) + '</option>').join('');

const employmentLabels = { freelancer: 'Freelancer', employee: 'Angestellt' };
const contractFileTypes = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

async function workspaceRequest(path, { method = 'GET', body, file, pdf = false } = {}) {
  const response = await fetch('/api/freelancers' + path, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': file ? contractFileTypes[file.name.split('.').pop().toLowerCase()] : 'application/json',
      'X-CSRF-Token': BOOT.csrfToken },
    body: file ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw Error(error.error || 'Anfrage fehlgeschlagen (' + response.status + ').');
  }
  return pdf ? response.blob() : response.json();
}

function viewContractWorkspace(settings = false) {
  const main = document.querySelector('#main');
  main.innerHTML = head(null, settings ? 'Einstellungen' : 'TestConsulting',
    settings ? 'Vorlagen-Konfiguration' : 'Vertragsverwaltung')
    + '<section class="panel contract-workspace"><p role="status">Lädt …</p><div data-workspace></div></section>';
  const shell = main.querySelector('.contract-workspace');
  const message = shell.querySelector('[role=status]');
  const content = shell.querySelector('[data-workspace]');
  let records = [], documents = [], recordId = '', section = 'records', filter = '', search = '', statusFilter = '', generation = 0;
  let serviceOrder = 'ascending';
  let frameUrl, frameOwner, observer;
  const clearPreview = () => {
    if (frameUrl) URL.revokeObjectURL(frameUrl);
    frameUrl = undefined;
    frameOwner = undefined;
  };
  observer = new MutationObserver(() => {
    if (shell.isConnected) return;
    generation++;
    clearPreview();
    observer.disconnect();
  });
  observer.observe(main, { childList: true });
  const scene = html => {
    clearPreview();
    message.textContent = '';
    content.innerHTML = html;
    return ++generation;
  };
  const button = (action, label, value = '') => '<button type="button" class="btn" data-action="' +
    action + '" data-value="' + esc(value) + '">' + esc(label) + '</button>';
  const icons = {
    open: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>',
    rename: '<path d="M4 20h16M6 16l2.5-.5L19 5l-3-3L5.5 12.5 5 16h1ZM14 4l3 3"/>',
    edit: '<path d="M12 5H5v15h15v-7m-9 2 1-4 7-7 3 3-7 7-4 1Z"/>',
    done: '<path d="m5 12 4 4L19 6"/>',
    delete: '<path d="M3 6h18M9 6V3h6v3m4 0-1 14H6L5 6m5 4v6m4-6v6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    onedrive: '<path fill="#0862ac" stroke="none" d="M3 16a5 5 0 0 1 5-5 6.5 6.5 0 0 1 12 2 3.5 3.5 0 0 1-.5 7H7a4 4 0 0 1-4-4Z"/><path fill="#35a8ee" stroke="none" d="M3 16a5 5 0 0 1 5-5l11.5 9H7a4 4 0 0 1-4-4Z"/>',
    move: '<circle cx="9" cy="5" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="19" r="1"/>',
  };
  const driveCheck = '<circle cx="18" cy="17" r="5.5" fill="#087648" stroke="white"/><path d="m15.7 17 1.5 1.5 3-3" stroke="white"/>';
  function docAction(action, label, doc, pressed) {
    return '<button type="button" class="contract-doc-action' + (action === 'done' ? ' contract-done' : '') +
      '" title="' + label + '" aria-label="' + label + '" data-action="' + action + '" data-value="' + esc(doc.id) + '"' +
      (pressed === undefined ? '' : ' aria-pressed="' + pressed + '"') +
      (action === 'move' ? ' draggable="true" aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"' : '') +
      '><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      icons[action] + '</svg></button>';
  }
  function documentStatus(doc) {
    return '<label class="contract-status" data-state="' + esc(doc.status) + '"><select aria-label="Dokumentstatus" data-status="' +
      esc(doc.id) + '">' + workspaceOptions(workspaceStatuses, doc.status) + '</select></label>';
  }
  const canDeleteDocument = doc => Boolean(doc && (doc.uploaded || doc.status === 'draft'));
  function documentActions(doc, fromServices = false) {
    return '<div class="contract-doc-toolbar">' + docAction('open', 'Ansehen', doc) +
      (fromServices && !doc.uploaded ? docAction('plus', 'Neuen Leistungsschein aus diesem erstellen', doc) : '') +
      (fromServices ? docAction('onedrive', 'In OneDrive ablegen', doc) : '') +
      docAction('rename', doc.type === 'service' ? 'Leistungsschein bearbeiten' : 'Dateiname und Zeitraum bearbeiten', doc) +
      (!doc.uploaded && /\.docx$/i.test(doc.filename) ? docAction('edit', 'Word-Fassung bearbeiten', doc) : '') +
      (canDeleteDocument(doc) ? docAction('delete', doc.uploaded ? 'Hochgeladene Datei löschen' : 'Entwurf löschen', doc) : '') +
      docAction('done', 'Arbeiten abgeschlossen', doc, Boolean(doc.done)) + '</div>';
  }
  function pairedFileRow(doc, format) {
    const isWord = format === 'DOCX';
    return '<div class="contract-file-row"><span class="contract-file-label" data-format="' + format + '">' + format +
      '</span><div class="contract-file-title"><span class="contract-file-name" title="' + esc(doc.filename) + '">' +
      esc(doc.filename) + '</span>' + driveIndicator(doc) + '</div><div class="contract-file-actions">' +
      docAction('open', format + ' ansehen', doc) +
      docAction('rename', format + ' umbenennen', doc) +
      (isWord && !doc.uploaded ? docAction('edit', 'Word-Fassung bearbeiten', doc) : '') +
      '<a class="contract-doc-action" href="/api/freelancers/contract-history/' + encodeURIComponent(doc.id) +
      '/download" download title="' + format + ' herunterladen" aria-label="' + format + ' herunterladen">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">' +
      '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg></a></div></div>';
  }
  const signatureBadge = '<span class="contract-status contract-status-static" data-state="signed">Signiert</span>';
  function pairedFiles(doc, signedPdf) {
    return '<div class="contract-file-pair">' + pairedFileRow(doc, 'DOCX') + pairedFileRow(signedPdf, 'PDF') + '</div>';
  }
  function driveStatus(doc) {
    if (!doc.driveUploadedAt) return 'Offen';
    return doc.driveCurrent && doc.driveFilename === doc.filename ? 'Hochgeladen' : 'Änderung offen';
  }
  function driveIndicator(doc) {
    if (driveStatus(doc) !== 'Hochgeladen') return '';
    return '<span class="contract-drive-indicator" role="img" aria-label="In OneDrive hochgeladen" title="In OneDrive hochgeladen">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      icons.onedrive + driveCheck + '</svg></span>';
  }
  function docCard(doc, movable = false) {
    const format = /\.pdf$/i.test(doc.filename) ? 'PDF' : 'DOCX';
    const signedPdf = doc.signedPdfId && documents.find(item => item.id === doc.signedPdfId);
    const period = doc.period?.start || doc.period?.end ? doc.period : signedPdf?.period;
    const fileActions = signedPdf ? pairedFiles(doc, signedPdf) :
      format === 'DOCX' ? '<div class="contract-actions">' + button('upload-signature', 'Signiertes PDF hinzufügen', doc.id) +
      '<input hidden type="file" accept=".pdf" data-document-file="' + esc(doc.type) + '" data-signed-for="' + esc(doc.id) + '"></div>' :
      doc.uploaded ? '<div class="contract-actions">' + button('link-signature', 'Mit Vertrag verknüpfen', doc.id) + '</div>' : '';
    const date = esc(new Date(doc.created).toLocaleDateString('de-DE'));
    return '<article class="contract-doc' + (signedPdf ? ' contract-doc-paired' : '') + '" data-document-id="' + esc(doc.id) +
      '"><div class="contract-doc-top">' + (signedPdf ? '<small>' + date + '</small>' :
        '<span class="contract-file-icon" data-format="' + format + '" aria-label="' + format +
        '"><span aria-hidden="true">' + format + '</span></span>') +
      (movable ? docAction('move', 'Dokument verschieben (ziehen oder Pfeiltasten)', doc) : '') +
      (signedPdf ? signatureBadge : documentStatus(doc)) + '</div>' +
      '<div class="contract-doc-info">' + (signedPdf ? '' : '<div class="contract-file-title"><strong>' + esc(doc.filename) + '</strong>' + driveIndicator(doc) + '</div><small>' +
      (doc.uploaded ? 'Hochgeladen · ' : '') + date + '</small>') +
      '<span class="contract-period" data-empty="' + !(period?.start || period?.end) + '">' + esc(periodLabel(period)) + '</span></div>' +
      fileActions + '<div class="contract-drive"><span>OneDrive</span>' +
      docAction('onedrive', 'In OneDrive ablegen', doc) + '</div>' +
      (signedPdf ? '<div class="contract-doc-toolbar">' + button('unlink-signature', 'PDF-Zuordnung lösen', doc.id) +
        docAction('done', 'Arbeiten abgeschlossen', doc, Boolean(doc.done)) + '</div>' : documentActions(doc)) + '</article>';
  }

  function serviceTable(services, recordsById) {
    if (!services.length) return '';
    const direction = serviceOrder === 'ascending' ? 1 : -1;
    const sorted = [...services].sort((a, b) => {
      if (!a.serviceNumber || !b.serviceNumber) return Number(!a.serviceNumber) - Number(!b.serviceNumber);
      return direction * serviceNumberOrder.compare(a.serviceNumber, b.serviceNumber);
    });
    return '<div class="contract-table-scroll"><table class="contract-service-table"><thead><tr>' +
      '<th scope="col" aria-sort="' + serviceOrder + '"><button class="contract-sort" type="button" data-action="sort-services">' +
      'Leistungsscheinnummer <span aria-hidden="true">' + (direction > 0 ? '↑' : '↓') + '</span></button></th>' +
      '<th scope="col">Projektmitarbeiter</th><th scope="col">Dokument</th>' +
      '<th scope="col">Zeitraum</th><th scope="col">Status</th><th scope="col">Aktionen</th></tr></thead><tbody>' +
      sorted.map(doc => '<tr><td class="contract-service-number">' + (doc.serviceNumber ? esc(doc.serviceNumber) : '–') +
        '</td><td>' + button('person', recordsById.get(doc.recordId).name, doc.recordId) +
        '</td><td class="contract-service-filename">' + (doc.signedPdf ? pairedFiles(doc, doc.signedPdf) :
          '<div class="contract-file-title"><strong>' + esc(doc.filename) + '</strong>' + driveIndicator(doc) + '</div><small>' + (doc.uploaded ? 'Hochgeladen · ' : '') +
          esc(new Date(doc.created).toLocaleDateString('de-DE')) + '</small>') +
        '</td><td><span class="contract-period" data-empty="' + !(doc.period?.start || doc.period?.end) + '">' +
        esc(periodLabel(doc.period)) + '</span></td><td>' + (doc.signedPdf ? signatureBadge : documentStatus(doc)) + '</td><td>' +
        (doc.signedPdf ? '<div class="contract-doc-toolbar">' +
          (!doc.uploaded ? docAction('plus', 'Neuen Leistungsschein aus diesem erstellen', doc) : '') +
          button('unlink-signature', 'PDF-Zuordnung lösen', doc.id) +
          docAction('done', 'Arbeiten abgeschlossen', doc, Boolean(doc.done)) + '</div>' : documentActions(doc, true)) +
        '</td></tr>').join('') +
      '</tbody></table></div>';
  }

  async function load() {
    ({ records, documents } = await workspaceRequest('/workspace'));
  }
  function dashboard() {
    recordId = '';
    const inServices = section === 'services';
    scene('<header class="contract-toolbar"><div class="contract-tabs" aria-label="Ansicht">' +
      '<button class="btn" type="button" data-action="records" aria-pressed="' + !inServices + '">Projektmitarbeiter</button>' +
      '<button class="btn" type="button" data-action="services" aria-pressed="' + inServices + '">Leistungsscheine</button>' +
      '</div>' + (inServices ? button('new-service', '+ Leistungsschein') : button('add-person', '+ Projektmitarbeiter')) + '</header>' +
      '<div class="contract-filter"><label>Suche <input type="search" data-search placeholder="' +
      (inServices ? 'Nummer, Name, E-Mail oder Dateiname' : 'Name oder E-Mail') + '" value="' + esc(search) + '"></label>' +
      '<label>Beschäftigungsart <select data-filter>' + workspaceOptions({ '': 'Alle', ...employmentLabels }, filter) +
      '</select></label>' + (inServices ? '<label>Dokumentstatus <select data-status-filter>' +
        workspaceOptions({ '': 'Alle', ...workspaceStatuses }, statusFilter) + '</select></label>' : '') + '</div>' +
      '<div data-results></div>');
    renderResults();
  }
  function personContractSummary(entries) {
    const doc = latestServiceDocument(entries);
    return '<div class="contract-record-summary" aria-label="Letzter Leistungsschein"' +
      (doc ? ' title="' + esc(doc.filename) + '"' : '') + '><span class="contract-overview-period">' +
      (doc ? esc(periodLabel(doc.period)) : '–') + '</span><span class="contract-status" data-state="' +
      esc(doc?.status || 'missing') + '">' + esc(doc ? workspaceStatuses[doc.status] : 'Fehlt') + '</span></div>';
  }
  function renderResults() {
    const results = content.querySelector('[data-results]');
    const query = search.trim().toLocaleLowerCase('de');
    const included = value => String(value ?? '').toLocaleLowerCase('de').includes(query);
    const candidates = records.filter(record => !filter || record.category === filter);
    const byId = new Map(candidates.map(record => [record.id, record]));
    const matchesPerson = record => included(record.name) || included(record.email);
    const people = candidates.filter(matchesPerson);
    const documentsById = new Map(documents.map(doc => [doc.id, doc]));
    const allServices = documents.filter(doc => doc.type === 'service' && !doc.signedForId).map(doc => {
      const signedPdf = documentsById.get(doc.signedPdfId);
      return signedPdf ? { ...doc, signedPdf, status: 'signed',
        serviceNumber: doc.serviceNumber || signedPdf.serviceNumber,
        period: doc.period?.start || doc.period?.end ? doc.period : signedPdf.period } : doc;
    });
    const services = allServices.filter(doc => {
      const record = byId.get(doc.recordId);
      return record && (!statusFilter || doc.status === statusFilter) &&
        (matchesPerson(record) || included(doc.filename) || included(doc.serviceNumber) ||
          Boolean(doc.signedPdf && included(doc.signedPdf.filename)));
    });
    const data = section === 'services' ? services : people;
    const documentsByRecord = new Map();
    for (const doc of allServices) {
      if (!documentsByRecord.has(doc.recordId)) documentsByRecord.set(doc.recordId, []);
      documentsByRecord.get(doc.recordId).push(doc);
    }
    results.innerHTML = '<p class="contract-result-count" role="status">' + data.length +
      (section === 'services' ? (data.length === 1 ? ' Leistungsschein' : ' Leistungsscheine') :
        ' Projektmitarbeiter gefunden') + '</p>' +
      (section === 'services' ? serviceTable(services, byId) :
        people.map(record => '<article class="contract-person-row"><div class="contract-person-info">' +
          '<span class="contract-initials" aria-hidden="true">' + esc(record.name.split(/\s+/).slice(0, 2).map(part => part[0] || '').join('')) +
          '</span><div>' + button('person', record.name, record.id) +
          (record.email ? '<small>' + esc(record.email) + '</small>' : '') + '</div></div>' +
          '<span class="contract-tag" data-kind="' + esc(record.category) + '">' + employmentLabels[record.category] + '</span>' +
          personContractSummary(documentsByRecord.get(record.id) || []) +
          button('person', 'Öffnen', record.id) + '</article>').join('')) +
      (data.length ? '' : '<p class="contract-empty">Keine Treffer.</p>');
  }
  function createService() {
    if (!records.length) {
      message.textContent = 'Lege zuerst einen Projektmitarbeiter an.';
      return;
    }
    scene('<div class="contract-actions">' + button('back', 'Zurück zu den Leistungsscheinen') + '<h2>Neuer Leistungsschein</h2></div>' +
      '<form class="contract-document-details"><label for="service-person">Projektmitarbeiter</label><select id="service-person" name="person" required>' +
      workspaceOptions({ '': 'Auswählen', ...Object.fromEntries(records.map(record =>
        [record.id, record.email ? record.name + ' · ' + record.email : record.name])) }, '') +
      '</select><button class="btn primary" type="submit">Leistungsschein erstellen</button></form>');
    const form = content.querySelector('form');
    form.elements.person.focus();
    form.onsubmit = async event => {
      event.preventDefault();
      recordId = form.elements.person.value;
      try { await editor('service', undefined, 0, { fromServices: true }); }
      catch (error) { message.textContent = error.message; }
    };
  }
  function addPerson() {
    scene(button('back', 'Übersicht') + manualEmployeeForm());
    const form = content.querySelector('form');
    bindManualEmployeeForm(form, message, async id => {
      await load();
      if (form.isConnected) person(id);
    }, dashboard);
    form.elements.firstName.focus();
  }
  function person(id) {
    const selected = records.find(record => record.id === id);
    if (!selected) return dashboard();
    recordId = id;
    scene('<div class="contract-actions">' + button('back', 'Übersicht') +
      '<label>Projektmitarbeiter <select data-person>' + workspaceOptions(Object.fromEntries(records.map(record =>
        [record.id, record.name])), id) + '</select></label><label>Beschäftigungsart <select data-category>' +
      workspaceOptions(employmentLabels, selected.category) + '</select></label>' +
      '<span class="contract-tag" data-current-category data-kind="' + esc(selected.category) + '">' + employmentLabels[selected.category] + '</span></div>' +
      Object.entries(workspaceTypes).map(([type, label]) => {
        const cards = documents.filter(doc => doc.type === type && doc.recordId === id && !doc.signedForId)
          .sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER));
        return '<section class="contract-lane"><header><h2>' + label + ' <span class="contract-lane-count">' + cards.length + '</span></h2>' +
          '<div class="contract-actions">' + button('upload-document', 'Datei hochladen', type) + button('new', '+ Erstellen', type) +
          '<input hidden type="file" accept=".pdf,.docx" data-document-file="' + type + '"></div></header>' +
          '<div class="contract-cards" data-lane-type="' + type + '">' +
          (cards.map(doc => docCard(doc, cards.length > 1)).join('') || '<p class="contract-empty">Keine Dokumente vorhanden.</p>') + '</div></section>';
      }).join(''));
  }
  function settingsHome() {
    scene(Object.entries(workspaceTypes).map(([type, label]) => '<section class="contract-lane"><header><h2>' +
      label + '</h2>' + button('configure', 'Vorlagen bearbeiten', type) + '</header><p>Standardwerte und Word-Vorschau</p></section>').join(''));
  }
  async function showPdf(frame, request, report) {
    const owner = {};
    frameOwner = owner;
    try {
      const pdf = await request;
      if (!frame.isConnected || frameOwner !== owner) return;
      clearPreview();
      frameUrl = URL.createObjectURL(pdf);
      frame.src = frameUrl + '#view=FitH&navpanes=0';
      report.textContent = '';
    } catch (error) {
      if (frame.isConnected && frameOwner === owner) report.textContent = error.message;
    }
  }
  async function openDocument(id) {
    scene(button('back', recordId ? 'Zurück zu den Dokumenten' : 'Übersicht') +
      ' <a class="btn" href="/api/freelancers/contract-history/' + encodeURIComponent(id) +
      '/download">Dokument herunterladen</a><p data-preview-status>PDF wird geladen …</p><iframe title="Dokumentvorschau"></iframe>');
    await showPdf(content.querySelector('iframe'), workspaceRequest('/workspace/documents/' + id + '/pdf', { pdf: true }),
      content.querySelector('[data-preview-status]'));
  }
  function linkSignature(pdf) {
    const choices = documents.filter(doc => doc.type === pdf.type && doc.recordId === pdf.recordId &&
      /\.docx$/i.test(doc.filename) && !doc.signedPdfId);
    scene('<div class="contract-actions">' + button('back-doc-details', 'Zurück') + '<h2>Signiertes PDF zuordnen</h2></div>' +
      '<p>' + esc(pdf.filename) + '</p>' + (choices.length ? '<form class="contract-document-details">' +
        '<label>Word-Dokument <select name="wordId" required>' + workspaceOptions({
          '': 'Vertrag auswählen', ...Object.fromEntries(choices.map(doc => [doc.id, doc.filename + ' · ' +
            periodLabel(doc.period) + ' · ' + new Date(doc.created).toLocaleString('de-DE')])),
        }, '') + '</select></label><p role="alert" data-link-error></p>' +
        '<button type="submit" class="btn primary">Dateien verknüpfen</button></form>' :
        '<p>Für diese Akte gibt es kein freies Word-Dokument dieses Typs.</p>'));
    const form = content.querySelector('form');
    if (!form) return;
    form.onsubmit = async event => {
      event.preventDefault();
      const submit = form.querySelector('[type=submit]');
      submit.disabled = true;
      try {
        await saveSignature(form.elements.wordId.value, pdf.id, form);
      } catch (error) {
        form.querySelector('[data-link-error]').textContent = error.message;
      } finally { submit.disabled = false; }
    };
  }
  async function saveSignature(wordId, pdfId, control) {
    await workspaceRequest('/workspace/documents/' + wordId + '/signature', { method: 'PUT', body: { pdfId } });
    await load();
    if (control.isConnected) {
      redraw();
      message.textContent = pdfId ? 'Signiertes PDF mit dem Word-Dokument verknüpft.' : 'PDF wird wieder als eigene Karte angezeigt.';
    }
  }
  function openDrive(doc) {
    const linked = documents.find(item => item.id === doc.signedPdfId);
    const files = linked ? [doc, linked] : [doc];
    const dialog = document.createElement('dialog');
    dialog.className = 'contract-drive-dialog';
    dialog.setAttribute('aria-labelledby', 'contract-drive-title');
    dialog.innerHTML = '<form><h2 id="contract-drive-title">In OneDrive ablegen</h2>' +
      '<nav class="contract-drive-path" aria-label="OneDrive-Pfad" data-drive-path></nav>' +
      '<div class="contract-drive-folders" aria-label="Unterordner" data-subfolders></div>' +
      '<fieldset><legend>Dateien für den Upload</legend>' + files.map(file =>
      '<label><input type="checkbox" name="file" value="' + esc(file.id) + '"' +
      (driveStatus(file) === 'Hochgeladen' ? '' : ' checked') + '> <b>' + esc(file.filename) +
      '</b> · <span data-drive-status>' + driveStatus(file) + '</span>' + (file.driveUploadedAt ? '<small>Zuletzt abgelegt unter ' +
      esc('03. Vertragswesen' + (file.driveFolder ? '/' + file.driveFolder : '') + '/' + file.driveFilename) + '</small>' : '') + '</label>').join('') +
      '</fieldset><p role="status"></p><div class="contract-actions">' +
      '<button type="button" class="btn" data-close>Abbrechen</button><button type="submit" class="btn primary" disabled>Upload bestätigen</button></div></form>';
    shell.append(dialog);
    const form = dialog.querySelector('form');
    const breadcrumbs = dialog.querySelector('[data-drive-path]');
    const subfolders = dialog.querySelector('[data-subfolders]');
    const feedback = dialog.querySelector('[role=status]');
    const confirm = form.querySelector('[type=submit]');
    let folder = '01. Kunden/05.RCI Banque. S.A/2026';
    let working = false, lookup = 0, folderReady = false;
    function folderButton(label, path) {
      const control = document.createElement('button');
      control.type = 'button';
      control.textContent = label;
      control.onclick = () => void browse(path);
      return control;
    }
    function folderMessage(text) {
      const note = document.createElement('p');
      note.setAttribute('role', 'status');
      note.textContent = text;
      subfolders.replaceChildren(note);
    }
    async function browse(relative, moveFocus = true) {
      const request = ++lookup;
      folder = relative;
      folderReady = false;
      confirm.disabled = true;
      const parts = relative ? relative.split('/') : [];
      const links = ['03. Vertragswesen', ...parts].map((name, index) => {
        if (index !== parts.length) return folderButton(name + ' ›', parts.slice(0, index).join('/'));
        const current = document.createElement('span');
        current.setAttribute('aria-current', 'location');
        current.tabIndex = -1;
        current.textContent = name;
        return current;
      });
      breadcrumbs.replaceChildren(...links);
      if (moveFocus) links.at(-1).focus();
      feedback.textContent = '';
      folderMessage('Ordner werden geladen …');
      try {
        const { folders } = await workspaceRequest('/workspace/onedrive/folders?folder=' + encodeURIComponent(relative));
        if (request !== lookup || !dialog.open) return;
        const rows = folders.sort((a, b) => a.localeCompare(b, 'de')).map(name => {
          const row = folderButton(name, [relative, name].filter(Boolean).join('/'));
          row.insertAdjacentHTML('afterbegin', '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 19V5h7l3 3h8v11z"/></svg>');
          return row;
        });
        if (rows.length) subfolders.replaceChildren(...rows);
        else folderMessage('Keine Unterordner');
        folderReady = true;
        confirm.disabled = false;
      } catch (error) {
        if (request !== lookup || !dialog.open) return;
        folderMessage(error.message);
      }
    }
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.oncancel = event => { if (working) event.preventDefault(); };
    dialog.onclose = () => dialog.remove();
    form.onsubmit = async event => {
      event.preventDefault();
      if (working) return;
      if (!folderReady) return;
      const relative = folder;
      const selected = new FormData(form).getAll('file');
      if (!selected.length) { feedback.textContent = 'Wähle mindestens eine Datei.'; return; }
      working = true;
      for (const control of form.elements) control.disabled = true;
      feedback.textContent = 'Upload läuft …';
      const results = [];
      let failed = false;
      for (const file of files.filter(item => selected.includes(item.id))) {
        try {
          const result = await workspaceRequest('/workspace/documents/' + file.id + '/onedrive', {
            method: 'POST', body: { folder: relative, confirmed: true },
          });
          results.push(file.filename + (result.current ? ' hochgeladen.' : ' hochgeladen. Die aktuelle Fassung wurde inzwischen geändert.'));
          const checkbox = form.querySelector('input[value="' + CSS.escape(file.id) + '"]');
          checkbox.checked = !result.current;
          checkbox.closest('label').querySelector('[data-drive-status]').textContent = result.current ? 'Hochgeladen' : 'Änderung offen';
        } catch (error) {
          failed = true;
          results.push(file.filename + ' · ' + error.message);
        }
      }
      try {
        await load();
        if (dialog.isConnected) redraw();
      } catch (error) { results.push(error.message); }
      working = false;
      for (const control of form.elements) control.disabled = false;
      feedback.textContent = results.join(' ');
      if (!failed) dialog.querySelector('[data-close]').textContent = 'Schließen';
    };
    dialog.showModal();
    void browse(folder, false);
  }
  function editDocumentDetails(doc) {
    const { start = '', end = '', manual } = doc.period || {};
    scene('<div class="contract-actions">' + button('back-doc-details', 'Zurück') + '<h2>Dokument bearbeiten</h2></div>' +
      '<form class="contract-document-details"><label>Dateiname <input name="filename" maxlength="125" required value="' +
      esc(doc.filename) + '"></label>' +
      (doc.type === 'service' ? '<label>Leistungsscheinnummer <input name="serviceNumber" maxlength="120" value="' +
        esc(doc.serviceNumber || '') + '"></label>' : '') +
      '<div class="contract-filter"><label>Vertragsbeginn <input type="date" name="start" value="' +
      esc(start) + '"></label><label>Vertragsende <input type="date" name="end" value="' + esc(end) + '"></label></div>' +
      '<p class="contract-field-hint">' + (doc.uploaded ? 'Der Zeitraum wird auf der Karte angezeigt.' :
        'Leere Datumsfelder verwenden den Zeitraum aus dem Vertrag.') + '</p>' +
      '<button class="btn" type="submit">Speichern</button></form>');
    const form = content.querySelector('form');
    form.onsubmit = async event => {
      event.preventDefault();
      event.submitter.disabled = true;
      try {
        const body = Object.fromEntries(new FormData(form));
        if (!manual && body.start === start && body.end === end) body.start = body.end = '';
        if (!doc.serviceNumberManual && body.serviceNumber === doc.serviceNumber) delete body.serviceNumber;
        const previousName = doc.filename;
        Object.assign(doc, await workspaceRequest('/workspace/documents/' + doc.id + '/details', { method: 'PUT', body }));
        if (doc.filename !== previousName) doc.driveCurrent = false;
        if (form.isConnected) { redraw(); message.textContent = 'Dokumentdaten gespeichert.'; }
      } catch (error) { message.textContent = error.message; }
      finally { event.submitter.disabled = false; }
    };
  }
  async function editor(type, draftId, selectedVersion, { fromServices = false, sourceId } = {}) {
    const selectedRecord = recordId;
    const run = scene('<p>Vorlagen werden geladen …</p>');
    const [templates, config, details, draft, source] = await Promise.all([
      workspaceRequest('/workspace/templates/' + type),
      workspaceRequest('/contract-config/' + type),
      settings ? null : workspaceRequest('/records/' + selectedRecord),
      draftId ? workspaceRequest('/contract-history/' + draftId) : null,
      sourceId ? workspaceRequest('/contract-history/' + sourceId) : null,
    ]);
    if (run !== generation || !shell.isConnected) return;
    let active = templates.find(item => item.version === (selectedVersion ?? draft?.templateVersion))
      || templates.find(item => draft && item.variables.every(key => Object.hasOwn(draft.values, key)))
      || templates.find(item => item.version === 0) || templates[0];
    const existingDocument = documents.find(doc => doc.id === draftId);
    let timer;
    const reuseSources = documents.filter(doc => doc.type === type && !doc.signedForId &&
      (type === 'project' || type === 'service' || (doc.recordId === selectedRecord && !doc.uploaded)));
    const namesById = new Map(records.map(record => [record.id, record.name]));
    const normalizeSearch = value => value.toLocaleLowerCase('de').normalize('NFD').replace(/\p{M}/gu, '');
    const reuseLabels = reuseSources.map(doc => [doc.id, [
      doc.filename, namesById.get(doc.recordId), doc.serviceNumber, new Date(doc.created).toLocaleDateString('de-DE'),
      workspaceStatuses[doc.status], type === 'service' && doc.uploaded ? 'Hochgeladen' : '',
    ].filter(Boolean).join(' · ')]);
    const reuseOptions = (query, selected) => {
      const terms = normalizeSearch(query).trim().split(/\s+/);
      const matches = reuseLabels.filter(([, label]) => terms.every(term => normalizeSearch(label).includes(term)));
      return workspaceOptions({ '': matches.length ? 'Auswählen' : 'Keine passenden Dokumente',
        ...Object.fromEntries(matches) }, selected);
    };
    scene('<div class="contract-actions">' + (fromServices ? button('services', 'Zurück zu den Leistungsscheinen') : button('back', 'Zurück')) +
      '<h2>' + workspaceTypes[type] + '</h2>' + (fromServices && details ? '<span>' + esc(details.name) + '</span>' : '') +
      '</div><div class="contract-actions"><label>Word-Vorlage <select data-template>' +
      templates.map(item => '<option value="' + item.version + '"' + (item === active ? ' selected' : '') + '>' + esc(item.name) + '</option>').join('') +
      '</select></label>' + (draft ? button('current-layout', 'Aktuelles Layout übernehmen') : '') +
      (!settings && !draftId ? (type === 'service' ?
        '<label>Leistungsscheine suchen <input type="search" data-reuse-search placeholder="Name, Datei oder Nummer"></label>' : '') +
        '<label>Aus vorhandenem Dokument <select data-reuse>' + reuseOptions('', '') + '</select></label><a class="btn" target="_blank" rel="noopener" data-reference hidden>Referenz ansehen</a>' : '') +
      (settings ? '<label>Word-Vorlage hochladen <input type="file" accept=".docx" data-upload></label>' : '') +
      '</div><div class="contract-editor"><section><p data-preview-status></p><iframe title="PDF-Live-Vorschau"></iframe></section>' +
      '<form>' + (settings ? '<h3>Standardwerte</h3>' : '<label>Dateiname <input name="filename" maxlength="120" required value="' +
        esc((documents.find(doc => doc.id === draftId)?.filename || workspaceTypes[type] + '.docx').replace(/\\.docx$/i, '')) + '"></label>') +
      (existingDocument?.signedPdfId ? '<p class="contract-field-hint">Änderungen werden in der Word-Fassung gespeichert. Die signierte PDF-Fassung bleibt wie eingereicht.</p>' : '') +
      '<div data-fields></div><div class="contract-actions">' +
      (settings ? '<button class="btn" type="submit">Standardwerte speichern</button>' :
        existingDocument && existingDocument.status !== 'draft' ?
          '<button class="btn primary" type="submit" value="complete">Änderungen speichern</button>' :
          '<button class="btn" type="submit" value="draft">Entwurf speichern</button><button class="btn" type="submit" value="complete">Dokument erstellen</button>') +
      '</div></form></div>');
    const frame = content.querySelector('iframe');
    const report = content.querySelector('[data-preview-status]');
    const fields = content.querySelector('[data-fields]');
    const templateSelect = content.querySelector('[data-template]');
    const form = content.querySelector('form');
    const values = () => Object.fromEntries([...fields.querySelectorAll('textarea,[data-rich-key]')].map(input =>
      input.dataset.richKey ? [input.dataset.richKey, serviceDescriptionValue(input)] : [input.name, input.value]));
    function queuePreview() {
      clearTimeout(timer);
      frameOwner = undefined;
      report.textContent = 'PDF wird aktualisiert …';
      timer = setTimeout(() => {
        if (!frame.isConnected) return;
        const input = values();
        if (Object.values(input).some(value => value.length > 5000)) {
          report.textContent = 'Die formatierte Projektbeschreibung ist zu lang.';
          return;
        }
        void showPdf(frame, workspaceRequest('/workspace/templates/' + type + '/preview', {
          method: 'POST', body: { version: active.version, values: input }, pdf: true,
        }), report);
      }, 700);
    }
    let serviceCopy = type === 'service' && source?.recordId === selectedRecord;
    let draftValues = serviceCopy ? serviceCopyValues(source.values) : { ...draft?.values };
    function renderFields(saved, retained) {
      const presets = config.defaults;
      const personValues = details && contractRecordValues(details.details, active.variables);
      fields.innerHTML = (serviceCopy ? '<p class="contract-copy-hint" id="contract-copy-hint">Bitte die grau markierten Felder für die Kopie prüfen.</p>' : '') + active.variables.map(key => {
        const property = workspacePerson[key] || contractPersonKeys[contractKey(key)];
        const preset = workspaceValue(type, key, presets);
        const companyFallback = type === 'framework' && property === 'company';
        const entered = workspaceValue(type, key, saved) ?? workspaceValue(type, key, retained);
        const personValue = property && personValues?.[property];
        const value = companyFallback && personValues
          ? (entered?.trim() ? entered : personValue || personValues.fullName || preset || '')
          : entered ?? (personValue || preset || '');
        const hint = companyFallback ? '<small class="contract-field-hint">Ohne Firmenname wird Vor- und Nachname des Freelancers verwendet.</small>' : '';
        const field = workspaceFieldId(type, key);
        if (type === 'service' && field === 'leistungsscheinprojektbeschreibung') {
          return '<section class="contract-rich-editor" aria-labelledby="contract-service-description">' +
            '<label id="contract-service-description">' + workspaceLabel(key) + '</label>' +
            '<div class="contract-task-toolbar" role="group" aria-label="Projektbeschreibung formatieren">' +
            serviceTextTools.map(index => {
              const [label, icon] = bdFormats[index];
              return '<button class="btn" type="button" aria-label="' + label + '" title="' + label +
                '" data-service-format="' + index + '">' + icon + '</button>';
            }).join('') + '</div><div class="contract-rich-input" contenteditable="true" role="textbox" aria-multiline="true" ' +
            'aria-labelledby="contract-service-description" data-rich-key="' + esc(key) + '">' +
            serviceDescriptionHtml(value) + '</div></section>';
        }
        const tasks = field === 'freelanceraufgaben';
        const review = serviceCopy && serviceCopyReview.has(field);
        const textarea = '<textarea maxlength="5000" rows="' + (tasks || /beschreibung/i.test(key) ? 5 : 1) +
          '" name="' + esc(key) + '"' + (tasks ? ' data-task-input' : '') +
          (review ? ' data-copy-review aria-describedby="contract-copy-hint"' : '') + '>' + esc(value) + '</textarea>';
        if (!tasks) return '<label>' + workspaceLabel(key) + hint + textarea + '</label>';
        return '<div class="contract-task-editor"><label for="contract-tasks-' + esc(key) + '">' + workspaceLabel(key) +
          '</label><div class="contract-task-toolbar" aria-label="Aufgaben formatieren">' +
          '<button class="btn" type="button" data-task-format="bullet">• Aufzählung</button>' +
          '<button class="btn" type="button" data-task-format="ordered">1. Nummerierung</button></div>' +
          textarea.replace('<textarea', '<textarea id="contract-tasks-' + esc(key) + '"') + '</div>';
      }).join('');
      queuePreview();
    }
    renderFields(draftValues);
    fields.addEventListener('input', queuePreview);
    fields.addEventListener('mousedown', event => {
      if (event.target.closest('[data-service-format]')) event.preventDefault();
    });
    fields.addEventListener('paste', event => {
      if (!event.target.closest('[data-rich-key]')) return;
      event.preventDefault();
      document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
    });
    fields.addEventListener('drop', event => {
      if (event.target.closest('[data-rich-key]')) event.preventDefault();
    });
    fields.addEventListener('click', event => {
      const rich = event.target.closest('[data-service-format]');
      if (rich) {
        bdApplyFormat(rich.closest('.contract-rich-editor').querySelector('[data-rich-key]'), Number(rich.dataset.serviceFormat));
        queuePreview();
        return;
      }
      const button = event.target.closest('[data-task-format]');
      if (button) formatTaskLines(button.closest('.contract-task-editor').querySelector('[data-task-input]'),
        button.dataset.taskFormat === 'ordered');
    });
    function switchTemplate(next) {
      if (!next) return;
      const current = values();
      active = next;
      templateSelect.value = next.version;
      renderFields(current, draftValues);
      draftValues = { ...draftValues, ...current };
    }
    templateSelect.onchange = () => switchTemplate(templates.find(item => item.version === Number(templateSelect.value)));
    const currentLayout = content.querySelector('[data-action="current-layout"]');
    if (currentLayout) currentLayout.onclick = () => {
      switchTemplate(templates.find(item => item.version === 0));
      message.textContent = 'Aktuelles Layout geladen. Speichere den Entwurf, um es zu übernehmen.';
    };
    const reuse = content.querySelector('[data-reuse]');
    const reuseSearch = content.querySelector('[data-reuse-search]');
    if (reuseSearch) reuseSearch.oninput = () => {
      const selected = reuse.value;
      reuse.innerHTML = reuseOptions(reuseSearch.value, selected);
      if (!reuse.value) content.querySelector('[data-reference]').hidden = true;
    };
    if (reuse) reuse.onchange = async () => {
      const reference = content.querySelector('[data-reference]');
      const source = reuseSources.find(doc => doc.id === reuse.value);
      reference.hidden = !source;
      if (!source) return;
      reference.href = '/api/freelancers/workspace/documents/' + encodeURIComponent(source.id) + '/pdf';
      if (source.uploaded) {
        const dates = {};
        serviceCopy = type === 'service';
        if (serviceCopy) {
          if (source.period?.start || source.period?.end) dates.Leistungsschein_Projektbeginn_Projektende = periodLabel(source.period);
        } else {
          if (source.period?.start) dates.Freelancer_Beginn_des_Auftrages = source.period.start;
          if (source.period?.end) dates.Freelancer_Ende_des_Auftrages = source.period.end;
        }
        renderFields(serviceCopy ? serviceCopyValues(dates) : dates, values());
        message.textContent = Object.keys(dates).length ?
          'Vertragszeitraum übernommen. Die hochgeladene Datei steht als Referenz bereit.' :
          'Die hochgeladene Datei steht als Referenz bereit.';
        return;
      }
      try {
        const previous = await workspaceRequest('/contract-history/' + source.id);
        if (!form.isConnected || reuse.value !== source.id) return;
        const reusableFields = type === 'service' ? reusableServiceFields : reusableProjectFields;
        const copied = previous.recordId === selectedRecord ? previous.values :
          Object.fromEntries(Object.entries(previous.values).filter(([key]) => reusableFields.has(workspaceFieldId(type, key))));
        serviceCopy = type === 'service';
        renderFields(serviceCopy ? serviceCopyValues(copied) : copied, values());
        message.textContent = previous.recordId === selectedRecord ? 'Dokumentwerte übernommen.' : 'Projektwerte übernommen.';
      } catch (error) { message.textContent = error.message; }
    };
    if (settings) {
      content.querySelector('[data-upload]').onchange = async event => {
        const file = event.target.files[0];
        if (!file) return;
        const version = Math.max(...templates.map(item => item.version));
        try {
          const response = await fetch('/api/freelancers/templates/' + type + '?version=' + version + '&name=' + encodeURIComponent(file.name), {
            method: 'PUT', body: file, headers: { 'X-CSRF-Token': BOOT.csrfToken,
              'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
          });
          if (!response.ok) throw Error((await response.json()).error || 'Upload fehlgeschlagen.');
          const { template } = await response.json();
          await editor(type, undefined, template.version);
        } catch (error) { message.textContent = error.message; }
      };
    }
    form.onsubmit = async event => {
      event.preventDefault();
      const submit = event.submitter;
      for (const control of form.querySelectorAll('button')) control.disabled = true;
      try {
        const input = values();
        if (Object.values(input).some(value => value.length > 5000)) throw Error('Die formatierte Projektbeschreibung ist zu lang.');
        if (settings) {
          config.defaults = { ...config.defaults, ...input };
          Object.assign(config, await workspaceRequest('/contract-config/' + type, { method: 'PUT', body: config }));
          message.textContent = 'Standardwerte gespeichert.';
        } else {
          await workspaceRequest('/workspace/records/' + selectedRecord + '/' + type, { method: 'POST',
            body: { version: active.version, values: input, filename: form.elements.filename.value, documentId: draftId, status: submit.value } });
          await load();
          if (form.isConnected) { if (fromServices) dashboard(); else person(selectedRecord); }
        }
      } catch (error) { message.textContent = error.message; }
      finally { for (const control of form.querySelectorAll('button')) control.disabled = false; }
    };
  }
  let dragCard;
  let dropMark;
  function clearDropMark() {
    dropMark?.removeAttribute('data-drop-side');
    dropMark = undefined;
  }
  async function saveOrder(card, anchor, before) {
    const lane = card.parentElement;
    if (!lane?.dataset.laneType || anchor.parentElement !== lane || lane.getAttribute('aria-busy') === 'true') return;
    lane.setAttribute('aria-busy', 'true');
    message.textContent = '';
    try {
      const { ids } = await workspaceRequest('/workspace/records/' + recordId + '/' + lane.dataset.laneType + '/order', {
        method: 'PUT', body: { documentId: card.dataset.documentId, anchor: anchor.dataset.documentId, before },
      });
      const positions = new Map(ids.map((id, position) => [id, position]));
      for (const doc of documents) if (positions.has(doc.id)) doc.position = positions.get(doc.id);
      if (!lane.isConnected) return;
      const nodes = new Map([...lane.children].map(node => [node.dataset.documentId, node]));
      const focused = card.contains(document.activeElement) ? document.activeElement : null;
      for (const id of ids) if (nodes.has(id)) lane.append(nodes.get(id));
      focused?.focus({ preventScroll: true });
      message.textContent = 'Reihenfolge gespeichert.';
    } catch (error) {
      if (lane.isConnected) message.textContent = error.message;
    } finally { lane.removeAttribute('aria-busy'); }
  }
  content.addEventListener('dragstart', event => {
    const handle = event.target.closest('[data-action="move"]');
    const card = handle?.closest('.contract-doc');
    if (!card || card.parentElement.getAttribute('aria-busy') === 'true' || !event.dataTransfer) return;
    dragCard = card;
    card.classList.add('contract-dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', card.dataset.documentId);
    event.dataTransfer.setDragImage(card, 22, 22);
  });
  function dropTarget(event) {
    const card = event.target.closest('.contract-doc');
    return dragCard?.isConnected && card && card !== dragCard && card.parentElement === dragCard.parentElement ? card : null;
  }
  const dropBefore = (event, card) => {
    const rect = card.getBoundingClientRect();
    const wraps = card.parentElement.clientWidth < 2 * rect.width;
    return wraps ? event.clientY < rect.top + rect.height / 2 : event.clientX < rect.left + rect.width / 2;
  };
  function draggedSignature(event, target) {
    if (target.parentElement.getAttribute('aria-busy') === 'true') return;
    const rect = target.getBoundingClientRect();
    const relative = target.parentElement.clientWidth < 2 * rect.width
      ? (event.clientY - rect.top) / rect.height : (event.clientX - rect.left) / rect.width;
    if (relative < .25 || relative > .75) return;
    const pair = [dragCard, target].map(card => documents.find(doc => doc.id === card.dataset.documentId));
    if (!pair[0] || !pair[1] || pair[0].type !== pair[1].type) return;
    const word = pair.find(doc => /\.docx$/i.test(doc.filename) && !doc.signedPdfId);
    const pdf = pair.find(doc => /\.pdf$/i.test(doc.filename) && doc.uploaded && !doc.signedForId);
    if (word && pdf) return { word, pdf };
  }
  content.addEventListener('dragover', event => {
    clearDropMark();
    const target = dropTarget(event);
    if (!target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    target.dataset.dropSide = draggedSignature(event, target) ? 'merge' : dropBefore(event, target) ? 'before' : 'after';
    dropMark = target;
  });
  content.addEventListener('dragleave', event => {
    if (dropMark && dropMark.contains(event.target) && !dropMark.contains(event.relatedTarget)) clearDropMark();
  });
  content.addEventListener('drop', event => {
    const target = dropTarget(event);
    clearDropMark();
    if (!target) return;
    event.preventDefault();
    const pair = draggedSignature(event, target);
    if (!pair) {
      void saveOrder(dragCard, target, dropBefore(event, target));
      return;
    }
    const lane = target.parentElement;
    lane.setAttribute('aria-busy', 'true');
    saveSignature(pair.word.id, pair.pdf.id, target)
      .catch(error => { message.textContent = error.message; })
      .finally(() => lane.removeAttribute('aria-busy'));
  });
  content.addEventListener('dragend', () => {
    clearDropMark();
    dragCard?.classList.remove('contract-dragging');
    dragCard = undefined;
  });
  content.addEventListener('keydown', event => {
    const handle = event.target.closest('[data-action="move"]');
    if (!handle || !['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const card = handle.closest('.contract-doc');
    const before = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    const target = before ? card.previousElementSibling : card.nextElementSibling;
    if (target) void saveOrder(card, target, before);
  });
  function redraw() { if (recordId) person(recordId); else dashboard(); }
  async function update(doc, status, done) {
    Object.assign(doc, await workspaceRequest('/workspace/documents/' + doc.id, { method: 'PUT', body: { status, done } }));
    redraw();
  }
  content.onclick = async event => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const { action, value } = target.dataset;
    const doc = documents.find(item => item.id === value);
    try {
      if (action === 'back') {
        if (settings) settingsHome();
        else if (content.querySelector('iframe') && recordId) person(recordId);
        else dashboard();
      }
      if (action === 'records' || action === 'services') { section = action; dashboard(); }
      if (action === 'person') person(value);
      if (action === 'add-person') addPerson();
      if (action === 'new-service') createService();
      if (action === 'plus' && doc?.type === 'service' && !doc.uploaded) {
        recordId = doc.recordId;
        await editor('service', undefined, 0, { fromServices: true, sourceId: doc.id });
      }
      if (action === 'sort-services') {
        serviceOrder = serviceOrder === 'ascending' ? 'descending' : 'ascending';
        renderResults();
        content.querySelector('[data-action="sort-services"]')?.focus();
      }
      if (action === 'link-signature' && doc) linkSignature(doc);
      if (action === 'unlink-signature' && doc) {
        target.disabled = true;
        try { await saveSignature(doc.id, null, target); }
        finally { target.disabled = false; }
      }
      if (action === 'upload-signature') target.parentElement.querySelector('[data-signed-for]').click();
      if (action === 'upload-document') content.querySelector('[data-document-file="' + value + '"]').click();
      if (action === 'new' || action === 'configure') await editor(value);
      if (action === 'onedrive' && doc) openDrive(doc);
      if (action === 'open') await openDocument(value);
      if (action === 'rename' && doc) editDocumentDetails(doc);
      if (action === 'delete' && canDeleteDocument(doc)) {
        if (!window.confirm('„' + doc.filename + '“ endgültig aus der Akte löschen?')) return;
        target.disabled = true;
        try {
          await workspaceRequest('/workspace/documents/' + doc.id, { method: 'DELETE', body: {} });
          documents = documents.filter(item => item.id !== doc.id);
          if (target.isConnected) { redraw(); message.textContent = 'Datei gelöscht.'; }
        } finally { target.disabled = false; }
      }
      if (action === 'back-doc-details') redraw();
      if (action === 'edit' && doc) { recordId = doc.recordId; await editor(doc.type, value); }
      if (action === 'done' && doc) await update(doc, doc.status, !doc.done);
    } catch (error) { message.textContent = error.message; }
  };
  content.addEventListener('input', event => {
    if (!event.target.matches('[data-search]')) return;
    search = event.target.value;
    renderResults();
  });
  content.addEventListener('change', async event => {
    const target = event.target;
    try {
      if (target.matches('[data-filter]')) { filter = target.value; renderResults(); }
      if (target.matches('[data-status-filter]')) { statusFilter = target.value; renderResults(); }
      if (target.matches('[data-document-file]') && target.files[0]) {
        const file = target.files[0];
        const id = recordId;
        if (!/\.(pdf|docx)$/i.test(file.name) || file.size > 5 * 1024 * 1024) {
          target.value = '';
          throw Error('Bitte PDF oder DOCX mit maximal 5 MB auswählen.');
        }
        const signedFor = target.dataset.signedFor;
        const trigger = target.parentElement.querySelector(signedFor ? '[data-action="upload-signature"]' : '[data-action="upload-document"]');
        const query = new URLSearchParams({ name: file.name });
        if (signedFor) query.set('signedFor', signedFor);
        trigger.disabled = true;
        message.textContent = 'Datei wird hochgeladen …';
        try {
          await workspaceRequest('/workspace/records/' + id + '/' + target.dataset.documentFile + '/upload?' + query, {
            method: 'POST', file,
          });
          await load();
          if (target.isConnected) { person(id); message.textContent = signedFor ? 'Signiertes PDF hinzugefügt.' : 'Datei abgelegt.'; }
        } finally { trigger.disabled = false; target.value = ''; }
      }
      if (target.matches('[data-person]')) person(target.value);
      if (target.matches('[data-category]')) {
        const record = records.find(item => item.id === recordId);
        target.disabled = true;
        try {
          Object.assign(record, await workspaceRequest('/workspace/records/' + record.id, {
            method: 'PUT', body: { category: target.value },
          }));
          if (target.isConnected) {
            const badge = content.querySelector('[data-current-category]');
            badge.dataset.kind = record.category;
            badge.textContent = employmentLabels[record.category];
            message.textContent = 'Beschäftigungsart gespeichert.';
          }
        } finally { target.value = record.category; target.disabled = false; }
      }
      if (target.matches('[data-status]')) {
        const doc = documents.find(item => item.id === target.dataset.status);
        await update(doc, target.value, Boolean(doc.done));
      }
    } catch (error) { message.textContent = error.message; }
  });
  if (settings) settingsHome();
  else {
    const requestedRecord = contractRecord;
    contractRecord = '';
    void load().then(() => { if (shell.isConnected) person(requestedRecord); }).catch(error => { message.textContent = error.message; });
  }
}
