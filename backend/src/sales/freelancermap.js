const { chromium } = require('playwright');
const { stat, readFile } = require('node:fs/promises');

const origin = 'https://www.freelancermap.de';
const inbox = origin + '/app/pobox/main';
const verificationHosts = ['www.google.com', 'www.gstatic.com', 'recaptcha.google.com'];

function projectUrl(input) {
  try {
    const url = new URL(input);
    if (url.origin === origin && !url.username && !url.password && /^\/projekt\/[^/]+\/?$/.test(url.pathname)) {
      return origin + url.pathname.replace(/\/$/, '');
    }
  } catch { /* Invalid project address. */ }
  return null;
}

async function dismiss(page, name) {
  const button = page.getByRole('button', { name, exact: true }).first();
  if (await button.isVisible()) await button.click();
}

async function openInbox(page, account, step, report = () => {}) {
  step('Freelancermap-Postfach konnte vom Server nicht geladen werden.');
  await page.goto(inbox, { waitUntil: 'domcontentloaded' });
  report('Freelancermap wurde geöffnet.');
  step('Der Cookie-Dialog von Freelancermap konnte nicht bestätigt werden.');
  const requiredCookies = page.locator('#onetrust-reject-all-handler:visible').or(
    page.getByRole('button', { name:/^(?:Nur (?:unbedingt )?(?:notwendige|erforderliche) Cookies|Alle ablehnen)$/i })
      .filter({ visible:true })).first();
  const cookieBanner = await requiredCookies.waitFor({ timeout:3500 }).then(() => true, error => {
    if (error?.name !== 'TimeoutError') throw error;
    return false;
  });
  if (cookieBanner) {
    await requiredCookies.click();
    await requiredCookies.waitFor({ state:'hidden' });
    report('Nur notwendige Cookies wurden bestätigt.');
  } else {
    report('Kein Cookie-Banner zur Bestätigung angezeigt.');
  }
  const login = page.getByRole('button', { name: 'Anmelden', exact: true }).filter({ visible:true }).first();
  const password = page.locator('input[type=password]:visible').first();
  const applications = page.getByRole('button', { name: /Eingegangene Bewerbungen/ }).filter({ visible:true }).first();
  step('Im Freelancermap-Postfach wurde weder der Login noch die Bewerbungsliste gefunden.');
  await password.or(login).or(applications).first().waitFor({ state:'visible' });
  if (!await applications.isVisible()) {
    step('Das Freelancermap-Anmeldeformular konnte nicht geöffnet oder ausgefüllt werden.');
    if (!await password.isVisible()) await login.click();
    await password.waitFor();
    if (new URL(page.url()).origin !== origin) throw Error('Freelancermap meldet ein unerwartetes Anmeldeziel.');
    const primaryPassword = page.locator('input#password[type=password]:visible');
    const passwordField = await primaryPassword.count() === 1 ? primaryPassword : password;
    const form = page.locator('form').filter({ has:passwordField });
    const primaryUsername = form.locator('input#login:visible');
    const username = await primaryUsername.count() === 1 ? primaryUsername : form.locator(
      'input[name=login]:visible, input[type=email]:visible, input[autocomplete=username]:visible, ' +
      'input[name=email]:visible, input[name=username]:visible');
    if (await username.count() !== 1) throw Error('Freelancermap-Benutzernamenfeld ist nicht eindeutig.');
    await username.fill(account.username);
    await passwordField.fill(account.password);
    if (await username.inputValue() !== account.username || await passwordField.inputValue() !== account.password) {
      step('Die gespeicherten Zugangsdaten konnten nicht unverändert in das Freelancermap-Formular übernommen werden.');
      throw Error('Freelancermap-Anmeldefelder stimmen nicht mit dem gespeicherten Zugang überein.');
    }
    report('Die Login-Felder stimmen mit dem gespeicherten Zugang überein.');
    const loginPath = new URL(page.url()).pathname;
    step('Nach der Freelancermap-Anmeldung wurde die Bewerbungsliste nicht angezeigt. Zugangsdaten und mögliche Sicherheitsabfragen prüfen.');
    const submit = form.getByRole('button', { name:'Anmelden', exact:true });
    try {
      if (await submit.count() === 1) await submit.click();
      else await passwordField.press('Enter');
      report('Anmeldung abgesendet. Warte auf die Portalantwort.');
      if (loginPath === '/login') {
        await page.waitForURL(url => url.origin === origin && url.pathname !== '/login', { timeout:20000 });
        if (new URL(page.url()).pathname !== new URL(inbox).pathname) {
          await page.goto(inbox, { waitUntil:'domcontentloaded' });
        }
      }
      await applications.waitFor({ timeout:20000 });
    } catch (failure) {
      const visibleText = await page.locator('body').innerText({ timeout:1500 }).catch(() => '');
      if (/sicherheitsüberprüfung|kein roboter|bestätigen sie, dass sie ein mensch sind|verify you are human|checking your browser|verifizierungscode|verification code|zwei-faktor-authentifizierung/i.test(visibleText)) {
        step('Freelancermap verlangt eine Sicherheitsbestätigung. Der automatische Abruf wurde abgebrochen.');
      } else if (/ungültige (?:zugangsdaten|anmeldedaten)|passwort (?:ist )?(?:falsch|ungültig)|incorrect password|invalid credentials/i.test(visibleText)) {
        step('Freelancermap meldet ungültige Anmeldedaten für den hinterlegten Zugang.');
      } else if (/anmeldung fehlgeschlagen|login fehlgeschlagen/i.test(visibleText)) {
        step('Freelancermap meldet „Anmeldung fehlgeschlagen“, ohne einen Grund anzugeben.');
      } else if (await password.isVisible().catch(() => false)) {
        step('Freelancermap bleibt nach dem Absenden auf der Anmeldeseite. Die Anmeldung mit dem hinterlegten Zugang konnte nicht bestätigt werden.');
      }
      throw failure;
    }
  }
  report('Das Portal hat das Postfach freigegeben.');
  step('Die eingegangenen Bewerbungen konnten im Freelancermap-Postfach nicht geöffnet werden.');
  await applications.click();
  await page.getByPlaceholder(/Suche nach Namen, Betreff/).waitFor();
}

async function withInbox(account, report, work) {
  let proxy;
  let browser;
  let failureMessage = 'Die Netzwerkverbindung für den Freelancermap-Abruf konnte nicht vorbereitet werden.';
  const step = message => { failureMessage = message; };
  try {
    proxy = await require('../fibu/portal-proxy').portalProxy('freelancermap', {
      domains:['freelancermap.de'], proxyResourceHosts:verificationHosts,
    });
    step('Der Serverbrowser für Freelancermap konnte nicht gestartet oder eingerichtet werden.');
    browser = await chromium.launch({ timeout: 20000, chromiumSandbox: true, proxy: { server: proxy.url, bypass: '<-loopback>' } });
    const context = await browser.newContext({ locale: 'de-DE', acceptDownloads: true, serviceWorkers: 'block' });
    const loadedVerificationHosts = new Set();
    await context.route(url => verificationHosts.includes(url.hostname), async route => {
      const url = new URL(route.request().url());
      if (url.protocol !== 'https:' || !url.pathname.startsWith('/recaptcha/')) return route.abort();
      await route.continue();
    });
    context.on('response', response => {
      const url = new URL(response.url());
      if (response.ok() && verificationHosts.includes(url.hostname) && url.pathname.startsWith('/recaptcha/') &&
          !loadedVerificationHosts.has(url.hostname)) {
        loadedVerificationHosts.add(url.hostname);
        report('Portalsicherheitsprüfung geladen (' + url.hostname + ').');
      }
    });
    await context.routeWebSocket('**/*', socket => socket.close());
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    page.on('dialog', dialog => dialog.dismiss().catch(() => {}));
    report('Serverbrowser gestartet.');
    await openInbox(page, account, step, report);
    return await work(page, context, step);
  } catch (cause) {
    throw Object.assign(new Error(failureMessage, { cause }), { status: 422 });
  } finally {
    try { await browser?.close(); }
    finally { await proxy?.close(); }
  }
}

async function checkLogin(account, report) {
  await withInbox(account, report, async () => {});
}

async function visitApplications(job, account, processApplication) {
  return withInbox(account, () => {}, async (page, context, step) => {
    const previews = page.locator('.pobox-message-preview:visible');
    const header = page.locator('.pobox-message-header:visible');
    const search = page.getByPlaceholder(/Suche nach Namen, Betreff/);
    step('Die Freelancermap-Projektseite konnte nicht geöffnet oder der Projekttitel nicht gelesen werden.');
    const project = await context.newPage();
    await project.goto(job.project, { waitUntil: 'domcontentloaded', timeout: 20000 });
    const title = await project.locator('h1:visible').first().innerText({ timeout: 10000 });
    await project.close();
    if (!title.trim()) throw Error('Projekttitel konnte nicht ermittelt werden.');
    step('Die Bewerbungen zum hinterlegten Projekt konnten im Freelancermap-Postfach nicht vollständig gelesen werden.');
    await search.fill(title.trim());
    const matching = previews.filter({ has: page.locator('.headline').getByText(title.trim(), { exact: true }) });
    await matching.first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
    const seen = new Set();
    let previousCount = 0;
    const markable = [];
    async function complete() {
      for (const { url, id } of markable) {
        try {
          await page.goto(url, { waitUntil: 'domcontentloaded' });
          await header.locator('a[href^="/projekt/"]').first().waitFor();
          const href = await header.locator('a[href^="/projekt/"]').first().getAttribute('href');
          if (projectUrl(new URL(href, origin)) !== job.project || new URL(page.url()).searchParams.get('id') !== id) {
            throw Error('Konversation konnte nicht bestätigt werden.');
          }
          await dismiss(page, 'Verstanden');
          const dropdown = page.locator('.pobox-message-container .dropdown-container')
            .filter({ has: page.locator('.actions-dropdown [role=button]').getByText(/^(Markieren|Markierung .+)$/) });
          await dropdown.locator(':scope > .dropdown').first().click();
          const mark = dropdown.getByText('Markieren', { exact: true });
          if (await mark.isVisible()) await mark.click();
          await dropdown.getByText(/^Markierung (entfernen|aufheben|löschen)$/i).waitFor({ state: 'attached' });
        } catch { job.issues.push('Bewerbung ' + id + ': Portalmarkierung konnte nicht bestätigt werden.'); }
      }
    }
    for (let batch = 0; batch < 12; batch++) {
      const count = await matching.count();
      for (let i = previousCount; i < count; i++) {
        const card = matching.nth(i);
        const expected = await card.getAttribute('data-conversation-id');
        if (!/^\d+$/.test(expected || '') || seen.has(expected)) continue;
        await card.click();
        await page.waitForURL(url => url.searchParams.get('id') === expected);
        await header.locator('a[href^="/projekt/"]').first().waitFor();
        const href = await header.locator('a[href^="/projekt/"]').first().getAttribute('href');
        const id = new URL(page.url()).searchParams.get('id');
        if (projectUrl(new URL(href, origin)) !== job.project || id !== expected) continue;
        seen.add(id);
        const name = (await header.locator('.profile .inner-left').first().innerText()).trim();
        if (!name) throw Error('Bewerbername fehlt in einer Konversation.');
        await dismiss(page, 'Verstanden');
        const incoming = page.locator('.pobox-conversation-item-message.left:visible');
        const messages = await incoming.locator('.pobox-conversation-card').allInnerTexts();
        const attachments = await incoming.locator('.attachments-wrap [role=button], .attachments-wrap .pobox-tag.clickable').all();
        const files = [];
        for (const attachment of attachments) {
          const label = (await attachment.innerText()).trim();
          if (!/\.(pdf|docx)$/i.test(label)) continue;
          files.push({ name: label, async download() {
            const [file] = await Promise.all([
              page.waitForEvent('download', { timeout: 12000 }), attachment.click(),
            ]);
            const path = await file.path();
            if ((await stat(path)).size > 10 * 1024 * 1024) throw Error('Lebenslauf überschreitet 10 MB.');
            return readFile(path);
          } });
        }
        const url = page.url();
        const processed = await processApplication({ id, name, messages, files, async reply(text) {
          const input = page.locator('#pobox-reply-footer-textarea');
          await input.click();
          await input.fill(text);
          await page.locator('.pobox-message-footer .send-reply:visible').click();
          await page.locator('.pobox-conversation-item-message.right').getByText(text, { exact: true }).waitFor();
        } });
        if (processed) markable.push({ url, id });
      }
      if (!count) return complete();
      previousCount = count;
      await matching.last().scrollIntoViewIfNeeded();
      const grew = await matching.nth(count).waitFor({ state: 'visible', timeout: 1200 }).then(() => true, () => false);
      if (!grew) return complete();
    }
    throw Error('Die Bewerbungsliste konnte in diesem Lauf nicht vollständig gelesen werden.');
  });
}

module.exports = { projectUrl, visitApplications, checkLogin };
