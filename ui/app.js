'use strict';

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

const IDLE_LOCK_MINUTES = 10;
const MIN_BACKUP_PASSWORD = 10;

const AREAS = {
  password: {
    title: 'Passwords',
    one: 'password',
    secretLabel: 'Password',
    usernameLabel: 'Username or email',
    urlLabel: 'Website',
    namePlaceholder: 'For example: Email account',
    emptyText: 'Keep website logins and account passwords here.',
  },
  secret: {
    title: 'Secrets',
    one: 'secret',
    secretLabel: 'Secret value',
    usernameLabel: 'Account (optional)',
    urlLabel: 'Service URL (optional)',
    namePlaceholder: 'For example: OpenAI API key',
    emptyText: 'Keep API keys, tokens and connection strings here. They can be exported as a .env file.',
  },
};

const ICONS = {
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M14 9l2 2"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  braces: '<path d="M8 3H7a2 2 0 0 0-2 2v4a3 3 0 0 1-2 3 3 3 0 0 1 2 3v4a2 2 0 0 0 2 2h1M16 3h1a2 2 0 0 1 2 2v4a3 3 0 0 0 2 3 3 3 0 0 0-2 3v4a2 2 0 0 1-2 2h-1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M4 4l16 16M10 5.2A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3 3.6M6.5 6.5C3.7 8.5 2 12 2 12s4 7 10 7a10 10 0 0 0 4-.8"/>',
  edit: '<path d="M4 20h4L20 8l-4-4L4 16v4zM14 6l4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 16V5M7 9l5-5 5 5M5 20h14"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h.01M15 15h.01M15 9h.01M9 15h.01M12 12h.01"/>',
  alert: '<path d="M12 3l10 18H2L12 3zM12 10v5M12 18h.01"/>',
};

const $ = (id) => document.getElementById(id);

const state = {
  status: null,
  entries: [],
  area: localStorage.getItem('area') === 'secret' ? 'secret' : 'password',
  selected: null,
  editing: null, // { id, dirty() } while the form is open
};

// ---------- small helpers ----------

function icon(name) {
  const span = document.createElement('span');
  span.dataset.icon = name;
  fillIcon(span);
  return span;
}

function fillIcon(span) {
  const body = ICONS[span.dataset.icon];
  if (!body) return;
  const doc = new DOMParser().parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`,
    'image/svg+xml',
  );
  span.replaceChildren(document.importNode(doc.documentElement, true));
}

/** Builds an element. Text is always set as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node && typeof value !== 'string') node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((c) => c !== null && c !== false));
  return node;
}

function button(text, iconName, props = {}) {
  return el('button', { type: 'button', ...props }, iconName ? icon(iconName) : null, text);
}

function iconButton(iconName, label, onclick) {
  return el('button', { type: 'button', class: 'icon', title: label, 'aria-label': label, onclick }, icon(iconName));
}

let toastTimer;
function toast(message, ms = 3200) {
  const box = $('toast');
  box.textContent = message;
  box.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('show'), ms);
}

/** Calls the backend and shows any error as a message. */
async function call(command, args) {
  try {
    return await invoke(command, args);
  } catch (error) {
    toast(String(error), 6000);
    throw error;
  }
}

// ---------- dialogs ----------

/** Shows a modal dialog. `build(close)` returns its content; resolves with what close() was given. */
function openDialog(build) {
  const dialog = $('dialog');
  return new Promise((resolve) => {
    let result = null;
    const close = (value) => {
      result = value ?? null;
      dialog.close();
    };
    dialog.replaceChildren(build(close));
    dialog.addEventListener('close', () => {
      dialog.replaceChildren();
      resolve(result);
    }, { once: true });
    dialog.showModal();
  });
}

function confirmDialog({ title, text, action, danger = false }) {
  return openDialog((close) => {
    const cancel = button('Cancel', null, { onclick: () => close(false), autofocus: true });
    return el('div', {},
      el('h2', {}, title),
      el('p', {}, text),
      el('div', { class: 'actions' },
        cancel,
        button(action, null, { class: danger ? 'solid-danger' : 'primary', id: 'confirm-ok', onclick: () => close(true) })));
  });
}

function passwordDialog({ title, text, action, repeat, submit }) {
  return openDialog((close) => {
    const first = el('input', { type: 'password', id: 'dialog-password', autocomplete: 'new-password', autofocus: true });
    const second = repeat ? el('input', { type: 'password', id: 'dialog-repeat', autocomplete: 'new-password' }) : null;
    const error = el('p', { class: 'error', role: 'alert' });
    const ok = el('button', { type: 'submit', class: 'primary', id: 'dialog-ok' }, action);
    const cancel = button('Cancel', null, { onclick: () => close(null) });
    return el('form', {
      onsubmit: async (event) => {
        event.preventDefault();
        error.textContent = '';
        if (repeat && first.value.length < MIN_BACKUP_PASSWORD) {
          error.textContent = `Use at least ${MIN_BACKUP_PASSWORD} characters.`;
          return;
        }
        if (repeat && first.value !== second.value) {
          error.textContent = 'The two passwords do not match.';
          return;
        }
        ok.disabled = cancel.disabled = true;
        ok.textContent = 'Working…';
        try {
          close(await submit(first.value));
        } catch (problem) {
          error.textContent = String(problem);
          ok.disabled = cancel.disabled = false;
          ok.textContent = action;
        }
      },
    },
      el('h2', {}, title),
      el('p', {}, text),
      el('label', { class: 'field' }, el('span', {}, 'Backup password'), first),
      repeat ? el('label', { class: 'field' }, el('span', {}, 'Repeat it'), second) : null,
      error,
      el('div', { class: 'actions' }, cancel, ok));
  });
}

// ---------- list ----------

function visibleEntries(area) {
  const query = $('search').value.trim().toLowerCase();
  return state.entries.filter((e) => e.kind === area
    && (!query || [e.name, e.username, e.url, e.notes].some((v) => v.toLowerCase().includes(query))));
}

function renderList() {
  const area = AREAS[state.area];
  $('app').dataset.area = state.area;
  $('list-title').textContent = area.title;
  $('search').placeholder = `Search ${area.title.toLowerCase()}`;
  for (const key of Object.keys(AREAS)) {
    $(`area-${key}`).setAttribute('aria-current', String(key === state.area));
    $(`count-${key}`).textContent = state.entries.filter((e) => e.kind === key).length;
  }

  const entries = visibleEntries(state.area);
  const searching = $('search').value.trim() !== '';
  const items = entries.map((e) => el('li', {},
    el('button', {
      type: 'button',
      'data-id': e.id,
      'aria-current': String(e.id === state.selected),
      onclick: () => select(e.id),
    },
      el('span', { class: 'avatar', 'aria-hidden': 'true' }, [...e.name][0] ?? '?'),
      el('span', { class: 'item-text' },
        el('strong', {}, e.name),
        el('small', {}, e.kind === 'password' ? e.username || e.url || 'No username' : e.variable)))));
  if (!items.length) {
    items.push(el('li', { class: 'none' }, searching ? 'Nothing matches your search.' : `No ${area.title.toLowerCase()} yet.`));
  }
  $('list').replaceChildren(...items);

  const otherKey = state.area === 'password' ? 'secret' : 'password';
  const found = searching ? visibleEntries(otherKey).length : 0;
  $('elsewhere').hidden = !found;
  $('elsewhere').textContent = `${found} ${found === 1 ? 'match' : 'matches'} in ${AREAS[otherKey].title} →`;
}

// ---------- detail ----------

function renderEmpty() {
  const area = AREAS[state.area];
  const count = state.entries.filter((e) => e.kind === state.area).length;
  $('detail').replaceChildren(el('div', { class: 'empty' },
    el('span', { class: 'cover-icon' }, icon(state.area === 'password' ? 'lock' : 'braces')),
    el('h2', {}, count ? `Choose a ${area.one}` : `Add your first ${area.one}`),
    el('p', {}, area.emptyText),
    button(`New ${area.one}`, 'plus', { class: 'primary', onclick: () => edit(null) })));
}

function row(label, valueNode, ...actions) {
  return el('div', { class: 'row' },
    el('div', { class: 'row-main' }, el('span', { class: 'label' }, label), valueNode),
    ...actions);
}

async function copy(id, field, what) {
  const seconds = await call('copy_field', { id, field });
  toast(seconds ? `${what} copied. The clipboard is cleared in ${seconds} seconds.` : `${what} copied.`);
}

function renderDetail() {
  const entry = state.entries.find((e) => e.id === state.selected);
  if (!entry) return renderEmpty();
  const area = AREAS[entry.kind];

  const masked = '••••••••••••';
  const secret = el('div', { class: 'value mono masked', id: 'secret-value' }, entry.hasSecret ? masked : '—');
  let shown = false;
  const reveal = iconButton('eye', 'Show', async () => {
    const value = shown ? masked : await call('get_secret', { id: entry.id });
    shown = !shown;
    secret.textContent = value;
    secret.classList.toggle('masked', !shown);
    reveal.replaceChildren(icon(shown ? 'eyeOff' : 'eye'));
    reveal.title = shown ? 'Hide' : 'Show';
    reveal.setAttribute('aria-label', reveal.title);
  });
  reveal.id = 'reveal';
  const copySecret = iconButton('copy', `Copy ${area.secretLabel.toLowerCase()}`, () => copy(entry.id, 'secret', area.secretLabel));
  copySecret.id = 'copy-secret';

  const text = (value, mono) => el('div', { class: mono ? 'value mono' : 'value' }, value);
  const copyButton = (field, what) => iconButton('copy', `Copy ${what.toLowerCase()}`, () => copy(entry.id, field, what));

  const rows = [
    entry.username && row(area.usernameLabel.replace(' (optional)', ''), text(entry.username), copyButton('username', 'Username')),
    row(area.secretLabel, secret, ...(entry.hasSecret ? [reveal, copySecret] : [])),
    entry.url && row(area.urlLabel.replace(' (optional)', ''), text(entry.url), copyButton('url', 'Address')),
    entry.kind === 'secret' && row('Name in .env file', text(entry.variable, true), copyButton('variable', 'Variable name')),
    entry.notes && row('Notes', text(entry.notes)),
  ].filter(Boolean);

  $('detail').replaceChildren(
    el('div', { class: 'detail-header' },
      el('span', { class: 'avatar', 'aria-hidden': 'true' }, [...entry.name][0] ?? '?'),
      el('h2', {}, entry.name),
      button('Edit', 'edit', { id: 'edit', onclick: () => edit(entry.id) }),
      button('Delete', 'trash', { id: 'delete', class: 'danger', onclick: () => remove(entry) })),
    el('div', { class: 'card' }, ...rows),
    el('p', { class: 'updated' }, entry.updated ? `Last changed ${new Date(entry.updated).toLocaleString()}` : ''));
}

async function select(id) {
  if (!(await leaveEditor())) return;
  state.selected = id;
  renderList();
  renderDetail();
}

async function remove(entry) {
  const yes = await confirmDialog({
    title: `Delete “${entry.name}”?`,
    text: 'This cannot be undone.',
    action: 'Delete',
    danger: true,
  });
  if (!yes) return;
  await call('delete_entry', { id: entry.id });
  state.selected = null;
  await refresh();
  toast('Deleted.');
}

// ---------- editor ----------

/** Uniformly random characters from the chosen sets, using the system's secure random numbers. */
function generate(length, symbols) {
  const sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789'];
  if (symbols) sets.push('!#$%&*+-=?@^_');
  const all = sets.join('');
  const pick = (chars) => {
    const limit = 2 ** 32 - (2 ** 32 % chars.length);
    const n = new Uint32Array(1);
    do crypto.getRandomValues(n); while (n[0] >= limit);
    return chars[n[0] % chars.length];
  };
  for (;;) {
    const result = Array.from({ length }, () => pick(all)).join('');
    if (sets.every((set) => [...result].some((c) => set.includes(c)))) return result;
  }
}

async function edit(id) {
  if (!(await leaveEditor())) return;
  const existing = state.entries.find((e) => e.id === id);
  const kind = existing ? existing.kind : state.area;
  const area = AREAS[kind];
  const secretValue = existing ? await call('get_secret', { id }) : '';

  const input = (fieldId, value, props = {}) => {
    const node = el('input', { id: fieldId, type: 'text', autocomplete: 'off', spellcheck: 'false', ...props });
    node.value = value;
    return node;
  };
  const name = input('f-name', existing?.name ?? '', { placeholder: area.namePlaceholder, maxlength: '200' });
  const username = input('f-username', existing?.username ?? '');
  const url = input('f-url', existing?.url ?? '');
  const secret = el('textarea', { id: 'f-secret', class: 'secret-input masked', rows: '1', autocomplete: 'off', spellcheck: 'false' });
  secret.value = secretValue;
  const notes = el('textarea', { id: 'f-notes' });
  notes.value = existing?.notes ?? '';
  const kindSelect = el('select', { id: 'f-kind' },
    el('option', { value: 'password' }, 'Passwords'),
    el('option', { value: 'secret' }, 'Secrets'));
  kindSelect.value = kind;

  const show = iconButton('eye', 'Show', () => {
    const hidden = secret.classList.toggle('masked');
    show.replaceChildren(icon(hidden ? 'eye' : 'eyeOff'));
    show.title = hidden ? 'Show' : 'Hide';
    show.setAttribute('aria-label', show.title);
  });

  const length = el('input', { type: 'range', min: '8', max: '64', value: '20', 'aria-label': 'Length' });
  const lengthText = el('span', {}, '20 characters');
  const symbols = el('input', { type: 'checkbox', checked: true });
  const regenerate = () => {
    lengthText.textContent = `${length.value} characters`;
    secret.value = generate(Number(length.value), symbols.checked);
    secret.classList.remove('masked');
    show.replaceChildren(icon('eyeOff'));
  };
  length.addEventListener('input', regenerate);
  symbols.addEventListener('change', regenerate);
  const generator = el('div', { class: 'generator', hidden: true },
    el('div', { class: 'options' }, length, lengthText,
      el('label', { class: 'check' }, symbols, 'Symbols'),
      button('Another', null, { onclick: regenerate })));
  const dice = iconButton('dice', 'Generate a password', async () => {
    if (!generator.hidden) {
      generator.hidden = true;
      return;
    }
    if (secret.value && !(await confirmDialog({ title: 'Replace the current value?', text: 'A new random value will be filled in. Nothing is saved until you press Save.', action: 'Replace' }))) return;
    generator.hidden = false;
    regenerate();
  });
  dice.id = 'generate';

  const error = el('p', { class: 'error', role: 'alert' });
  const field = (label, control) => el('label', { class: 'field' }, el('span', {}, label), control);
  const snapshot = () => JSON.stringify([kindSelect.value, name.value, username.value, secret.value, url.value, notes.value]);
  const initial = snapshot();

  const form = el('form', {
    class: 'editor',
    onsubmit: async (event) => {
      event.preventDefault();
      if (!name.value.trim()) {
        error.textContent = 'Please give the entry a name.';
        name.focus();
        return;
      }
      const savedId = await call('save_entry', {
        entry: {
          id: existing?.id ?? '',
          kind: kindSelect.value,
          name: name.value,
          username: username.value,
          url: url.value,
          secret: secret.value,
          notes: notes.value,
        },
      });
      state.editing = null;
      setArea(kindSelect.value);
      state.selected = savedId;
      $('search').value = '';
      await refresh();
      toast('Saved.');
    },
  },
    el('h2', {}, existing ? `Edit ${area.one}` : `New ${area.one}`),
    field('Name', name),
    field(area.usernameLabel, username),
    el('div', { class: 'field' },
      el('span', {}, area.secretLabel),
      el('div', { class: 'with-buttons' }, secret, show, dice)),
    generator,
    field(area.urlLabel, url),
    field('Notes', notes),
    existing ? field('Area', kindSelect) : null,
    error,
    el('div', { class: 'actions' },
      button('Cancel', null, { id: 'cancel', onclick: cancelEdit }),
      el('button', { type: 'submit', class: 'primary', id: 'save' }, 'Save')));
  secret.setAttribute('aria-label', area.secretLabel);

  state.editing = { dirty: () => snapshot() !== initial };
  $('detail').replaceChildren(form);
  $('detail').scrollTop = 0;
  name.focus();
}

/** Returns false if the user wants to keep editing. */
async function leaveEditor() {
  if (!state.editing) return true;
  if (state.editing.dirty()) {
    const discard = await confirmDialog({ title: 'Discard your changes?', text: 'What you typed has not been saved.', action: 'Discard', danger: true });
    if (!discard) return false;
  }
  state.editing = null;
  return true;
}

async function cancelEdit() {
  if (await leaveEditor()) renderDetail();
}

// ---------- areas, backup, settings ----------

function setArea(area) {
  state.area = area;
  localStorage.setItem('area', area);
}

async function switchArea(area) {
  if (!(await leaveEditor())) return;
  if (area !== state.area) state.selected = null;
  setArea(area);
  renderList();
  renderDetail();
}

async function refresh() {
  state.entries = await call('list_entries');
  renderList();
  renderDetail();
}

async function backUp() {
  if (!state.entries.length) return toast('There is nothing to back up yet.');
  const saved = await passwordDialog({
    title: 'Back up your vault',
    text: 'The backup holds all passwords and secrets, encrypted with a password you choose now. You need it to restore, also on another PC. It cannot be recovered if you forget it.',
    action: 'Choose where to save',
    repeat: true,
    submit: (password) => invoke('export_backup', { password }),
  });
  if (saved) toast('Backup saved.');
}

async function restore() {
  if (!(await leaveEditor())) return;
  renderDetail();
  const fileName = await call('pick_backup');
  if (!fileName) return;
  const result = await passwordDialog({
    title: 'Restore from backup',
    text: `Enter the password for “${fileName}”. Entries are added to your vault; newer versions replace older ones and nothing is deleted.`,
    action: 'Restore',
    submit: (password) => invoke('restore_backup', { password }),
  });
  if (!result) return;
  await refresh();
  toast(`Restored: ${result.added} added, ${result.updated} updated, ${result.unchanged} already up to date.`, 6000);
}

async function exportEnv() {
  if (!state.entries.some((e) => e.kind === 'secret')) return toast('There are no secrets to export yet.');
  const yes = await confirmDialog({
    title: 'Export an unencrypted file?',
    text: 'The .env file contains all your secrets in plain text. Anyone who can open the file can read them. Passwords are not included.',
    action: 'Export anyway',
    danger: true,
  });
  if (!yes) return;
  if (await call('export_env')) toast('Exported. Delete the file when you no longer need it.', 6000);
}

function applyTheme() {
  const choice = localStorage.getItem('theme') ?? 'system';
  const dark = choice === 'dark' || (choice === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

async function openSettings() {
  state.status = await call('status');
  await openDialog((close) => {
    const hello = el('input', { type: 'checkbox', id: 'hello' });
    hello.checked = state.status.helloEnabled;
    hello.disabled = !state.status.helloAvailable && !state.status.helloEnabled;
    hello.addEventListener('change', async () => {
      const wanted = hello.checked;
      hello.disabled = true;
      try {
        if (!(await call('set_hello', { enabled: wanted }))) hello.checked = !wanted;
      } catch {
        hello.checked = !wanted;
      }
      hello.disabled = false;
      state.status = await call('status');
      $('lock-now').hidden = !state.status.helloEnabled;
    });
    const theme = el('select', { id: 'theme' },
      el('option', { value: 'system' }, 'Same as Windows'),
      el('option', { value: 'light' }, 'Light'),
      el('option', { value: 'dark' }, 'Dark'));
    theme.value = localStorage.getItem('theme') ?? 'system';
    theme.addEventListener('change', () => {
      localStorage.setItem('theme', theme.value);
      applyTheme();
    });
    return el('div', {},
      el('h2', {}, 'Settings'),
      el('div', { class: 'setting' },
        el('label', { class: 'check' }, hello, 'Lock with Windows Hello'),
        el('p', {}, state.status.helloAvailable
          ? `Asks for your face, fingerprint or Windows PIN when the app starts, and after ${IDLE_LOCK_MINUTES} minutes without use.`
          : 'Windows Hello is not set up on this PC. You can turn it on in Windows Settings under Accounts → Sign-in options.')),
      el('div', { class: 'setting' }, el('label', { class: 'field' }, el('span', {}, 'Appearance'), theme)),
      el('div', { class: 'setting' },
        el('strong', {}, 'Where your data is'),
        el('p', { class: 'path' }, state.status.dataDir),
        el('p', {}, 'Encrypted by Windows for your account. Nothing is sent over the internet.')),
      el('div', { class: 'actions' }, button('Done', null, { class: 'primary', onclick: () => close() })));
  });
}

// ---------- start, lock ----------

function showLockScreen() {
  state.entries = [];
  state.selected = null;
  state.editing = null;
  if ($('dialog').open) $('dialog').close();
  $('list').replaceChildren();
  $('detail').replaceChildren();
  $('search').value = '';
  $('app').hidden = true;
  $('lock-screen').hidden = false;
  $('unlock').focus();
}

async function showVault() {
  $('lock-screen').hidden = true;
  $('app').hidden = false;
  $('lock-now').hidden = !state.status.helloEnabled;
  await refresh();
}

async function unlock() {
  $('unlock').disabled = true;
  try {
    if (await call('unlock')) {
      lastActivity = Date.now();
      await showVault();
    }
  } finally {
    $('unlock').disabled = false;
  }
}

async function lockNow() {
  await call('lock');
  showLockScreen();
}

let lastActivity = Date.now();
for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel']) {
  addEventListener(type, () => { lastActivity = Date.now(); }, { passive: true });
}
setInterval(() => {
  if (state.status?.helloEnabled && !$('app').hidden && Date.now() - lastActivity > IDLE_LOCK_MINUTES * 60_000) lockNow();
}, 15_000);

addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  // Browser shortcuts that make no sense in the app.
  if (key === 'f5' || (event.ctrlKey && ['r', 'p'].includes(key))) event.preventDefault();
  if ($('app').hidden || $('dialog').open) return;
  if (event.ctrlKey && key === 'n') {
    event.preventDefault();
    edit(null);
  } else if (event.ctrlKey && key === 'f') {
    event.preventDefault();
    $('search').focus();
    $('search').select();
  } else if (event.ctrlKey && key === 's' && state.editing) {
    event.preventDefault();
    $('save').click();
  } else if (event.ctrlKey && (key === '1' || key === '2')) {
    event.preventDefault();
    switchArea(key === '1' ? 'password' : 'secret');
  } else if (key === 'escape' && state.editing) {
    event.preventDefault();
    cancelEdit();
  }
});

addEventListener('contextmenu', (event) => {
  if (!event.target.closest('input, textarea')) event.preventDefault();
});

async function start() {
  applyTheme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  document.querySelectorAll('[data-icon]').forEach(fillIcon);

  $('area-password').addEventListener('click', () => switchArea('password'));
  $('area-secret').addEventListener('click', () => switchArea('secret'));
  $('new-entry').addEventListener('click', () => edit(null));
  $('search').addEventListener('input', renderList);
  $('elsewhere').addEventListener('click', () => switchArea(state.area === 'password' ? 'secret' : 'password'));
  $('backup').addEventListener('click', backUp);
  $('restore').addEventListener('click', restore);
  $('export-env').addEventListener('click', exportEnv);
  $('settings').addEventListener('click', openSettings);
  $('lock-now').addEventListener('click', lockNow);
  $('unlock').addEventListener('click', unlock);
  listen('clipboard-cleared', () => toast('Clipboard cleared.'));

  state.status = await call('status');
  $('version').textContent = `Version ${state.status.version}`;
  if (state.status.loadError) {
    $('error-text').textContent = state.status.loadError;
    $('error-screen').hidden = false;
  } else if (state.status.locked) {
    showLockScreen();
    unlock();
  } else {
    await showVault();
    if (state.status.imported) toast('Your entries from Key Vault were brought over.', 6000);
  }
}

start();
