/* global BOOT, curRoute, esc, head */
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

async function viewFreelancers(inbox) {
  const current = curRoute;
  const main = document.querySelector('#main');
  main.innerHTML = head('tc', 'Freelancer', inbox ? 'Inbox' : 'Mitarbeiterakten')
    + '<section class="panel freelancer-panel"><div class="panel-h"><h2>'
    + (inbox ? 'Eingegangene Fragebögen' : 'Freelancer-Akten') + '</h2><div class="actions">'
    + '<button type="button" class="btn" data-reload>Aktualisieren</button>'
    + '<button type="button" class="btn primary" data-invite>Fragebogen-Link erstellen</button></div></div>'
    + '<p class="freelancer-status" data-status role="status"></p><div data-invite-result></div>'
    + '<div data-records></div><div data-record-detail></div></section>';
  const panel = main.querySelector('.freelancer-panel');
  const status = panel.querySelector('[data-status]');
  const list = panel.querySelector('[data-records]');
  const detail = panel.querySelector('[data-record-detail]');
  const invite = panel.querySelector('[data-invite]');
  const reload = panel.querySelector('[data-reload]');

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
    list.innerHTML = records.length ? '<ul class="freelancer-list" aria-label="Freelancer">' + records.map(record =>
      '<li><button type="button" class="freelancer-row" data-record="' + esc(record.id) + '" aria-pressed="'
      + (selected === record.id) + '"><span><strong>' + esc(record.name) + '</strong><small>' + esc(record.email)
      + '</small></span><time datetime="' + new Date(record.received).toISOString() + '">'
      + esc(new Date(record.received).toLocaleString('de-DE')) + '</time><span aria-hidden="true">›</span></button></li>').join('') + '</ul>'
      : '<p class="freelancer-empty">' + (inbox ? 'Keine neuen Fragebögen.' : 'Noch keine Freelancer-Akten.') + '</p>';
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
      ['Anschrift', [d.street, d.postcode + ' ' + d.city, d.country].join(', ')],
      ['Kontoinhaber', d.accountHolder], ['IBAN', d.iban], ['Geschäftliche Steuer-Nr. oder USt-IdNr.', d.taxNumber],
    ];
    detail.innerHTML = '<hr><h2>' + esc(record.name) + '</h2><dl>'
      + entries.filter(([, value]) => value).map(([label, value]) => '<dt><strong>' + label
        + '</strong></dt><dd style="margin:0 0 8px;overflow-wrap:anywhere">' + esc(value) + '</dd>').join('')
      + '</dl><div class="actions"><button type="button" class="btn" data-contract>Vertragswesen öffnen</button>'
      + (inbox && !record.reviewed ? '<button type="button" class="btn" data-review>Als geprüft markieren</button>' : '') + '</div>';
    detail.querySelector('[data-contract]').onclick = () => {
      contractRecord = id;
      document.querySelector('a[href="#freelancer-vertraege"]').click();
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

async function viewFreelancerContracts() {
  const main = document.querySelector('#main');
  main.innerHTML = head('tc', 'Freelancer', 'Vertragswesen')
    + '<section class="panel freelancer-contracts"><p data-status role="status">Mitarbeiterakten werden geladen …</p>'
    + '<form hidden><div class="grid2"><label class="field">Freelancer<select name="record" required></select></label>'
    + '<label class="field">Dokumenttyp<select name="type">' + Object.entries(freelancerContractNames)
      .map(([type, label]) => '<option value="' + type + '">' + label + '</option>').join('')
    + '</select></label></div><div class="grid2 contract-fields"></div>'
    + '<button type="submit" class="btn primary">PDF erstellen</button></form></section>';
  const panel = main.querySelector('.freelancer-contracts');
  const form = panel.querySelector('form');
  const status = panel.querySelector('[data-status]');
  const record = form.elements.record;
  const type = form.elements.type;
  const container = form.querySelector('.contract-fields');
  const drafts = new Map();
  let shownType = '';
  function renderFields() {
    if (shownType) drafts.set(shownType, Object.fromEntries(new FormData(form)));
    shownType = type.value;
    container.innerHTML = contractFieldOrder[shownType].map(name => {
      const [label, max, kind] = contractFields[name];
      const text = shownType === 'service' && name === 'reference' ? 'Leistungsschein-Nr.' : label;
      const control = kind === 'textarea'
        ? '<textarea name="' + name + '" rows="6" maxlength="' + max + '" required></textarea>'
        : '<input name="' + name + '" type="' + (kind === 'date' ? 'date' : 'text') + '" maxlength="' + max + '"'
          + (kind === 'optional' ? '' : ' required') + (name.endsWith('Rate') ? ' inputmode="decimal"' : '') + '>';
      return '<label class="field' + (kind === 'textarea' ? ' contract-wide' : '') + '">' + text + control + '</label>';
    }).join('');
    for (const name of contractFieldOrder[shownType]) form.elements[name].value = drafts.get(shownType)?.[name] || '';
  }
  try {
    const records = await freelancerApi('/records');
    if (!panel.isConnected) return;
    if (!records.length) {
      status.textContent = 'Sobald eine Mitarbeiterakte vorliegt, kannst du hier Dokumente erstellen.';
      return;
    }
    record.add(new Option('Freelancer auswählen', ''));
    for (const entry of records) record.add(new Option(entry.name + ' · ' + entry.email, entry.id));
    if (records.some(entry => entry.id === contractRecord)) record.value = contractRecord;
    contractRecord = '';
    status.textContent = 'Die Stammdaten kommen aus der Mitarbeiterakte. Das PDF wird ohne Unterschriften erstellt.';
    form.hidden = false;
    type.onchange = renderFields;
    renderFields();
    form.onsubmit = async event => {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      const { record: id, type: kind, ...values } = Object.fromEntries(new FormData(form));
      button.disabled = true;
      status.textContent = 'PDF wird erstellt …';
      try {
        const response = await fetch('/api/freelancers/records/' + encodeURIComponent(id) + '/contracts/' + kind, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': BOOT.csrfToken },
          body: JSON.stringify(values),
        });
        if (!response.ok) throw new Error((await response.json()).error || 'PDF konnte nicht erstellt werden.');
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = url;
        link.download = freelancerContractNames[kind] + '.pdf';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 30000);
        status.textContent = 'PDF erstellt.';
      } catch (error) { status.textContent = error.message; }
      finally { button.disabled = false; }
    };
  } catch (error) { status.textContent = error.message; }
}
