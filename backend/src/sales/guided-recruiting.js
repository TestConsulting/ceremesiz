const crypto = require('node:crypto');
const express = require('express');

module.exports = function guidedRecruiting(recruiting, parseFile) {
  const router = express.Router();
  const runs = new Map();
  const digest = token => crypto.createHash('sha256').update(token).digest('hex');
  const fail = (status, error) => Object.assign(new Error(error), { status });
  const cleanText = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
  function finish(run, issues, status = issues.length ? 'Hinweise prüfen' : 'Abgeschlossen') {
    runs.delete(run.key);
    clearTimeout(run.timer);
    recruiting.guidedStatus(run.owner, run.id, run.started, status, issues.slice(0, 50));
  }
  function expire(run, timeout) {
    clearTimeout(run.timer);
    run.timer = setTimeout(() => {
      try { finish(run, [...run.issues, 'Der Windows-Helfer hat den Lauf nicht rechtzeitig abgeschlossen.'], 'Prüfung erforderlich'); }
      catch { /* The job was removed or the run already ended. */ }
    }, timeout);
    run.timer.unref();
  }
  function start(owner, id) {
    const token = crypto.randomBytes(32).toString('hex');
    const key = digest(token);
    const run = { ...recruiting.beginGuided(owner, id), key, owner, id, issues: [], phase: 'waiting' };
    runs.set(key, run);
    expire(run, 120000);
    return { launchUrl: 'ceremesiz-recruiting://run/' + token };
  }
  router.post('/:action', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const token = /^Bearer ([a-f0-9]{64})$/.exec(req.get('Authorization') || '')?.[1];
    const run = token && runs.get(digest(token));
    if (!run) return next(fail(401, 'Dieser geführte Lauf ist ungültig oder abgelaufen.'));
    if (run.busy) return next(fail(409, 'Eine Übertragung läuft bereits.'));
    req.guidedRun = run;
    next();
  }, express.json({ limit: '52mb' }), async (req, res) => {
    const run = req.guidedRun;
    if (runs.get(run.key) !== run || run.busy) throw fail(409, 'Dieser Lauf ist nicht verfügbar.');
    const { action } = req.params;
    if (action === 'claim' && run.phase === 'waiting') {
      recruiting.guidedStatus(run.owner, run.id, run.started, 'Wartet auf Anmeldung');
      run.phase = 'claimed';
      expire(run, 10 * 60000);
      return res.json({ project: run.project });
    }
    if (action === 'failed' && run.phase !== 'waiting') {
      finish(run, [...run.issues, 'Der Windows-Helfer konnte den Portalabruf nicht abschließen.'], 'Prüfung erforderlich');
      return res.json({ ok: true });
    }
    if (action === 'ready' && run.phase === 'claimed') {
      recruiting.guidedStatus(run.owner, run.id, run.started, 'Import läuft');
      run.phase = 'importing';
      expire(run, 30 * 60000);
      return res.json({ ok: true });
    }
    if (run.phase !== 'importing') throw fail(409, 'Der Windows-Helfer ist noch nicht angemeldet.');
    if (action === 'finish') {
      const flags = Array.isArray(req.body?.unconfirmedFlags) ? req.body.unconfirmedFlags : [];
      for (const id of flags.filter(id => typeof id === 'string' && /^\d{1,20}$/.test(id)).slice(0, 50)) {
        run.issues.push('Bewerbung ' + id + ': Portalmarkierung konnte nicht bestätigt werden.');
      }
      finish(run, run.issues);
      return res.json({ ok: true });
    }
    if (action !== 'candidate') throw fail(404, 'Unbekannte Aktion.');
    const { id, name, files, messages, missingAttachments } = req.body || {};
    const candidateName = cleanText(name, 150);
    if (typeof id !== 'string' || !/^\d{1,20}$/.test(id) || !candidateName ||
        !Array.isArray(files) || files.length > 40 || !Array.isArray(messages) || messages.length > 100) {
      throw fail(400, 'Ungültige Bewerbung.');
    }
    const attachments = [];
    for (const entry of files) {
      try {
        const { attachment } = parseFile(entry || {});
        if (!attachment) throw fail(400, 'Anhang fehlt.');
        attachments.push({ name: attachment.name, download: async () => attachment.bytes });
      } catch {
        run.issues.push('Bewerbung ' + id + ': Ein Anhang konnte nicht geprüft werden.');
      }
    }
    if (missingAttachments === true) run.issues.push('Bewerbung ' + id + ': Ein Anhang konnte nicht heruntergeladen werden.');
    run.busy = true;
    try {
      const ready = await recruiting.guidedCandidate(run.owner, run.id, run.started, {
        id, name: candidateName, files: attachments, messages: [messages.map(message => cleanText(message, 5000)).join('\n').slice(-40000)],
      }, run.issues);
      res.json({ mark: ready && attachments.length === files.length && missingAttachments !== true });
    } finally { run.busy = false; }
  });
  return { router, start };
};
