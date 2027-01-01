const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const db = require('./db');
const SqliteSessionStore = require('./session-store');
const authRoutes = require('./routes/auth');
const sidebarSettingsRoutes = require('./routes/sidebar-settings');
const { getSettings } = require('./sidebar-settings');
const { requireAuthPage } = require('./middleware/auth');
const { publicUser } = require('./users');

const PUBLIC_DIR = process.env.PUBLIC_DIR || path.join(__dirname, '..', '..');
const PRIVATE_DIR = path.join(__dirname, '..', 'private');
const SESSION_COOKIE = 'ch.sid';

// JSON sicher in ein <script>-Tag einbetten.
const inlineJson = obj => JSON.stringify(obj)
  .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
  .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

function createApp(options = {}) {
  const fibuUiVersion=require('./fibu/ui-version')();
  const isProd = process.env.NODE_ENV === 'production';
  let secret = options.sessionSecret || process.env.SESSION_SECRET;
  if (!secret) {
    if (isProd) throw new Error('SESSION_SECRET muss in Produktion gesetzt sein');
    secret = crypto.randomBytes(32).toString('hex');
    console.warn('[warn] SESSION_SECRET nicht gesetzt – zufälliges Secret für diese Laufzeit verwendet');
  }
  const allowedOrigins = (process.env.FRONTEND_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const loginLimit = options.loginLimit || Number(process.env.LOGIN_RATE_LIMIT) || 10;

  const app = express();
  app.disable('x-powered-by');
  app.set('sessionCookieName', SESSION_COOKIE);
  if (isProd || process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY || 1));

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
    next();
  });

  const salesUsers = (key, fallback='') => new Set((process.env[key] ?? fallback)
    .split(',').map(email=>email.trim().toLowerCase()).filter(Boolean));
  const salesApprovers = salesUsers('SALES_APPROVER_USERS',isProd?'taner.ceremesiz@testconsulting.de':'');
  const salesEditors = salesUsers('SALES_EDITOR_USERS');
  const salesAccess = email => {
    const login=email.toLowerCase();
    const approve=salesApprovers.has(login);
    return {approve,edit:approve||salesEditors.has(login)};
  };
  const normalJson=express.json({ limit: '10kb' });
  const templateJson=express.json({ limit: '2mb' });
  app.use(['/api/freelancers/records/:id/templates/:type', '/api/freelancers/contract-config/:type'], templateJson);
  app.use((req,res,next)=>req.path.startsWith('/api/sales/') || /^\/api\/holding-timeline(?:\/|$)/.test(req.path) || /^\/api\/task-board\/?$/i.test(req.path) || req.path.startsWith('/api/fibu-runner/')||/^\/api\/fibu\/imports\/[^/]+$/.test(req.path)?next():normalJson(req,res,next));
  app.use(session({
    name: SESSION_COOKIE,
    secret,
    store: new SqliteSessionStore(db),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { httpOnly: true, secure: 'auto', sameSite: 'lax', maxAge: 8 * 60 * 60 * 1000 },
  }));

  app.get('/health', (req, res) => res.json({ ok: true }));
  app.use('/api/auth', authRoutes({ allowedOrigins, loginLimit }));
  app.use('/api/sidebar-settings', sidebarSettingsRoutes({ allowedOrigins }));
  const fibu=require('./routes/fibu')({ db, allowedOrigins, ...options.fibu });
  app.use('/api/fibu', fibu);
  app.use('/api/fibu-runner', fibu.runnerRouter);
  const taskBoard=require('./routes/task-board')(db,allowedOrigins);
  app.use('/api/task-board',taskBoard.router);
  app.use('/api/holding-timeline', require('./routes/holding-timeline')({ db, allowedOrigins }));
  app.use('/api/sales', require('./routes/sales')({ db, allowedOrigins, access:salesAccess, recruitingDrive:fibu.recruitingDrive, recruitingCompanyFor:fibu.recruitingCompanyFor }));
  app.use('/api/freelancers', require('./routes/freelancers')({
    db, allowedOrigins, secret: process.env.FREELANCER_RECORD_SECRET || secret,
    publicUrl: process.env.FREELANCER_FORM_URL, contractDrive: fibu.contractDrive,
  }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Nicht gefunden' }));

  const questionnaireFiles = {
    '/fragebogen/app.js': 'fragebogen.js',
    '/fragebogen/testconsulting-logo.png': 'fragebogen-logo.png',
  };
  app.get(['/fragebogen', '/fragebogen/', ...Object.keys(questionnaireFiles)], (req, res) => {
    res.set({
      'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    res.sendFile(path.join(PRIVATE_DIR, questionnaireFiles[req.path] || 'fragebogen.html'));
  });

  // Öffentliche Website
  const indexFile = path.join(PUBLIC_DIR, 'index.html');
  app.get(['/', '/index.html'], (req, res) => res.sendFile(indexFile));
  app.get('/favicon.png', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'favicon.png')));

  // Interner Bereich – wird nur an angemeldete Benutzer ausgeliefert.
  const internFile = path.join(PRIVATE_DIR, 'intern.html');
  let internCache = null;
  const internHtml = () => (isProd && internCache) || (internCache = fs.readFileSync(internFile, 'utf8'));
  app.get(['/intern', '/intern/'], requireAuthPage, (req, res) => {
    const sales = salesAccess(req.user.email);
    const boot = { user: publicUser(req.user), csrfToken: req.session.csrfToken, sidebarSettings: getSettings(),fibuUiVersion,taskBoard:taskBoard.read(),salesPilot:true,salesEditor:sales.edit,salesApprover:sales.approve };
    const html = internHtml().replaceAll('__FIBU_UI_VERSION__',fibuUiVersion).replace('<!--__BOOT__-->', () => `<script>window.__BOOT__=${inlineJson(boot)}</script>`);
    res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
    res.type('html').send(html);
  });
  app.get(['/intern/sales.js', '/intern/freelancers.js', '/intern/contract-workspace.js', '/intern/nebenkosten.js', '/intern/nebenkosten.css'], requireAuthPage, (req,res) => {
    res.set('Cache-Control','no-store').sendFile(path.join(PRIVATE_DIR,path.basename(req.path)));
  });
  app.get('/intern/fibu.js', requireAuthPage, (req, res) => {
    res.set('Cache-Control', 'no-store').sendFile(path.join(PRIVATE_DIR, 'fibu.js'));
  });
  app.get(['/intern/fibu-cockpit.js','/intern/fibu-cockpit.css'], requireAuthPage, (req,res)=>{
    res.set('Cache-Control','no-store').sendFile(path.join(PRIVATE_DIR,path.basename(req.path)));
  });

  app.use((req, res) => res.status(404).type('text').send('Nicht gefunden'));

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Die Anfrage ist zu groß.' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Ungültige Anfrage' });
    console.error(err);
    res.status(500).json({ error: 'Interner Fehler' });
  });

  return app;
}

module.exports = { createApp };
