const assert = require('node:assert/strict');
const test = require('node:test');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-freelancers-'));
process.env.DB_PATH = path.join(dir, 'test.db');
const { createApp } = require('../src/app');
const { upsertUser } = require('../src/users');
const db = require('../src/db');

test('Einladungslink legt einmalig eine interne Akte mit verschlüsselter IBAN an', async () => {
  const password = 'SyntheticPassword42!';
  for (const firstName of ['Creator', 'Reader']) {
    await upsertUser({ email: firstName.toLowerCase() + '@example.invalid', firstName, lastName: 'Test', password });
  }
  const driveUploads = [];
  const server = createApp({
    sessionSecret: 'synthetic-freelancer-test-secret',
    fibu: {
      config: { mode: 'cloud', companies: { tc: { enabled: true, cloud: { rootPath: 'TestConsulting' } } } },
      ms: {
        canWrite: () => true,
        recruitingDrive: {
          list: async (_owner, company, folder) => {
            assert.equal(company, 'tc');
            assert.equal(folder, '03. Vertragswesen/01. Kunden');
            return [{ folder: true, name: 'Testkunde' }, { file: true, name: 'Vertrag.pdf' }];
          },
          putContractFile: async (_owner, company, folder, name, bytes, type) => {
            driveUploads.push({ company, folder, name, type, content: bytes.subarray(0, 5).toString() });
          },
        },
      },
    },
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const headers = { 'Content-Type': 'application/json', origin };
  const api = '/api/freelancers';
  const post = (route, body, session = {}) => fetch(origin + route, {
    method: 'POST', headers: { ...headers, ...session }, body: JSON.stringify(body),
  });
  async function login(email) {
    const response = await post('/api/auth/login', { email, password });
    assert.equal(response.status, 200);
    return {
      cookie: response.headers.get('set-cookie').split(';')[0],
      'X-CSRF-Token': (await response.json()).csrfToken,
    };
  }
  try {
    assert.equal((await fetch(origin + '/fragebogen')).status, 200);
    assert.equal((await fetch(origin + api + '/records')).status, 401);
    assert.equal((await fetch(origin + api + '/inbox-count')).status, 401);
    const creator = await login('creator@example.invalid');
    assert.equal((await post(api + '/invites', {}, { cookie: creator.cookie })).status, 403);
    const invite = await post(api + '/invites', {}, creator);
    assert.equal(invite.status, 201);
    const link = new URL((await invite.json()).link);
    assert.equal(link.pathname, '/fragebogen');
    const token = link.hash.slice(1);
    assert.equal((await post(api + '/public/check', { token })).status, 200);
    const details = {
      token, firstName: 'Dora', lastName: 'Test', email: 'dora@example.invalid', street: 'Musterweg 1',
      postcode: '12345', city: 'Musterstadt', country: 'Deutschland', accountHolder: 'Dora Test',
      iban: 'DE89 3704 0044 0532 0130 00',
    };
    assert.equal((await post(api + '/public/submit', { ...details, iban: 'DE00' })).status, 400);
    assert.equal((await post(api + '/public/submit', { ...details, email: 'ungültig' })).status, 400);
    const submissions = await Promise.all([post(api + '/public/submit', details), post(api + '/public/submit', details)]);
    assert.deepEqual(submissions.map(response => response.status).sort(), [201, 409]);
    assert.equal((await post(api + '/public/check', { token })).status, 404);
    const reader = await login('reader@example.invalid');
    const inboxCount = async () => (await fetch(origin + api + '/inbox-count', { headers: reader })).json();
    assert.deepEqual(await inboxCount(), { pending: 1 });
    const records = await (await fetch(origin + api + '/records', { headers: reader })).json();
    assert.equal(records.length, 1);
    assert.equal(records[0].reviewed, null);
    assert.equal(records[0].details, undefined);
    const record = api + '/records/' + records[0].id;
    assert.equal((await fetch(origin + record)).status, 401);
    const file = await (await fetch(origin + record, { headers: reader })).json();
    assert.equal(file.details.iban, 'DE89370400440532013000');
    assert.equal(file.details.email, 'dora@example.invalid');
    assert.ok(!db.prepare('SELECT payload FROM freelancer_records').get().payload.includes(file.details.iban));
    const contracts = record + '/contracts/';
    assert.equal((await post(contracts + 'framework', {})).status, 401);
    assert.equal((await post(contracts + 'framework', {}, { cookie: reader.cookie })).status, 403);
    const project = {
      reference: 'QA-012', client: 'Musterkunde GmbH', clientAddress: 'Musterweg 2, 12345 Musterstadt',
      project: 'Qualitätssicherung', start: '2027-01-01', end: '2027-03-31', hourlyRate: '95,50',
      duties: 'Testplanung und Durchführung.', contact: 'Ansprechperson TestConsulting', notice: '14 Tage',
      role: 'Testmanagerin', scope: 'Nach Aufwand', frameworkReference: 'vom 01.01.2027',
    };
    assert.equal((await post(contracts + 'project', { ...project, end: '2026-03-31' }, reader)).status, 400);
    for (const [type, name] of [
      ['framework', 'Rahmenvertrag'], ['project', 'Projekteinzelvertrag'], ['service', 'Leistungsnachweis'],
    ]) {
      const contract = await post(contracts + type, project, reader);
      assert.equal(contract.status, 200);
      assert.equal(contract.headers.get('content-type'), 'application/pdf');
      assert.match(contract.headers.get('content-disposition'), new RegExp(name + '\\.pdf'));
      assert.equal(Buffer.from(await contract.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
    }
    const { word } = require('../src/sales/documents');
    const { docxType } = require('../src/contract-templates');
    const PizZip = require('pizzip');
    const upload = (version, file, session = reader) => fetch(origin + api + '/templates/project?' +
      new URLSearchParams({ name: 'Vorlage.docx', version }), {
      method: 'PUT', headers: { ...session, origin, 'Content-Type': docxType }, body: file,
    });
    const first = word('Projektvertrag für {{Firma}} und {{Name}}');
    assert.equal((await upload(0, first, { cookie: reader.cookie })).status, 403);
    assert.equal((await upload(0, word('Ohne Variable'))).status, 422);
    const uploaded = await upload(0, first);
    assert.equal(uploaded.status, 200);
    assert.deepEqual((await uploaded.json()).template.added, ['Firma', 'Name']);
    const second = word('Projektvertrag für {{Firma}} · Projekt {{ProjektName}}');
    assert.equal((await upload(0, second)).status, 409);
    const updated = await (await upload(1, second)).json();
    assert.deepEqual(updated.template.added, ['ProjektName']);
    assert.deepEqual(updated.template.removed, ['Name']);
    const render = record + '/templates/project';
    const values = { Firma: 'Beispiel & Partner', ProjektName: 'Neues Projekt' };
    assert.equal((await post(render, { version: 1, values }, reader)).status, 409);
    const generated = await post(render, { version: 2, values }, reader);
    assert.equal(generated.status, 200);
    const xml = new PizZip(Buffer.from(await generated.arrayBuffer())).file('word/document.xml').asText();
    assert.match(xml, /Beispiel &amp; Partner/);
    assert.match(xml, /Neues Projekt/);
    assert.doesNotMatch(xml, /\{\{/);
    const configRoute = api + '/contract-config/project';
    const config = await fetch(origin + configRoute, {
      method: 'PUT', headers: { ...reader, origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 0, defaults: { Eingesetzter_Kunde: 'Beispielkunde' },
        roles: [{ id: 'tester', name: 'Tester', values: { ProjektName: 'Qualitätssicherung' } }] }),
    });
    assert.equal(config.status, 200);
    assert.equal((await config.json()).roles[0].name, 'Tester');
    assert.ok(!db.prepare('SELECT payload FROM freelancer_contract_config').get().payload.includes(Buffer.from('Beispielkunde')));
    const renamed = await (await upload(2, word('Kunde: {{Eingesetzter_Lunde}} · {{Straße_und_Hausnummer}}'))).json();
    assert.deepEqual(renamed.template.variables, ['Eingesetzter_Kunde', 'Straße_und_Hausnummer']);
    const replacement = { Eingesetzter_Kunde: 'Beispielkunde', Straße_und_Hausnummer: file.details.street };
    const third = await post(render, { version: 3, values: replacement, roleId: 'tester' }, reader);
    assert.equal(third.status, 200);
    const thirdBytes = Buffer.from(await third.arrayBuffer());
    assert.match(new PizZip(thirdBytes).file('word/document.xml').asText(), /Kunde: Beispielkunde/);
    const historyUrl = origin + api + '/contract-history';
    assert.equal((await fetch(historyUrl + '?type=project')).status, 401);
    const { documents } = await (await fetch(historyUrl + '?type=project', { headers: reader })).json();
    assert.equal(documents.length, 3);
    const latest = historyUrl + '/' + documents[0].id;
    const draft = await (await fetch(latest, { headers: creator })).json();
    assert.deepEqual(draft, { recordId: file.id, format: 'docx', values: replacement, roleId: 'tester' });
    assert.deepEqual(Buffer.from(await (await fetch(latest + '/download', { headers: reader })).arrayBuffer()), thirdBytes);
    assert.equal((await post(record + '/review', {}, reader)).status, 200);
    assert.deepEqual(await inboxCount(), { pending: 0 });
    const reviewed = await (await fetch(origin + record, { headers: creator })).json();
    assert.ok(reviewed.reviewed);
    const workspace = api + '/workspace';
    const listWorkspace = async () => (await fetch(origin + workspace, { headers: reader })).json();
    const updateWorkspace = (suffix, body) => fetch(origin + workspace + suffix, {
      method: 'PUT', headers: { ...reader, origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const employee = await (await post(workspace + '/records', { category: 'employee', firstName: 'Test', lastName: 'Person' }, reader)).json();
    assert.equal((await listWorkspace()).records.find(item => item.id === employee.id).category, 'employee');
    assert.equal((await updateWorkspace('/records/' + employee.id, { category: 'freelancer' })).status, 200);
    const removeRecord = (id, session = reader, includeDrafts = false) => fetch(origin + api + '/records/' + id, {
      method: 'DELETE', headers: { ...headers, ...session }, body: JSON.stringify({ includeDrafts }),
    });
    const spare = await (await post(workspace + '/records', {
      category: 'employee', firstName: 'Duplicate', lastName: 'Test',
    }, reader)).json();
    const updateDetails = (body, session = reader) => fetch(origin + api + '/records/' + spare.id, {
      method: 'PUT', headers: { ...headers, ...session }, body: JSON.stringify(body),
    });
    assert.equal((await updateDetails({ firstName: 'Blocked' }, { cookie: reader.cookie })).status, 403);
    assert.equal((await updateDetails({ companyEmail: 'invalid' })).status, 400);
    assert.equal((await updateDetails({ iban: 'DE123' })).status, 400);
    assert.equal((await updateDetails({
      firstName: 'Updated', email: 'updated@example.invalid', companyEmail: 'partner@example.invalid',
      companyContact: 'Test Kontakt', iban: 'DE89 3704 0044 0532 0130 00',
    })).status, 200);
    const edited = await (await fetch(origin + api + '/records/' + spare.id, { headers: reader })).json();
    assert.equal(edited.name, 'Updated Test');
    assert.equal(edited.details.companyEmail, 'partner@example.invalid');
    assert.equal(edited.details.companyContact, 'Test Kontakt');
    assert.equal(edited.details.email, 'updated@example.invalid');
    assert.equal(edited.details.iban, 'DE89370400440532013000');
    assert.equal(edited.category, 'employee');
    assert.equal((await listWorkspace()).records.find(item => item.id === spare.id).email, 'updated@example.invalid');
    assert.equal((await removeRecord(spare.id, { cookie: reader.cookie })).status, 403);
    assert.equal((await removeRecord(spare.id)).status, 200);
    assert.equal((await removeRecord(spare.id)).status, 404);
    assert.equal((await listWorkspace()).records.some(item => item.id === spare.id), false);
    assert.equal(db.prepare('SELECT category FROM freelancer_employment WHERE record_id=?').get(spare.id), undefined);
    assert.equal((await removeRecord(file.id)).status, 409);
    assert.equal((await fetch(latest + '/download', { headers: reader })).status, 200);
    const employeeFile = await (await fetch(origin + api + '/records/' + employee.id, { headers: reader })).json();
    assert.equal(employeeFile.category, 'freelancer');
    const pdf = await (await import('../vendor/pdf-lib.mjs')).PDFDocument.create();
    pdf.addPage();
    const pdfBytes = Buffer.from(await pdf.save());
    const uploadDocument = (type, name, mime, bytes, session = reader) => fetch(origin + workspace + '/records/' +
      employee.id + '/' + type + '/upload?' + new URLSearchParams({ name }), {
        method: 'POST', headers: { ...session, origin, 'Content-Type': mime }, body: bytes,
      });
    assert.equal((await uploadDocument('framework', 'Archiv.pdf', 'application/pdf', pdfBytes, { cookie: reader.cookie })).status, 403);
    assert.equal((await uploadDocument('framework', 'Archiv.pdf', 'application/pdf', Buffer.from('not a PDF'))).status, 422);
    for (const [type, name, mime, bytes] of [
      ['framework', 'Archiv-Rahmenvertrag.pdf', 'application/pdf', pdfBytes],
      ['project', 'Archiv-Projektvertrag.docx', docxType, word('Bestehender Projektvertrag')],
      ['service', 'Archiv-Leistungsschein.pdf', 'application/pdf', pdfBytes],
    ]) {
      const uploadResponse = await uploadDocument(type, name, mime, bytes);
      assert.equal(uploadResponse.status, 201);
      const { id } = await uploadResponse.json();
      const entry = (await listWorkspace()).documents.find(doc => doc.id === id);
      assert.equal(entry.filename, name);
      assert.equal(entry.type, type);
      assert.equal(entry.recordId, employee.id);
      assert.equal(entry.uploaded, 1);
      const downloaded = await fetch(historyUrl + '/' + id + '/download', { headers: reader });
      assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), Buffer.from(bytes));
      assert.equal((await updateWorkspace('/documents/' + id, { status: 'draft', done: false })).status, 200);
      const updatedUpload = (await listWorkspace()).documents.find(doc => doc.id === id);
      assert.equal(updatedUpload.status, 'draft');
      assert.equal(updatedUpload.uploaded, 1);
      const datesRoute = '/documents/' + id + '/details';
      const dateInput = { filename: name, start: '2027-01-01', end: '2027-06-30',
        ...(type === 'service' ? { serviceNumber: '0024-A' } : {}) };
      assert.equal((await updateWorkspace(datesRoute, { ...dateInput, start: '2027-02-29' })).status, 400);
      assert.equal((await updateWorkspace(datesRoute, { ...dateInput, end: '2026-01-01' })).status, 400);
      assert.equal((await updateWorkspace(datesRoute, dateInput)).status, 200);
      const savedDates = (await listWorkspace()).documents.find(doc => doc.id === id);
      assert.deepEqual(savedDates.period, { start: dateInput.start, end: dateInput.end, manual: true });
      if (type === 'service') {
        assert.equal(savedDates.serviceNumber, '0024-A');
        assert.equal(savedDates.serviceNumberManual, true);
      }
      const datedDownload = await fetch(historyUrl + '/' + id + '/download', { headers: reader });
      assert.deepEqual(Buffer.from(await datedDownload.arrayBuffer()), Buffer.from(bytes));
      const editUpload = await post(workspace + '/records/' + employee.id + '/' + type, {
        documentId: id, status: 'draft', version: 0, values: {},
      }, reader);
      assert.equal(editUpload.status, 409);
      const deleteUpload = session => fetch(origin + workspace + '/documents/' + id, {
        method: 'DELETE', headers: { ...session, origin, 'Content-Type': 'application/json' }, body: '{}',
      });
      assert.equal((await deleteUpload({ cookie: reader.cookie })).status, 403);
      assert.equal((await deleteUpload(reader)).status, 200);
      assert.equal((await listWorkspace()).documents.some(doc => doc.id === id), false);
      assert.equal((await fetch(historyUrl + '/' + id + '/download', { headers: reader })).status, 404);
      assert.equal((await deleteUpload(reader)).status, 404);
      assert.equal(db.prepare('SELECT id FROM freelancer_contract_workflow WHERE id=?').get(id), undefined);
    }
    for (const type of ['framework', 'service']) {
      const [template] = await (await fetch(origin + workspace + '/templates/' + type, { headers: reader })).json();
      const route = workspace + '/records/' + employee.id + '/' + type;
      const body = { version: template.version, values: Object.fromEntries(template.variables.map(key => [key, ''])), status: 'complete' };
      const created = await post(route, body, reader);
      assert.equal(created.status, 200);
      const { id: wordId } = await created.json();
      const upload = await fetch(origin + route + '/upload?' + new URLSearchParams({ name: 'Signiert.pdf', signedFor: wordId }), {
        method: 'POST', headers: { ...reader, origin, 'Content-Type': 'application/pdf' }, body: pdfBytes,
      });
      assert.equal(upload.status, 201);
      const { id: pdfId } = await upload.json();
      const signature = '/documents/' + wordId + '/signature';
      assert.equal((await updateWorkspace(signature, { pdfId: null })).status, 200);
      assert.equal((await updateWorkspace(signature, { pdfId })).status, 200);
      assert.equal((await post(route, { ...body, documentId: wordId, filename: 'Aktualisiert' }, reader)).status, 200);
      const cards = (await listWorkspace()).documents;
      assert.equal(cards.find(doc => doc.id === wordId).signedPdfId, pdfId);
      assert.equal(cards.find(doc => doc.id === pdfId).status, 'signed');
    }
    const bundled = (await (await fetch(origin + workspace + '/templates/service', { headers: reader })).json())[0];
    assert.ok(bundled.variables.includes('Leistungsschein_Nummer'));
    assert.ok(bundled.variables.includes('Freelancer_Vorname'));
    const updateProject = workspace + '/records/' + file.id + '/project';
    const oldDraft = await (await post(updateProject, { version: 3, values: replacement, filename: 'Projektentwurf', status: 'draft' }, reader)).json();
    assert.ok(oldDraft.id);
    const projectTemplates = await (await fetch(origin + workspace + '/templates/project', { headers: reader })).json();
    const currentProject = projectTemplates.find(item => item.version === 0);
    const updatedValues = Object.fromEntries(currentProject.variables.map(key => [key, '']));
    updatedValues.Endkunde_Firmenname = replacement.Eingesetzter_Kunde;
    updatedValues.Freelancer_Beginn_des_Auftrages = '1.1.2027';
    updatedValues.Freelancer_Ende_des_Auftrages = '30.06.2027';
    updatedValues.Freelancer_Aufgaben = '• Dokumentation\n• Testplanung';
    const migratedResponse = await post(updateProject, {
      documentId: oldDraft.id, version: 0, values: updatedValues, status: 'draft',
    }, reader);
    assert.equal(migratedResponse.status, 200);
    assert.deepEqual(await migratedResponse.json(), oldDraft);
    const migrated = await (await fetch(historyUrl + '/' + oldDraft.id, { headers: reader })).json();
    assert.equal(migrated.templateVersion, 0);
    const orderRoute = '/records/' + file.id + '/project/order';
    const projectLane = docs => docs.filter(item => item.recordId === file.id && item.type === 'project');
    const beforeOrder = projectLane((await listWorkspace()).documents).map(item => item.id);
    const newest = beforeOrder[0], oldest = beforeOrder.at(-1);
    const moved = await updateWorkspace(orderRoute, { documentId: oldest, anchor: newest, before: true });
    assert.equal(moved.status, 200);
    const expectedOrder = [oldest, ...beforeOrder.slice(0, -1)];
    assert.deepEqual((await moved.json()).ids, expectedOrder);
    const persistedOrder = projectLane((await listWorkspace()).documents)
      .sort((a, b) => a.position - b.position).map(item => item.id);
    assert.deepEqual(persistedOrder, expectedOrder);
    assert.equal((await updateWorkspace('/records/' + employee.id + '/project/order', {
      documentId: oldest, anchor: newest, before: false,
    })).status, 409);
    const migratedCard = (await listWorkspace()).documents.find(doc => doc.id === oldDraft.id);
    assert.deepEqual(migratedCard.period, { start: '2027-01-01', end: '2027-06-30', manual: false });
    const withBullets = await (await fetch(historyUrl + '/' + oldDraft.id + '/download', { headers: reader })).arrayBuffer();
    const bulletXml = new PizZip(Buffer.from(withBullets)).file('word/document.xml').asText();
    assert.match(bulletXml, /• Dokumentation[\s\S]*?<w:br\s*\/>[\s\S]*?• Testplanung/);
    assert.equal(migrated.values.Endkunde_Firmenname, replacement.Eingesetzter_Kunde);
    assert.equal(migrated.values.Straße_und_Hausnummer, replacement.Straße_und_Hausnummer);
    const deleteDocument = id => fetch(origin + workspace + '/documents/' + id, {
      method: 'DELETE', headers: { ...reader, origin, 'Content-Type': 'application/json' }, body: '{}',
    });
    const uploadSignedPdf = (owner, signedFor) => fetch(origin + workspace + '/records/' + owner + '/project/upload?' +
      new URLSearchParams({ name: 'Signiert.pdf', ...(signedFor ? { signedFor } : {}) }), {
      method: 'POST', headers: { ...reader, origin, 'Content-Type': 'application/pdf' }, body: pdfBytes,
    });
    const setSignature = pdfId => updateWorkspace('/documents/' + oldDraft.id + '/signature', { pdfId });
    assert.equal((await uploadSignedPdf(employee.id, oldDraft.id)).status, 409);
    const signedUpload = await uploadSignedPdf(file.id, oldDraft.id);
    assert.equal(signedUpload.status, 201);
    const { id: signedId } = await signedUpload.json();
    let pair = (await listWorkspace()).documents;
    assert.equal(pair.find(doc => doc.id === oldDraft.id).signedPdfId, signedId);
    const folders = await fetch(origin + workspace + '/onedrive/folders?folder=' + encodeURIComponent('01. Kunden'), { headers: reader });
    assert.deepEqual(await folders.json(), { folders: ['Testkunde'] });
    const destination = workspace + '/documents/' + signedId + '/onedrive';
    assert.equal((await post(destination, { folder: '../01. Kunden', confirmed: true }, reader)).status, 400);
    assert.equal((await post(destination, { folder: '01. Kunden/Testkunde' }, reader)).status, 400);
    assert.equal(driveUploads.length, 0);
    const exportPdf = await post(destination, { folder: '01. Kunden/Testkunde', confirmed: true }, reader);
    assert.deepEqual(await exportPdf.json(), { uploaded: true, current: true });
    assert.deepEqual(driveUploads, [{
      company: 'tc', folder: '03. Vertragswesen/01. Kunden/Testkunde',
      name: pair.find(doc => doc.id === signedId).filename, type: 'application/pdf', content: '%PDF-',
    }]);
    const exported = (await listWorkspace()).documents;
    assert.equal(exported.find(doc => doc.id === signedId).driveCurrent, 1);
    assert.equal(exported.find(doc => doc.id === oldDraft.id).driveUploadedAt, null);
    assert.equal((await updateWorkspace('/documents/' + signedId + '/name', { filename: 'Umbenannt.pdf' })).status, 200);
    assert.equal((await listWorkspace()).documents.find(doc => doc.id === signedId).driveCurrent, 0);
    assert.equal(pair.find(doc => doc.id === signedId).signedForId, oldDraft.id);
    assert.equal(pair.find(doc => doc.id === signedId).status, 'signed');
    assert.equal((await uploadSignedPdf(file.id, oldDraft.id)).status, 409);
    assert.equal((await setSignature(null)).status, 200);
    assert.equal((await listWorkspace()).documents.find(doc => doc.id === signedId).signedForId, null);
    assert.equal((await setSignature(signedId)).status, 200);
    assert.equal((await updateWorkspace('/documents/' + oldDraft.id, { status: 'signed', done: true })).status, 200);
    const editedSignedWord = await post(updateProject, {
      documentId: oldDraft.id, version: 0, values: updatedValues, status: 'complete', filename: 'Word aktualisiert',
    }, reader);
    assert.equal(editedSignedWord.status, 200);
    const editedPair = (await listWorkspace()).documents;
    assert.equal(editedPair.find(doc => doc.id === oldDraft.id).filename, 'Word aktualisiert.docx');
    assert.equal(editedPair.find(doc => doc.id === oldDraft.id).status, 'signed');
    assert.equal(editedPair.find(doc => doc.id === oldDraft.id).signedPdfId, signedId);
    assert.deepEqual(Buffer.from(await (await fetch(historyUrl + '/' + signedId + '/download', { headers: reader })).arrayBuffer()), pdfBytes);
    assert.equal((await updateWorkspace('/documents/' + oldDraft.id, { status: 'draft', done: false })).status, 200);
    assert.equal((await deleteDocument(oldDraft.id)).status, 200);
    assert.equal((await listWorkspace()).documents.find(doc => doc.id === signedId).signedForId, null);
    assert.equal((await deleteDocument(signedId)).status, 200);
    assert.equal((await listWorkspace()).documents.some(doc => doc.id === oldDraft.id), false);
    assert.equal((await fetch(historyUrl + '/' + oldDraft.id + '/download', { headers: reader })).status, 404);
    assert.equal(db.prepare('SELECT id FROM freelancer_contract_order WHERE id=?').get(oldDraft.id), undefined);
    const serviceValues = Object.fromEntries(bundled.variables.map(key => [key, '']));
    const richDescription = 'astra-service:1:' + JSON.stringify([
      ['', [1, 'Fett & sicher'], [0, ' und '], [2, 'Kursivwort']],
      ['ul', [0, 'Prüfpunkt']],
      ['ol', [0, 'Folgeschritt']],
    ]);
    Object.assign(serviceValues, { Leistungsschein_Nummer: 'LS-2026-03', Freelancer_Vorname: 'Test', Freelancer_Nachname: 'Person',
      Leistungsschein_Projektbeschreibung: richDescription });
    const createService = workspace + '/records/' + employee.id + '/service';
    const service = { version: 0, values: serviceValues, status: 'draft', filename: 'Leistungsnachweis Dezember' };
    const draftOwner = await (await post(workspace + '/records', {
      category: 'freelancer', firstName: 'Draft', lastName: 'Owner',
    }, reader)).json();
    const removableDraft = await post(workspace + '/records/' + draftOwner.id + '/service', service, reader);
    assert.equal(removableDraft.status, 200);
    const { id: removableDraftId } = await removableDraft.json();
    assert.equal((await removeRecord(draftOwner.id)).status, 409);
    assert.equal((await removeRecord(draftOwner.id, reader, true)).status, 200);
    assert.equal((await fetch(historyUrl + '/' + removableDraftId + '/download', { headers: reader })).status, 404);
    assert.equal((await removeRecord(file.id, reader, true)).status, 409);
    const savedService = await post(createService, service, reader);
    assert.equal(savedService.status, 200);
    const { id: serviceId, filename: serviceName } = await savedService.json();
    assert.equal(serviceName, 'Leistungsnachweis Dezember.docx');
    assert.equal((await listWorkspace()).documents.find(item => item.id === serviceId).status, 'draft');
    assert.equal((await post(createService, { ...service, documentId: serviceId, status: 'complete' }, reader)).status, 200);
    assert.equal((await updateWorkspace('/documents/' + serviceId, { status: 'signed', done: true })).status, 200);
    const history = (await listWorkspace()).documents.filter(item => item.id === serviceId);
    assert.equal(history.length, 1);
    assert.equal(history[0].status, 'signed');
    assert.equal((await deleteDocument(serviceId)).status, 409);
    assert.equal(history[0].done, 1);
    assert.equal(history[0].serviceNumber, 'LS-2026-03');
    const serviceDetails = body => updateWorkspace('/documents/' + serviceId + '/details', {
      filename: history[0].filename, start: '', end: '', ...body,
    });
    const manualNumber = await (await serviceDetails({ serviceNumber: '0018-A' })).json();
    assert.equal(manualNumber.serviceNumber, '0018-A');
    assert.equal((await listWorkspace()).documents.find(doc => doc.id === serviceId).serviceNumber, '0018-A');
    const restoredNumber = await (await serviceDetails({ serviceNumber: '' })).json();
    assert.equal(restoredNumber.serviceNumber, 'LS-2026-03');
    assert.equal(restoredNumber.serviceNumberManual, false);
    const rename = '/documents/' + serviceId + '/name';
    assert.equal((await updateWorkspace(rename, { filename: '../Ungültig' })).status, 400);
    assert.deepEqual(await (await updateWorkspace(rename, { filename: 'Leistungsschein geprüft.docx' })).json(),
      { filename: 'Leistungsschein geprüft.docx' });
    assert.equal((await listWorkspace()).documents.find(item => item.id === serviceId).filename, 'Leistungsschein geprüft.docx');
    const serviceBytes = await (await fetch(historyUrl + '/' + serviceId + '/download', { headers: reader })).arrayBuffer();
    const serviceXml = new PizZip(Buffer.from(serviceBytes)).file('word/document.xml').asText();
    const descriptionParagraph = serviceXml.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)
      .find(paragraph => paragraph.includes('Fett &amp; sicher'));
    assert.match(descriptionParagraph, /<w:ind w:left="2710"\/>/);
    const footer = new PizZip(Buffer.from(serviceBytes)).file('word/footer1.xml').asText();
    const columns = [...footer.matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map(match => match[0]);
    assert.equal(columns.length, 3);
    assert.match(columns[0], /Rheinpromenade/);
    assert.match(columns[1], /IBAN:.*BIC:/);
    assert.match(columns[2], /Amtsgericht Düsseldorf.*Steuernummer:/);
    assert.match(serviceXml, /LS-2026-03/);
    assert.match(serviceXml, /Test Person/);
    assert.match(serviceXml, /<w:b w:val="1"\/><w:i w:val="0"\/><\/w:rPr><w:t xml:space="preserve">Fett &amp; sicher/);
    assert.match(serviceXml, /<w:b w:val="0"\/><w:i w:val="1"\/><\/w:rPr><w:t xml:space="preserve">Kursivwort/);
    assert.match(serviceXml, /• <\/w:t>.*?Prüfpunkt/);
    assert.match(serviceXml, /1\. <\/w:t>.*?Folgeschritt/);
    assert.doesNotMatch(serviceXml, /ASTRARICH|astra-service/);
    const savedRichValues = await (await fetch(historyUrl + '/' + serviceId, { headers: reader })).json();
    assert.equal(savedRichValues.values.Leistungsschein_Projektbeschreibung, richDescription);
    if (process.env.ASTRA_REQUIRE_BROWSER_TEST === '1') {
      const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
      for (const [type, field] of [['project', 'Projektnummer'], ['framework', 'Freelancer_Firmenname'], ['service', 'Leistungsschein_Nummer']]) {
        const [template] = (await (await fetch(origin + workspace + '/templates/' + type, { headers: reader })).json())
          .filter(item => item.version === 0);
        const previewValues = Object.fromEntries(template.variables.map(key => [key, '']));
        previewValues[field] = 'ASTRAPDF2026';
        if (type === 'service') previewValues.Leistungsschein_Projektbeschreibung = richDescription;
        if (type === 'framework') Object.assign(previewValues, { Freelancer_PLZ: '41464', Freelancer_Ort: 'Musterstadt' });
        const response = await post(workspace + '/templates/' + type + '/preview', { version: 0, values: previewValues }, reader);
        assert.equal(response.status, 200);
        const task = getDocument({ data: new Uint8Array(await response.arrayBuffer()), useSystemFonts: true });
        try {
          const pdf = await task.promise;
          const page = await pdf.getPage(1);
          const data = await page.getTextContent();
          const text = data.items.map(item => item.str).join(' ');
          assert.match(text, /ASTRAPDF2026/);
          if (type !== 'service') assert.match(text, /info@TestConsulting\.de/i);
          if (type === 'service') assert.match(text, /Fett & sicher\s+und\s+Kursivwort.*•\s+Prüfpunkt.*1\.\s+Folgeschritt/);
          if (type === 'framework') {
            const last = await pdf.getPage(pdf.numPages);
            const signature = (await last.getTextContent()).items;
            const dateLines = signature.filter(item => item.str?.includes('Ort, Datum'));
            assert.equal(dateLines.length, 2);
            assert.ok(Math.abs(dateLines[0].transform[5] - dateLines[1].transform[5]) < 2);
            assert.ok(Math.abs(dateLines[0].transform[4] - dateLines[1].transform[4]) > 120);
            assert.match(signature.map(item => item.str).join(' '), /41464 Musterstadt/);
            const clauses = (await (await pdf.getPage(2)).getTextContent()).items.map(item => item.str).join(' ');
            assert.match(clauses, /1\.2\s+Es ist der ausdrückliche Wunsch/);
            assert.match(clauses, /Anlage 1\s+definierten Dienstleistungen/);
          }
        } finally { await task.destroy(); }
      }
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
