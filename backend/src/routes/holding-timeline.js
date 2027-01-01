const express = require('express');
const { requireAuthApi } = require('../middleware/auth');
const { requireCsrf, requireSameOriginJson } = require('../middleware/csrf');

function clean(event) {
  if (!event || !/^t[\w-]{1,70}$/.test(event.id || '') ||
      typeof event.title !== 'string' || !event.title.trim() || event.title.length > 500 ||
      typeof event.text !== 'string' || event.text.length > 15000 ||
      !['holding','tc','immo','ppt','person'].includes(event.co) ||
      !['gruendung','wechsel','person','meilenstein'].includes(event.type) ||
      !['none','day','month','year'].includes(event.prec) ||
      typeof event.date !== 'string' || (event.date && !/^\d{4}-\d{2}-\d{2}$/.test(event.date))) return null;
  const { id, title, text, co, type, prec, date, img = '' } = event;
  if (typeof img !== 'string' || img.length > 500000 ||
      (img && !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(img))) return null;
  return { id, title, text, co, type, prec, date, img };
}

module.exports = ({ db, allowedOrigins }) => {
  const router = express.Router();
  db.exec('CREATE TABLE IF NOT EXISTS holding_timeline (id TEXT PRIMARY KEY, payload TEXT)');
  const list = db.prepare('SELECT payload FROM holding_timeline WHERE payload IS NOT NULL');
  const insert = db.prepare('INSERT OR IGNORE INTO holding_timeline VALUES (?,?)');
  const edit = db.prepare('UPDATE holding_timeline SET payload=? WHERE id=? AND payload IS NOT NULL');
  const remove = db.prepare('INSERT INTO holding_timeline VALUES (?,NULL) ON CONFLICT(id) DO UPDATE SET payload=NULL');
  const importEvents = db.transaction(events => {
    for (const event of events) insert.run(event.id, JSON.stringify(event));
  });
  const reply = (req, res) => res.json(list.all().map(row => JSON.parse(row.payload)));
  router.use(requireAuthApi, (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  const write = [requireSameOriginJson(allowedOrigins), requireCsrf, express.json({ limit: '6mb' })];
  router.get('/', reply);
  router.post('/import', ...write, (req, res) => {
    if (!Array.isArray(req.body) || req.body.length > 300) return res.status(400).json({error:'Ungültige Zeitachse.'});
    const events = req.body.map(clean);
    if (events.some(event => !event)) return res.status(400).json({error:'Ein vorhandener Zeitachseneintrag konnte nicht übernommen werden.'});
    importEvents(events);
    reply(req, res);
  });
  router.put('/', ...write, (req, res) => {
    const event = clean(req.body?.event);
    if (!event) return res.status(400).json({error:'Ungültiges Ereignis.'});
    const value = JSON.stringify(event);
    const result = req.body.create ? insert.run(event.id, value) : edit.run(value, event.id);
    if (!result.changes) return res.status(409).json({error:'Das Ereignis wurde zwischenzeitlich geändert oder entfernt.'});
    reply(req, res);
  });
  router.delete('/', ...write, (req, res) => {
    if (typeof req.body?.id !== 'string' || !/^t[\w-]{1,70}$/.test(req.body.id)) return res.status(400).json({error:'Ungültige Ereignis-ID.'});
    remove.run(req.body.id);
    reply(req, res);
  });
  return router;
};
