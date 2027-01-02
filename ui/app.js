'use strict';

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

const IDLE_LOCK_MINUTES = 10;
const MIN_BACKUP_PASSWORD = 10;
const SHORT_PASSWORD = 12;

const SHORTCUTS = [
  ['Ctrl+C', 'Copy the password or secret'],
  ['Ctrl+B', 'Copy the username or account'],
  ['Ctrl+N', 'New entry'],
  ['Ctrl+F', 'Search'],
  ['Ctrl+S', 'Save'],
  ['Ctrl+1', 'Passwords'],
  ['Ctrl+2', 'Secrets'],
  ['↑ ↓', 'Move through the list'],
  ['Esc', 'Cancel or close'],
];

const AREAS = {
  password: {
    title: 'Passwords',
    one: 'password',
    secretLabel: 'Password',
    secretWord: 'Password',
    usernameLabel: 'Username or email',
    usernameWord: 'Username',
    urlLabel: 'Website',
    urlsLabel: 'Websites',
    urlPlaceholder: 'https://example.com',
    namePlaceholder: 'For example: Email account',
    emptyText: 'Keep website logins and account passwords here.',
  },
  secret: {
    title: 'Secrets',
    one: 'secret',
    secretLabel: 'Secret value',
    secretWord: 'Secret',
    usernameLabel: 'Account (optional)',
    usernameWord: 'Account',
    urlLabel: 'Service URL',
    urlsLabel: 'Service URLs',
    urlPlaceholder: 'https://api.example.com',
    namePlaceholder: 'For example: OpenAI API key',
    emptyText: 'Keep API keys, tokens and connection strings here. They can be exported as a .env file.',
  },
};

const ICONS = {
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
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
  open: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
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

/** Turns a masked field's eye button into a Show/Hide toggle. */
function showToggle(what, isHidden, setHidden) {
  const toggle = el('button', { type: 'button', class: 'icon' });
  const update = () => {
    const hidden = isHidden();
    toggle.replaceChildren(icon(hidden ? 'eye' : 'eyeOff'));
    toggle.title = `${hidden ? 'Show' : 'Hide'} ${what}`;
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-pressed', String(!hidden));
  };
  toggle.addEventListener('click', async () => {
    await setHidden(!isHidden());
    update();
  });
  update();
  return { toggle, update };
}

/** The short form of an address: without scheme, "www." and a lone slash at the end. */
function shortUrl(url) {
  return url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/^([^/]+)\/$/, '$1');
}

function daysAgo(time) {
  const midnight = (t) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(Date.now()) - midnight(time)) / 86_400_000);
  if (days <= 0) return 'today';
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

let toastTimer;
/** A quiet message is only announced by screen readers: something else already shows it. */
function toast(message, ms = 3200, quiet = false) {
  const box = $('toast');
  box.textContent = message;
  box.classList.toggle('show', !quiet);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('show'), ms);
}

// ---------- clipboard countdown ----------

/** The secret copy being counted down. It ends when the backend says so, not when the numbers run out. */
let countdown = null; // { copy, timer }

function stopCountdown() {
  clearInterval(countdown?.timer);
  countdown = null;
  $('clipboard').hidden = true;
}

function nameCountdown(title) {
  $('clipboard-what').textContent = title;
  $('clipboard-what').title = title;
}

/** Shows how long the copied value stays on the clipboard. The backend does the clearing. */
function startCountdown({ copy, seconds }, what, name) {
  stopCountdown();
  const end = Date.now() + seconds * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    $('clipboard-left').textContent = left ? `Clipboard clears in ${left} s` : 'Clearing…';
    $('clipboard-bar').value = left;
  };
  nameCountdown(`${what} copied · ${name}`);
  $('clipboard-bar').max = seconds;
  $('clipboard').hidden = false;
  tick();
  countdown = { copy, timer: setInterval(tick, 250), what };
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

/** Finishes the dialog shown last. The close event can arrive late, after the next dialog is open. */
let finishDialog = () => {};

/** Shows a modal dialog. `build(close)` returns its content; resolves with what close() was given. */
function openDialog(build, className = '') {
  const dialog = $('dialog');
  finishDialog();
  dialog.className = className;
  return new Promise((resolve) => {
    let result = null;
    let finished = false;
    // Only while this dialog is the current one: a late answer must not close the next.
    const close = (value) => {
      if (finished) return;
      result = value ?? null;
      dialog.close();
    };
    const onClose = () => {
      if (!dialog.open) finishDialog();
    };
    finishDialog = () => {
      finishDialog = () => {};
      finished = true;
      dialog.removeEventListener('close', onClose);
      dialog.replaceChildren();
      resolve(result);
    };
    dialog.replaceChildren(build(close));
    dialog.addEventListener('close', onClose);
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
    const message = (id, props = {}) => el('p', { id, ...props });
    const rule = repeat ? message('dialog-rule', { class: 'hint' }) : null;
    if (rule) rule.textContent = `At least ${MIN_BACKUP_PASSWORD} characters.`;
    const match = repeat ? message('dialog-match', { class: 'hint', 'aria-live': 'polite' }) : null;
    const firstError = message('dialog-password-error', { class: 'error', role: 'alert' });
    const secondError = repeat ? message('dialog-repeat-error', { class: 'error', role: 'alert' }) : null;
    const otherError = message('dialog-error', { class: 'error', role: 'alert' });
    first.setAttribute('aria-describedby', repeat ? 'dialog-rule dialog-password-error' : 'dialog-password-error');
    second?.setAttribute('aria-describedby', 'dialog-match dialog-repeat-error');

    const clearErrors = () => {
      for (const node of [firstError, secondError, otherError]) if (node) node.textContent = '';
      first.removeAttribute('aria-invalid');
      second?.removeAttribute('aria-invalid');
    };
    const fail = (input, node, text) => {
      node.textContent = text;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    };
    const checkMatch = () => {
      const now = second.value && first.value === second.value ? 'Both passwords match.' : '';
      if (match.textContent !== now) match.textContent = now;
    };
    for (const input of [first, second]) {
      input?.addEventListener('input', () => {
        clearErrors();
        if (second) checkMatch();
      });
    }

    const field = (label, input, ...below) => el('div', { class: 'field' },
      el('label', { for: input.id }, label),
      el('div', { class: 'with-buttons' }, input, showToggle('password',
        () => input.type === 'password',
        (hidden) => { input.type = hidden ? 'password' : 'text'; }).toggle),
      ...below);
    const ok = el('button', { type: 'submit', class: 'primary', id: 'dialog-ok' }, action);
    const cancel = button('Cancel', null, { onclick: () => close(null) });
    const form = el('form', {
      onsubmit: async (event) => {
        event.preventDefault();
        clearErrors();
        if (repeat && first.value.length < MIN_BACKUP_PASSWORD) {
          return fail(first, firstError, `Use at least ${MIN_BACKUP_PASSWORD} characters.`);
        }
        if (repeat && first.value !== second.value) {
          return fail(second, secondError, 'The two passwords do not match.');
        }
        ok.disabled = cancel.disabled = true;
        ok.textContent = 'Working…';
        try {
          close(await submit(first.value));
        } catch (problem) {
          ok.disabled = cancel.disabled = false;
          ok.textContent = action;
          // Escape may have taken the dialog away while it was working.
          if (!form.isConnected || !$('dialog').open) toast(String(problem), 6000);
          // When restoring, what can go wrong is the password or the file it opens.
          else if (repeat) otherError.textContent = String(problem);
          else fail(first, firstError, String(problem));
        }
      },
    },
      el('h2', {}, title),
      el('p', {}, text),
      field('Backup password', first, rule, firstError),
      repeat ? field('Repeat the backup password', second, match, secondError) : null,
      otherError,
      el('div', { class: 'actions' }, cancel, ok));
    return form;
  });
}

// ---------- list ----------

function visibleEntries(area) {
  const query = $('search').value.trim().toLowerCase();
  return state.entries.filter((e) => e.kind === area
    && (!query || [e.name, e.username, ...e.urls, e.notes].some((v) => v.toLowerCase().includes(query))));
}

/** What can be copied from an entry, username first: the order a login form asks for them. */
function copyTargets(entry) {
  const area = AREAS[entry.kind];
  return [
    entry.username && { field: 'username', what: area.usernameWord, label: area.usernameWord, icon: 'user', keys: 'Ctrl+B' },
    entry.hasSecret && { field: 'secret', what: area.secretLabel, label: area.secretWord, icon: 'key', keys: 'Ctrl+C' },
  ].filter(Boolean);
}

/** Tooltip and screen reader hint for a button that also has a shortcut. */
function addShortcut(node, title, keys) {
  node.title = `${title} (${keys})`;
  node.setAttribute('aria-keyshortcuts', keys.replace('Ctrl', 'Control'));
  return node;
}

/**
 * Copy buttons in the list. The selected entry shows them with text under its name;
 * any other entry shows them as icons on hover and keyboard focus.
 */
function quickCopy(entry, selected) {
  const targets = copyTargets(entry);
  if (!targets.length) return null;
  return el('div', { class: selected ? 'entry-actions' : 'quick-copy' }, ...targets.map((target) => {
    const label = `Copy ${target.what.toLowerCase()} of ${entry.name}`;
    const onclick = () => copy(entry.id, target.field, target.what);
    if (!selected) return iconButton(target.icon, label, onclick);
    const node = button(target.label, 'copy', { 'data-copy': target.field, 'aria-label': label, onclick });
    return addShortcut(node, `Copy ${target.what.toLowerCase()}`, target.keys);
  }));
}

function renderBackupStatus() {
  const last = Number(localStorage.getItem('lastBackup')) || 0;
  const changed = state.entries.some((e) => e.updated > last);
  $('backup-status').textContent = !state.entries.length ? ''
    : !last ? 'No backup made yet'
      : changed ? `Changes since ${daysAgo(last)}` : `Backed up ${daysAgo(last)}`;
  $('backup').classList.toggle('due', Boolean(state.entries.length && (!last || changed)));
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
  const items = entries.map((e) => el('li', { class: e.id === state.selected ? 'selected' : '' },
    el('button', {
      type: 'button',
      'data-id': e.id,
      'aria-current': String(e.id === state.selected),
      onclick: () => select(e.id),
    },
      el('span', { class: 'avatar', 'aria-hidden': 'true' }, [...e.name][0] ?? '?'),
      el('span', { class: 'item-text' },
        el('strong', { title: e.name }, e.name),
        el('small', {}, e.kind === 'password' ? e.username || shortUrl(e.urls[0] ?? '') || 'No username' : e.variable))),
    quickCopy(e, e.id === state.selected)));
  if (!items.length) {
    items.push(el('li', { class: 'none' },
      el('p', {}, searching ? 'Nothing matches your search.' : `No ${area.title.toLowerCase()} yet.`),
      searching ? button('Clear search', 'close', { id: 'clear-search', onclick: clearSearch }) : null));
  }
  $('list').replaceChildren(...items);

  const otherKey = state.area === 'password' ? 'secret' : 'password';
  const found = searching ? visibleEntries(otherKey).length : 0;
  $('elsewhere').hidden = !found;
  $('elsewhere').textContent = `${found} ${found === 1 ? 'match' : 'matches'} in ${AREAS[otherKey].title} →`;
}

function clearSearch() {
  $('search').value = '';
  renderList();
  $('search').focus();
}

// ---------- detail ----------

function renderEmpty() {
  const area = AREAS[state.area];
  const count = state.entries.filter((e) => e.kind === state.area).length;
  // A vault with nothing in it may belong to someone who has a backup from before.
  const fresh = !state.entries.length;
  $('detail').replaceChildren(el('div', { class: 'empty' },
    el('span', { class: 'cover-icon' }, icon(state.area === 'password' ? 'lock' : 'braces')),
    el('h2', {}, fresh ? 'Your vault is empty' : count ? `Choose a ${area.one}` : `Add your first ${area.one}`),
    el('p', {}, area.emptyText),
    fresh ? el('p', {}, 'Everything stays on this PC, encrypted for your Windows account.') : null,
    el('div', { class: 'choices' },
      button(`New ${area.one}`, 'plus', { class: 'primary', id: 'empty-new', onclick: () => edit(null) }),
      fresh ? button('Restore from backup', 'upload', { id: 'empty-restore', onclick: restore }) : null)));
}

function row(label, valueNode, ...actions) {
  return el('div', { class: 'row' },
    el('div', { class: 'row-main' }, el('span', { class: 'label' }, label), valueNode),
    ...actions);
}

async function copy(id, field, what, index = 0, part) {
  const name = state.entries.find((e) => e.id === id)?.name ?? '';
  const copied = await call('copy_field', { id, field, index, part });
  if (copied.seconds) {
    startCountdown(copied, what, name);
    toast(`${what} copied. The clipboard is cleared in ${copied.seconds} seconds.`, 3200, true);
  } else {
    // This value replaced any secret on the clipboard.
    stopCountdown();
    toast(`${what} copied.`);
  }
}

/** Ctrl+C and Ctrl+B: the list row the keyboard is on, otherwise the entry on screen. */
async function copyByKey(field, focused) {
  const row = focused.closest('#list li')?.querySelector('button[data-id]')?.dataset.id;
  if (row && row !== state.selected) await select(row);
  const entry = state.entries.find((e) => e.id === state.selected);
  if (!entry) return toast('Choose an entry first.');
  const target = copyTargets(entry).find((t) => t.field === field);
  if (target) return copy(entry.id, field, target.what);
  const area = AREAS[entry.kind];
  toast(`This entry has no ${(field === 'secret' ? area.secretLabel : area.usernameWord).toLowerCase()}.`);
}

function renderDetail() {
  const entry = state.entries.find((e) => e.id === state.selected);
  if (!entry) return renderEmpty();
  const area = AREAS[entry.kind];

  const masked = '••••••••••••';
  const secret = el('div', { class: 'value mono masked', id: 'secret-value' }, entry.hasSecret ? masked : '—');
  let shown = false;
  const reveal = showToggle(area.secretLabel.toLowerCase(), () => !shown, async (hidden) => {
    secret.textContent = hidden ? masked : await call('get_secret', { id: entry.id });
    shown = !hidden;
    secret.classList.toggle('masked', hidden);
  }).toggle;
  reveal.id = 'reveal';
  const copySecret = button('Copy', 'copy', { class: 'primary', 'aria-label': `Copy ${area.secretLabel.toLowerCase()}`, onclick: () => copy(entry.id, 'secret', area.secretLabel) });
  copySecret.id = 'copy-secret';
  addShortcut(copySecret, `Copy ${area.secretLabel.toLowerCase()}`, 'Ctrl+C');
  const copyUsername = button('Copy', 'copy', { id: 'copy-username', 'aria-label': `Copy ${area.usernameWord.toLowerCase()}`, onclick: () => copy(entry.id, 'username', area.usernameWord) });
  addShortcut(copyUsername, `Copy ${area.usernameWord.toLowerCase()}`, 'Ctrl+B');

  const text = (value, mono) => el('div', { class: mono ? 'value mono' : 'value' }, value);
  const copyButton = (field, what) => iconButton('copy', `Copy ${what.toLowerCase()}`, () => copy(entry.id, field, what));

  const rows = [
    entry.username && row(area.usernameLabel.replace(' (optional)', ''), text(entry.username), copyUsername),
    row(area.secretLabel, secret, ...(entry.hasSecret ? [reveal, copySecret] : [])),
    entry.urls.length > 0 && el('div', { class: 'row urls' },
      el('div', { class: 'row-main' },
        el('span', { class: 'label' }, entry.urls.length > 1 ? area.urlsLabel : area.urlLabel),
        el('ul', {}, ...entry.urls.map((address, index) => el('li', {},
          el('span', { class: 'value', title: address }, shortUrl(address)),
          iconButton('open', `Open ${shortUrl(address)} in your browser`, () => call('open_url', { id: entry.id, index })),
          iconButton('copy', `Copy ${shortUrl(address)}`, () => copy(entry.id, 'url', 'Address', index))))))),
    entry.kind === 'secret' && row('Name in .env file', text(entry.variable, true), copyButton('variable', 'Variable name')),
    entry.notes && row('Notes', text(entry.notes)),
  ].filter(Boolean);

  $('detail').replaceChildren(
    el('div', { class: 'detail-header' },
      el('span', { class: 'avatar', 'aria-hidden': 'true' }, [...entry.name][0] ?? '?'),
      el('h2', {}, entry.name),
      button('Edit', 'edit', { id: 'edit', onclick: () => edit(entry.id) }),
      button('Delete', 'trash', { id: 'delete', class: 'quiet-danger', onclick: () => remove(entry) })),
    el('div', { class: 'card' }, ...rows),
    el('p', { class: 'updated' }, entry.updated
      ? el('time', { datetime: new Date(entry.updated).toISOString(), title: new Date(entry.updated).toLocaleString() }, `Changed ${daysAgo(entry.updated)}`)
      : ''));
}

async function select(id) {
  if (!(await leaveEditor())) return;
  state.selected = id;
  renderList();
  document.querySelector('#list button[aria-current="true"]')?.focus({ preventScroll: true });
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

/** The address rows of the editor: any number, each removable. Pasting several lines fills several rows. */
function websiteFields(area, urls) {
  const rows = el('div', { class: 'url-rows' });
  const inputs = () => [...rows.querySelectorAll('input')];
  const renumber = () => {
    const all = inputs();
    all.forEach((node, i) => {
      node.id = i ? `f-url-${i + 1}` : 'f-url';
      node.setAttribute('aria-label', all.length > 1 ? `${area.urlLabel} ${i + 1}` : area.urlLabel);
      node.nextElementSibling.setAttribute('aria-label', `Remove ${area.urlLabel.toLowerCase()} ${i + 1}`);
      node.nextElementSibling.hidden = all.length === 1;
    });
    label.textContent = all.length > 1 ? area.urlsLabel : area.urlLabel;
  };
  const addRow = (value, after) => {
    const node = el('input', { type: 'text', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', placeholder: area.urlPlaceholder });
    node.value = value;
    node.addEventListener('paste', (event) => {
      const lines = event.clipboardData.getData('text').split(/\s+/).filter(Boolean);
      if (lines.length < 2) return;
      event.preventDefault();
      let last = node;
      if (!node.value.trim()) node.value = lines.shift();
      for (const line of lines) last = addRow(line, last);
      last.focus();
    });
    const line = el('div', { class: 'with-buttons' }, node, iconButton('close', 'Remove', () => {
      const position = inputs().indexOf(node);
      line.remove();
      renumber();
      const left = inputs();
      left[Math.min(position, left.length - 1)].focus();
    }));
    if (after) after.parentElement.after(line);
    else rows.append(line);
    renumber();
    return node;
  };
  const label = el('span', {});
  const add = button(`Add another ${area.urlLabel === 'Website' ? 'website' : 'URL'}`, 'plus', {
    id: 'add-url',
    class: 'link',
    onclick: () => {
      const empty = inputs().find((node) => !node.value.trim());
      (empty ?? addRow('')).focus();
    },
  });
  for (const url of urls.length ? urls : ['']) addRow(url);
  return {
    node: el('div', { class: 'field', role: 'group', 'aria-label': area.urlsLabel }, label, rows, add),
    values: () => inputs().map((node) => node.value.trim()).filter(Boolean),
  };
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
  const websites = websiteFields(area, existing?.urls ?? []);
  // Passwords are one line; keys and certificates can have several.
  const multiline = kind === 'secret' || /[\r\n]/.test(secretValue);
  const secret = el(multiline ? 'textarea' : 'input', {
    id: 'f-secret', class: 'secret-input masked', autocomplete: 'off', spellcheck: 'false', ...(multiline ? { rows: '2' } : { type: 'text' }),
  });
  secret.value = secretValue;
  const notes = el('textarea', { id: 'f-notes' });
  notes.value = existing?.notes ?? '';
  const kindSelect = el('select', { id: 'f-kind' },
    el('option', { value: 'password' }, 'Passwords'),
    el('option', { value: 'secret' }, 'Secrets'));
  kindSelect.value = kind;

  const hint = el('p', { class: 'hint', id: 'f-secret-hint' });
  let typed = false;
  const checkLength = () => {
    const length = [...secret.value].length;
    hint.textContent = kindSelect.value === 'password' && typed && length > 0 && length < SHORT_PASSWORD
      ? `Short password. ${SHORT_PASSWORD} characters or more is harder to guess.` : '';
  };
  secret.addEventListener('input', () => { typed = true; checkLength(); });
  kindSelect.addEventListener('change', checkLength);
  secret.setAttribute('aria-describedby', 'f-secret-hint');

  const show = showToggle(area.secretLabel.toLowerCase(),
    () => secret.classList.contains('masked'),
    (hidden) => { secret.classList.toggle('masked', hidden); });

  const length = el('input', { type: 'range', min: '8', max: '64', value: '20', 'aria-label': 'Length' });
  const lengthText = el('span', {}, '20 characters');
  const symbols = el('input', { type: 'checkbox', checked: true });
  const regenerate = () => {
    lengthText.textContent = `${length.value} characters`;
    secret.value = generate(Number(length.value), symbols.checked);
    typed = false;
    checkLength();
    secret.classList.remove('masked');
    show.update();
  };
  length.addEventListener('input', regenerate);
  symbols.addEventListener('change', regenerate);
  const generator = el('div', { class: 'generator', id: 'generator', hidden: true },
    el('div', { class: 'options' }, length, lengthText,
      el('label', { class: 'check' }, symbols, 'Symbols'),
      button('Generate another', null, { id: 'regenerate', onclick: regenerate })));
  const showGenerator = (open) => {
    generator.hidden = !open;
    generatorButton.setAttribute('aria-expanded', String(open));
  };
  const generatorButton = button(kind === 'password' ? 'Generate a password' : 'Generate a random value', 'dice', {
    id: 'generate',
    class: 'link',
    'aria-controls': 'generator',
    'aria-expanded': 'false',
    onclick: async () => {
      if (!generator.hidden) return showGenerator(false);
      if (secret.value && !(await confirmDialog({ title: 'Replace the current value?', text: 'A new random value will be filled in. Nothing is saved until you press Save.', action: 'Replace' }))) return;
      showGenerator(true);
      regenerate();
    },
  });

  const nameError = el('p', { class: 'error', id: 'f-name-error', role: 'alert' });
  name.setAttribute('aria-describedby', 'f-name-error');
  name.addEventListener('input', () => {
    nameError.textContent = '';
    name.removeAttribute('aria-invalid');
  });
  const field = (label, control, ...below) => el('div', { class: 'field' }, el('label', { for: control.id }, label), control, ...below);
  const snapshot = () => JSON.stringify([kindSelect.value, name.value, username.value, secret.value, websites.values(), notes.value]);
  const initial = snapshot();

  const form = el('form', {
    class: 'editor',
    onsubmit: async (event) => {
      event.preventDefault();
      if (!name.value.trim()) {
        nameError.textContent = 'Please give the entry a name.';
        name.setAttribute('aria-invalid', 'true');
        name.focus();
        return;
      }
      const savedId = await call('save_entry', {
        entry: {
          id: existing?.id ?? '',
          kind: kindSelect.value,
          name: name.value,
          username: username.value,
          urls: websites.values(),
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
    field('Name', name, nameError),
    field(area.usernameLabel, username),
    el('div', { class: 'field' },
      el('label', { for: 'f-secret' }, area.secretLabel),
      el('div', { class: 'with-buttons' }, secret, show.toggle),
      hint,
      generatorButton),
    generator,
    websites.node,
    field('Notes', notes),
    existing ? field('Area', kindSelect) : null,
    el('div', { class: 'actions sticky' },
      addShortcut(button('Cancel', null, { id: 'cancel', onclick: cancelEdit }), 'Cancel', 'Esc'),
      addShortcut(el('button', { type: 'submit', class: 'primary', id: 'save' }, 'Save'), 'Save', 'Ctrl+S')));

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
  renderBackupStatus();
  renderList();
  // A restore can finish while an entry is being edited: leave the form alone.
  if (!state.editing) renderDetail();
}

// What follows a backup or restore happens inside `submit`: it must, even if the dialog is gone by then.
async function backUp() {
  if (!state.entries.length) return toast('There is nothing to back up yet.');
  await passwordDialog({
    title: 'Back up your vault',
    text: 'The backup holds all passwords and secrets, encrypted with a password you choose now. You need it to restore, also on another PC. It cannot be recovered if you forget it.',
    action: 'Choose where to save',
    repeat: true,
    submit: async (password) => {
      const saved = await invoke('export_backup', { password });
      if (saved) {
        localStorage.setItem('lastBackup', String(Date.now()));
        renderBackupStatus();
        toast('Backup saved.');
      }
      return saved;
    },
  });
}

async function restore() {
  const opener = document.activeElement;
  const editing = Boolean(state.editing);
  if (!(await leaveEditor())) return;
  if (editing) renderDetail();
  const fileName = await call('pick_backup');
  if (!fileName) {
    if (opener?.isConnected) opener.focus();
    return;
  }
  await passwordDialog({
    title: 'Restore from backup',
    text: `Enter the password for “${fileName}”. Entries are added to your vault; newer versions replace older ones and nothing is deleted.`,
    action: 'Restore',
    submit: async (password) => {
      const result = await invoke('restore_backup', { password });
      if (!$('app').hidden) await refresh();
      toast(`Restored: ${result.added} added, ${result.updated} updated, ${result.unchanged} already up to date.`, 6000);
      return result;
    },
  });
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
      el('div', { class: 'columns' }, el('div', {},
      el('div', { class: 'setting' },
        el('label', { class: 'check' }, hello, 'Lock with Windows Hello'),
        el('p', {}, state.status.helloAvailable
          ? `Asks for your face, fingerprint or Windows PIN when the app starts, and after ${IDLE_LOCK_MINUTES} minutes without use.`
          : 'Windows Hello is not set up on this PC. You can turn it on in Windows Settings under Accounts → Sign-in options.')),
      el('div', { class: 'setting' }, el('label', { class: 'field' }, el('span', {}, 'Appearance'), theme)),
      el('div', { class: 'setting' },
        el('strong', {}, 'Where your data is'),
        el('p', { class: 'path' }, state.status.dataDir),
        el('p', {}, 'Encrypted by Windows for your account. Nothing is sent over the internet.'))),
      el('section', { class: 'setting', 'aria-labelledby': 'shortcuts-title' },
        el('strong', { id: 'shortcuts-title' }, 'Keyboard shortcuts'),
        el('dl', { class: 'shortcuts' }, ...SHORTCUTS.flatMap(([keys, what]) => [el('dt', {}, el('kbd', {}, keys)), el('dd', {}, what)])))),
      el('div', { class: 'actions' }, button('Done', null, { class: 'primary', onclick: () => close() })));
  }, 'wide');
}

// ---------- start, lock ----------

function showLockScreen() {
  state.entries = [];
  state.selected = null;
  state.editing = null;
  if ($('dialog').open) $('dialog').close();
  // A copied secret is still on the clipboard: keep saying so, without naming the entry.
  if (countdown) nameCountdown(`${countdown.what} copied`);
  $('lock-screen').append($('clipboard'));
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
  document.querySelector('.list-pane').append($('clipboard'));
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
  } else if (event.ctrlKey && !event.altKey && !event.shiftKey && (key === 'c' || key === 'b')) {
    // Text fields keep the usual copy, and so does selected text, except the shown password:
    // that one must get the protected copy, which is kept out of history and cleared.
    if (event.target.closest('input, textarea, select')) return;
    if (key === 'c' && selectedSecret()) {
      // The `copy` listener below takes it from here.
      if (event.repeat) event.preventDefault();
      return;
    }
    if (state.editing || String(getSelection())) return;
    event.preventDefault();
    if (!event.repeat) copyByKey(key === 'c' ? 'secret' : 'username', event.target);
  }
});

/** The part of the shown secret that is selected. */
function selectedSecret() {
  const value = $('secret-value');
  const selection = getSelection();
  if (!value || value.classList.contains('masked') || selection.isCollapsed) return '';
  const range = selection.getRangeAt(0).cloneRange();
  const whole = document.createRange();
  whole.selectNodeContents(value);
  if (range.compareBoundaryPoints(Range.START_TO_START, whole) < 0) range.setStart(whole.startContainer, whole.startOffset);
  if (range.compareBoundaryPoints(Range.END_TO_END, whole) > 0) range.setEnd(whole.endContainer, whole.endOffset);
  return range.toString();
}

// However it is asked for (Ctrl+C, Ctrl+Insert), a selected part of a secret gets the protected
// copy: kept out of clipboard history and cleared again.
addEventListener('copy', (event) => {
  const part = !document.activeElement.closest('input, textarea') && selectedSecret();
  if (!part) return;
  event.preventDefault();
  const entry = state.entries.find((e) => e.id === state.selected);
  copy(entry.id, 'secret', copyTargets(entry).find((t) => t.field === 'secret').what, 0, part);
});

addEventListener('contextmenu', (event) => {
  if (!event.target.closest('input, textarea')) event.preventDefault();
});

/** Arrow keys move through the list; Down in the search box enters it. */
function listKeys(event) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  const buttons = [...document.querySelectorAll('#list button[data-id]')];
  const at = buttons.indexOf(document.activeElement.closest('li')?.querySelector('button[data-id]'));
  if (at < 0 && step < 0) return;
  event.preventDefault();
  if (at === 0 && step < 0) $('search').focus();
  else buttons[at + step]?.focus();
}

async function start() {
  applyTheme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  document.querySelectorAll('[data-icon]').forEach(fillIcon);

  $('area-password').addEventListener('click', () => switchArea('password'));
  $('area-secret').addEventListener('click', () => switchArea('secret'));
  $('new-entry').addEventListener('click', () => edit(null));
  $('search').addEventListener('input', renderList);
  $('search').addEventListener('keydown', listKeys);
  $('list').addEventListener('keydown', listKeys);
  $('elsewhere').addEventListener('click', () => switchArea(state.area === 'password' ? 'secret' : 'password'));
  $('backup').addEventListener('click', backUp);
  $('restore').addEventListener('click', restore);
  $('export-env').addEventListener('click', exportEnv);
  $('settings').addEventListener('click', openSettings);
  $('lock-now').addEventListener('click', lockNow);
  $('unlock').addEventListener('click', unlock);
  listen('clipboard-ended', ({ payload }) => {
    if (payload.copy !== countdown?.copy) return;
    stopCountdown();
    if (payload.end === 'cleared') toast('Clipboard cleared.');
  });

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
