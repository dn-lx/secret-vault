// Starts Secret Vault, as a program or as an installed Store package, and drives its window
// through the WebView2 debugging protocol.
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const port = 9347;
export const pageErrors = [];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waiting = new Map();
let pid, socket, nextId = 0;

export function send(method, params = {}) {
  const id = ++nextId;
  socket.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
}

/** target: { exe } or { packageApp }. A package takes its WebView2 settings from a policy (tests/store-package.ps1). */
export async function start(target, args = [], webviewDir) {
  if (target.packageApp) {
    const script = fileURLToPath(new URL('./activate.ps1', import.meta.url));
    const line = args.map((a) => `"${a}"`).join(' ');
    pid = Number(execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-App', target.packageApp],
      { encoding: 'utf8', env: { ...process.env, ACTIVATE_ARGUMENTS: line } }).trim());
  } else {
    const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` };
    if (webviewDir) env.WEBVIEW2_USER_DATA_FOLDER = webviewDir;
    pid = spawn(target.exe, args, { env, stdio: 'ignore' }).pid;
  }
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

export async function stop() {
  socket?.close();
  if (pid) try { process.kill(pid); } catch { /* already closed */ }
  pid = undefined;
  await sleep(1200);
}

/** Closes the window as a user would, while another program holds the clipboard until the window is gone. */
export async function closeWhileClipboardIsHeld() {
  socket?.close();
  const script = fileURLToPath(new URL('./close-held.ps1', import.meta.url));
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Id', String(pid)], { stdio: ['ignore', 'ignore', 'pipe'] });
  await stop();
}

export async function js(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'script failed');
  return result.result.value;
}

export async function until(expression, what) {
  for (let i = 0; i < 60; i++) {
    if (await js(`Boolean(${expression})`)) return;
    await sleep(100);
  }
  throw new Error(`Timed out waiting: ${what}`);
}

const q = JSON.stringify;
export const click = (selector) => js(`document.querySelector(${q(selector)}).click()`);
export const type = (selector, value) => js(`(() => { const e = document.querySelector(${q(selector)}); e.value = ${q(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
export const text = (selector) => js(`document.querySelector(${q(selector)})?.textContent ?? ''`);
export const names = () => js(`[...document.querySelectorAll('#list strong')].map((e) => e.textContent)`);
export const exists = (selector) => js(`Boolean(document.querySelector(${q(selector)}))`);

export async function addEntry({ name, username = '', secret, url = '', notes = '' }) {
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
