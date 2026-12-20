const { chromium } = require('playwright');
const { readApplications, loginUrl, inbox, projectUrl } = require('../src/sales/freelancermap');

async function run(uri) {
  const match = /^ceremesiz-recruiting:\/\/run\/([a-f0-9]{64})\/?$/.exec(uri || '');
  if (!match) throw Error('Ungültiger Startlink für den Windows-Helfer.');
  const api = 'https://www.ceremesiz-holding.de/api/sales/guided-recruiting/';
  async function post(action, body = {}) {
    const response = await fetch(api + action, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
      headers: { authorization: 'Bearer ' + match[1], 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error('Holding hat den Schritt „' + action + '“ abgelehnt (HTTP ' + response.status + ').');
    return response.json();
  }

  const { project } = await post('claim');
  let browser;
  try {
    if (projectUrl(project) !== project) throw Error('Ungültiger Projektlink.');
    browser = await chromium.launch({ channel: 'msedge', headless: false, chromiumSandbox: true });
    const context = await browser.newContext({ locale: 'de-DE', acceptDownloads: true });
    const page = await context.newPage();
    await page.goto(loginUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForURL(url => url.origin === new URL(loginUrl).origin &&
      ['/mein_account.html', new URL(inbox).pathname].includes(url.pathname), { timeout: 8 * 60000 });
    if (page.url() !== inbox) await page.goto(inbox, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Eingegangene Bewerbungen/ }).filter({ visible: true }).first().click();
    await page.getByPlaceholder(/Suche nach Namen, Betreff/).waitFor();
    await post('ready');

    const job = { project, issues: [] };
    await readApplications(page, context, job, async application => {
      const files = [];
      let missingAttachments = false;
      let total = 0;
      for (const file of application.files) {
        try {
          const bytes = await file.download();
          if (total + bytes.length > 35 * 1024 * 1024) throw Error('Anhänge sind zu groß.');
          total += bytes.length;
          files.push({ name: file.name, content: bytes.toString('base64') });
        } catch { missingAttachments = true; }
      }
      const { mark } = await post('candidate', {
        id: application.id, name: application.name, messages: application.messages.slice(-100).map(text => text.slice(0, 5000)),
        files, missingAttachments,
      });
      return mark === true;
    });
    await post('finish', { unconfirmedFlags: job.issues.map(issue => /^Bewerbung (\d+):/.exec(issue)?.[1]).filter(Boolean) });
  } catch (error) {
    await post('failed').catch(() => {});
    throw error;
  } finally { await browser?.close(); }
}

run(process.argv[2]).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
