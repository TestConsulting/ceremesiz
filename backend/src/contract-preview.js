const { execFile } = require('node:child_process');
const { mkdtemp, writeFile, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { promisify } = require('node:util');

const run = promisify(execFile);
let running = 0;

module.exports = async function previewPdf(bytes) {
  if (running >= 2) throw Object.assign(new Error('Die Vorschau ist ausgelastet. Bitte erneut versuchen.'), { status: 503 });
  running++;
  let dir;
  try {
    dir = await mkdtemp(join(tmpdir(), 'astra-contract-'));
    const input = join(dir, 'Vorschau.docx');
    await writeFile(input, bytes, { mode: 0o600 });
    await run(process.env.LIBREOFFICE_PATH || 'soffice', [
      '-env:UserInstallation=' + pathToFileURL(join(dir, 'profile')).href,
      '--headless', '--convert-to', 'pdf:writer_pdf_Export', '--outdir', dir, input,
    ], { timeout: 25000, windowsHide: true });
    return await readFile(join(dir, 'Vorschau.pdf'));
  } catch {
    throw Object.assign(new Error('Die PDF-Vorschau konnte nicht erzeugt werden.'), { status: 503 });
  } finally {
    try { if (dir) await rm(dir, { recursive: true, force: true }); }
    finally { running--; }
  }
};
