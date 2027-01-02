// End-to-end test: starts the built app on a throwaway data folder and drives its window
// through the WebView2 debugging protocol. All values are made up.
// Usage: node tests/e2e.mjs [path\to\secret-vault.exe | --package <app id>] [--screenshots <folder>]
// Note: the copy tests write fake values to the clipboard, and fail if another program changes it
// meanwhile. `python tests/isolated.py node tests/e2e.mjs` gives them a clipboard of their own.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { start as startApp, stop, closeWhileClipboardIsHeld, send, js, until, click, type, text, names, exists, addEntry, sleep, pageErrors } from './window.mjs';

const args = process.argv.slice(2);
const shotIndex = args.indexOf('--screenshots');
const shotDir = shotIndex >= 0 ? resolve(args.splice(shotIndex, 2)[1]) : null;
const packageIndex = args.indexOf('--package');
const packageApp = packageIndex >= 0 ? args.splice(packageIndex, 2)[1] : null;
const exe = resolve(args[0] ?? 'src-tauri/target/release/secret-vault.exe');
const work = mkdtempSync(join(process.env.E2E_DIR ?? tmpdir(), 'secret-vault-e2e-'));
const dataDir = join(work, 'data');

let passed = 0;
const start = () => startApp(packageApp ? { packageApp } : { exe }, ['--data', dataDir], join(work, 'webview'));

function check(condition, what) {
  if (!condition) throw new Error(`FAILED: ${what}`);
  passed++;
  console.log(`  ok  ${what}`);
}

const q = JSON.stringify;

async function screenshot(name) {
  if (!shotDir) return;
  mkdirSync(shotDir, { recursive: true });
  await js(`document.getElementById('toast').classList.remove('show')`);
  await sleep(400);
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(shotDir, `${name}.png`), Buffer.from(data, 'base64'));
}

const clipboard = () => execFileSync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard -Raw'], { encoding: 'utf8' }).trim();
// As another program would: the app is not told.
const copyOutside = (value) => execFileSync('powershell', ['-NoProfile', '-Command', `Set-Clipboard -Value '${value}'`]);

// Real key presses, through the browser's own input handling. `times` above 1 is a held key.
const KEYS = { Insert: ['Insert', 45], b: ['KeyB', 66], c: ['KeyC', 67], f: ['KeyF', 70], ArrowDown: ['ArrowDown', 40], Escape: ['Escape', 27] };
async function key(name, { ctrl = false, times = 1 } = {}) {
  const [code, windowsVirtualKeyCode] = KEYS[name];
  const event = { key: name, code, windowsVirtualKeyCode, modifiers: ctrl ? 2 : 0 };
  for (let i = 0; i < times; i++) await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', autoRepeat: i > 0, ...event });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
}

// Records the backend commands the page sends and lets a test answer one itself (__fake).
// The page takes hold of `invoke` when it loads, so this goes in first and the page is reloaded.
async function hook() {
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const core = window.__TAURI__.core, real = core.invoke;
    window.__calls = []; window.__fake = {}; window.__ends = [];
    const invoke = (command, ...rest) => { __calls.push(command); return __fake[command] ? __fake[command](...rest) : real(command, ...rest); };
    window.__TAURI__.core = { ...core, invoke }; // the original is frozen
    window.__TAURI__.event.listen('clipboard-ended', (event) => __ends.push(event.payload.end));
  })()` });
  await send('Page.reload');
  await until(`window.__calls?.includes('list_entries') && !document.getElementById('app').hidden`, 'the page reloads');
}

const copies = () => js(`__calls.filter((c) => c === 'copy_field').length`);
const pick = (name) => js(`[...document.querySelectorAll('#list button[data-id]')].find((b) => b.textContent.includes(${q(name)})).click()`);
const focusRow = () => js(`document.querySelector('#list button[aria-current="true"]').focus()`);
const copied = (what) => until(`document.getElementById('toast').textContent.startsWith(${q(what + ' copied')})`, 'copy message');
const quiet = () => js(`document.getElementById('toast').textContent = ''`);

/** Presses Ctrl+C and says whether it left the clipboard and the backend alone. */
async function copiesNothing() {
  copyOutside('made-up-marker');
  const before = await copies();
  await key('c', { ctrl: true });
  await sleep(300);
  return (await copies()) === before && clipboard() === 'made-up-marker';
}

try {
  if (!packageApp && !existsSync(exe)) throw new Error(`Build the app first; not found: ${exe}`);
  // [setup]
  await start();
  await js(`localStorage.setItem('theme', 'light'); document.documentElement.dataset.theme = 'light'`);
  await hook();
  // [end]

  check((await text('#list-title')) === 'Passwords', 'starts in the Passwords area');
  check((await text('#count-password')) === '0' && (await text('#count-secret')) === '0', 'a new vault is empty');
  check((await text('#empty-new')) === 'New password' && (await text('#empty-restore')) === 'Restore from backup', 'the empty vault offers a new password and a restore');

  await js(`__fake.pick_backup = async () => null; document.getElementById('empty-restore').focus()`);
  await click('#empty-restore');
  await until(`__calls.includes('pick_backup')`, 'the file picker is asked for');
  await sleep(200);
  check((await js(`document.activeElement.id`)) === 'empty-restore', 'cancelling the restore leaves the focus on its button');
  await js(`delete __fake.pick_backup`);
  check((await copiesNothing()) && (await text('#toast')) === 'Choose an entry first.', 'Ctrl+C with nothing selected copies nothing and says why');

  // [setup]
  await addEntry({ name: 'Example Mail', username: 'demo@example.com', secret: 'fake-Mail-Pass-123!', url: 'https://mail.example.com' });
  await addEntry({ name: 'Online Bank (demo)', username: 'demo', secret: 'fake-Bank-Pass-456!', url: 'https://bank.example.com' });
  await addEntry({ name: 'Streaming', username: 'demo@example.com', secret: 'fake-Stream-789!' });
  // [end]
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
  const left = () => js(`Number(document.getElementById('clipboard-left').textContent.match(/\\d+/)?.[0])`);
  const first = await left();
  await sleep(1300);
  check(first <= 30 && (await left()) < first, 'counts down until the clipboard is cleared');
  check(await js(`!document.querySelector('#clipboard').closest('[aria-live], [role="status"], [role="alert"]') && !document.getElementById('toast').classList.contains('show')`), 'the countdown is not announced, and no message covers it');

  check(await js(`[...document.querySelectorAll('.entry-actions button')].map((b) => b.textContent + (b.checkVisibility({ opacityProperty: true }) ? '' : ' hidden')).join() === 'Username,Password'`), 'the selected entry shows both copy buttons without hovering');
  await click('.entry-actions [data-copy="username"]');
  await until(`document.getElementById('toast').textContent.startsWith('Username copied')`, 'copy message');
  check(clipboard() === 'demo@example.com', 'the list copies the username');
  check(await js(`document.getElementById('clipboard').hidden`), 'copying something else ends the countdown');

  await focusRow();
  await key('c', { ctrl: true });
  await copied('Password');
  check(clipboard() === 'fake-Mail-Pass-123!', 'Ctrl+C copies the password of the selected entry');
  await key('b', { ctrl: true });
  await copied('Username');
  check(clipboard() === 'demo@example.com', 'Ctrl+B copies the username');
  await js(`document.getElementById('search').focus()`);
  check(await copiesNothing(), 'a text field keeps the usual Ctrl+C');
  await js(`document.activeElement.blur(); getSelection().selectAllChildren(document.querySelector('.detail-header h2'))`);
  const beforeSelected = await copies();
  await key('c', { ctrl: true });
  await sleep(300);
  check((await copies()) === beforeSelected && clipboard() === 'Example Mail', 'so does selected text');
  await js(`getSelection().removeAllRanges()`);

  // [regression: Ctrl+C takes the entry the keyboard is on]
  await pick('Example Mail');
  await quiet();
  await key('f', { ctrl: true });
  await type('#search', 'bank');
  await key('ArrowDown');
  await key('c', { ctrl: true });
  await copied('Password');
  check(clipboard() === 'fake-Bank-Pass-456!', 'after searching and arrow down, Ctrl+C copies the entry under the focus');
  check((await text('.detail-header h2')) === 'Online Bank (demo)', 'and selects it');
  check((await text('#clipboard-what')) === 'Password copied · Online Bank (demo)', 'the countdown names the entry');
  await screenshot('countdown');
  await type('#search', '');
  // [end]

  await pick('Example Mail');
  await type('#search', 'bank');
  await js(`document.activeElement.blur()`);
  await quiet();
  await key('c', { ctrl: true });
  await copied('Password');
  check(clipboard() === 'fake-Mail-Pass-123!', 'with no row focused, Ctrl+C copies the entry shown, even if the search hides it');
  await type('#search', '');

  await focusRow();
  await js(`window.__held = []; addEventListener('keydown', (e) => { if (e.key === 'c') __held.push(e.defaultPrevented); })`);
  const beforeHeld = await copies();
  await key('c', { ctrl: true, times: 4 });
  await sleep(300);
  check((await js(`__held.join()`)) === 'true,true,true,true' && (await copies()) === beforeHeld + 1, 'a held Ctrl+C copies once and the repeats do nothing');

  // [regression: the countdown follows the clipboard]
  await pick('Example Mail');
  await js(`__ends.length = 0`);
  await click('#copy-secret');
  await until(`!document.getElementById('clipboard').hidden`, 'countdown');
  await click('#copy-secret');
  await sleep(700);
  copyOutside('made-up-outside');
  await until(`document.getElementById('clipboard').hidden`, 'the countdown ends when something else is copied');
  await sleep(700);
  check(clipboard() === 'made-up-outside', 'something copied elsewhere ends the countdown and is left alone');
  check((await js(`__ends.join()`)) === 'replaced', 'one event for the newer copy, none for the one it replaced');
  // [end]

  await js(`__ends.length = 0`);
  await click('#copy-secret');
  console.log('  ..  waiting 30 seconds for the clipboard to be cleared');
  await sleep(31_000);
  await until(`document.getElementById('toast').textContent === 'Clipboard cleared.'`, 'cleared');
  check(clipboard() === '' && (await js(`__ends.join()`)) === 'cleared' && (await js(`document.getElementById('clipboard').hidden`)), 'the clipboard is cleared after 30 seconds, and the countdown says so once');
  await js(`__ends.length = 0`);
  await click('#copy-secret');
  await sleep(700);
  copyOutside('made-up-borrower');
  await until(`document.getElementById('clipboard').hidden`, 'the countdown ends while the clipboard is borrowed');
  copyOutside('fake-Mail-Pass-123!');
  console.log('  ..  waiting 30 seconds for a borrowed and returned password');
  await sleep(31_000);
  check(clipboard() === '' && (await js(`__ends.join()`)) === 'replaced,cleared', 'a password that was put back is still cleared');
  await js(`startCountdown({ copy: -1, seconds: 0 }, 'Password', 'made-up')`);
  await sleep(600);
  check((await text('#clipboard-left')) === 'Clearing…' && !(await js(`document.getElementById('clipboard').hidden`)), 'at zero it waits for the app to confirm');
  await js(`stopCountdown()`);

  await click('#reveal');
  await until(`document.querySelector('#secret-value').textContent === 'fake-Mail-Pass-123!'`, 'reveal');
  copyOutside('made-up-marker');
  await quiet();
  await js(`document.activeElement.blur(); getSelection().selectAllChildren(document.getElementById('secret-value'))`);
  await key('c', { ctrl: true });
  await copied('Password');
  check(clipboard() === 'fake-Mail-Pass-123!' && !(await js(`document.getElementById('clipboard').hidden`)), 'Ctrl+C on the selected, shown password makes the protected copy');
  // Characters 5 to 9 of the shown password.
  const selectPart = () => js(`getSelection().setBaseAndExtent(document.getElementById('secret-value').firstChild, 5, document.getElementById('secret-value').firstChild, 9)`);
  for (const [press, how] of [['c', 'Ctrl+C'], ['Insert', 'Ctrl+Insert']]) {
    await js(`stopCountdown(); document.activeElement.blur()`);
    await quiet();
    copyOutside('made-up-marker');
    await selectPart();
    await key(press, { ctrl: true });
    await copied('Password');
    check(clipboard() === 'Mail' && !(await js(`document.getElementById('clipboard').hidden`)), `${how} copies just the selected part of a password, protected`);
  }
  await quiet();
  copyOutside('made-up-marker');
  await js(`[...document.querySelectorAll('#list button[data-id]')].find((b) => b.getAttribute('aria-current') !== 'true').focus()`);
  await selectPart();
  const beforePart = await copies();
  await key('c', { ctrl: true, times: 4 });
  await copied('Password');
  await sleep(300);
  check(clipboard() === 'Mail' && (await copies()) === beforePart + 1 && (await text('.detail-header h2')) === 'Example Mail', 'with a row focused the selected part still wins, once when held');
  await quiet();
  await js(`document.activeElement.blur(); getSelection().selectAllChildren(document.getElementById('secret-value').closest('.detail-header ~ *'))`);
  await key('Insert', { ctrl: true });
  await copied('Password');
  check(clipboard() === 'fake-Mail-Pass-123!', 'a wider selection copies the password alone');
  check(await js(`(async () => { for (const part of ['', 'not in it']) { try { await __TAURI__.core.invoke('copy_field', { id: state.selected, field: 'secret', part }); return false; } catch {} } return true; })()`), 'the app refuses to copy text that is not part of the password');
  await js(`getSelection().removeAllRanges()`);
  await click('#reveal');

  await js(`showLockScreen()`);
  check(await js(`document.getElementById('clipboard').checkVisibility() && document.getElementById('clipboard').closest('#lock-screen') !== null`), 'the countdown stays on the lock screen');
  check(!(await js(`document.getElementById('lock-screen').outerHTML.includes('Example Mail')`)), 'without the entry name');
  await screenshot('lock-screen');
  await js(`showVault()`);
  check((await copiesNothing()) && (await text('#toast')) === 'Choose an entry first.', 'after unlocking nothing is selected');
  await pick('Example Mail');

  // [regression: a late close leaves the next dialog alone]
  await js(`openDialog((close) => { window.__oldClose = close; return document.createElement('div'); }); 0`);
  await js(`document.getElementById('dialog').close()`);
  await sleep(300);
  await js(`openDialog(() => { const p = document.createElement('p'); p.id = 'second'; return p; }); 0`);
  await js(`__oldClose(true)`);
  await sleep(300);
  check(await js(`document.getElementById('dialog').open && Boolean(document.getElementById('second'))`), 'closing a finished dialog does not touch the next');
  await js(`document.getElementById('dialog').close()`);
  await sleep(300);
  // [end]

  // [regression: Escape while working loses nothing]
  const escapeWhileWorking = async (opener, command) => {
    await js(`__fake.${command} = () => new Promise((resolve) => { window.__answer = resolve; }); window.__answer = null`);
    await click(opener);
    await until(`document.querySelector('#dialog[open] input')`, 'password dialog');
    await type('#dialog-password', 'made-up-passphrase');
    if (await exists('#dialog-repeat')) await type('#dialog-repeat', 'made-up-passphrase');
    await click('#dialog-ok');
    await until(`window.__answer`, 'working');
    await key('Escape');
    await until(`!document.getElementById('dialog').open`, 'Escape closes the dialog');
    await sleep(300);
  };
  await js(`localStorage.removeItem('lastBackup')`);
  await escapeWhileWorking('#backup', 'export_backup');
  await js(`__answer('C:/made-up/secret-vault.svbackup')`);
  await sleep(300);
  check(Boolean(await js(`localStorage.getItem('lastBackup')`)), 'a backup that finishes after Escape is still recorded');
  await js(`__fake.pick_backup = async () => 'made-up.svbackup'; window.__lists = __calls.filter((c) => c === 'list_entries').length`);
  await escapeWhileWorking('#restore', 'restore_backup');
  await js(`__answer({ added: 1, updated: 0, unchanged: 0 })`);
  await sleep(500);
  check(await js(`__calls.filter((c) => c === 'list_entries').length === __lists + 1 && document.getElementById('toast').textContent.startsWith('Restored: 1 added')`), 'a restore that finishes after Escape still refreshes the list');
  await js(`delete __fake.export_backup; delete __fake.restore_backup; delete __fake.pick_backup; localStorage.removeItem('lastBackup'); renderBackupStatus()`);
  // [end]

  check((await text('.updated time')) === 'Changed today' && await js(`document.querySelector('.updated time').title.length > 8`), 'shows when the entry changed, with the exact time as a tooltip');
  await screenshot('passwords');

  await click('#area-secret');
  check((await text('#list-title')) === 'Secrets', 'switches to the Secrets area');
  check((await copiesNothing()) && (await text('#toast')) === 'Choose an entry first.', 'after switching area there is nothing to copy');
  check((await names()).length === 0, 'passwords do not appear under Secrets');
  await addEntry({ name: 'OpenAI API key', secret: 'sk-test-FAKE-0000000000', url: 'https://api.example.com', notes: 'Made-up key for the demo.' });
  await addEntry({ name: 'Database URL', secret: 'postgres://demo:fake@db.example.com/app' });
  await addEntry({ name: 'Stripe test key', secret: 'rk_test_FAKE_1111' });
  check((await names()).join('|') === 'Database URL|OpenAI API key|Stripe test key', 'secrets are listed alphabetically');
  await js(`[...document.querySelectorAll('#list button')].find((b) => b.textContent.includes('OpenAI')).click()`);
  check(await js(`document.querySelector('#detail').textContent.includes('OPENAI_API_KEY')`), 'shows the .env variable name');
  await screenshot('secrets');

  await click('#area-password');
  await type('#search', 'no such entry');
  await click('#clear-search');
  check((await names()).length === 3 && (await js(`document.getElementById('search').value === ''`)), 'a search without results can be cleared');
  await type('#search', 'openai');
  check((await names()).length === 0, 'search stays within the current area');
  check((await text('#elsewhere')).startsWith('1 match in Secrets'), 'and points to matches in the other area');
  await click('#elsewhere');
  check((await names()).join() === 'OpenAI API key', 'following the hint shows the match');
  await type('#search', '');

  await click('#area-password');
  await click('#new-entry');
  await until(`document.querySelector('#f-name')`, 'editor opens');
  await click('#save');
  check(await js(`(() => { const n = document.getElementById('f-name'); return n.getAttribute('aria-invalid') === 'true' && document.getElementById(n.getAttribute('aria-describedby')).textContent.includes('name'); })()`), 'a missing name is reported at its field');
  await type('#f-secret', 'short-one');
  check((await text('#f-secret-hint')).startsWith('Short password'), 'a short typed password gets a hint');
  await type('#f-secret', '');
  check((await text('#generate')) === 'Generate a password', 'the generator is labelled');
  await js(`document.getElementById('cancel').focus()`);
  check(await copiesNothing(), 'Ctrl+C copies nothing while an entry is being edited');
  await click('#generate');
  check((await text('#f-secret-hint')) === '' && (await text('#regenerate')) === 'Generate another', 'a generated password gets no hint');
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
  check((await text('#dialog-rule')) === 'At least 10 characters.', 'the backup password rule is shown before typing');
  await type('#dialog-password', 'made-up-passphrase');
  await type('#dialog-repeat', 'made-up');
  check((await text('#dialog-match')) === '', 'no match is claimed early');
  await type('#dialog-repeat', 'made-up-passphrase');
  check((await text('#dialog-match')) === 'Both passwords match.', 'the repeat field says when both match');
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
  check((await copiesNothing()) && (await text('#toast')) === 'Choose an entry first.', 'after deleting there is nothing to copy');
  check((await text('#backup-status')) === 'Backed up today', 'shows when the last backup was made');

  await click('#settings');
  await until(`document.querySelector('#theme')`, 'settings open');
  check((await js(`[...document.querySelectorAll('.shortcuts kbd')].map((k) => k.textContent).join()`)).startsWith('Ctrl+C,Ctrl+B,Ctrl+N'), 'Settings lists the shortcuts');
  check(await js(`((p) => p.endsWith('data') && !p.startsWith(String.fromCharCode(92, 92, 63)))(document.querySelector('.path').textContent)`), 'Settings shows the data folder');
  check(await copiesNothing(), 'Ctrl+C copies nothing while a dialog is open');
  await js(`(() => { const t = document.querySelector('#theme'); t.value = 'dark'; t.dispatchEvent(new Event('change')); })()`);
  check((await js(`document.documentElement.dataset.theme`)) === 'dark', 'switches to the dark theme');

  await js(`document.getElementById('dialog').close()`);
  await click('#area-secret');
  await click('#list button');
  await screenshot('dark');

  await quiet();
  await click('#copy-secret');
  await until(`document.getElementById('toast').textContent.includes('copied')`, 'copy message');
  const secretCopied = clipboard().length > 0;
  await closeWhileClipboardIsHeld();
  check(secretCopied && clipboard() === '', 'closing the app clears a copied secret, also when the clipboard was busy at first');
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
