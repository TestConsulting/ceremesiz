/* global BOOT, curRoute, esc, go, head, workspaceRequest, employmentLabels */
'use strict';

async function freelancerApi(path, write = false) {
  const response = await fetch('/api/freelancers' + path, write ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': BOOT.csrfToken },
    body: '{}',
  } : {});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Anfrage fehlgeschlagen.');
  return data;
}

let freelancerPending = null;
let freelancerCountRequest = 0;
function renderFreelancerCount() {
  const badge = document.querySelector('[data-freelancer-inbox-count]');
  if (!badge) return;
  badge.hidden = freelancerPending === null;
  if (freelancerPending === null) return;
  badge.textContent = freelancerPending;
  badge.setAttribute('aria-label', freelancerPending === 1 ? '1 neuer Fragebogen' : freelancerPending + ' neue Fragebögen');
  badge.classList.toggle('has-new', freelancerPending > 0);
}

function setFreelancerCount(pending) {
  freelancerCountRequest++;
  freelancerPending = pending;
  renderFreelancerCount();
}

async function refreshFreelancerCount() {
  if (document.hidden || !document.querySelector('[data-freelancer-inbox-count]')) return;
  const request = ++freelancerCountRequest;
  try {
    const { pending } = await freelancerApi('/inbox-count');
    if (request === freelancerCountRequest) setFreelancerCount(pending);
  } catch { /* Beim nächsten Abruf erneut versuchen. */ }
}

document.addEventListener('visibilitychange', refreshFreelancerCount);
window.setInterval(refreshFreelancerCount, 30000);

function manualEmployeeForm(record) {
  const fields = [
    ['firstName', 'Vorname', 100, 'given-name'], ['lastName', 'Nachname', 100, 'family-name'],
    ['email', 'E-Mail', 254, 'email'], ['phone', 'Telefon', 50, 'tel'],
    ['company', 'Firma', 180, 'organization'], ['street', 'Straße und Hausnummer', 180, 'address-line1'],
    ['postcode', 'PLZ', 20, 'postal-code'], ['city', 'Ort', 100, 'address-level2'],
    ['country', 'Land', 100, 'country-name'],
    ...(record ? [['companyEmail', 'Firmen-E-Mail (optional)', 254], ['companyContact', 'Firmenkontakt (optional)', 180],
      ['accountHolder', 'Kontoinhaber', 180], ['iban', 'IBAN', 42],
      ['taxNumber', 'Geschäftliche Steuer-Nr. oder USt-IdNr.', 40]] : []),
  ];
  return '<form class="manual-employee-form"><h2>' +
    (record ? 'Mitarbeiterakte bearbeiten' : 'Mitarbeiter manuell anlegen') + '</h2>' +
    '<fieldset><legend>Personalangaben</legend><div class="manual-employee-grid">' +
    fields.map(([key, label, max, autocomplete], index) => '<label class="field">' + label +
      '<input name="' + key + '" maxlength="' + max + '" autocomplete="' + (autocomplete || 'off') +
      '" value="' + esc(record?.details[key] ?? '') + '"' +
      (index < 2 ? ' required' : '') + (['email', 'companyEmail'].includes(key) ? ' type="email"' : key === 'phone' ? ' type="tel"' : '') +
      '></label>').join('') + '</div>' +
    (record ? '<p role="alert" data-edit-error hidden></p>' :
      '<label class="employee-flag"><input type="checkbox" name="freelancer" value="yes"><span>Freelancer</span></label>') +
    '<div class="actions manual-employee-actions"><button type="button" class="btn" data-cancel-person>Abbrechen</button>' +
    '<button type="submit" class="btn primary">' +
    (record ? 'Änderungen speichern' : 'Mitarbeiter anlegen') + '</button></div></fieldset></form>';
}

function bindManualEmployeeForm(form, status, onCreated, onCancel) {
  const controls = form.querySelector('fieldset');
  form.querySelector('[data-cancel-person]').onclick = onCancel;
  form.onsubmit = async event => {
    event.preventDefault();
    const { freelancer, ...details } = Object.fromEntries(new FormData(form));
    controls.disabled = true;
    status.textContent = '';
    let created;
    try {
      created = await workspaceRequest('/workspace/records', {
        method: 'POST', body: { ...details, category: freelancer ? 'freelancer' : 'employee' },
      });
      if (form.isConnected) await onCreated(created.id);
    } catch (error) {
      if (form.isConnected) status.textContent = created ? 'Mitarbeiter angelegt. Bitte aktualisieren, um die Akte zu öffnen.' : error.message;
    } finally { if (!created) controls.disabled = false; }
  };
}

async function viewFreelancers(inbox) {
  const current = curRoute;
  const main = document.querySelector('#main');
  main.innerHTML = head('tc', inbox ? 'Freelancer' : 'TestConsulting', inbox ? 'Inbox' : 'Mitarbeiterakten')
    + '<section class="panel freelancer-panel"><div class="panel-h"><h2>'
    + (inbox ? 'Eingegangene Fragebögen' : 'Mitarbeiterakten') + '</h2><div class="actions">'
    + '<button type="button" class="btn" data-reload>Aktualisieren</button>'
    + '<button type="button" class="btn' + (inbox ? ' primary' : '') + '" data-invite>Fragebogen-Link erstellen</button>'
    + (inbox ? '' : '<button type="button" class="btn primary" data-new-record>+ Mitarbeiter anlegen</button>') + '</div></div>'
    + '<p class="freelancer-status" data-status role="status"></p><div data-invite-result></div>'
    + '<div class="freelancer-archive' + (inbox ? '' : ' freelancer-archive-split') + '"><div data-records></div>'
    + '<div data-record-detail>' + (inbox ? '' : '<p class="freelancer-empty">Wähle eine Mitarbeiterakte aus.</p>') + '</div></div></section>';
  const panel = main.querySelector('.freelancer-panel');
  const status = panel.querySelector('[data-status]');
  const list = panel.querySelector('[data-records]');
  const detail = panel.querySelector('[data-record-detail]');
  const invite = panel.querySelector('[data-invite]');
  const reload = panel.querySelector('[data-reload]');
  const add = panel.querySelector('[data-new-record]');
  if (add) add.onclick = () => {
    selected = null;
    for (const button of list.querySelectorAll('[data-record]')) button.setAttribute('aria-pressed', 'false');
    detail.innerHTML = manualEmployeeForm();
    const form = detail.querySelector('form');
    bindManualEmployeeForm(form, status, async id => {
      await load();
      if (!form.isConnected) return;
      await open(id);
      status.textContent = 'Mitarbeiterakte angelegt.';
    }, () => {
      detail.innerHTML = '<p class="freelancer-empty">Wähle eine Mitarbeiterakte aus.</p>';
      add.focus();
    });
    form.elements.firstName.focus();
  };

  invite.onclick = async () => {
    invite.disabled = true;
    status.textContent = '';
    try {
      const { link, expires } = await freelancerApi('/invites', true);
      const result = panel.querySelector('[data-invite-result]');
      result.innerHTML = '<label class="field">Einladungslink<input readonly></label>'
        + '<p>Einmal verwendbar · gültig bis ' + esc(new Date(expires).toLocaleString('de-DE')) + '</p>';
      const input = result.querySelector('input');
      input.value = link;
      input.select();
      input.focus();
    } catch (error) {
      status.textContent = error.message;
    } finally { invite.disabled = false; }
  };

  async function load() {
    const allRecords = await freelancerApi('/records');
    if (curRoute !== current || !panel.isConnected) return;
    setFreelancerCount(allRecords.filter(record => !record.reviewed).length);
    const records = allRecords.filter(record => !inbox || !record.reviewed);
    if (selected && !records.some(record => record.id === selected)) {
      selected = null;
      detail.replaceChildren();
    }
    list.innerHTML = records.length ? '<ul class="freelancer-list" aria-label="Mitarbeiterakten">' + records.map(record =>
      '<li><button type="button" class="freelancer-row" data-record="' + esc(record.id) + '" aria-pressed="'
      + (selected === record.id) + '"><span><strong>' + esc(record.name) + '</strong><small>' + esc(record.email)
      + '</small><small>' + esc(employmentLabels[record.category]) + '</small></span><time datetime="' + new Date(record.received).toISOString() + '">'
      + esc(new Date(record.received).toLocaleString('de-DE')) + '</time><span aria-hidden="true">›</span></button></li>').join('') + '</ul>'
      : '<p class="freelancer-empty">' + (inbox ? 'Keine neuen Fragebögen.' : 'Noch keine Mitarbeiterakten.') + '</p>';
    for (const button of list.querySelectorAll('[data-record]')) {
      button.onclick = () => open(button.dataset.record).catch(error => { status.textContent = error.message; });
    }
  }

  let selected;
  async function open(id) {
    selected = id;
    for (const button of list.querySelectorAll('[data-record]')) {
      button.setAttribute('aria-pressed', String(button.dataset.record === id));
    }
    detail.replaceChildren();
    const record = await freelancerApi('/records/' + id);
    if (selected !== id || !panel.isConnected) return;
    const d = record.details;
    const entries = [
      ['Kontakt-E-Mail', d.email],
      ['Telefon', d.phone], ['Firma', d.company],
      ['Firmen-E-Mail', d.companyEmail], ['Firmenkontakt', d.companyContact],
      ['Anschrift', [d.street, [d.postcode, d.city].filter(Boolean).join(' '), d.country].filter(Boolean).join(', ')],
      ['Kontoinhaber', d.accountHolder], ['IBAN', d.iban], ['Geschäftliche Steuer-Nr. oder USt-IdNr.', d.taxNumber],
    ];
    detail.innerHTML = '<h2>' + esc(record.name) + '</h2>' +
      '<div class="employee-employment"><label class="employee-flag"><input type="checkbox" data-record-category' +
      (record.category === 'freelancer' ? ' checked' : '') + '><span>Freelancer</span></label>' +
      '<span class="employee-category" data-employment-label>' + esc(employmentLabels[record.category]) + '</span></div><dl>'
      + entries.filter(([, value]) => value).map(([label, value]) => '<dt><strong>' + label
        + '</strong></dt><dd style="margin:0 0 8px;overflow-wrap:anywhere">' + esc(value) + '</dd>').join('')
      + '</dl><div class="actions"><button type="button" class="btn" data-contract>Vertragsverwaltung öffnen</button>'
      + (!inbox ? '<button type="button" class="btn" data-edit-record>Bearbeiten</button>' +
        '<button type="button" class="btn" data-delete-record>Mitarbeiterakte löschen</button>' : '')
      + (inbox && !record.reviewed ? '<button type="button" class="btn" data-review>Als geprüft markieren</button>' : '') + '</div>';
    detail.querySelector('[data-contract]').onclick = () => {
      contractRecord = id;
      go('freelancer-vertraege');
    };
    const edit = detail.querySelector('[data-edit-record]');
    if (edit) edit.onclick = () => {
      detail.innerHTML = manualEmployeeForm(record);
      const form = detail.querySelector('form');
      const controls = form.querySelector('fieldset');
      const errorMessage = form.querySelector('[data-edit-error]');
      form.querySelector('[data-cancel-person]').onclick = () => open(id).then(() => {
        detail.querySelector('[data-edit-record]')?.focus();
      }).catch(error => { status.textContent = error.message; });
      form.elements.firstName.focus();
      form.onsubmit = async event => {
        event.preventDefault();
        const body = Object.fromEntries([...new FormData(form)].filter(([key, value]) => value !== (d[key] ?? '')));
        controls.disabled = true;
        errorMessage.hidden = true;
        try {
          if (Object.keys(body).length) await workspaceRequest('/records/' + id, { method: 'PUT', body });
        } catch (error) {
          errorMessage.textContent = error.message;
          errorMessage.hidden = false;
          controls.disabled = false;
          return;
        }
        try {
          await load();
          if (form.isConnected) {
            await open(id);
            detail.querySelector('[data-edit-record]')?.focus();
            status.textContent = 'Mitarbeiterakte gespeichert.';
          }
        } catch (error) {
          status.textContent = 'Mitarbeiterakte gespeichert. ' + error.message;
          controls.disabled = false;
        }
      };
    };
    const remove = detail.querySelector('[data-delete-record]');
    if (remove) remove.onclick = async () => {
      remove.disabled = true;
      status.textContent = '';
      try {
        const { deletion } = await freelancerApi('/records/' + id);
        if (!remove.isConnected) return;
        const dialog = document.createElement('dialog');
        dialog.className = 'panel employee-delete-dialog';
        dialog.setAttribute('aria-labelledby', 'employee-delete-title');
        dialog.innerHTML = '<h2 id="employee-delete-title">Mitarbeiterakte löschen</h2><p><strong>' + esc(record.name) +
          '</strong> · ' + esc(employmentLabels[record.category]) + '</p>' +
          (deletion.protected
            ? '<p>Diese Akte enthält hochgeladene oder bereits erstellte Vertragsdokumente. Prüfe sie zuerst in der Vertragsverwaltung.</p>'
            : '<p>Die Mitarbeiterakte und ihre gespeicherten Angaben werden endgültig gelöscht.</p>') +
          (!deletion.protected && deletion.drafts ? '<label><input type="checkbox" data-delete-drafts> ' +
            deletion.drafts + (deletion.drafts === 1 ? ' Vertragsentwurf mitlöschen' : ' Vertragsentwürfe mitlöschen') + '</label>' : '') +
          '<p role="alert" data-delete-error hidden></p><div class="actions">' +
          '<button type="button" class="btn" data-cancel autofocus>' + (deletion.protected ? 'Schließen' : 'Abbrechen') + '</button>' +
          (deletion.protected ? '<button type="button" class="btn primary" data-open-contracts>Vertragsverwaltung öffnen</button>'
            : '<button type="button" class="btn employee-delete-confirm" data-confirm>Endgültig löschen</button>') + '</div>';
        detail.append(dialog);
        const cancel = dialog.querySelector('[data-cancel]');
        const confirm = dialog.querySelector('[data-confirm]');
        const drafts = dialog.querySelector('[data-delete-drafts]');
        cancel.onclick = () => dialog.close();
        dialog.oncancel = event => { if (cancel.disabled) event.preventDefault(); };
        dialog.onclose = () => { dialog.remove(); remove.focus(); };
        if (deletion.protected) dialog.querySelector('[data-open-contracts]').onclick = () => {
          dialog.close();
          detail.querySelector('[data-contract]').click();
        };
        if (drafts) {
          confirm.disabled = true;
          drafts.onchange = () => { confirm.disabled = !drafts.checked; };
        }
        if (confirm) confirm.onclick = async () => {
          confirm.disabled = cancel.disabled = true;
          const errorMessage = dialog.querySelector('[data-delete-error]');
          errorMessage.hidden = true;
          try {
            await workspaceRequest('/records/' + id, {
              method: 'DELETE', body: { includeDrafts: Boolean(drafts?.checked) },
            });
          } catch (error) {
            errorMessage.textContent = error.message;
            errorMessage.hidden = false;
            confirm.disabled = cancel.disabled = false;
            return;
          }
          dialog.close();
          selected = null;
          detail.innerHTML = '<p class="freelancer-empty">Wähle eine Mitarbeiterakte aus.</p>';
          await load().catch(error => { status.textContent = 'Akte gelöscht. ' + error.message; });
          if (!status.textContent) status.textContent = 'Mitarbeiterakte gelöscht.';
          list.querySelector('[data-record]')?.focus();
        };
        dialog.showModal();
      } catch (error) {
        status.textContent = error.message;
      } finally { remove.disabled = false; }
    };
    const category = detail.querySelector('[data-record-category]');
    category.onchange = async () => {
      category.disabled = true;
      status.textContent = '';
      try {
        Object.assign(record, await workspaceRequest('/workspace/records/' + id, {
          method: 'PUT', body: { category: category.checked ? 'freelancer' : 'employee' },
        }));
        await load();
        if (category.isConnected) {
          detail.querySelector('[data-employment-label]').textContent = employmentLabels[record.category];
          status.textContent = 'Beschäftigungsart gespeichert.';
        }
      } catch (error) {
        status.textContent = error.message;
      } finally { category.checked = record.category === 'freelancer'; category.disabled = false; }
    };
    const review = detail.querySelector('[data-review]');
    if (review) review.onclick = async () => {
      review.disabled = true;
      try {
        await freelancerApi('/records/' + id + '/review', true);
        if (selected === id) { selected = null; detail.replaceChildren(); }
        await load();
      } catch (error) {
        status.textContent = error.message;
        review.disabled = false;
      }
    };
  }
  reload.onclick = async () => {
    reload.disabled = true;
    status.textContent = '';
    try { await load(); }
    catch (error) { status.textContent = error.message; }
    finally { reload.disabled = false; }
  };
  try { await load(); }
  catch (error) { status.textContent = error.message; }
}

const freelancerContractNames = {
  framework: 'Rahmenvertrag', project: 'Projekteinzelvertrag', service: 'Leistungsnachweis',
};
const freelancerContractRoutes = {
  framework: 'vertrag-rahmen', project: 'vertrag-projekt', service: 'vertrag-leistung',
};
let contractRecord = '';
const contractFields = {
  reference: ['Projektnummer', 80], client: ['Endkunde', 180], clientAddress: ['Adresse des Endkunden', 240],
  project: ['Projektbezeichnung', 180], start: ['Projektbeginn', 10, 'date'], end: ['Projektende', 10, 'date'],
  hourlyRate: ['Stundensatz in EUR zzgl. USt.', 16], duties: ['Aufgaben / Projektbeschreibung', 5000, 'textarea'],
  contact: ['Ansprechpartner bei TestConsulting', 180], notice: ['Kündigungsfrist', 120],
  dailyRate: ['Tagessatz in EUR zzgl. USt. (optional)', 16, 'optional'],
  role: ['Rolle', 180], scope: ['Projektumfang', 240], frameworkReference: ['Referenz zum Rahmenvertrag mit dem Auftraggeber', 240],
  extension: ['Option auf Verlängerung (optional)', 240, 'optional'],
};
const contractFieldOrder = {
  framework: [],
  project: ['reference', 'contact', 'project', 'client', 'clientAddress', 'start', 'end', 'notice', 'hourlyRate', 'dailyRate', 'duties'],
  service: ['reference', 'project', 'client', 'clientAddress', 'start', 'end', 'extension', 'scope', 'role', 'hourlyRate', 'frameworkReference', 'duties'],
};
const contractKey = key => key.toLowerCase().replaceAll('ß', 'ss').replace(/[^a-z0-9]/g, '');
const contractPersonKeys = {
  firma: 'company', firmaname: 'company', vorname: 'firstName', nachname: 'lastName', name: 'fullName', freelancername: 'fullName',
  email: 'email', telefon: 'phone', plz: 'postcode', postleitzahl: 'postcode', ort: 'city', land: 'country',
  strasse: 'streetOnly', hausnummer: 'houseNumber', strassehausnummer: 'street', strasseundhausnummer: 'street',
  adresse: 'street', anschrift: 'street', strasseundnr: 'street', strassenr: 'street', hausnr: 'houseNumber',
};
const projectRoleFields = [
  ['Datum_Auftragsbeginn', 'Beginn des Auftrages', 'start', ['Beginn_des_Auftrages', 'Auftragsbeginn', 'Datum_Auftragsstart']],
  ['Datum_Auftragsende', 'Datum Auftragsende', 'end', ['Ende_des_Auftrages', 'Auftragsende']],
  ['Eingesetzter_Kunde', 'Eingesetzter Kunde', 'client', ['Eingesetzter_Lunde', 'Endkunde']],
  ['Kunde_Adresse', 'Kundenadresse', 'clientAddress', ['Adresse_des_Endkunden']],
  ['Projektbeschreibung', 'Projektbeschreibung', 'project', ['Projektbezeichnung']],
  ['Aufgaben', 'Aufgaben', 'duties', []],
  ['TestConsulting_Projektnummer', 'TestConsulting-Projektnummer', 'reference', ['Projektnummer']],
  ['Tagessatz', 'Tagessatz (EUR zzgl. USt.)', 'dailyRate', ['Tagessatz_EUR']],
  ['Stundensatz', 'Stundensatz (EUR zzgl. USt.)', 'hourlyRate', ['Stundensatz_EUR']],
];
const projectPersonFields = [
  ['Firma_Name', 'Firma'], ['Strasse_Hausnummer', 'Straße und Hausnummer'], ['Ort', 'Ort'],
  ['PLZ', 'PLZ'], ['Vorname', 'Vorname'], ['Nachname', 'Nachname'],
];
const projectField = key => projectRoleFields.find(([id, , pdf, aliases]) =>
  [id, pdf, ...aliases].some(alias => contractKey(alias) === contractKey(key)));
function projectValues(values) {
  const mapped = { ...values };
  for (const [key, value] of Object.entries(values)) {
    const field = projectField(key);
    if (field && !Object.hasOwn(values, field[0])) mapped[field[0]] = value;
  }
  return mapped;
}
function contractRecordValues(details, variables) {
  const street = details.street || '';
  const parts = street.match(/^(.+?)\s+(\d+[\p{L}]?(?:\s*[-/]\s*\d+[\p{L}]?)?(?:\s+[\p{L}])?)$/u);
  const separateNumber = variables.some(key => contractPersonKeys[contractKey(key)] === 'houseNumber');
  return {
    ...details, fullName: [details.firstName, details.lastName].filter(Boolean).join(' '),
    streetOnly: separateNumber && parts ? parts[1] : street, houseNumber: parts?.[2] || '',
  };
}

async function viewContractConfig() {
  const main = document.querySelector('#main');
  main.innerHTML = head(null, 'Einstellungen', 'Vertragswesen-Konfig')
    + '<section class="panel freelancer-contracts" data-contract-config><label class="field">Dokumenttyp<select>'
    + Object.entries(freelancerContractNames).map(([key, name]) => '<option value="' + key + '">' + name + '</option>').join('')
    + '</select></label><div data-config-editor></div><p data-config-status role="status"></p></section>';
  const panel = main.querySelector('[data-contract-config]');
  const type = panel.querySelector('select');
  const editor = panel.querySelector('[data-config-editor]');
  const status = panel.querySelector('[data-config-status]');
  let generation = 0;
  async function load() {
    const request = ++generation, kind = type.value;
    status.textContent = 'Konfiguration wird geladen …';
    editor.replaceChildren();
    try {
      const [config, source] = await Promise.all([freelancerApi('/contract-config/' + kind), freelancerApi('/templates/' + kind)]);
      if (request !== generation || !panel.isConnected) return;
      const sourceKeys = source.template?.variables || contractFieldOrder[kind];
      const keys = kind === 'project'
        ? [...projectRoleFields.map(([key]) => key), ...sourceKeys.filter(key =>
          !projectField(key) && !Object.hasOwn(contractPersonKeys, contractKey(key)))]
        : sourceKeys;
      const label = key => (kind === 'project' && projectField(key)?.[1]) || contractFields[key]?.[0] || key;
      if (kind === 'project') {
        config.defaults = projectValues(config.defaults);
        for (const role of config.roles) role.values = projectValues(role.values);
      }
      const variableFields = (values, placeholder = '') => '<div class="grid2">' + keys.map(key =>
        '<label class="field">' + esc(label(key)) + '<textarea rows="2" maxlength="5000" data-config-key="' + esc(key)
        + '" placeholder="' + placeholder + '">' + esc(values[key] || '') + '</textarea></label>').join('') + '</div>';
      editor.innerHTML = '<form><h2>Standardwerte</h2>'
        + (keys.length ? variableFields(config.defaults) : '<p class="muted">Lade auf der Dokumentseite eine Word-Vorlage mit Variablen hoch.</p>')
        + '<h2>Rollenvorlagen</h2><p class="muted">Leere Rollenfelder übernehmen den Standardwert.</p>'
        + '<div data-role-list></div><div class="actions"><button type="button" class="btn" data-add-role>Rolle hinzufügen</button>'
        + '<button type="submit" class="btn primary">Konfiguration speichern</button></div></form>';
      const form = editor.querySelector('form');
      const list = form.querySelector('[data-role-list]');
      function addRole(role) {
        const section = document.createElement('details');
        section.dataset.roleId = role.id;
        section.className = 'panel';
        section.innerHTML = '<summary>' + esc(role.name || 'Neue Rolle') + '</summary>'
          + '<label class="field">Rollenname<input data-role-name value="' + esc(role.name) + '" maxlength="100" required></label>'
          + variableFields(role.values, 'Standard übernehmen')
          + '<button type="button" class="btn sm" data-remove-role>Rolle entfernen</button>';
        const input = section.querySelector('[data-role-name]');
        input.oninput = () => { section.querySelector('summary').textContent = input.value || 'Neue Rolle'; };
        section.querySelector('[data-remove-role]').onclick = () => section.remove();
        list.append(section);
        return section;
      }
      for (const role of config.roles) addRole(role);
      form.querySelector('[data-add-role]').onclick = () => {
        if (list.children.length >= 30) { status.textContent = 'Pro Dokumenttyp sind bis zu 30 Rollen möglich.'; return; }
        const section = addRole({ id: crypto.randomUUID(), name: '', values: {} });
        section.open = true;
        section.querySelector('input').focus();
      };
      status.textContent = '';
      form.onsubmit = async event => {
        event.preventDefault();
        const fields = inputs => Object.fromEntries([...inputs].map(input => [input.dataset.configKey, input.value]).filter(([, value]) => value !== ''));
        const body = {
          version: config.version,
          defaults: fields(form.querySelectorAll(':scope > .grid2 [data-config-key]')),
          roles: [...list.children].map(section => ({
            id: section.dataset.roleId, name: section.querySelector('[data-role-name]').value.trim(),
            values: fields(section.querySelectorAll('[data-config-key]')),
          })),
        };
        const button = form.querySelector('[type=submit]');
        button.disabled = true;
        try {
          const response = await fetch('/api/freelancers/contract-config/' + kind, {
            method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': BOOT.csrfToken },
            body: JSON.stringify(body),
          });
          const saved = await response.json();
          if (!response.ok) throw new Error(saved.error);
          config.version = saved.version;
          if (request === generation) status.textContent = 'Konfiguration gespeichert.';
        } catch (error) { if (request === generation) status.textContent = error.message; }
        finally { button.disabled = false; }
      };
    } catch (error) { if (request === generation) status.textContent = error.message; }
  }
  type.onchange = load;
  await load();
}

function viewFreelancerContracts() {
  document.querySelector('#main').innerHTML = head('tc', 'Freelancer', 'Vertragswesen')
    + '<div class="grid2">' + Object.entries(freelancerContractNames).map(([type, name]) =>
      '<section class="panel"><h2>' + name + '</h2><p><a class="btn" href="#'
      + freelancerContractRoutes[type] + '">Dokument öffnen</a></p></section>').join('') + '</div>';
}

async function viewFreelancerContract(type) {
  const main = document.querySelector('#main');
  main.innerHTML = head('tc', 'Vertragswesen', freelancerContractNames[type],
    '<a class="btn" href="#settings-vertragswesen">Vertragswesen-Konfig</a>')
    + '<section class="panel freelancer-contracts"><div class="panel-h"><h2>Word-Vorlage</h2></div>'
    + '<p data-template-info></p><p class="muted">DOCX bis 5 MB. Schreibe Variablen als {{Firma}} oder {{ProjektName}}.</p>'
    + '<form data-template-upload><label class="field">Vorlage auswählen<input type="file" accept=".docx" required></label>'
    + '<button type="submit" class="btn">Vorlage hochladen</button></form><p data-template-status role="status"></p></section>'
    + '<section class="panel freelancer-contracts" data-contract-editor><p data-status role="status">Mitarbeiterakten werden geladen …</p>'
    + '<form hidden><div class="grid2"><label class="field">Rollenvorlage<select data-contract-role></select></label>'
    + '<label class="field">Freelancer<select name="record" required></select></label>'
    + '</div><div class="grid2 contract-fields"></div>'
    + '<button type="submit" class="btn primary">PDF erstellen</button></form></section>'
    + '<section class="panel" data-contract-history><div class="panel-h"><h2>Erstellte Dokumente</h2></div>'
    + '<div data-history-list></div><p data-history-status role="status"></p></section>';
  const panel = main.querySelector('[data-contract-editor]');
  const form = panel.querySelector('form');
  const status = panel.querySelector('[data-status]');
  const record = form.elements.record;
  const role = form.querySelector('[data-contract-role]');
  const container = form.querySelector('.contract-fields');
  const info = main.querySelector('[data-template-info]');
  const upload = main.querySelector('[data-template-upload]');
  const uploadStatus = main.querySelector('[data-template-status]');
  const submitButton = form.querySelector('button');
  const wordType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const historyList = main.querySelector('[data-history-list]');
  const historyStatus = main.querySelector('[data-history-status]');
  let template = null, config, selectionRequest = 0, personLoad = Promise.resolve();
  const inputs = () => [...container.querySelectorAll('input, textarea')];
  const fieldKey = input => input.dataset.variable || input.name;
  function applyDefaults(saved = {}) {
    const roleValues = config.roles.find(entry => entry.id === role.value)?.values || {};
    const values = type === 'project'
      ? { ...projectValues(config.defaults), ...projectValues(roleValues), ...projectValues(saved) }
      : { ...config.defaults, ...roleValues, ...saved };
    for (const input of inputs()) {
      const key = fieldKey(input);
      const canonical = type === 'project' ? projectField(key)?.[0] : null;
      input.value = (canonical ? values[canonical] ?? values[key] : values[key]) || '';
      delete input.dataset.edited;
    }
  }
  function renderTemplate() {
    info.innerHTML = template
      ? 'Aktiv: <a href="/api/freelancers/templates/' + type + '/download">' + esc(template.name)
        + '</a> · Version ' + template.version + ' · ' + template.variables.length + ' Variablen'
      : 'Für diesen Dokumenttyp ist die PDF-Standardvorlage aktiv.';
    submitButton.textContent = template ? 'Word-Dokument erstellen' : 'PDF erstellen';
  }
  async function fillRecord() {
    const request = ++selectionRequest;
    if ((!template && type !== 'project') || !record.value) return;
    try {
      const { details: d } = await freelancerApi('/records/' + encodeURIComponent(record.value));
      if (request !== selectionRequest || !panel.isConnected) return;
      const values = contractRecordValues(d, template?.variables || []);
      for (const input of inputs()) {
        const key = contractKey(fieldKey(input));
        if (Object.hasOwn(contractPersonKeys, key) && !input.dataset.edited) input.value = values[contractPersonKeys[key]] || '';
      }
    } catch (error) { if (request === selectionRequest && panel.isConnected) status.textContent = error.message; }
  }
  function renderFields() {
    const addRecordFields = () => {
      if (type !== 'project') return;
      const existing = new Set(inputs().map(input => contractKey(fieldKey(input))));
      for (const [key, title] of projectPersonFields) {
        if (existing.has(contractKey(key))) continue;
        const label = document.createElement('label');
        label.className = 'field';
        label.textContent = title;
        const input = document.createElement('input');
        input.dataset.variable = key;
        input.readOnly = true;
        label.append(input);
        container.append(label);
      }
    };
    if (template) {
      const previous = new Map([...container.querySelectorAll('[data-variable]')].map(input => [input.dataset.variable, input]));
      container.replaceChildren(...template.variables.map(key => {
        if (previous.has(key) && !previous.get(key).readOnly) return previous.get(key).parentElement;
        const label = document.createElement('label');
        label.className = 'field';
        label.textContent = (type === 'project' && projectField(key)?.[1]) || key;
        const input = document.createElement('textarea');
        input.rows = 2;
        input.maxLength = 5000;
        input.dataset.variable = key;
        input.oninput = () => { input.dataset.edited = 'true'; };
        label.append(input);
        return label;
      }));
      addRecordFields();
      return;
    }
    container.innerHTML = contractFieldOrder[type].map(name => {
      const [label, max, kind] = contractFields[name];
      const text = type === 'service' && name === 'reference' ? 'Leistungsschein-Nr.' : label;
      const control = kind === 'textarea'
        ? '<textarea name="' + name + '" rows="6" maxlength="' + max + '" required></textarea>'
        : '<input name="' + name + '" type="' + (kind === 'date' ? 'date' : 'text') + '" maxlength="' + max + '"'
          + (kind === 'optional' ? '' : ' required') + (name.endsWith('Rate') ? ' inputmode="decimal"' : '') + '>';
      return '<label class="field' + (kind === 'textarea' ? ' contract-wide' : '') + '">' + text + control + '</label>';
    }).join('');
    addRecordFields();
  }
  function loadPerson() { personLoad = fillRecord(); }
  async function loadHistory(offset = 0) {
    const { documents, next } = await freelancerApi('/contract-history?' + new URLSearchParams({ type, offset }));
    if (!panel.isConnected) return;
    historyList.querySelector('[data-history-more]')?.remove();
    if (!offset) historyList.replaceChildren();
    if (!documents.length && !offset) historyList.textContent = 'Für diesen Dokumenttyp wurde noch kein Dokument erstellt.';
    for (const doc of documents) {
      const row = document.createElement('div');
      row.className = 'panel-h';
      row.innerHTML = '<div><strong>' + esc(doc.freelancer) + '</strong> · ' + esc(new Date(doc.created).toLocaleString('de-DE'))
        + '</div><div class="actions"><a class="btn sm" href="/api/freelancers/contract-history/' + encodeURIComponent(doc.id)
        + '/download">' + esc(doc.filename) + '</a><button type="button" class="btn sm">Als Vorlage verwenden</button></div>';
      const reuse = row.querySelector('button');
      reuse.onclick = async () => {
        reuse.disabled = true;
        try {
          const previous = await freelancerApi('/contract-history/' + encodeURIComponent(doc.id));
          if (!panel.isConnected) return;
          record.value = previous.recordId;
          role.value = config.roles.some(entry => entry.id === previous.roleId) ? previous.roleId : '';
          const sameFormat = previous.format === (template ? 'docx' : 'pdf');
          const values = sameFormat ? Object.fromEntries(Object.entries(previous.values)
            .filter(([key]) => !template || !Object.hasOwn(contractPersonKeys, contractKey(key)))) : {};
          applyDefaults(values);
          loadPerson();
          status.textContent = sameFormat
            ? 'Werte als neuen Entwurf geladen. Bitte prüfe Zeitraum und Konditionen.'
            : 'Mitarbeiterakte geladen. Das frühere Dokument nutzt ein anderes Vorlagenformat.';
          panel.scrollIntoView({ block: 'start' });
        } catch (error) { historyStatus.textContent = error.message; }
        finally { reuse.disabled = false; }
      };
      historyList.append(row);
    }
    if (next !== null) {
      const more = document.createElement('button');
      more.className = 'btn sm';
      more.dataset.historyMore = '';
      more.textContent = 'Weitere Dokumente';
      more.onclick = async () => {
        more.disabled = true;
        try { await loadHistory(next); }
        catch (error) { historyStatus.textContent = error.message; more.disabled = false; }
      };
      historyList.append(more);
    }
  }
  try {
    const [records, current, preferences] = await Promise.all([
      freelancerApi('/records'), freelancerApi('/templates/' + type), freelancerApi('/contract-config/' + type),
    ]);
    if (!panel.isConnected) return;
    template = current.template;
    config = preferences;
    role.add(new Option('Standardwerte', ''));
    for (const entry of config.roles) role.add(new Option(entry.name, entry.id));
    void loadHistory().catch(error => { historyStatus.textContent = error.message; });
    renderTemplate();
    upload.onsubmit = async event => {
      event.preventDefault();
      const file = upload.querySelector('input').files[0];
      if (!file) return;
      const button = upload.querySelector('button');
      button.disabled = submitButton.disabled = true;
      try {
        const query = new URLSearchParams({ name: file.name, version: template?.version || 0 });
        const response = await fetch('/api/freelancers/templates/' + type + '?' + query, {
          method: 'PUT', headers: { 'Content-Type': wordType, 'X-CSRF-Token': BOOT.csrfToken }, body: file,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        template = data.template;
        renderTemplate();
        const existing = Object.fromEntries(inputs().filter(input => input.dataset.variable)
          .map(input => [fieldKey(input), input.value]));
        renderFields();
        applyDefaults(existing);
        loadPerson();
        upload.reset();
        uploadStatus.textContent = 'Vorlage gespeichert. '
          + (template.added.length ? 'Neu: ' + template.added.join(', ') + '. ' : '')
          + (template.removed.length ? 'Entfernt: ' + template.removed.join(', ') + '.' : '')
          + (!template.added.length && !template.removed.length ? 'Variablen unverändert.' : '');
      } catch (error) { uploadStatus.textContent = error.message; }
      finally { button.disabled = submitButton.disabled = false; }
    };
    if (!records.length) {
      status.textContent = 'Sobald eine Mitarbeiterakte vorliegt, kannst du hier Dokumente erstellen.';
      return;
    }
    record.add(new Option('Freelancer auswählen', ''));
    for (const entry of records) record.add(new Option(entry.name + ' · ' + entry.email, entry.id));
    if (records.some(entry => entry.id === contractRecord)) record.value = contractRecord;
    contractRecord = '';
    status.textContent = 'Wähle die Mitarbeiterakte aus und prüfe die Angaben vor dem Erstellen.';
    form.hidden = false;
    role.onchange = () => { applyDefaults(); loadPerson(); };
    record.onchange = () => {
      for (const input of inputs()) if (Object.hasOwn(contractPersonKeys, contractKey(fieldKey(input)))) {
        input.value = '';
        delete input.dataset.edited;
      }
      loadPerson();
    };
    renderFields();
    applyDefaults();
    loadPerson();
    form.onsubmit = async event => {
      event.preventDefault();
      submitButton.disabled = true;
      status.textContent = 'Dokument wird erstellt …';
      try {
        const pending = personLoad;
        await pending;
        if (pending !== personLoad || !panel.isConnected) return;
        const { record: id, ...values } = Object.fromEntries(new FormData(form));
        const configuration = template
          ? { version: template.version, roleId: role.value, values: Object.fromEntries(inputs().filter(input => !input.readOnly).map(input => [fieldKey(input), input.value])) }
          : { ...values, roleId: role.value };
        const extension = template ? '.docx' : '.pdf';
        const response = await fetch('/api/freelancers/records/' + encodeURIComponent(id) + (template ? '/templates/' : '/contracts/') + type, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': BOOT.csrfToken },
          body: JSON.stringify(configuration),
        });
        if (!response.ok) throw new Error((await response.json()).error || 'PDF konnte nicht erstellt werden.');
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = url;
        link.download = freelancerContractNames[type] + extension;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 30000);
        status.textContent = 'Dokument erstellt und in der Historie gespeichert.';
        void loadHistory().catch(error => { historyStatus.textContent = error.message; });
      } catch (error) { status.textContent = error.message; }
      finally { submitButton.disabled = false; }
    };
  } catch (error) { status.textContent = error.message; }
}
