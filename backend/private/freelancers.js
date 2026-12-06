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
      ['Kontakt-E-Mail', d.email], ['E-Mail für Rechnungen', d.invoiceEmail || 'Noch nicht hinterlegt'],
      ['Telefon', d.phone], ['Firma', d.company],
      ['Anschrift', [d.street, d.postcode + ' ' + d.city, d.country].join(', ')],
      ['Kontoinhaber', d.accountHolder], ['IBAN', d.iban], ['Geschäftliche Steuer-Nr. oder USt-IdNr.', d.taxNumber],
    ];
    detail.innerHTML = '<hr><h2>' + esc(record.name) + '</h2><dl>'
      + entries.filter(([, value]) => value).map(([label, value]) => '<dt><strong>' + label
        + '</strong></dt><dd style="margin:0 0 8px;overflow-wrap:anywhere">' + esc(value) + '</dd>').join('')
      + '</dl>' + (inbox && !record.reviewed ? '<button type="button" class="btn" data-review>Als geprüft markieren</button>' : '');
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
