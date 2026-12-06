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

async function viewFreelancers(inbox) {
  const current = curRoute;
  const main = document.querySelector('#main');
  main.innerHTML = head('tc', 'Freelancer', inbox ? 'Inbox' : 'Mitarbeiterakten')
    + '<section class="panel" style="padding:18px"><button type="button" class="btn primary" data-invite>Fragebogen-Link erstellen</button>'
    + '<p data-status role="status"></p><div data-invite-result></div><div data-records></div><div data-record-detail></div></section>';
  const panel = main.querySelector('section');
  const status = panel.querySelector('[data-status]');
  const list = panel.querySelector('[data-records]');
  const detail = panel.querySelector('[data-record-detail]');
  const invite = panel.querySelector('[data-invite]');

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
    const records = (await freelancerApi('/records')).filter(record => !inbox || !record.reviewed);
    if (curRoute !== current || !panel.isConnected) return;
    list.innerHTML = records.length ? '<ul style="padding-left:0;list-style:none">' + records.map(record =>
      '<li style="margin:8px 0"><button type="button" class="btn" data-record="' + esc(record.id) + '">'
      + esc(record.name) + '</button> <span class="muted">' + esc(record.email) + ' · '
      + esc(new Date(record.received).toLocaleString('de-DE')) + '</span></li>').join('') + '</ul>'
      : '<p class="muted">' + (inbox ? 'Keine neuen Fragebögen.' : 'Noch keine Freelancer-Akten.') + '</p>';
    for (const button of list.querySelectorAll('[data-record]')) {
      button.onclick = () => open(button.dataset.record).catch(error => { status.textContent = error.message; });
    }
  }

  let selected;
  async function open(id) {
    selected = id;
    const record = await freelancerApi('/records/' + id);
    if (selected !== id || !panel.isConnected) return;
    const d = record.details;
    const entries = [
      ['E-Mail', d.email], ['Telefon', d.phone], ['Firma', d.company],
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
  try { await load(); }
  catch (error) { status.textContent = error.message; }
}
