/* global BOOT, esc, head, contractKey, contractPersonKeys, contractRecordValues */
'use strict';

const workspaceTypes = { framework: 'Rahmenvertrag', project: 'Projekteinzelvertrag', service: 'Leistungsschein' };
const workspaceStatuses = { draft: 'Entwurf', complete: 'Erledigt', sent: 'Zur Signatur versandt', signed: 'Signiert' };
const workspacePerson = {
  Freelancer_Firmenname: 'company', Freelancer_Vorname: 'firstName', Freelancer_Nachname: 'lastName',
  Freelancer_Strasse_Hausnummer: 'street', Freelancer_Ort: 'city', Freelancer_PLZ: 'postcode',
};
const workspaceLegacy = {
  Freelancer_Beginn_des_Auftrages: ['Datum_Auftragsbeginn', 'start'],
  Freelancer_Ende_des_Auftrages: ['Datum_Auftragsende', 'end'],
  Freelancer_Stundensatz: ['Stundensatz', 'hourlyRate'],
  Freelancer_Tagessatz: ['Tagessatz', 'dailyRate'],
  Freelancer_Projektbeschreibung: ['Projektbeschreibung', 'project'],
  Freelancer_Aufgaben: ['Aufgaben', 'duties'],
  Endkunde_Firmenname: ['Eingesetzter_Kunde', 'client'],
  Endkunde_Strasse_Hausnummer: ['Kunde_Adresse', 'clientAddress'],
  Projektnummer: ['TestConsulting_Projektnummer', 'reference'],
};
const workspaceLabel = key => key.replaceAll('_', ' ');
const workspaceOptions = (options, selected) => Object.entries(options).map(([id, name]) =>
  '<option value="' + esc(id) + '"' + (id === selected ? ' selected' : '') + '>' + esc(name) + '</option>').join('');

async function workspaceRequest(path, { method = 'GET', body, pdf = false } = {}) {
  const response = await fetch('/api/freelancers' + path, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-CSRF-Token': BOOT.csrfToken },
    body: body === undefined ? undefined : JSON.stringify(body),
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
  let records = [], documents = [], recordId = '', section = 'records', filter = '', generation = 0;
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
  const docCard = doc => '<article class="contract-doc"><strong>' + esc(doc.filename) + '</strong> <small>' +
    esc(new Date(doc.created).toLocaleDateString('de-DE')) + '</small><div class="contract-actions">' +
    button('open', 'Ansehen', doc.id) + (doc.status === 'draft' ? button('edit', 'Entwurf bearbeiten', doc.id) : '') +
    '<select aria-label="Dokumentstatus" data-status="' + esc(doc.id) + '">' + workspaceOptions(workspaceStatuses, doc.status) +
    '</select><button type="button" class="btn contract-done" aria-label="Arbeiten abgeschlossen" aria-pressed="' +
    Boolean(doc.done) + '" data-action="done" data-value="' + esc(doc.id) + '">✓</button></div></article>';

  async function load() {
    ({ records, documents } = await workspaceRequest('/workspace'));
  }
  function dashboard() {
    recordId = '';
    const filtered = records.filter(record => !filter || record.category === filter);
    const visibleIds = new Set(filtered.map(record => record.id));
    const services = documents.filter(doc => doc.type === 'service' && visibleIds.has(doc.recordId));
    const names = Object.fromEntries(filtered.map(record => [record.id, record.name]));
    scene('<div class="contract-actions">' + button('records', 'Projektmitarbeiter') +
      button('services', 'Alle Leistungsscheine') + button('add-person', '+ Projektmitarbeiter') +
      '<label>Beschäftigungsart <select data-filter>' + workspaceOptions({
        '': 'Alle', freelancer: 'Freelancer', employee: 'Angestellte',
      }, filter) + '</select></label></div><div class="contract-metrics"><span><strong>' +
      filtered.length + '</strong> Projektmitarbeiter</span><span><strong>' + services.length +
      '</strong> Leistungsscheine</span></div>' + (section === 'services'
        ? services.map(doc => '<div class="contract-record">' + button('person', names[doc.recordId], doc.recordId) + docCard(doc) + '</div>').join('') || '<p>Keine Leistungsscheine vorhanden.</p>'
        : filtered.map(record => '<div class="contract-record">' + button('person', record.name, record.id) + '<span>' +
          (record.category === 'employee' ? 'Angestellt' : 'Freelancer') + '</span></div>').join('') || '<p>Keine Projektmitarbeiter vorhanden.</p>'));
  }
  function addPerson() {
    scene(button('back', 'Übersicht') + '<form data-new-person><h2>Projektmitarbeiter anlegen</h2>' +
      '<label>Beschäftigungsart <select name="category">' + workspaceOptions({ employee: 'Angestellt', freelancer: 'Freelancer' }, 'employee') +
      '</select></label>' + Object.entries({ firstName: 'Vorname', lastName: 'Nachname', company: 'Firma',
        street: 'Straße und Hausnummer', postcode: 'PLZ', city: 'Ort', email: 'E-Mail' }).map(([key, label]) =>
        '<label>' + label + '<input name="' + key + '"' + (['firstName', 'lastName'].includes(key) ? ' required' : '') +
        (key === 'email' ? ' type="email"' : '') + '></label>').join('') +
      '<button class="btn" type="submit">Mitarbeiter anlegen</button></form>');
    const form = content.querySelector('form');
    form.onsubmit = async event => {
      event.preventDefault();
      event.submitter.disabled = true;
      try {
        const { id } = await workspaceRequest('/workspace/records', {
          method: 'POST', body: Object.fromEntries(new FormData(form)),
        });
        await load();
        if (form.isConnected) person(id);
      } catch (error) { message.textContent = error.message; }
      finally { event.submitter.disabled = false; }
    };
  }
  function person(id) {
    const selected = records.find(record => record.id === id);
    if (!selected) return dashboard();
    recordId = id;
    scene('<div class="contract-actions">' + button('back', 'Übersicht') +
      '<label>Projektmitarbeiter <select data-person>' + workspaceOptions(Object.fromEntries(records.map(record =>
        [record.id, record.name])), id) + '</select></label><label>Beschäftigungsart <select data-category>' +
      workspaceOptions({ freelancer: 'Freelancer', employee: 'Angestellt' }, selected.category) + '</select></label></div>' +
      Object.entries(workspaceTypes).map(([type, label]) => {
        const cards = documents.filter(doc => doc.type === type && doc.recordId === id);
        return '<section class="contract-lane"><header><h2>' + label + '</h2>' + button('new', '+ ' + label, type) +
          '</header><div class="contract-cards">' + (cards.map(docCard).join('') || '<p>Keine Dokumente vorhanden.</p>') + '</div></section>';
      }).join(''));
  }
  function settingsHome() {
    scene(Object.entries(workspaceTypes).map(([type, label]) => '<section class="contract-lane"><header><h2>' +
      label + '</h2>' + button('configure', 'Vorlagen bearbeiten', type) + '</header><p>Standardwerte und Rollenvorlagen</p></section>').join(''));
  }
  async function showPdf(frame, request, report) {
    const owner = {};
    frameOwner = owner;
    try {
      const pdf = await request;
      if (!frame.isConnected || frameOwner !== owner) return;
      clearPreview();
      frameUrl = URL.createObjectURL(pdf);
      frame.src = frameUrl;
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
  async function editor(type, draftId) {
    const selectedRecord = recordId;
    const run = scene('<p>Vorlagen werden geladen …</p>');
    const [templates, config, details, draft] = await Promise.all([
      workspaceRequest('/workspace/templates/' + type),
      workspaceRequest('/contract-config/' + type),
      settings ? null : workspaceRequest('/records/' + selectedRecord),
      draftId ? workspaceRequest('/contract-history/' + draftId) : null,
    ]);
    if (run !== generation || !shell.isConnected) return;
    let active = templates.find(item => draft && item.variables.every(key => Object.hasOwn(draft.values, key))) || templates[0];
    let roleId = draft?.roleId || '';
    if (!config.roles.some(role => role.id === roleId)) roleId = '';
    let timer;
    scene('<div class="contract-actions">' + button('back', 'Zurück') + '<h2>' + workspaceTypes[type] +
      '</h2></div><div class="contract-actions"><label>Word-Vorlage <select data-template>' +
      templates.map(item => '<option value="' + item.version + '"' + (item === active ? ' selected' : '') + '>' + esc(item.name) + '</option>').join('') +
      '</select></label><label>Voreinstellung <select data-role></select></label>' +
      (!settings && !draftId ? '<label>Aus vorhandenem Dokument <select data-reuse>' + workspaceOptions({
        "": "Auswählen", ...Object.fromEntries(documents.filter(doc => doc.recordId === selectedRecord && doc.type === type)
          .map(doc => [doc.id, new Date(doc.created).toLocaleString('de-DE') + ' · ' + workspaceStatuses[doc.status]])),
      }, '') + '</select></label>' : '') +
      (settings ? '<button class="btn" type="button" data-add-role>Rolle hinzufügen</button><label>Word-Vorlage hochladen <input type="file" accept=".docx" data-upload></label>' : '') +
      '</div><div class="contract-editor"><section><p data-preview-status></p><iframe title="PDF-Live-Vorschau"></iframe></section>' +
      '<form><div data-fields></div><div class="contract-actions">' +
      (settings ? '<button class="btn" type="submit">Vorlage speichern</button>' :
        '<button class="btn" type="submit" value="draft">Entwurf speichern</button><button class="btn" type="submit" value="complete">Dokument erstellen</button>') +
      '</div></form></div>');
    const frame = content.querySelector('iframe');
    const report = content.querySelector('[data-preview-status]');
    const roleSelect = content.querySelector('[data-role]');
    const fields = content.querySelector('[data-fields]');
    const form = content.querySelector('form');
    const role = () => config.roles.find(item => item.id === roleId);
    const values = () => Object.fromEntries([...fields.querySelectorAll('textarea')].map(input => [input.name, input.value]));
    const refreshRole = () => {
      roleSelect.innerHTML = workspaceOptions({ '': 'Standardwerte', ...Object.fromEntries(config.roles.map(item => [item.id, item.name])) }, roleId);
    };
    function queuePreview() {
      clearTimeout(timer);
      frameOwner = undefined;
      report.textContent = 'PDF wird aktualisiert …';
      timer = setTimeout(() => {
        if (!frame.isConnected) return;
        void showPdf(frame, workspaceRequest('/workspace/templates/' + type + '/preview', {
          method: 'POST', body: { version: active.version, values: values() }, pdf: true,
        }), report);
      }, 700);
    }
    function renderFields(saved) {
      const presets = settings ? (role()?.values || config.defaults) : { ...config.defaults, ...role()?.values };
      fields.innerHTML = active.variables.map(key => {
        const property = workspacePerson[key] || contractPersonKeys[contractKey(key)];
        if (settings && property) return '<label>' + workspaceLabel(key) + '<textarea name="' + key +
          '" readonly placeholder="Aus der Mitarbeiterakte"></textarea></label>';
        const aliases = workspaceLegacy[key] || [];
        const preset = presets[key] ?? aliases.map(alias => presets[alias]).find(value => value !== undefined);
        const value = saved?.[key] ?? (property && details ? contractRecordValues(details.details, active.variables)[property] : preset) ?? '';
        return '<label>' + workspaceLabel(key) + '<textarea maxlength="5000" rows="' +
          (/beschreibung|aufgaben/i.test(key) ? 4 : 1) + '" name="' + key + '">' + esc(value) + '</textarea></label>';
      }).join('');
      queuePreview();
    }
    refreshRole();
    renderFields(draft?.values);
    form.addEventListener('input', queuePreview);
    content.querySelector('[data-template]').onchange = event => {
      active = templates.find(item => item.version === Number(event.target.value));
      renderFields();
    };
    roleSelect.onchange = () => { roleId = roleSelect.value; renderFields(); };
    const reuse = content.querySelector('[data-reuse]');
    if (reuse) reuse.onchange = async () => {
      const id = reuse.value;
      if (!id) return;
      try {
        const previous = await workspaceRequest('/contract-history/' + id);
        if (!form.isConnected || reuse.value !== id) return;
        renderFields(previous.values);
      } catch (error) { message.textContent = error.message; }
    };
    if (settings) {
      content.querySelector('[data-add-role]').onclick = () => {
        if (config.roles.length >= 30) return;
        const name = window.prompt('Name der Rolle');
        if (!name?.trim()) return;
        roleId = crypto.randomUUID();
        config.roles.push({ id: roleId, name: name.trim().slice(0, 100), values: {} });
        refreshRole();
        renderFields();
      };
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
          await editor(type);
        } catch (error) { message.textContent = error.message; }
      };
    }
    form.onsubmit = async event => {
      event.preventDefault();
      const submit = event.submitter;
      for (const control of form.querySelectorAll('button')) control.disabled = true;
      try {
        if (settings) {
          const configured = Object.fromEntries(Object.entries(values()).filter(([key]) => !workspacePerson[key] && !Object.hasOwn(contractPersonKeys, contractKey(key))));
          if (role()) role().values = { ...role().values, ...configured };
          else config.defaults = { ...config.defaults, ...configured };
          Object.assign(config, await workspaceRequest('/contract-config/' + type, { method: 'PUT', body: config }));
          message.textContent = 'Vorlage gespeichert.';
        } else {
          await workspaceRequest('/workspace/records/' + selectedRecord + '/' + type, { method: 'POST',
            body: { version: active.version, values: values(), roleId, documentId: draftId, status: submit.value } });
          await load();
          if (form.isConnected) person(selectedRecord);
        }
      } catch (error) { message.textContent = error.message; }
      finally { for (const control of form.querySelectorAll('button')) control.disabled = false; }
    };
  }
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
      if (action === 'new' || action === 'configure') await editor(value);
      if (action === 'open') await openDocument(value);
      if (action === 'edit' && doc) { recordId = doc.recordId; await editor(doc.type, value); }
      if (action === 'done' && doc) await update(doc, doc.status, !doc.done);
    } catch (error) { message.textContent = error.message; }
  };
  content.addEventListener('change', async event => {
    const target = event.target;
    try {
      if (target.matches('[data-filter]')) { filter = target.value; dashboard(); }
      if (target.matches('[data-person]')) person(target.value);
      if (target.matches('[data-category]')) {
        const record = records.find(item => item.id === recordId);
        Object.assign(record, await workspaceRequest('/workspace/records/' + record.id, {
          method: 'PUT', body: { category: target.value },
        }));
      }
      if (target.matches('[data-status]')) {
        const doc = documents.find(item => item.id === target.dataset.status);
        await update(doc, target.value, Boolean(doc.done));
      }
    } catch (error) { message.textContent = error.message; }
  });
  if (settings) settingsHome();
  else void load().then(() => { if (shell.isConnected) dashboard(); }).catch(error => { message.textContent = error.message; });
}
