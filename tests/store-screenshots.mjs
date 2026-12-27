// Takes the Microsoft Store screenshots (1920x1080) with made-up entries in a throwaway folder.
// Usage: node tests/store-screenshots.mjs [path\to\secret-vault.exe]
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { start, stop, send, js, until, click, type, addEntry, sleep } from './window.mjs';

const exe = resolve(process.argv[2] ?? 'src-tauri/target/release/secret-vault.exe');
const out = resolve('packaging/store');
const work = mkdtempSync(join(tmpdir(), 'secret-vault-shots-'));
mkdirSync(out, { recursive: true });

async function shot(name) {
  await js(`document.getElementById('toast').classList.remove('show'); document.activeElement.blur()`);
  await sleep(400);
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(out, `${name}.png`), Buffer.from(data, 'base64'));
}
const theme = (name) => js(`localStorage.setItem('theme', '${name}'); document.documentElement.dataset.theme = '${name}'`);
const open = (name) => js(`[...document.querySelectorAll('#list button')].find((b) => b.textContent.includes('${name}')).click()`);

try {
  await start({ exe }, ['--data', join(work, 'data')], join(work, 'webview'));
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1.5, mobile: false });
  await theme('light');
  for (const [name, username, url] of [
    ['Email', 'alex@example.com', 'https://mail.example.com'],
    ['Electricity provider', 'alex@example.com', 'https://power.example.com'],
    ['Library', 'reader-2041', 'https://library.example.com'],
    ['Online bank', 'alex.demo', 'https://bank.example.com'],
    ['Video streaming', 'alex@example.com', 'https://stream.example.com'],
  ]) await addEntry({ name, username, url, secret: 'fake-Demo-Pass-123!' });
  await click('#edit');
  await until(`document.querySelector('#f-url')`, 'editor opens');
  await click('#add-url');
  await type('#f-url-2', 'https://tv.example.com');
  await click('#add-url');
  await type('#f-url-3', 'https://account.example.com');
  await click('#save');
  await until(`document.querySelectorAll('.urls li').length === 3`, 'websites are saved');

  await click('#area-secret');
  await addEntry({ name: 'Database URL', secret: 'postgres://demo:fake@db.example.com/app' });
  await addEntry({ name: 'Mail service key', secret: 'fake-mail-0000' });
  // Slightly in the future, so that saving the last entry shows "Backed up today".
  await js(`localStorage.setItem('lastBackup', String(Date.now() + 60_000))`);
  await addEntry({ name: 'Weather API key', secret: 'fake-weather-0000', url: 'https://weather.example.com', notes: 'Made-up key for the demo.' });

  await click('#area-password');
  await open('Video streaming');
  await shot('1-passwords');
  await click('#area-secret');
  await open('Weather API key');
  await shot('2-secrets');
  await click('#area-password');
  await click('#new-entry');
  await until(`document.querySelector('#f-name')`, 'editor opens');
  await type('#f-name', 'Online shop');
  await type('#f-username', 'alex@example.com');
  await type('#f-url', 'https://shop.example.com');
  await click('#generate');
  await shot('3-generator');
  await click('#cancel');
  await until(`document.querySelector('#confirm-ok')`, 'discard question');
  await click('#confirm-ok');
  await until(`!document.querySelector('#f-name')`, 'editor closes');
  await open('Email');
  await click('#backup');
  await until(`document.querySelector('#dialog[open] input')`, 'backup dialog');
  await shot('4-backup');
  await js(`document.getElementById('dialog').close()`);
  await theme('dark');
  await open('Video streaming');
  await shot('5-dark');
} finally {
  await stop();
  try { rmSync(work, { recursive: true, force: true }); } catch { /* WebView2 may still hold a file */ }
}
