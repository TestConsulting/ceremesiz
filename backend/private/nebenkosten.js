function viewNebenkosten() {
  const categories = ['Mietverhältnisse, Flächen und Umlageschlüssel', 'Vorauszahlungen', 'Heizung und Warmwasser',
    'Wasser und Abwasser', 'Grundsteuer', 'Gebäudeversicherung', 'Müll und Straßenreinigung',
    'Allgemeinstrom', 'Hauswart, Reinigung und Gartenpflege', 'Weitere Betriebskosten'];
  const main = document.querySelector('#main');
  main.innerHTML = head('immo', 'Nebenkostenabrechnung', 'Nebenkostenabrechnung', '') +
    '<section class="panel" id="nk-workspace">' +
    '<div style="display:flex;flex-wrap:wrap;gap:16px;align-items:end">' +
    '<label>Objekt<br><select id="nk-property"><option value="reichsweg">Reichsweg 5</option><option value="stolberg">Stolberg · Schwarzer Weg 2, 4</option></select></label>' +
    '<label>Abrechnungsbeginn<br><input type="date" id="nk-from" value="2026-01-01"></label>' +
    '<label>Abrechnungsende<br><input type="date" id="nk-to" value="2026-12-31"></label></div>' +
    '<p class="muted" id="nk-progress"></p><div id="nk-checklist"></div></section>' +
    '<section class="panel"><div class="panel-h"><h2>OneDrive-Belege</h2>' +
    '<button class="btn" id="nk-refresh">Aktualisieren</button></div>' +
    '<form id="nk-upload" style="display:flex;flex-wrap:wrap;gap:12px;align-items:center">' +
    '<label>Beleg hochladen (PDF, PNG oder JPEG)<br><input type="file" accept=".pdf,.png,.jpg,.jpeg" required></label>' +
    '<button class="btn primary">In OneDrive ablegen</button></form>' +
    '<p id="nk-status" role="status" aria-live="polite"></p><div id="nk-files"></div></section>' +
    '<section class="panel"><h2>Übergabe an immocloud</h2>' +
    '<p>Übernimm die geprüften Positionen in „Nebenkosten → Kosten erfassen“. Beträge bei Teilzeiträumen und die Umlage je Einheit prüfst du dort vor Abschluss.</p>' +
    '<button class="btn" id="nk-copy" disabled>Übernahmeliste kopieren</button> ' +
    '<a class="btn" href="https://app.immocloud.de/" target="_blank" rel="noopener noreferrer">immocloud öffnen ↗</a></section>';
  const query = selector => main.querySelector(selector);
  const object = query('#nk-property'), from = query('#nk-from'), to = query('#nk-to');
  const filesPanel = query('#nk-files'), status = query('#nk-status');
  const range = (start, end) => [start, end].map(date => date.split('-').reverse().join('.')).join(' – ');
  let files = [], review = {}, exclusions = {};
  let generation = 0;
  const storageKey = () => 'nebenkosten:2026:' + object.value;
  const endpoint = () => '/api/fibu/nebenkosten/' + object.value;
  function save() {
    try {
      localStorage.setItem(storageKey(), JSON.stringify({ review, exclusions, from: from.value, to: to.value }));
    } catch {
      status.textContent = 'Der Prüfstand konnte in diesem Browser nicht gespeichert werden.';
    }
  }
  async function request(url, body, file = false) {
    const response = await fetch(url, body ? {
      method: 'POST', headers: { 'Content-Type': file ? 'application/octet-stream' : 'application/json',
        'X-CSRF-Token': BOOT.csrfToken }, body: file ? body : JSON.stringify(body),
    } : undefined);
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'OneDrive-Anfrage fehlgeschlagen.');
    return data;
  }
  async function loadFiles() {
    const current = ++generation;
    files = [];
    render();
    status.textContent = 'OneDrive-Belege werden geladen …';
    try {
      const result = await request(endpoint());
      if (current !== generation || !status.isConnected) return;
      files = result.files;
      status.textContent = files.length ? files.length + ' referenzierbare Belege im Objektordner.' : 'Der Belegordner ist leer.';
    } catch (error) {
      if (current === generation) status.textContent = error.message;
    }
    if (current === generation) render();
  }
  function inspected(file) {
    const entry = review[file.name];
    return file.revision && entry?.revision === file.revision ? entry : undefined;
  }
  function approved(file) {
    const entry = inspected(file);
    return entry?.approved && overlaps(entry) ? entry : undefined;
  }
  function overlaps(entry) {
    return from.value && to.value && from.value <= to.value && entry?.period?.from &&
      entry?.period?.to && entry.period.from <= entry.period.to &&
      entry.period.from <= to.value && entry.period.to >= from.value;
  }
  function nextDay(date, offset = 1) {
    const day = new Date(date);
    day.setUTCDate(day.getUTCDate() + offset);
    return day.toISOString().slice(0, 10);
  }
  function gaps(entries) {
    if (!from.value || !to.value || from.value > to.value) return ['Abrechnungszeitraum prüfen'];
    let cursor = from.value;
    const missing = [];
    for (const { period } of entries.sort((a, b) => a.period.from.localeCompare(b.period.from))) {
      if (period.from > cursor) missing.push(range(cursor, nextDay(period.from, -1)));
      if (period.to >= cursor) cursor = nextDay(period.to);
      if (cursor > to.value) break;
    }
    if (cursor <= to.value) missing.push(range(cursor, to.value));
    return missing;
  }
  function render() {
    const verified = files.map(approved).filter(Boolean);
    let completed = 0;
    query('#nk-checklist').innerHTML = '<div class="tbl-wrap"><table><thead><tr><th>Nachweis / Kostenart</th><th>Status</th><th>Für dieses Objekt</th></tr></thead><tbody>' +
      categories.map((label, index) => {
        const entries = verified.filter(entry => entry.category === label);
        const count = entries.length, missing = gaps(entries);
        if ((count && !missing.length) || exclusions[label]) completed++;
        return '<tr><td>' + esc(label) + '</td><td>' +
          (count ? (missing.length ? esc('Fehlt: ' + missing.join(', ')) : '<strong>OK · ' + count + ' geprüft</strong>') : exclusions[label] ? 'Nicht zutreffend' : 'Nachweis offen') +
          '</td><td><label><input type="checkbox" data-exclude="' + index + '"' +
          (exclusions[label] ? ' checked' : '') + (count ? ' disabled' : '') + '> Nicht zutreffend</label></td></tr>';
      }).join('') + '</tbody></table></div>';
    query('#nk-progress').textContent = completed + ' von ' + categories.length + ' Checklistenpunkten geklärt';
    query('#nk-copy').disabled = !verified.length;
    filesPanel.innerHTML = files.length ? '<div class="tbl-wrap"><table><thead><tr><th>Beleg</th><th>Prüfergebnis</th><th>Zuordnung und Freigabe</th></tr></thead><tbody>' +
      files.map((file, index) => {
        const entry = inspected(file), found = entry?.period;
        const period = found ? range(found.from, found.to) : 'Abrechnungszeitraum nicht eindeutig erkannt';
        const note = !entry ? 'Noch nicht geprüft' : !entry.hasText ? 'Kein Text erkannt' : !overlaps(entry) ?
          period + ' · Abdeckung für ' + range(from.value, to.value) + ' prüfen' :
          period + (entry.ocr ? ' · OCR prüfen' : '') +
          (entry.total == null ? ' · Betrag nicht eindeutig erkannt' : ' · ' + new Intl.NumberFormat('de-DE', {style:'currency',currency:'EUR'}).format(entry.total));
        return '<tr><td><a href="' + endpoint() + '/document?name=' + esc(encodeURIComponent(file.name)) + '">' + esc(file.name) +
          '</a></td><td>' + esc(note) + '</td><td><button class="btn sm" data-inspect="' + index + '">Auslesen</button> ' +
          (entry ? '<label>Beleg von <input type="date" data-date-from="' + index + '" value="' + esc(found?.from || '') + '"></label> ' +
          '<label>bis <input type="date" data-date-to="' + index + '" value="' + esc(found?.to || '') + '"></label> ' +
          '<label>Kostenart <select data-category="' + index + '"><option value="">Auswählen</option>' +
          categories.map(label => '<option' + (entry.category === label ? ' selected' : '') + '>' + esc(label) + '</option>').join('') +
          '</select></label> <label><input type="checkbox" data-approve="' + index + '"' + (approved(file) ? ' checked' : '') +
          (!overlaps(entry) || !entry.category || exclusions[entry.category] ? ' disabled' : '') + '> Geprüft</label>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '';
  }
  function restore() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(storageKey()) || '{}'); } catch {}
    review = saved.review || {};
    exclusions = saved.exclusions || {};
    from.value = saved.from || '2026-01-01';
    to.value = saved.to || '2026-12-31';
    void loadFiles();
  }
  object.onchange = restore;
  from.onchange = to.onchange = () => { save(); render(); };
  query('#nk-refresh').onclick = loadFiles;
  query('#nk-checklist').onchange = event => {
    const label = categories[event.target.dataset.exclude];
    if (!label) return;
    exclusions[label] = event.target.checked;
    save();
    render();
  };
  filesPanel.onchange = event => {
    const { category, approve, dateFrom, dateTo } = event.target.dataset;
    const entry = inspected(files[category ?? approve ?? dateFrom ?? dateTo] || {});
    if (!entry) return;
    if (dateFrom !== undefined || dateTo !== undefined) {
      entry.period ||= {};
      entry.period[dateFrom !== undefined ? 'from' : 'to'] = event.target.value;
      entry.approved = false;
    } else if (category !== undefined) {
      entry.category = event.target.value;
      entry.approved = false;
    } else {
      entry.approved = event.target.checked && overlaps(entry);
    }
    save();
    render();
  };
  filesPanel.onclick = async event => {
    const button = event.target.closest('[data-inspect]');
    if (!button) return;
    const file = files[button.dataset.inspect], current = generation;
    button.disabled = true;
    status.textContent = 'Beleg wird ausgelesen …';
    try {
      const result = await request(endpoint() + '/inspect', { name: file.name });
      if (current !== generation || !status.isConnected) return;
      review[file.name] = { ...result, category: inspected(file)?.category, revision: file.revision };
      status.textContent = 'Ausgelesen · bitte Zeitraum und Zuordnung prüfen.';
      save();
      render();
    } catch (error) {
      if (current === generation) status.textContent = error.message;
      button.disabled = false;
    }
  };
  query('#nk-upload').onsubmit = async event => {
    event.preventDefault();
    const form = event.target, file = form.querySelector('input').files[0], current = generation;
    const button = form.querySelector('button');
    if (!file) return;
    button.disabled = true;
    try {
      status.textContent = 'Beleg wird in OneDrive abgelegt …';
      await request(endpoint() + '/upload?name=' + encodeURIComponent(file.name), file, true);
      if (current === generation && status.isConnected) { form.reset(); await loadFiles(); }
    } catch (error) {
      if (current === generation) status.textContent = error.message;
    } finally { button.disabled = false; }
  };
  query('#nk-copy').onclick = async () => {
    const rows = files.flatMap(file => {
      const entry = approved(file);
      return entry ? [[entry.category, file.name, range(entry.period.from, entry.period.to),
        entry.total == null ? 'Betrag manuell prüfen' : entry.total.toFixed(2).replace('.', ',')]] : [];
    });
    try {
      await navigator.clipboard.writeText(['Objekt\t' + object.selectedOptions[0].textContent,
        'Abrechnungszeitraum\t' + range(from.value, to.value), 'Kostenart\tBeleg\tBelegzeitraum\tBelegbetrag EUR',
        ...rows.map(row => row.join('\t'))].join('\n'));
      status.textContent = 'Übernahmeliste kopiert.';
    } catch {
      status.textContent = 'Zwischenablage konnte nicht beschrieben werden.';
    }
  };
  restore();
}
