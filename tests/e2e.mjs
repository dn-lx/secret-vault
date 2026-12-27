// End-to-end test: starts the built app on a throwaway data folder and drives its window
// through the WebView2 debugging protocol. All values are made up.
// Usage: node tests/e2e.mjs [path\to\secret-vault.exe] [--screenshots <folder>]
// Note: the copy test writes a fake value to the clipboard.

import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const shotIndex = args.indexOf('--screenshots');
const shotDir = shotIndex >= 0 ? resolve(args.splice(shotIndex, 2)[1]) : null;
const exe = resolve(args[0] ?? 'src-tauri/target/release/secret-vault.exe');
const port = 9347;
const work = mkdtempSync(join(tmpdir(), 'secret-vault-e2e-'));
const dataDir = join(work, 'data');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let app, socket, nextId = 0, passed = 0;
const waiting = new Map();
const pageErrors = [];

function send(method, params = {}) {
  const id = ++nextId;
  socket.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
}

async function start() {
  app = spawn(exe, ['--data', dataDir], {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
      WEBVIEW2_USER_DATA_FOLDER: join(work, 'webview'),
    },
    stdio: 'ignore',
  });
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    await sleep(200);
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      page = targets.find((t) => t.type === 'page' && t.url.includes('tauri.localhost'));
    } catch { /* not listening yet */ }
  }
  if (!page) throw new Error('The app window did not appear.');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { socket.onopen = r; socket.onerror = j; });
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.exceptionThrown') pageErrors.push(message.params.exceptionDetails.exception?.description);
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') pageErrors.push(message.params.entry.text);
    const call = waiting.get(message.id);
    if (!call) return;
    waiting.delete(message.id);
    message.error ? call.reject(new Error(message.error.message)) : call.resolve(message.result);
  };
  await send('Runtime.enable');
  await send('Log.enable');
  await until(`document.getElementById('app') && !document.getElementById('app').hidden`, 'vault is shown');
}

async function stop() {
  socket?.close();
  app?.kill();
  await sleep(1200);
}

async function js(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'script failed');
  return result.result.value;
}

async function until(expression, what) {
  for (let i = 0; i < 60; i++) {
    if (await js(`Boolean(${expression})`)) return;
    await sleep(100);
  }
  throw new Error(`Timed out waiting: ${what}`);
}

function check(condition, what) {
  if (!condition) throw new Error(`FAILED: ${what}`);
  passed++;
  console.log(`  ok  ${what}`);
}

const q = JSON.stringify;
const click = (selector) => js(`document.querySelector(${q(selector)}).click()`);
const type = (selector, value) => js(`(() => { const e = document.querySelector(${q(selector)}); e.value = ${q(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const text = (selector) => js(`document.querySelector(${q(selector)})?.textContent ?? ''`);
const names = () => js(`[...document.querySelectorAll('#list strong')].map((e) => e.textContent)`);
const exists = (selector) => js(`Boolean(document.querySelector(${q(selector)}))`);

async function addEntry({ name, username = '', secret, url = '', notes = '' }) {
  await click('#new-entry');
  await until(`document.querySelector('#f-name')`, 'editor opens');
  await type('#f-name', name);
  await type('#f-username', username);
  await type('#f-secret', secret);
  await type('#f-url', url);
  await type('#f-notes', notes);
  await click('#save');
  await until(`document.querySelector('.detail-header h2')?.textContent === ${q(name)}`, `"${name}" is saved`);
}

async function screenshot(name) {
  if (!shotDir) return;
  mkdirSync(shotDir, { recursive: true });
  await js(`document.getElementById('toast').classList.remove('show')`);
  await sleep(400);
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(shotDir, `${name}.png`), Buffer.from(data, 'base64'));
}

const clipboard = () => execFileSync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard -Raw'], { encoding: 'utf8' }).trim();

try {
  if (!existsSync(exe)) throw new Error(`Build the app first; not found: ${exe}`);
  await start();
  await js(`localStorage.setItem('theme', 'light'); document.documentElement.dataset.theme = 'light'`);

  check((await text('#list-title')) === 'Passwords', 'starts in the Passwords area');
  check((await text('#count-password')) === '0' && (await text('#count-secret')) === '0', 'a new vault is empty');

  await addEntry({ name: 'Example Mail', username: 'demo@example.com', secret: 'fake-Mail-Pass-123!', url: 'https://mail.example.com' });
  await addEntry({ name: 'Online Bank (demo)', username: 'demo', secret: 'fake-Bank-Pass-456!', url: 'https://bank.example.com' });
  await addEntry({ name: 'Streaming', username: 'demo@example.com', secret: 'fake-Stream-789!' });
  check((await text('#count-password')) === '3', 'three passwords are counted');

  await click('#list button');
  check((await text('#secret-value')).startsWith('•'), 'the password is hidden at first');
  check(!(await js(`document.body.innerText.includes('fake-Mail-Pass-123!')`)), 'the hidden password is not in the page');
  await click('#reveal');
  await until(`document.querySelector('#secret-value').textContent === 'fake-Mail-Pass-123!'`, 'reveal');
  check(true, 'Show reveals the password');
  await click('#reveal');
  await until(`document.querySelector('#secret-value').textContent.startsWith('•')`, 'hide');
  check(true, 'Hide masks it again');

  await click('#copy-secret');
  await until(`document.getElementById('toast').textContent.includes('copied')`, 'copy message');
  check(clipboard() === 'fake-Mail-Pass-123!', 'Copy puts the password on the clipboard');
  await screenshot('passwords');

  await click('#area-secret');
  check((await text('#list-title')) === 'Secrets', 'switches to the Secrets area');
  check((await names()).length === 0, 'passwords do not appear under Secrets');
  await addEntry({ name: 'OpenAI API key', secret: 'sk-test-FAKE-0000000000', url: 'https://api.example.com', notes: 'Made-up key for the demo.' });
  await addEntry({ name: 'Database URL', secret: 'postgres://demo:fake@db.example.com/app' });
  await addEntry({ name: 'Stripe test key', secret: 'rk_test_FAKE_1111' });
  check((await names()).join('|') === 'Database URL|OpenAI API key|Stripe test key', 'secrets are listed alphabetically');
  await js(`[...document.querySelectorAll('#list button')].find((b) => b.textContent.includes('OpenAI')).click()`);
  check(await js(`document.querySelector('#detail').textContent.includes('OPENAI_API_KEY')`), 'shows the .env variable name');
  await screenshot('secrets');

  await click('#area-password');
  await type('#search', 'openai');
  check((await names()).length === 0, 'search stays within the current area');
  check((await text('#elsewhere')).startsWith('1 match in Secrets'), 'and points to matches in the other area');
  await click('#elsewhere');
  check((await names()).join() === 'OpenAI API key', 'following the hint shows the match');
  await type('#search', '');

  await click('#area-password');
  await click('#new-entry');
  await until(`document.querySelector('#f-name')`, 'editor opens');
  await click('#generate');
  const generated = await js(`document.querySelector('#f-secret').value`);
  check(generated.length === 20 && /[a-z]/.test(generated) && /[A-Z]/.test(generated) && /[0-9]/.test(generated), 'generates a 20-character password');
  await screenshot('generator');
  await click('#cancel');
  await until(`document.querySelector('#confirm-ok')`, 'discard question');
  await click('#confirm-ok');
  await until(`!document.querySelector('#f-name')`, 'editor closes');
  check((await text('#count-password')) === '3', 'cancelling saves nothing');

  await js(`[...document.querySelectorAll('#list button')].find((b) => b.textContent.includes('Streaming')).click()`);
  await click('#edit');
  await until(`document.querySelector('#f-name')`, 'editor opens');
  await type('#f-name', 'Streaming service');
  await click('#save');
  await until(`document.querySelector('.detail-header h2')?.textContent === 'Streaming service'`, 'rename');
  check(true, 'edits an entry');

  const addresses = () => js(`[...document.querySelectorAll('.urls .value')].map((e) => e.title).join('|')`);
  await click('#edit');
  await until(`document.querySelector('#f-url')`, 'editor opens');
  await type('#f-url', 'https://www.stream.example.com/');
  await click('#add-url');
  await type('#f-url-2', 'https://develop.stream.example.com');
  await click('#add-url');
  await type('#f-url-3', 'https://www.stream.example.com/');
  await click('#add-url');
  await js(`(() => { const d = new DataTransfer(); d.setData('text', 'tv.example.com\\nold.example.com'); document.querySelector('#f-url-4').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
  check((await js(`document.querySelectorAll('.url-rows input').length`)) === 5, 'pasting two lines fills two website rows');
  await screenshot('websites-edit');
  await js(`document.querySelector('#f-url-5').nextElementSibling.click()`);
  check((await js(`document.querySelectorAll('.url-rows input').length`)) === 4, 'a website row can be removed');
  await click('#save');
  await until(`document.querySelectorAll('.urls li').length === 3`, 'websites are saved');
  check((await addresses()) === 'https://www.stream.example.com/|https://develop.stream.example.com|tv.example.com', 'several websites are saved in order, repeats dropped');
  await js(`document.getElementById('toast').textContent = ''; document.querySelectorAll('.urls li')[1].querySelectorAll('button')[1].click()`);
  await until(`document.getElementById('toast').textContent.includes('copied')`, 'copy message');
  check(clipboard() === 'https://develop.stream.example.com', 'Copy takes the chosen website');
  await screenshot('websites');
  await type('#search', 'develop.stream');
  check((await names()).join() === 'Streaming service', 'search finds a further website');
  await type('#search', '');
  check((await text('#backup-status')) === 'No backup made yet', 'reminds of the missing backup');

  const press = (selector, key) => js(`document.querySelector(${q(selector)}).dispatchEvent(new KeyboardEvent('keydown', { key: ${q(key)}, bubbles: true, cancelable: true }))`);
  await press('#search', 'ArrowDown');
  await press('#list button', 'ArrowDown');
  check((await js(`document.activeElement.querySelector('strong')?.textContent`)) === 'Online Bank (demo)', 'arrow keys move through the list');

  await click('#backup');
  await until(`document.querySelector('#dialog[open] input')`, 'backup dialog');
  await click('#dialog button[aria-label="Show password"]');
  check(await js(`(() => { const [a, b] = document.querySelectorAll('#dialog input'); return a.type === 'text' && b.type === 'password' && document.querySelector('#dialog button[aria-pressed="true"]')?.ariaLabel === 'Hide password'; })()`), 'each backup password field has its own Show/Hide');
  await screenshot('backup');
  await js(`document.getElementById('dialog').close()`);

  await send('Emulation.setDeviceMetricsOverride', { width: 880, height: 560, deviceScaleFactor: 1, mobile: false });
  await click('#edit');
  await until(`document.querySelector('#f-url')`, 'editor opens');
  check(await js(`(() => { const s = document.querySelector('#save').getBoundingClientRect(); return s.bottom <= innerHeight && s.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; })()`), 'Save stays visible in the smallest window');
  await screenshot('small-edit');
  await click('#cancel');
  await screenshot('small');
  await send('Emulation.clearDeviceMetricsOverride');

  await js(`localStorage.setItem('lastBackup', String(Date.now()))`);
  await click('#delete');
  await until(`document.querySelector('#confirm-ok')`, 'delete question');
  await click('#confirm-ok');
  await until(`document.getElementById('count-password').textContent === '2'`, 'delete');
  check(true, 'deletes after confirming');
  check((await text('#backup-status')) === 'Backed up today', 'shows when the last backup was made');

  await click('#settings');
  await until(`document.querySelector('#theme')`, 'settings open');
  await js(`(() => { const t = document.querySelector('#theme'); t.value = 'dark'; t.dispatchEvent(new Event('change')); })()`);
  check((await js(`document.documentElement.dataset.theme`)) === 'dark', 'switches to the dark theme');

  await js(`document.getElementById('dialog').close()`);
  await click('#area-secret');
  await click('#list button');
  await screenshot('dark');

  await stop();
  const raw = readFileSync(join(dataDir, 'vault.dat'));
  check(!raw.includes('fake-Mail-Pass') && !raw.includes('OpenAI') && !raw.includes('sk-test'), 'the vault file on disk is encrypted');

  await start();
  await until(`document.getElementById('count-secret').textContent === '3'`, 'entries load after restart');
  check((await text('#count-password')) === '2' && (await text('#count-secret')) === '3', 'entries are still there after a restart');
  check(!(await exists('#dialog[open]')), 'no unexpected dialog after restart');
  check(pageErrors.length === 0, `no errors in the page ${pageErrors.join(' / ')}`);

  console.log(`\nAll ${passed} checks passed.`);
} catch (error) {
  console.error(error.message);
  if (pageErrors.length) console.error('Page errors:', pageErrors);
  process.exitCode = 1;
} finally {
  await stop();
  try { execFileSync('powershell', ['-NoProfile', '-Command', 'Set-Clipboard -Value $null']); } catch { /* fine */ }
  try { rmSync(work, { recursive: true, force: true }); } catch { /* WebView2 may still hold a file */ }
}
