const express = require('express');
const rateLimit = require('express-rate-limit').default;
const { verifyCredentials } = require('../users');
const { requireAuthApi } = require('../middleware/auth');
const { requireCsrf, requireSameOriginJson } = require('../middleware/csrf');

const PDF = 'application/pdf';
const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0,max) : '';
const validDate = value => !value || /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
function requireValue(valid, message) {
  if (!valid) throw Object.assign(new Error(message), { status:400 });
}

module.exports = function salesRoutes({ db, allowedOrigins, access, recruitingDrive, recruitingCompanyFor }) {
  const router = express.Router();
  const store = require('../sales/store')(db);
  const sources = require('../sales/sources')(db);
  const { portalVault } = require('../fibu/portal-vault');
  const vault = portalVault(db,process.env.SALES_PORTAL_KEY || process.env.FIBU_PORTAL_KEY || process.env.FIBU_TOKEN_KEY);
  const accessScope='sales';
  const recruiting = require('../sales/recruiting-jobs')({ db, vault, drive: recruitingDrive });
  function portalSummary(key, editor) {
    const configured=vault.ids(accessScope).includes(key);
    const account=configured&&vault.ready&&editor?vault.get(accessScope,key):null;
    return { configured, username:account?.username||'', version:account?.version||0 };
  }
  const write = [requireSameOriginJson(allowedOrigins), requireCsrf, express.json({ limit: '15mb' })];
  const guided = require('../sales/guided-recruiting')(recruiting, parseRecruitingAd);
  router.use('/guided-recruiting', guided.router);
  router.use(requireAuthApi,(req,res,next) => {
    res.set('Cache-Control','no-store');
    req.salesAccess=access(req.user.email);
    if (req.method==='POST' && !req.salesAccess.edit) return res.status(403).json({error:'Der Vertriebspilot ist für dieses Konto schreibgeschützt.'});
    next();
  });
  router.use('/recruiting-jobs', (req, res, next) => {
    if (!req.salesAccess.edit) return res.status(403).json({ error: 'Zugriff auf Freelancer-Jobs ist für dieses Konto gesperrt.' });
    if (recruitingCompanyFor) recruitingCompanyFor(req.user);
    next();
  });
  router.get('/recruiting-jobs/columns', (req, res) => res.json(recruiting.getColumns(req.user.id)));
  router.post('/recruiting-jobs/columns', ...write, (req, res) => res.json(recruiting.configure(req.user.id, req.body?.columns)));
  router.post('/recruiting-jobs/columns/order', ...write, (req, res) => res.json(recruiting.reorder(req.user.id, req.body?.ids)));
  router.get('/recruiting-jobs', (req, res) => res.json(recruiting.list(req.user.id)));
  const { advertisementRequirements } = require('../sales/recruiting-requirements');
  router.post('/recruiting-jobs', ...write, async (req, res) => {
    const body = req.body || {};
    const advertisement = parseRecruitingAd(body);
    const analysis = await advertisementRequirements(advertisement.description, advertisement.attachment);
    const result = recruiting.create(req.user.id, body, { ...advertisement, ...analysis });
    res.status(result.existing ? 200 : 201).json(result);
  });
  function recruitingFile(res, file, download = false) {
    const pdf = /\.pdf$/i.test(file.name);
    if (!pdf || download) res.attachment(file.name);
    res.set('X-Content-Type-Options', 'nosniff');
    res.type(pdf ? PDF : WORD).send(file.bytes);
  }
  router.post('/recruiting-jobs/:id/guided', ...write, (req, res) =>
    res.status(202).json(guided.start(req.user.id, req.params.id)));
  router.get('/recruiting-jobs/:id', (req, res) => res.json(recruiting.detail(req.user.id, req.params.id)));
  router.get('/recruiting-jobs/:id/advertisement', (req, res) => recruitingFile(res, recruiting.ad(req.user.id, req.params.id)));
  router.get('/recruiting-jobs/:id/candidates/:key/documents/:file', async (req, res) => {
    const { id, key, file } = req.params;
    recruitingFile(res, await recruiting.document(req.user.id, id, key, file), req.query.download === '1');
  });
  router.post('/recruiting-jobs/:id/candidates/:key/documents', ...write, async (req, res) => {
    const { attachment } = parseRecruitingAd(req.body || {});
    requireValue(attachment, 'Bitte einen Lebenslauf als PDF oder DOCX hochladen.');
    res.status(201).json(await recruiting.uploadDocument(req.user.id, req.params.id, req.params.key, attachment));
  });
  function parseRecruitingAd({ description = '', name, content }) {
    requireValue(typeof description === 'string' && description.length <= 100000, 'Ausschreibung auf 100.000 Zeichen begrenzen.');
    let attachment;
    if (content) {
      requireValue(typeof name === 'string' && name.length <= 180 && !/[\\/\x00-\x1f]/.test(name) &&
        typeof content === 'string' && content.length <= 14000000, 'Ungültige Ausschreibungsdatei.');
      const bytes = Buffer.from(content, 'base64');
      requireValue(bytes.length <= 10 * 1024 * 1024, 'Datei darf maximal 10 MB groß sein.');
      if (/\.pdf$/i.test(name)) requireValue(bytes.subarray(0, 5).toString() === '%PDF-', 'Ungültige PDF-Datei.');
      else {
        requireValue(/\.docx$/i.test(name), 'Bitte PDF oder DOCX auswählen.');
        try { require('../contract-templates').openDocx(bytes); }
        catch { requireValue(false, 'Ungültige Word-Datei.'); }
      }
      attachment = { name, bytes };
    }
    return { description: description.trim(), attachment };
  }
  router.post('/recruiting-jobs/:id/advertisement', ...write, async (req, res) => {
    const { description, attachment } = parseRecruitingAd(req.body || {});
    const current = recruiting.detail(req.user.id, req.params.id);
    const file = attachment || (current.attachment ? recruiting.ad(req.user.id, req.params.id) : null);
    const analysis = await advertisementRequirements(description, file);
    recruiting.updateAd(req.user.id, req.params.id, description, attachment, analysis);
    res.json({ ok: true });
  });
  router.post('/recruiting-jobs/:id/import-candidates', ...write, (req, res) => {
    const { project, candidates } = req.body || {};
    requireValue(Array.isArray(candidates) && candidates.length > 0 && candidates.length <= 200, 'Ungültige Bewerbungsliste.');
    const entries = candidates.map(entry => {
      requireValue(entry && typeof entry.id === 'string' && /^\d{1,20}$/.test(entry.id) && text(entry.name,150),
        'Bewerbung mit ungültiger Portal-ID oder ohne Namen.');
      const rate = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : text(value,30);
      return { id:entry.id, name:text(entry.name,150), remote:rate(entry.remote), onsite:rate(entry.onsite),
        available:text(entry.available,170), reason:text(entry.reason,2000), next:text(entry.next,500),
        communication:entry.communication === true };
    });
    requireValue(new Set(entries.map(entry => entry.id)).size === entries.length, 'Portal-IDs im Import müssen eindeutig sein.');
    recruiting.importCandidates(req.user.id, req.params.id, project, entries);
    res.json({ count:entries.length });
  });
  router.post('/recruiting-jobs/:id/candidates', ...write, (req, res) =>
    res.status(201).json(recruiting.createCandidate(req.user.id, req.params.id, req.body?.name)));
  router.post('/recruiting-jobs/:id/candidates/:key', ...write, (req, res) => {
    const values = recruiting.editCandidate(req.user.id, req.params.id, req.params.key, req.body?.values || {}, req.body?.remove === true);
    res.json({ ok: true, values });
  });
  router.post('/recruiting-jobs/:id/edit', ...write, (req, res) => {
    recruiting.editJob(req.user.id, req.params.id, req.body || {});
    res.json({ ok: true });
  });
  router.post('/recruiting-jobs/:id/candidates/:key/seen', ...write, (req, res) => {
    res.json(recruiting.markSeen(req.user.id, req.params.id, req.params.key, req.body?.seq));
  });
  router.post('/recruiting-jobs/:id/candidates/:key/unread', ...write, (req, res) => {
    res.json(recruiting.markUnread(req.user.id, req.params.id, req.params.key));
  });
  router.post('/recruiting-jobs/:id/archive', ...write, (req, res) => {
    recruiting.archive(req.user.id, req.params.id);
    res.json({ ok: true });
  });
  router.post('/recruiting-jobs/:id/:action', ...write, (req, res) => {
    const { id, action } = req.params;
    requireValue(['start', 'run', 'pause'].includes(action), 'Unbekannte Job-Aktion.');
    recruiting.schedule(req.user.id, id, action);
    res.status(202).json({ ok: true });
  });
  router.get('/sources', (req,res) => res.json({
    config:sources.getConfig(), definitions:sources.definitions, run:sources.recent(),
    credentialStorageReady:vault.ready, credentials:Object.fromEntries(Object.keys(sources.definitions).map(key=>[key,portalSummary(key,req.salesAccess.edit)]))
  }));
  router.post('/sources',...write,(req,res) => {
    const b=req.body||{};
    requireValue(Array.isArray(b.sources)&&b.sources.every(key=>Object.hasOwn(sources.definitions,key)),'Unbekannte Quelle.');
    requireValue(Array.isArray(b.keywords)&&b.keywords.length<=30,'Maximal 30 Suchbegriffe eingeben.');
    requireValue(Array.isArray(b.times)&&b.times.length<=12&&b.times.every(t=>typeof t==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(t)),'Ungültige Suchzeiten.');
    res.json(sources.save({revision:b.revision,sources:[...new Set(b.sources)],
      keywords:[...new Set(b.keywords.map(k=>text(k,75)).filter(Boolean))],times:[...new Set(b.times)].sort()}));
  });
  router.post('/sources/:key/credentials',...write,(req,res) => {
    const key=req.params.key, b=req.body||{};
    requireValue(Object.hasOwn(sources.definitions,key),'Unbekannte Quelle.');
    requireValue(typeof b.username==='string'&&b.username.trim()&&b.username.length<=250,'Benutzername eingeben.');
    requireValue(typeof b.password==='string'&&b.password.length<=1000,'Ungültiges Passwortfeld.');
    requireValue(Number.isSafeInteger(b.version)&&b.version>=0,'Versionsangabe fehlt.');
    const previous=vault.get(accessScope,key), username=b.username.trim();
    requireValue(b.password||(previous?.username===username&&previous.password),
      'Beim ersten Speichern oder einem Wechsel des Benutzernamens ein Passwort eingeben.');
    const password = b.password || previous.password;
    const version = vault.put(accessScope,key,{username,password},b.version);
    const stored = vault.get(accessScope,key);
    if (stored?.version !== version || stored.username !== username || stored.password !== password) {
      throw Object.assign(new Error('Gespeicherter Portalzugang konnte nicht verifiziert werden.'), { status:500 });
    }
    res.json({ configured:true, username:stored.username, version:stored.version });
  });
  const portalRevealLimit = rateLimit({
    windowMs:15 * 60 * 1000, limit:5, keyGenerator:req => String(req.user.id),
    standardHeaders:'draft-8', legacyHeaders:false, skipSuccessfulRequests:true,
    message:{ error:'Zu viele Bestätigungsversuche. Bitte warte 15 Minuten.' },
  });
  router.post('/sources/freelancermap/reveal-password', ...write, portalRevealLimit, async (req, res) => {
    if (!req.salesAccess.approve) return res.status(403).json({ error:'Passwortanzeige erfordert die Vertriebsfreigabe.' });
    const { holdingPassword, version } = req.body || {};
    requireValue(typeof holdingPassword === 'string' && holdingPassword.length > 0 &&
      Number.isSafeInteger(version) && version > 0, 'Holding-Passwort und aktuelle Zugangsversion erforderlich.');
    const user = await verifyCredentials(req.user.email, holdingPassword);
    if (!user || user.id !== req.user.id || user.session_version !== req.session.sessionVersion) {
      return res.status(403).json({ error:'Holding-Passwort konnte nicht bestätigt werden.' });
    }
    const account = vault.get(accessScope, 'freelancermap');
    if (!account || account.version !== version) {
      return res.status(409).json({ error:'Der Portalzugang wurde geändert. Bitte lade die Vertriebskonfiguration neu.' });
    }
    res.json({ password:account.password, version:account.version });
  });

  let loginCheckRunning = false;
  router.post('/sources/freelancermap/login-check', ...write, async (req, res) => {
    if (loginCheckRunning) return res.status(409).json({ error:'Ein Freelancermap-Login-Test läuft bereits.' });
    const account = vault.get(accessScope, 'freelancermap');
    if (!account) return res.status(409).json({ error:'Bitte zuerst den Freelancermap-Zugang speichern.' });
    loginCheckRunning = true;
    const send = (type, message) => {
      if (!res.destroyed) res.write(JSON.stringify({ type, message }) + '\n');
    };
    try {
      res.type('application/x-ndjson').set('X-Accel-Buffering', 'no');
      res.flushHeaders();
      send('step', 'Verwendeter Benutzername: ' + account.username);
      send('step', 'Gespeicherter Zugang, Version ' + account.version + ' · Passwort: ' + (account.password ? 'hinterlegt' : 'fehlt'));
      await require('../sales/freelancermap').checkLogin(account, message => send('step', message));
      send('success', 'Anmeldung erfolgreich. Die Ansicht für eingegangene Bewerbungen ist erreichbar.');
    } catch (error) {
      send('error', error.status === 422 ? error.message : 'Der Login-Test konnte nicht abgeschlossen werden.');
    } finally {
      loginCheckRunning = false;
      res.end();
    }
  });
  router.post('/sources/check',...write,(req,res) => res.status(202).json({id:sources.start()}));
  router.get('/employees', (req,res) => res.json(store.listEmployees()));
  router.post('/employees',...write,(req,res) => {
    const b = req.body || {};
    const e = { name:text(b.name,150), role:text(b.role,150), available:text(b.available,10), bench:b.bench===true, eligible:b.eligible===true };
    requireValue(e.name && e.role && validDate(e.available),'Name, Rolle und gegebenenfalls gültige Verfügbarkeit eingeben.');
    res.json(store.saveEmployee(text(b.id,50),e));
  });
  router.post('/employees/:id/masters',...write,async(req,res) => {
    const b = req.body || {}, name = text(b.name,160);
    const content = Buffer.from(text(b.content,14_000_000),'base64');
    const type = name.toLowerCase().endsWith('.pdf') && content.subarray(0,5).toString()==='%PDF-' ? PDF :
      name.toLowerCase().endsWith('.docx') && content.subarray(0,4).equals(Buffer.from([80,75,3,4])) ? WORD : null;
    requireValue(type && content.length <= 10*1024*1024,'PDF oder Word-Datei (.docx) bis 10 MB angeben.');
    requireValue(Number.isSafeInteger(b.version) && b.version>=0,'Master-Version fehlt.');
    let evidence;
    try {
      const extracted = type===PDF ? (await require('../fibu/pdf').extract(content)).text :
        require('../sales/word-text')(content);
      evidence = text(extracted,100_000);
    } catch {
      requireValue(false,'Dokument konnte nicht gelesen werden.');
    }
    res.status(201).json(store.addMaster(req.params.id,{name,type,content,evidence},b.version,req.user.id));
  });
  router.get('/masters/:id/preview', (req,res) => {
    const m=store.master(req.params.id);
    res.json({type:m.type,evidence:m.evidence});
  });
  router.get('/masters/:id', (req,res) => {
    const m = store.master(req.params.id);
    if (m.type!==PDF || req.query.download==='1') res.attachment(m.name);
    res.type(m.type).send(m.content);
  });
  router.get('/employees/:id/history', (req,res) => res.json(store.history(req.params.id)));
  router.get('/cvs/:id', (req,res) => res.json(store.cv(req.params.id)));
  router.get('/cvs/:id/download/:format', async(req,res) => {
    const { format } = req.params;
    requireValue(['docx','pdf'].includes(format),'Unbekanntes Dokumentformat.');
    const c=store.cv(req.params.id), p=store.findProject(c.project), e=store.employee(c.employee);
    const name=(e.name+' - '+(p.reference||p.title)).replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').slice(0,140);
    const documents=require('../sales/documents');
    const bytes=await (format==='pdf'?documents.pdf(c.content):documents.word(c.content));
    res.attachment(name+'.'+format).type(format==='pdf'?PDF:WORD).send(bytes);
  });
  router.get('/projects', (req,res) => res.json(store.listProjects()));
  router.get('/projects/:id', (req,res) => res.json({
    project:store.findProject(req.params.id), suggestions:store.suggestions(req.params.id)
  }));
  router.post('/projects',...write,(req,res) => {
    const b=req.body || {};
    const limits={title:220,original:100_000,source:100,supplier:150,reference:200,originalLink:1000,messageId:500,
      contact:150,address:240,received:32,start:80,duration:80,utilization:80,location:150,model:100};
    const p=Object.fromEntries(Object.entries(limits).map(([name,max])=>[name,text(b[name],max)]));
    requireValue(p.title && p.original && p.source,'Titel, Originalausschreibung und Quelle sind erforderlich.');
    requireValue(!p.originalLink || /^https?:\/\/[^\s]+$/i.test(p.originalLink),'Original-Link muss mit HTTPS oder HTTP beginnen.');
    p.requirements=(Array.isArray(b.requirements)?b.requirements:[]).slice(0,80)
      .map(r=>({ text:text(r?.text,300), kind:['Muss','Kann'].includes(r?.kind)?r.kind:'Offen' })).filter(r=>r.text);
    const result=store.importProject(p);
    res.status(result.duplicate?200:201).json(result);
  });
  router.post('/projects/:id/offer',...write,(req,res) => {
    const b=req.body || {};
    requireValue(Array.isArray(b.candidates) && b.candidates.length<=25,'Ungültige Mitarbeiterauswahl.');
    const candidates=b.candidates.map(c=>{
      requireValue(c && typeof c==='object','Ungültige Mitarbeiterauswahl.');
      const rateCents=c.rateCents===null || c.rateCents===undefined ? null : c.rateCents;
      const start=text(c.start,10), content=text(c.content,100_000);
      requireValue(c.employee && c.master && content,'Mitarbeiter, Master-Version und CV-Inhalt angeben.');
      requireValue(validDate(start)&&(rateCents===null || Number.isSafeInteger(rateCents)&&rateCents>0),'Ungültiger Starttermin oder Stundensatz.');
      return {employee:text(c.employee,50),master:text(c.master,50),rateCents,start,content,terms:text(c.terms,2000)};
    });
    requireValue(new Set(candidates.map(c=>c.employee)).size===candidates.length,'Mitarbeiter nur einmal auswählen.');
    const offer={recipient:text(b.recipient,500),letter:text(b.letter,20_000),channel:text(b.channel,100),candidates};
    requireValue(offer.channel,'Versandkanal angeben.');
    res.json(store.saveOffer(req.params.id,b.revision,offer,req.user.id));
  });
  router.post('/projects/:id/move',...write,(req,res) => {
    const b=req.body||{};
    requireValue(['new','review'].includes(b.state),'Für Freigegeben den Freigabedialog nutzen.');
    res.json(store.move(req.params.id,b.revision,b.state));
  });
  router.post('/projects/:id/approve',...write,(req,res) => {
    if(!req.salesAccess.approve)return res.status(403).json({error:'Keine Freigabeberechtigung.'});
    const b=req.body||{};
    requireValue(b.confirm===true,'Diese Angebotsversion ausdrücklich bestätigen.');
    res.json(store.approve(req.params.id,b.revision,req.user.id));
  });
  router.post('/projects/:id/confirm-manual',...write,(req,res) => {
    const b=req.body||{},evidence=text(b.evidence,2000);
    requireValue(b.confirm===true && evidence,'Einreichung ausdrücklich bestätigen und Nachweis erfassen.');
    res.json(store.confirmManual(req.params.id,b.revision,req.user.id,evidence));
  });
  router.use((err,req,res,next) => {
    if (err.status>=400 && err.status<500) return res.status(err.status).json({error:err.status===413?'Anfrage ist zu groß.':err.message});
    next(err);
  });
  return router;
};
