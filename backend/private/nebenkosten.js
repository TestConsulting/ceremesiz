function viewNebenkosten() {
  const categories = ['Mietverhältnisse, Flächen und Umlageschlüssel', 'Vorauszahlungen', 'Heizung und Warmwasser',
    'Wasser und Abwasser', 'Grundsteuer', 'Gebäudeversicherung', 'Müll und Straßenreinigung',
    'Allgemeinstrom', 'Hauswart, Reinigung und Gartenpflege', 'Weitere Betriebskosten'];
  const objects = [
    { id: 'reichsweg', drive: 'reichsweg', name: 'Reichsweg 5', location: 'Aachen' },
    { id: 'prattelsack', drive: 'stolberg', name: 'Prattelsackstraße', location: 'Stolberg' },
    { id: 'schwarzer-weg-2', drive: 'stolberg', name: 'Schwarzer Weg 2', location: 'Stolberg' },
    { id: 'schwarzer-weg-4', drive: 'stolberg', name: 'Schwarzer Weg 4', location: 'Stolberg' },
  ];
  const main = document.querySelector('#main');
  main.innerHTML = head('immo', '2026', 'Nebenkostenabrechnung', '') +
    '<div class="nk-objects">' + objects.map((object, index) =>
      '<details class="nk-object"><summary><span class="nk-object-name">' + esc(object.name) +
      '<small>' + esc(object.location) + '</small></span><span class="nk-summary-progress"></span></summary>' +
      '<div class="nk-content" data-object="' + index + '"></div></details>').join('') + '</div>';
  for (const [index, section] of [...main.querySelectorAll('.nk-object')].entries()) {
    const content = section.querySelector('.nk-content');
    section.addEventListener('toggle', () => {
      if (section.open && !content.childElementCount) mountNebenkosten(content, objects[index], categories);
    });
  }
}

function mountNebenkosten(main, object, categories) {
  main.innerHTML = '<div class="nk-toolbar">' +
    '<label>Abrechnungsbeginn<br><input type="date" data-nk="from" value="2026-01-01"></label>' +
    '<label>Abrechnungsende<br><input type="date" data-nk="to" value="2026-12-31"></label>' +
    '<button class="btn primary" type="button" data-nk="upload">＋ Beleg hochladen</button>' +
    '<input type="file" data-nk="file" accept=".pdf,.png,.jpg,.jpeg" hidden></div>' +
    '<p class="nk-message" data-nk="status" role="status" aria-live="polite"></p><div data-nk="checklist"></div>' +
    '<details class="nk-evidence"><summary>OneDrive-Belege</summary>' +
    (object.drive === 'stolberg' ? '<p class="muted">Gemeinsamer OneDrive-Ordner für Stolberg. Belege nur dem passenden Haus zuordnen.</p>' : '') +
    '<button class="btn sm" data-nk="refresh">Aktualisieren</button>' +
    '<div data-nk="files"></div></details>' +
    '<details class="nk-evidence"><summary>Übergabe an immocloud</summary>' +
    '<p>Übernimm die geprüften Positionen in „Nebenkosten → Kosten erfassen“. Beträge bei Teilzeiträumen und die Umlage je Einheit prüfst du dort vor Abschluss.</p>' +
    '<button class="btn" data-nk="copy" disabled>Übernahmeliste kopieren</button> ' +
    '<a class="btn" href="https://app.immocloud.de/" target="_blank" rel="noopener noreferrer">immocloud öffnen ↗</a></details>';
  const query = selector => main.querySelector(selector);
  const from = query('[data-nk="from"]'), to = query('[data-nk="to"]');
  const filesPanel = query('[data-nk="files"]'), status = query('[data-nk="status"]');
  const range = (start, end) => [start, end].map(date => date.split('-').reverse().join('.')).join(' – ');
  let files = [], review = {}, exclusions = {}, notes = {}, overrides = {};
  let generation = 0;
  const storageKey = () => 'nebenkosten:2026:' + object.id;
  const endpoint = () => '/api/fibu/nebenkosten/' + object.drive;
  function save() {
    try {
      localStorage.setItem(storageKey(), JSON.stringify({ review, exclusions, notes, overrides, from: from.value, to: to.value }));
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
    query('[data-nk="checklist"]').innerHTML = '<div class="tbl-wrap"><table><thead><tr><th>Kostenposition / Nachweis</th><th>Status</th><th>Anmerkung</th></tr></thead><tbody>' +
      categories.map((label, index) => {
        const entries = verified.filter(entry => entry.category === label);
        const count = entries.length, missing = gaps(entries);
        const calculated = exclusions[label] || (count && !missing.length) ? 'OK' : count ? 'NOK' : 'OPEN';
        const state = overrides[label] || calculated;
        if (state === 'OK') completed++;
        const detail = exclusions[label] ? 'Nicht zutreffend' : count ?
          (missing.length ? 'Fehlt: ' + missing.join(', ') : count + ' Beleg(e) geprüft') : 'Nachweis offen';
        return '<tr class="nk-' + state.toLowerCase() + '"><th scope="row">' + esc(label) +
          '</th><td><select class="nk-state" data-state="' + index + '" aria-label="Status für ' + esc(label) + '">' +
          '<option value="">' + calculated + ' · automatisch</option>' +
          ['OK', 'NOK', 'OPEN'].map(value => '<option' + (overrides[label] === value ? ' selected' : '') + '>' + value + '</option>').join('') +
          '</select></td><td><input class="nk-note" data-note="' + index + '" aria-label="Anmerkung für ' + esc(label) +
          '" placeholder="Anmerkung ergänzen" value="' + esc(notes[label] || '') + '">' +
          '<div class="nk-diagnostic">' + esc(detail) + ' · <label><input type="checkbox" data-exclude="' + index + '"' +
          (exclusions[label] ? ' checked' : '') + (count ? ' disabled' : '') + '> Nicht zutreffend</label></div></td></tr>';
      }).join('') + '</tbody></table></div>';
    main.parentElement.querySelector('.nk-summary-progress').textContent = completed + ' / ' + categories.length + ' OK';
    query('[data-nk="copy"]').disabled = !verified.length;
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
    notes = saved.notes || {};
    overrides = saved.overrides || {};
    from.value = saved.from || '2026-01-01';
    to.value = saved.to || '2026-12-31';
    void loadFiles();
  }
  from.onchange = to.onchange = () => { save(); render(); };
  query('[data-nk="refresh"]').onclick = loadFiles;
  query('[data-nk="checklist"]').onchange = event => {
    const { exclude, note, state } = event.target.dataset;
    const label = categories[exclude ?? note ?? state];
    if (!label) return;
    if (note !== undefined) notes[label] = event.target.value;
    if (state !== undefined) overrides[label] = event.target.value;
    if (exclude !== undefined) exclusions[label] = event.target.checked;
    save();
    if (note === undefined) render();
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
  const upload = query('[data-nk="upload"]'), fileInput = query('[data-nk="file"]');
  upload.onclick = () => fileInput.click();
  fileInput.onchange = async () => {
    const file = fileInput.files[0], current = generation, button = upload;
    query('.nk-evidence').open = true;
    if (!file) return;
    button.disabled = true;
    try {
      status.textContent = 'Beleg wird in OneDrive abgelegt …';
      await request(endpoint() + '/upload?name=' + encodeURIComponent(file.name), file, true);
      if (current === generation && status.isConnected) { await loadFiles(); }
    } catch (error) {
      if (current === generation) status.textContent = error.message;
    } finally { fileInput.value = ''; button.disabled = false; }
  };
  query('[data-nk="copy"]').onclick = async () => {
    const rows = files.flatMap(file => {
      const entry = approved(file);
      return entry ? [[entry.category, file.name, range(entry.period.from, entry.period.to),
        entry.total == null ? 'Betrag manuell prüfen' : entry.total.toFixed(2).replace('.', ',')]] : [];
    });
    try {
      await navigator.clipboard.writeText(['Objekt\t' + object.name,
        'Abrechnungszeitraum\t' + range(from.value, to.value), 'Kostenart\tBeleg\tBelegzeitraum\tBelegbetrag EUR',
        ...rows.map(row => row.join('\t'))].join('\n'));
      status.textContent = 'Übernahmeliste kopiert.';
    } catch {
      status.textContent = 'Zwischenablage konnte nicht beschrieben werden.';
    }
  };
  restore();
}
