// ledger: UI, on-device storage, and file sync.
import {
  DEFAULT_SETTINGS, dateKey, addDays, prettyDate, shortDate, emptyData, parseData,
  serialize, fullText, columnFields, getCell, setCell, nextInCycle, addColumn, deleteColumn, editColumn, editDays, versionsOf, columnStatus,
  orderColumns, merge3, firstChar, statusKind, hasNote, splitCell, joinCell,
  TYPES, NEW, DEAD, REVIVED, COMMON_STATUSES, typeOf, statusesFor, cycleFor, statusLabel, sameSymbol,
  deadBefore, deadRuleBroken,
} from './core.js';
import { TEXT } from './text.js';

// ---------------------------------------------------------------------------
// Wording: every longer piece of text is in text.js, with {placeholders}
// ---------------------------------------------------------------------------

const t = (key, vars = {}) => TEXT[key].replace(/\{(\w+)\}/g, (all, k) => (k in vars ? vars[k] : all));

/** The same, but the placeholders are elements: returns a list for h(). */
function tNodes(key, nodes) {
  return TEXT[key].split(/(\{\w+\})/).map((part) => {
    const k = (part.match(/^\{(\w+)\}$/) || [])[1];
    return k in nodes ? nodes[k] : part;
  });
}

// ---------------------------------------------------------------------------
// Storage (IndexedDB key/value; it can also hold the file handle)
// ---------------------------------------------------------------------------

const db = (() => {
  let opening;
  const open = () =>
    opening ||
    (opening = new Promise((resolve, reject) => {
      const r = indexedDB.open('habit-ledger', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    }));
  const run = async (mode, fn) => {
    const d = await open();
    return new Promise((resolve, reject) => {
      const req = fn(d.transaction('kv', mode).objectStore('kv'));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  };
  return {
    get: (k) => run('readonly', (s) => s.get(k)),
    set: (k, v) => run('readwrite', (s) => s.put(v, k)),
    del: (k) => run('readwrite', (s) => s.delete(k)),
  };
})();

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let settings = loadSettings();
let data = emptyData(); // this device's copy
let baseText = null; // the file contents as of the last successful sync
let handle = null; // FileSystemFileHandle of the connected data file (.json)
let lastModified = 0;
const sync$ = { state: 'local', message: '', time: 0 };
const ui = {
  days: settings.daysShown,
  today: dateKey(),
  touch: matchMedia('(hover: none)').matches,
  theoriesOpen: false, // the theory drawer under the bar
  panelH: 0,
  barBaseH: 0, // the bar's height with the drawer closed
};
const canUseFiles = 'showOpenFilePicker' in window;

// Fonts that ship with Windows and/or iOS, so nothing has to download (works offline).
const FONTS = [
  ['mono', 'mono (cascadia / menlo)', 'ui-monospace, "Cascadia Mono", Consolas, Menlo, monospace'],
  ['courier', 'courier', '"Courier New", Courier, monospace'],
  ['lucida', 'lucida console', '"Lucida Console", Monaco, monospace'],
  ['system', 'system sans (segoe / sf)', 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'],
  ['verdana', 'verdana', 'Verdana, Geneva, sans-serif'],
  ['bahnschrift', 'bahnschrift (narrow)', 'Bahnschrift, "DIN Alternate", "Arial Narrow", sans-serif'],
  ['georgia', 'georgia', 'Georgia, serif'],
  ['times', 'times', '"Times New Roman", Times, serif'],
  ['palatino', 'palatino', '"Palatino Linotype", Palatino, "Book Antiqua", serif'],
  ['hand', 'handwritten', '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive'],
  ['file', 'font file', '"ledger file font", ui-monospace, monospace'],
  ['custom', 'custom...', null],
];

// A font file you loaded yourself (e.g. SimSun.ttf). It stays on this device only, in IndexedDB.
let fileFont = null; // { name, size, face, families }
async function useFontFile(rec) {
  if (fileFont) document.fonts.delete(fileFont.face);
  fileFont = null;
  if (!rec) return;
  const face = new FontFace('ledger file font', rec.bytes);
  await face.load(); // throws if it isn't a font this browser can read
  document.fonts.add(face);
  fileFont = { name: rec.name, size: rec.bytes.byteLength, face, families: fontFamilyNames(rec.bytes) };
  applyFont();
}

/**
 * The family names written inside a font file (e.g. "SimSun" and "宋体").
 * If the same font is installed on this device, it's used before the loaded file: browsers drop a
 * web font's built-in pixel (bitmap) versions, so only the installed copy keeps them.
 */
function fontFamilyNames(buf) {
  const names = new Set();
  try {
    const v = new DataView(buf);
    const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    const font = tag(0) === 'ttcf' ? v.getUint32(12) : 0;
    for (let i = 0, n = v.getUint16(font + 4); i < n; i++) {
      const rec = font + 12 + 16 * i;
      if (tag(rec) !== 'name') continue;
      const t = v.getUint32(rec + 8);
      const strings = t + v.getUint16(t + 4);
      for (let j = 0, count = v.getUint16(t + 2); j < count; j++) {
        const e = t + 6 + 12 * j;
        const nameId = v.getUint16(e + 6);
        if (v.getUint16(e) !== 3 || (nameId !== 1 && nameId !== 16)) continue; // Windows-platform family names
        const len = v.getUint16(e + 8);
        const at = strings + v.getUint16(e + 10);
        let s = '';
        for (let k = 0; k < len; k += 2) s += String.fromCharCode(v.getUint16(at + k));
        if (s.trim()) names.add(s.trim());
      }
    }
  } catch {
    // Not a font we can read the names of (e.g. WOFF2); just use the file.
  }
  return [...names];
}
const fontLabel = (id, label) =>
  id === 'file' ? (fileFont ? `font file: ${fileFont.name}` : t('noFontFile')) : label;

function fontStack(id, custom) {
  if (id === 'custom') return custom ? `"${custom.replace(/"/g, '')}", ui-monospace, monospace` : FONTS[0][2];
  if (id === 'file' && fileFont) {
    // The installed copy first (keeps pixel versions), then the loaded file.
    return [...fileFont.families.map((f) => `"${f.replace(/"/g, '')}"`), '"ledger file font"', 'ui-monospace', 'monospace'].join(', ');
  }
  return (FONTS.find((f) => f[0] === id) || FONTS[0])[2];
}

/**
 * Body font: everything except the grid's labels.
 * Heading font: column names and row (date) names; "same" follows the body font.
 */
function applyFont(s = settings) {
  const root = document.documentElement.style;
  const body = fontStack(s.font, s.customFont);
  const bodySize = Number(s.fontSize) || 14;
  root.setProperty('--font', body);
  root.setProperty('--font-size', `${bodySize}px`);
  const heading = s.headingFont === 'same' ? body : fontStack(s.headingFont, s.headingCustomFont);
  root.setProperty('--heading-font', heading);
  const headingSize = Number(s.headingFontSize) || bodySize;
  root.setProperty('--heading-size', `${headingSize}px`);
}

function loadSettings() {
  const defaults = Object.assign({}, DEFAULT_SETTINGS, {
    font: 'mono', customFont: '', fontSize: 14,
    headingFont: 'same', headingCustomFont: '', headingFontSize: 14,
  });
  try {
    return Object.assign(defaults, JSON.parse(localStorage.getItem('habit-ledger-settings') || '{}'));
  } catch {
    return defaults;
  }
}
function saveSettings() {
  localStorage.setItem('habit-ledger-settings', JSON.stringify(settings));
}

async function persistLocal() {
  await db.set('local', serialize(data));
  shareWithAndroid();
}

// ---------------------------------------------------------------------------
// The Android app: this page runs inside it, and its home screen widget shows the same ledger.
// The app keeps its own copy (android/.../Store.java). Widget taps and background syncs change
// that copy while this page isn't running, so they're taken in before anything is saved to it.
// ---------------------------------------------------------------------------

const native = window.LedgerAndroid || null;
let nativeRev = -1; // the app's revision as of the last time we took in its changes
let nativeReady = false; // our own saved data has been loaded
// When baseText was read from (or written to) GitHub, to compare with the app's own syncs
let baseAt = Number(localStorage.getItem('habit-ledger-base-at')) || 0;
function setBaseAt(time) {
  baseAt = time;
  localStorage.setItem('habit-ledger-base-at', String(time));
}

/** Take in what the widget did. True if that changed anything here. */
function takeFromAndroid() {
  if (!native || !nativeReady) return false;
  const s = JSON.parse(native.pull());
  if (s.rev === nativeRev) return false;
  nativeRev = s.rev;
  const before = serialize(data);
  if (github && s.synced && s.syncedAt > baseAt) {
    // As if we had just read the file from GitHub ourselves
    data = merge3(baseText ? parseData(baseText) : null, data, parseData(s.synced));
    baseText = s.synced;
    setBaseAt(s.syncedAt);
    db.set('base', baseText);
  }
  for (const op of s.ops) {
    if (data.columns.some((c) => c.id === op.id)) setCell(data, op.date, op.id, op.value, settings);
  }
  return serialize(data) !== before;
}

/** Hand the app the current ledger and what the widget needs to draw and sync it. */
function shareWithAndroid() {
  if (!native || !nativeReady) return;
  const symbols = [...Object.values(TYPES).flat(), ...COMMON_STATUSES].map((x) => x.symbol);
  const headingFont = settings.headingFont === 'same' ? settings.font : settings.headingFont;
  const meta = {
    github,
    cycles: Object.fromEntries(Object.keys(TYPES).map((type) => [type, cycleFor({ type })])),
    kinds: Object.fromEntries(symbols.map((x) => [x.replace(/\uFE0F/g, ''), statusKind(x, settings)])),
    font: ['georgia', 'times', 'palatino'].includes(headingFont) ? 'serif' : ['system', 'verdana', 'bahnschrift'].includes(headingFont) ? 'sans' : 'mono',
    fontSize: Number(settings.headingFontSize) || 14,
    text: Object.fromEntries(['afterDead', 'noPhilosophies', 'reminderChannel', 'reminderTitle', 'reminderBody'].map((k) => [k, t(k)])),
  };
  if (native.save(serialize(data), github && baseText ? baseText : '', baseAt, nativeRev, JSON.stringify(meta))) return;
  // The widget changed something meanwhile: take that in first. persistLocal() shares again.
  if (takeFromAndroid()) changed();
  else persistLocal();
}

// Called by the app
if (native) {
  window.ledgerApp = {
    pull() { if (takeFromAndroid()) changed(); },
    leaving() { if (github && serialize(data) !== baseText) { clearTimeout(syncTimer); sync(); } },
    /** The back gesture: close whatever is open. False if nothing was. */
    back() {
      if (document.querySelector('.overlay')) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      else if (floating) closeFloating();
      else if (ui.theoriesOpen) setDrawer(false);
      else return false;
      return true;
    },
    reminderAllowed(ok) { if (!ok) toast(t('reminderBlocked')); },
  };
}

/** Look for a newer Android app (its own version, apart from this page's). */
async function checkAppUpdate() {
  if (!native) return;
  try {
    const latest = await (await fetch('./android-app.json', { cache: 'no-store' })).json();
    if (latest.version > native.version()) { ui.appUpdate = new URL(latest.file, location.href).href; render(); }
  } catch { /* offline: next time */ }
}

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : String(c));
  }
  return el;
}

// --- emoji --------------------------------------------------------------------
// The app's own symbols are drawn as Twemoji images (emoji/*.svg, CC-BY 4.0), so they look the
// same on every device. Any other emoji (in notes, say) stays in the device's own style.

const EMOJI_FILES = {
  '✅': '2705', '☑': '2611', '❌': '274c', '✖': '2716', '❇': '2747', '➖': '2796',
  '❓': '2753', '💡': '1f4a1', '🪦': '1faa6', '🪽': '1fabd',
};
const EMOJI_RE = new RegExp(`(${Object.keys(EMOJI_FILES).join('|')})\\uFE0F?`, 'gu');

/** One symbol as an image (the symbol itself is the alt text, so copying and screen readers still work). */
// The SVGs are loaded once and copied into the page as inline <svg>, not <img>: an inline copy
// draws in the same frame, while a new <img> can flash blank on iOS each time the grid redraws.
const emojiSvgs = new Map(); // file -> parsed <svg>

async function loadEmoji() {
  await Promise.all(Object.values(EMOJI_FILES).map(async (file) => {
    try {
      const text = await (await fetch(`emoji/${file}.svg`)).text();
      const svg = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
      if (svg && svg.nodeName === 'svg') emojiSvgs.set(file, document.importNode(svg, true));
    } catch (e) { /* falls back to <img> */ }
  }));
}

function emojiImg(sym) {
  const file = EMOJI_FILES[String(sym).replace(/️/g, '')];
  if (!file) return String(sym);
  const svg = emojiSvgs.get(file);
  if (!svg) return h('img', { class: 'emoji', src: `emoji/${file}.svg`, alt: sym, draggable: 'false' });
  const copy = svg.cloneNode(true);
  copy.setAttribute('class', 'emoji');
  copy.setAttribute('role', 'img');
  copy.setAttribute('aria-label', sym);
  return copy;
}

/** Text with the app's symbols swapped for images. */
function emojify(text) {
  const s = String(text == null ? '' : text);
  const out = [];
  let last = 0;
  for (const m of s.matchAll(EMOJI_RE)) {
    if (m.index > last) out.push(s.slice(last, m.index));
    out.push(emojiImg(m[0]));
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

// --- one menu/popover at a time ---------------------------------------------

let floating = null;
function closeFloating() {
  if (floating) {
    const f = floating;
    floating = null;
    f.cleanup();
  }
}

function openFloating(el, anchor, { owner } = {}) {
  closeFloating();
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  const hgt = el.offsetHeight;
  let top = r.bottom + 2;
  if (top + hgt > innerHeight - 4 && r.top - hgt - 2 > 4) top = r.top - hgt - 2;
  el.style.left = `${Math.max(4, Math.min(r.left, innerWidth - w - 4))}px`;
  el.style.top = `${Math.max(4, Math.min(top, innerHeight - hgt - 4))}px`;

  const onDown = (e) => { if (!el.contains(e.target) && !(owner && owner.contains(e.target))) closeFloating(); };
  const onKey = (e) => { if (e.key === 'Escape') closeFloating(); };
  const onScroll = (e) => { if (!el.contains(e.target)) closeFloating(); };
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', closeFloating);
  if (owner) owner.classList.add('is-open');
  floating = {
    el,
    owner,
    cleanup() {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', closeFloating);
      if (owner) owner.classList.remove('is-open');
      el.remove();
    },
  };
  const first = el.querySelector('button');
  if (first && !ui.touch) first.focus({ preventScroll: true });
}

/** items: {label, checked, onClick} or 'sep' */
function openMenu(anchor, items) {
  const menu = h('div', { class: 'menu', role: 'menu' });
  for (const it of items) {
    if (it === 'sep') { menu.append(h('hr')); continue; }
    menu.append(h('button', { role: 'menuitem', class: it.checked ? 'is-checked' : '', onClick: () => { closeFloating(); it.onClick(); } }, emojify(it.label)));
  }
  menu.addEventListener('keydown', (e) => {
    const btns = [...menu.querySelectorAll('button')];
    const i = btns.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
  });
  openFloating(menu, anchor);
}

// --- dialogs -------------------------------------------------------------------

// sheet: a long form (settings) that fills the screen on a phone, with its buttons pinned to the bottom.
function openModal({ title, body, actions, onDismiss, sheet = false }) {
  closeFloating();
  const overlay = h('div', { class: 'overlay' });
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey, true); };
  const dismiss = () => { close(); if (onDismiss) onDismiss(); }; // Escape or click outside
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); dismiss(); } };
  const buttons = (actions || []).map((a) => h('button', { onClick: () => { if (a.onClick() !== false) close(); } }, a.label));
  const dialog = h('div', { class: sheet ? 'dialog is-sheet' : 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'dialog-title' }, title),
    h('div', { class: 'dialog-body' }, body),
    buttons.length ? h('div', { class: 'dialog-actions' }, buttons) : null);
  if (sheet) overlay.classList.add('has-sheet');
  overlay.append(dialog);
  overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) dismiss(); });
  document.addEventListener('keydown', onKey, true);
  document.body.append(overlay);
  const focusable = dialog.querySelector('textarea, input');
  if (focusable && !sheet) setTimeout(() => focusable.focus(), 0); // no keyboard popping up on open
  return { close, dialog, buttons };
}

function confirmModal(title, text, cta, onConfirm) {
  openModal({ title, body: h('p', null, text), actions: [{ label: 'cancel', onClick: () => {} }, { label: cta, onClick: onConfirm }] });
}

function textModal({ title, value = '' }, onSubmit) {
  const input = h('input', { type: 'text', value });
  const m = openModal({ title, body: input, actions: [{ label: 'save', onClick: () => onSubmit(input.value) }] });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); m.buttons[0].click(); } });
  setTimeout(() => input.select(), 0);
}

function philosophyModal({ title, text = '', nickname = '', type = 'rule', cta = 'save' }, onSubmit) {
  // Type: three side-by-side choices (rule / practice / theory)
  let chosen = type;
  const typeButtons = Object.keys(TYPES).map((t) => {
    const b = h('button', { type: 'button', class: `type-choice t-${t}`, 'aria-pressed': String(t === chosen) }, t);
    b.addEventListener('click', () => {
      chosen = t;
      for (const x of typeButtons) x.setAttribute('aria-pressed', String(x === b));
    });
    return b;
  });
  const textEl = h('textarea', { rows: '3' });
  textEl.value = text;
  const nickEl = h('input', { type: 'text' });
  nickEl.value = nickname;
  let touched = !!nickname;
  nickEl.addEventListener('input', () => { touched = true; });
  const body = h('div', { class: 'form' },
    h('div', { class: 'type-picker', role: 'group', 'aria-label': 'type' }, typeButtons),
    h('label', null, 'philosophy', textEl),
    h('label', null, 'nickname', nickEl));
  const m = openModal({ title, body, actions: [{ label: cta, onClick: () => onSubmit({ text: textEl.value, nickname: touched ? nickEl.value : '', type: chosen }) }] });
  for (const el of [textEl, nickEl]) {
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); m.buttons[0].click(); } });
  }
  setTimeout(() => (text ? nickEl : textEl).focus(), 0);
}

let toastTimer;
function toast(msg) {
  let t = document.querySelector('.toast');
  if (!t) document.body.append((t = h('div', { class: 'toast', role: 'status' })));
  t.replaceChildren(...emojify(msg));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

// ---------------------------------------------------------------------------
// Data changes
// ---------------------------------------------------------------------------

/** Any edit: save on this device, re-render, sync soon. */
function changed() {
  persistLocal();
  render();
  scheduleSync();
}

/** A new day adds a row. */
function tick() {
  const today = dateKey();
  if (today !== ui.today) {
    ui.today = today;
    render();
  }
}

/** Every edit to a square goes through here, so the dead rule can't be broken. */
function setValue(date, col, value) {
  const before = getCell(data, date, col.id);
  setCell(data, date, col.id, value, settings);
  if (deadRuleBroken(data, col.id)) {
    setCell(data, date, col.id, before, settings);
    toast(value && deadBefore(data, col.id, date)
      ? t('deadHere', { name: col.name })
      : t('afterDead'));
    return;
  }
  changed();
}

function promptNewPhilosophy() {
  philosophyModal({ title: 'new philosophy', cta: 'add' }, ({ text, nickname, type }) => {
    const res = addColumn(data, nickname, settings, ui.today, text, type);
    if (res.error === 'duplicate') { toast(t('duplicateNickname')); return; }
    if (res.error) return;
    changed();
  });
}

function openCellMenu(anchor, date, col) {
  const cur = getCell(data, date, col.id).trim();
  // The type's own symbols, then the three every type shares.
  const { symbol: curSymbol, note } = splitCell(cur);
  // Picking a symbol changes only the symbol: a written note stays.
  const item = (s) => ({ label: `${s.symbol} ${s.label}`, checked: sameSymbol(curSymbol, s.symbol), onClick: () => setValue(date, col, joinCell(s.symbol, note)) });
  const all = statusesFor(col);
  const own = all.length - COMMON_STATUSES.length;
  // While dead, the only thing that can come next is 🪽.
  const items = deadBefore(data, col.id, date)
    ? COMMON_STATUSES.filter((s) => s.symbol === REVIVED).map(item)
    : [...all.slice(0, own).map(item), 'sep', ...all.slice(own).map(item)];
  items.push('sep', {
    label: note ? 'edit note...' : t('writeNote'),
    // Only the note is editable here; the symbol stays as it is.
    onClick: () => textModal({ title: `${col.name} - ${prettyDate(date).toLowerCase()}`, value: note }, (v) => {
      const next = joinCell(curSymbol, v);
      // On an empty square, a note that starts with a symbol would turn into the square's symbol.
      if (!curSymbol && splitCell(next).symbol) { toast(t('noteStartsWithSymbol')); return; }
      setValue(date, col, next);
    }),
  });
  if (cur) items.push({ label: 'clear', onClick: () => setValue(date, col, '') });
  openMenu(anchor, items);
}

function onCellClick(cell, date, col) {
  // While dead, a click toggles 🪽 revived.
  const cycle = deadBefore(data, col.id, date) ? [REVIVED] : cycleFor(col);
  const next = nextInCycle(getCell(data, date, col.id), cycle);
  if (next === null) return openCellMenu(cell, date, col); // only when the click cycle is empty
  setValue(date, col, next);
}

/** The versions of a philosophy, newest first, with when each was saved. */
function openHistory(col) {
  const start = columnStatus(data)[col.id].start;
  const day = (key) => prettyDate(key).toLowerCase() + (key.slice(0, 4) === ui.today.slice(0, 4) ? '' : ` ${key.slice(0, 4)}`);
  const when = (v) => {
    if (!v.at) return start ? `added ${day(start)}` : 'original';
    return `edited ${day(v.at.slice(0, 10))}, ${new Date(v.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase()}`;
  };
  const versions = versionsOf(col).reverse();
  const body = h('ol', { class: 'history' }, versions.map((v, i) => h('li', null,
    h('div', { class: 'history-when' }, [when(v), v.type, i === 0 ? 'current' : ''].filter(Boolean).join(' - ')),
    h('div', { class: 'history-text' }, h('b', null, v.name), v.text !== v.name ? `: ${v.text}` : ''))));
  openModal({ title: `${col.name} - history`, body, actions: [{ label: 'close', onClick: () => {} }] });
}

function openColumnPopover(th, col) {
  if (floating && floating.owner === th) return closeFloating();
  const st = columnStatus(data)[col.id];
  const meta = [typeOf(col)];
  if (st.start) meta.push(`added ${prettyDate(st.start).toLowerCase()}`);
  if (st.dead) meta.push(`died ${prettyDate(st.diedOn).toLowerCase()}`);
  // A sync swaps in a fresh copy of the data, so always act on the current philosophy
  // with this id, not on the object this heading was drawn from.
  const live = () => data.columns.find((c) => c.id === col.id);
  const gone = () => toast(t('removedElsewhere'));
  const action = (label, fn) => h('button', { onClick: () => { closeFloating(); const c = live(); if (c) fn(c); else gone(); } }, label);
  const pop = h('div', { class: 'popover', role: 'dialog', 'aria-label': col.name },
    h('div', { class: 'popover-name' }, col.name),
    h('div', { class: 'popover-text' }, fullText(col)),
    h('div', { class: 'popover-meta' }, meta.join(' - ')),
    h('div', { class: 'popover-actions' },
      action('edit', (cur) =>
        philosophyModal({ title: 'edit philosophy', text: fullText(cur), nickname: cur.name, type: typeOf(cur) }, ({ text, nickname, type }) => {
          const col = live(); // a sync may have run while the dialog was open
          if (!col) { gone(); return; }
          const f = columnFields(data, nickname || col.name, text, col);
          if (f.error === 'duplicate') { toast(t('duplicateNickname')); return; }
          if (f.error) return;
          if (editColumn(col, { name: f.name, text: f.text, type })) changed();
        })),
      action(col.pinned ? 'unpin' : 'pin', (col) => {
        if (col.pinned) delete col.pinned;
        else col.pinned = true;
        changed();
      }),
      !st.dead ? action('kill', () => setValue(ui.today, col, DEAD)) : action('revive', () => setValue(ui.today, col, '🪽')),
      versionsOf(col).length ? action('history', openHistory) : null,
      action('delete', (col) =>
        confirmModal(`Delete "${col.name}"`, t('deleteWarning'), 'delete', () => {
          deleteColumn(data, col.id);
          changed();
        }))));
  openFloating(pop, th, { owner: th });
}

// ---------------------------------------------------------------------------
// Sync: one place the data lives besides this device. Either a GitHub repository
// (works everywhere, including the iPhone) or a local file (Edge/Chrome on a PC).
// Every sync reads it, merges with this device's copy, and writes back if anything changed.
// ---------------------------------------------------------------------------

let syncing = false;
let syncAgain = false;
let syncTimer;
let github = null; // { repo: 'owner/name', path: 'ledger.json', token }
let githubSha = null; // version of the GitHub file as of the last sync
let lastGithubCheck = 0;

const connected = () => !!(github || handle);
const syncName = () => (github ? `${github.repo}/${github.path}` : handle ? handle.name : '');

function setSync(state, message = '') {
  sync$.state = state;
  sync$.message = message;
  if (state === 'synced') sync$.time = Date.now();
  renderSync();
}

function scheduleSync(delay = 700) {
  if (!connected()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => sync(), delay);
}

async function hasPermission(interactive) {
  if (github) return true;
  if (!handle) return false;
  const opts = { mode: 'readwrite' };
  if ((await handle.queryPermission(opts)) === 'granted') return true;
  if (interactive && (await handle.requestPermission(opts)) === 'granted') return true;
  setSync('permission');
  return false;
}

// --- GitHub (contents API) --------------------------------------------------

class GitHubError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function githubFetch(path, options = {}) {
  const res = await fetch(`https://api.github.com/${path}`, Object.assign({ cache: 'no-store' }, options, {
    headers: Object.assign({
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${github.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    }, options.headers || {}),
  }));
  if (res.ok) return res.json();
  let detail = '';
  try { detail = (await res.json()).message || ''; } catch (e) { /* not JSON */ }
  throw new GitHubError(res.status, detail || res.statusText);
}

const contentsPath = (g) => `repos/${g.repo}/contents/${g.path.split('/').map(encodeURIComponent).join('/')}`;

function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function fromBase64(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** The file's text and version, or empty text and no version if it doesn't exist yet. */
async function githubRead() {
  try {
    const f = await githubFetch(contentsPath(github));
    return { text: fromBase64(f.content || ''), sha: f.sha };
  } catch (e) {
    if (e.status === 404) return { text: '', sha: null };
    throw e;
  }
}

/** Write the file; returns the new version. Fails with status 409/422 if it changed meanwhile. */
async function githubWrite(text, sha) {
  const now = new Date();
  const stamp = `${dateKey(now)} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const body = { message: `ledger: ${stamp}`, content: toBase64(text) };
  if (sha) body.sha = sha;
  const res = await githubFetch(contentsPath(github), { method: 'PUT', body: JSON.stringify(body) });
  return res.content.sha;
}

function githubProblem(e) {
  if (e.status === 401) return t('tokenRejected');
  if (e.status === 403) return t('tokenCantWrite');
  if (e.status === 404) return t('repoNotFound');
  return `GitHub: ${e.message}`;
}

// --- the sync itself ----------------------------------------------------------

async function sync() {
  if (!connected()) return;
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  try {
    if (!(await hasPermission(false))) return;
    setSync('syncing');
    // Someone else may write between our read and write (GitHub only); then read and merge again.
    for (let attempt = 0; ; attempt++) {
      let text;
      let sha = null;
      let readAt = Date.now();
      if (github) ({ text, sha } = await githubRead());
      else text = await (await handle.getFile()).text();
      let remote;
      try {
        remote = parseData(text);
      } catch (e) {
        setSync('error', t('invalidJson', { file: syncName() }));
        return;
      }
      const base = baseText ? parseData(baseText) : null;
      // Merge a snapshot: edits made while the write is in flight must not be lost.
      const localText = serialize(data);
      let merged = merge3(base, parseData(localText), remote);
      const out = serialize(merged);
      if (out !== serialize(remote) || (github && !sha)) {
        if (github) {
          try {
            sha = await githubWrite(out, sha);
            readAt = Date.now();
          } catch (e) {
            if ((e.status === 409 || e.status === 422) && attempt < 3) continue;
            throw e;
          }
        } else {
          const w = await handle.createWritable();
          await w.write(out);
          await w.close();
        }
      }
      if (github) { githubSha = sha; lastGithubCheck = Date.now(); }
      else lastModified = (await handle.getFile()).lastModified;
      let changedHere = out !== localText;
      if (serialize(data) !== localText) {
        // Edited during the sync: keep those edits on top of what was just written, and sync again.
        merged = merge3(parseData(localText), data, merged);
        syncAgain = true;
        changedHere = true;
      }
      data = merged;
      baseText = out;
      setBaseAt(readAt);
      await Promise.all([db.set('base', baseText), persistLocal()]);
      setSync('synced');
      if (changedHere) render();
      return;
    }
  } catch (e) {
    if (e instanceof GitHubError) setSync('error', githubProblem(e));
    else if (e && e.name === 'NotFoundError') setSync('error', t('fileMoved', { file: syncName() }));
    else if (e && e.name === 'NotAllowedError') setSync('permission');
    else if (github && e instanceof TypeError) setSync('offline', t('offlineMessage'));
    else setSync('error', (e && e.message) || String(e));
  } finally {
    syncing = false;
    if (syncAgain) { syncAgain = false; sync(); }
  }
}

/** Light check for changes made elsewhere, then a full sync if needed. */
async function poll() {
  if (!connected() || syncing || document.visibilityState !== 'visible' || sync$.state === 'permission') return;
  if (github) {
    // GitHub allows plenty of requests, but there's no need to ask more than every half minute.
    if (Date.now() - lastGithubCheck > 30000) { lastGithubCheck = Date.now(); sync(); }
    return;
  }
  try {
    if ((await handle.queryPermission({ mode: 'readwrite' })) !== 'granted') return setSync('permission');
    const f = await handle.getFile();
    if (f.lastModified !== lastModified) sync();
  } catch (e) {
    sync();
  }
}

/** Check the repository and token, then sync with that repository from now on. */
async function connectGitHub({ repo, path, token }) {
  repo = repo.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  path = (path.trim() || 'ledger.json').replace(/^\/+/, '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(t('badRepoName'));
  if (!token.trim()) throw new Error(t('needToken'));
  const g = { repo, path, token: token.trim() };
  const saved = github;
  github = g;
  try {
    const info = await githubFetch(`repos/${repo}`);
    if (info.permissions && !info.permissions.push) throw new GitHubError(403, '');
    if (!info.private) toast(t('publicRepo'));
  } catch (e) {
    github = saved;
    throw e instanceof GitHubError ? new Error(githubProblem(e)) : e;
  }
  // GitHub replaces a local file, and the next sync merges this device's data into the repository.
  handle = null;
  baseText = null;
  githubSha = null;
  setBaseAt(0);
  await Promise.all([db.set('github', g), db.del('handle'), db.del('base')]);
  await persistLocal();
  render();
  await sync();
}

async function useHandle(fh, { fresh } = {}) {
  if (handle && fresh && !(await handle.isSameEntry(fh))) {
    // Switching to a different log: start from that file instead of mixing the two.
    data = emptyData();
  }
  if (github) { github = null; await db.del('github'); }
  handle = fh;
  if (fresh) {
    baseText = null;
    await db.del('base');
  }
  await db.set('handle', fh);
  render();
  if (await hasPermission(true)) await sync();
}

// Data files are plain JSON.
const FILE_TYPES = [{ description: "ledger data", accept: { "application/json": [".json"] } }];

async function openExistingFile() {
  try {
    const [fh] = await window.showOpenFilePicker({ types: FILE_TYPES, multiple: false });
    await useHandle(fh, { fresh: true });
    toast(t('connectedTo', { file: fh.name }));
  } catch (e) {
    if (e.name !== 'AbortError') toast(e.message);
  }
}

async function createNewFile() {
  try {
    const fh = await window.showSaveFilePicker({ suggestedName: "ledger.json", types: FILE_TYPES });
    await useHandle(fh, { fresh: true });
    toast(t('savingTo', { file: fh.name }));
  } catch (e) {
    if (e.name !== 'AbortError') toast(e.message);
  }
}

async function disconnect() {
  handle = null;
  github = null;
  githubSha = null;
  baseText = null;
  setBaseAt(0);
  await Promise.all([db.del('handle'), db.del('github'), db.del('base')]);
  await persistLocal();
  setSync('local');
  render();
}

function exportCopy() {
  if (native) { native.saveFile(`ledger ${ui.today}.json`, serialize(data)); return; }
  const blob = new Blob([serialize(data)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `ledger ${ui.today}.json` });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function openSettings() {
  const field = (label, el) => h('label', null, label, el);

  // Fonts: changes apply live so you can flip through them; cancel puts the old ones back.
  const fontControls = (title, ids, cur, curCustom, curSize) => {
    const sel = h('select', null, ids.map(([id, label]) => h('option', { value: id }, fontLabel(id, label))));
    sel.value = cur;
    const custom = h('input', { type: 'text', value: curCustom });
    const size = h('input', { type: 'number', min: '10', max: '24', step: '1', value: curSize });
    const customRow = h('label', null, 'font name', custom);
    customRow.hidden = cur !== 'custom';
    const box = h('div', { class: 'font-group' },
      h('div', { class: 'font-title' }, title),
      h('div', { class: 'font-row' }, h('label', null, 'font', sel), h('label', { class: 'font-size' }, 'size', size)),
      customRow);
    return { sel, custom, size, customRow, box };
  };
  const bodyF = fontControls('body font', FONTS, settings.font, settings.customFont, settings.fontSize);
  const headF = fontControls('heading font', [['same', t('sameAsBody')], ...FONTS],
    settings.headingFont, settings.headingCustomFont, settings.headingFontSize);
  const pending = () => ({
    font: bodyF.sel.value, customFont: bodyF.custom.value.trim(), fontSize: bodyF.size.value,
    headingFont: headF.sel.value, headingCustomFont: headF.custom.value.trim(), headingFontSize: headF.size.value,
  });
  const preview = () => {
    for (const f of [bodyF, headF]) f.customRow.hidden = f.sel.value !== 'custom';
    applyFont(pending());
  };
  for (const f of [bodyF, headF]) {
    f.sel.addEventListener('change', preview);
    f.sel.addEventListener('keyup', preview); // arrowing through the list previews too
    f.custom.addEventListener('input', preview);
    f.size.addEventListener('input', preview);
  }
  const clampSize = (v, fallback) => Math.min(24, Math.max(10, Math.round(Number(v)) || fallback));
  // Load your own font file (e.g. SimSun.ttf from OneDrive). It's saved on this device right away.
  const fontInput = h('input', { type: 'file', accept: '.ttf,.otf,.woff,.woff2', hidden: true });
  const fontStatus = h('span');
  const removeFont = h('button', { class: 'link' }, 'remove');
  const refreshFontFile = () => {
    fontStatus.textContent = fileFont ? `${fileFont.name} (${(fileFont.size / 1048576).toFixed(1)} MB)` : 'none loaded';
    removeFont.hidden = !fileFont;
    for (const f of [bodyF, headF]) {
      const opt = [...f.sel.options].find((o) => o.value === 'file');
      opt.textContent = fontLabel('file');
      opt.disabled = !fileFont;
    }
  };
  fontInput.addEventListener('change', async () => {
    const file = fontInput.files[0];
    fontInput.value = '';
    if (!file) return;
    fontStatus.textContent = 'loading...';
    try {
      const rec = { name: file.name, bytes: await file.arrayBuffer() };
      await useFontFile(rec);
      await db.set('font', rec);
      preview(); // the loaded font may change what a "font file" choice looks like
      toast(t('fontLoaded', { file: file.name }));
    } catch (e) {
      console.warn('font file not loaded', e);
      toast(t('fontUnreadable'));
    }
    refreshFontFile();
  });
  removeFont.addEventListener('click', async () => {
    await useFontFile(null);
    await db.del('font');
    for (const f of [bodyF, headF]) if (f.sel.value === 'file') f.sel.value = f === headF ? 'same' : 'mono';
    refreshFontFile();
    preview();
  });
  refreshFontFile();
  const fontRow = h('div', { class: 'form-section' },
    h('div', { class: 'fonts' }, headF.box, bodyF.box),
    h('div', { class: 'font-file' },
      'font file: ', fontStatus, ' ',
      h('button', { class: 'link', onClick: () => fontInput.click() }, t('loadFontFile')), ' ',
      removeFont, fontInput));

  // Sync: a GitHub repository (any device), or a local file (PC browsers that can open files).
  const ghRepo = h('input', { type: 'text', value: github ? github.repo : '', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
  const ghPath = h('input', { type: 'text', value: github ? github.path : 'ledger.json', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
  const ghToken = h('input', { type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const ghConnect = h('button', {
    onClick: async () => {
      ghConnect.disabled = true;
      ghConnect.textContent = 'connecting...';
      try {
        await connectGitHub({ repo: ghRepo.value, path: ghPath.value, token: ghToken.value });
        m.close();
        toast(t('syncingToast', { file: syncName() }));
      } catch (e) {
        toast(e.message);
        ghConnect.disabled = false;
        ghConnect.textContent = 'connect';
      }
    },
  }, 'connect');
  const githubForm = h('div', { class: 'github-form' },
    h('label', null, 'repository (owner/name)', ghRepo),
    h('label', null, 'file', ghPath),
    h('label', null, 'token', ghToken),
    h('div', { class: 'row' }, ghConnect));
  githubForm.hidden = !!github;
  const fileRow = h('div', { class: 'form-section' },
    h('div', { class: 'font-title' }, 'sync'),
    h('p', null, github
      ? tNodes('syncingWithGitHub', { file: h('b', null, syncName()) })
      : handle
        ? tNodes('syncingWithFile', { file: h('b', null, handle.name) })
        : t('notSynced')),
    githubForm,
    h('div', { class: 'row' },
      github ? h('button', { onClick: () => { githubForm.hidden = !githubForm.hidden; } }, 'change token...') : null,
      !github && canUseFiles ? h('button', { onClick: () => { m.close(); openExistingFile(); } }, handle ? 'switch file...' : t('useLocalFile')) : null,
      !github && canUseFiles && !handle ? h('button', { onClick: () => { m.close(); createNewFile(); } }, t('createLocalFile')) : null,
      connected() ? h('button', { onClick: () => { m.close(); disconnect(); } }, 'disconnect') : null,
      h('button', { onClick: exportCopy }, t('downloadCopy'))));

  // Android app: a notification at a set time if today isn't filled in
  let reminderRow = null;
  let remindOn;
  let remindAt;
  if (native) {
    const current = native.reminder();
    remindOn = h('input', { type: 'checkbox', checked: !!current });
    remindAt = h('input', { type: 'time', value: current || '21:00' });
    reminderRow = h('div', { class: 'form-section' },
      h('div', { class: 'font-title' }, 'daily reminder'),
      h('div', { class: 'reminder' }, h('label', { class: 'check' }, remindOn, t('reminderSetting')), remindAt),
      h('small', null, t('reminderHelp')));
  }

  const body = h('div', { class: 'form' },
    fontRow,
    reminderRow,
    fileRow);

  // Which version this device is running (the offline cache's name, e.g. "v9").
  const version = h('div', { class: 'version' }, 'version ...');
  body.append(version);
  if ('caches' in window) {
    caches.keys().then((keys) => {
      const v = keys.map((k) => (k.match(/-v(\d+)$/) || [])[1]).filter(Boolean).pop();
      version.textContent = v ? `version ${v}` : t('versionNone');
    });
  }

  const m = openModal({
    title: 'settings',
    sheet: true,
    body,
    onDismiss: () => applyFont(),
    actions: [
      { label: 'cancel', onClick: () => applyFont() },
      {
        label: 'save',
        onClick: () => {
          settings = Object.assign({}, settings, {
            font: bodyF.sel.value,
            customFont: bodyF.custom.value.trim(),
            fontSize: clampSize(bodyF.size.value, 14),
            headingFont: headF.sel.value,
            headingCustomFont: headF.custom.value.trim(),
            headingFontSize: clampSize(headF.size.value, 14),
          });
          saveSettings();
          applyFont();
          if (native) {
            const time = remindOn.checked ? remindAt.value : '';
            if (time !== native.reminder()) native.setReminder(time);
            shareWithAndroid(); // the widget uses the heading font too
          }
          render();
        },
      },
    ],
  });
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const root = document.getElementById('app');

function renderSync() {
  const el = document.querySelector('.sync');
  if (!el) return;
  const t = sync$.time ? new Date(sync$.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase() : '';
  const labels = {
    local: 'not synced',
    syncing: 'syncing...',
    synced: `synced ${t}`,
    permission: 'reconnect',
    offline: 'offline',
    error: 'sync problem',
  };
  el.textContent = labels[sync$.state] || labels.local;
  el.className = `sync link is-${sync$.state}`;
  el.title = sync$.message || syncName() || 'not synced';
}

/**
 * Layout, top to bottom: "more days", the grid (oldest day at the top, today at the bottom),
 * the philosophy names under it, then the bar pinned to the bottom of the screen.
 * The page is kept scrolled relative to the bottom, so today stays next to the bar.
 */
// ---------------------------------------------------------------------------
// Theory drawer: swipe up on the bar to open, swipe down to close. Always all the way.
// ---------------------------------------------------------------------------

const DRAWER_MS = 300;

function setDrawer(open) {
  if (ui.theoriesOpen === open || WIDE.matches) return; // no drawer on wide screens
  const bar = document.querySelector('.bar');
  const wrap = document.querySelector('.grid-wrap');
  if (!bar) return;
  // A third of the grid's height (measured with the drawer closed).
  if (open) ui.panelH = Math.max(120, Math.round((wrap ? wrap.clientHeight : innerHeight * 0.6) / 3));
  document.documentElement.style.setProperty('--panel-h', `${ui.panelH}px`);
  ui.theoriesOpen = open;
  const app = document.getElementById("app");
  app.classList.add("drawer-moving");
  clearTimeout(setDrawer.t);
  setDrawer.t = setTimeout(() => app.classList.remove("drawer-moving"), DRAWER_MS + 100);
  bar.classList.toggle('is-open', open);
  bar.querySelector('.handle').setAttribute('aria-expanded', String(open));
  bar.querySelector('.theories').setAttribute('aria-hidden', String(!open));
  // The grid shrinks/grows in step with the drawer; keep today pinned to its bottom meanwhile.
  document.documentElement.style.setProperty('--bar-h', `${ui.barBaseH + (open ? ui.panelH : 0)}px`);
  if (wrap) {
    const gap = wrap.scrollHeight - wrap.clientHeight - wrap.scrollTop;
    const end = performance.now() + DRAWER_MS + 80;
    const follow = () => {
      wrap.scrollTop = wrap.scrollHeight - wrap.clientHeight - gap;
      if (performance.now() < end) requestAnimationFrame(follow);
    };
    requestAnimationFrame(follow);
  }
}

// While the drawer is open, a tap anywhere above it (the grid) just closes it.
for (const type of ['click', 'contextmenu']) {
  document.addEventListener(type, (e) => {
    if (!ui.theoriesOpen) return;
    const app = document.getElementById('app');
    if (!app || !app.contains(e.target) || e.target.closest('.bar')) return;
    e.preventDefault();
    e.stopPropagation();
    if (type === 'click') setDrawer(false);
  }, true);
}

/** Swipe gestures on the bar. One flick opens or closes it completely; there's no halfway. */
function drawerGestures(bar, list) {
  let y0 = null;
  let fromList = false;
  let listAtTop = true;
  bar.addEventListener('touchstart', (e) => {
    y0 = e.touches[0].clientY;
    fromList = list.contains(e.target);
    listAtTop = list.scrollTop <= 0;
  }, { passive: true });
  bar.addEventListener('touchmove', (e) => {
    if (y0 === null) return;
    const dy = e.touches[0].clientY - y0;
    // Outside the list, the bar never scrolls the page: swipes only work the drawer.
    if (!fromList && e.cancelable) e.preventDefault();
    if (!ui.theoriesOpen && dy < -24 && !fromList) { y0 = null; setDrawer(true); }
    else if (ui.theoriesOpen && dy > 24 && (!fromList || listAtTop)) {
      // In the list, a downward swipe closes it once the list is scrolled to its top.
      if (e.cancelable) e.preventDefault();
      y0 = null;
      setDrawer(false);
    }
  }, { passive: false });
  bar.addEventListener('touchend', () => { y0 = null; });
  // Mouse wheel / trackpad: scrolling down on the bar opens, scrolling up (at the list's top) closes.
  bar.addEventListener('wheel', (e) => {
    const inList = list.contains(e.target);
    if (e.deltaY > 0 && !ui.theoriesOpen && !inList) setDrawer(true);
    else if (e.deltaY < 0 && ui.theoriesOpen && (!inList || list.scrollTop <= 0)) setDrawer(false);
  }, { passive: true });
}

/** Mouse: drag the empty space beside the grid to scroll it (touch and wheels scroll there natively). */
function dragToScroll(wrap, table) {
  wrap.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || table.contains(e.target)) return;
    const startY = e.clientY;
    const startTop = wrap.scrollTop;
    wrap.setPointerCapture(e.pointerId);
    wrap.classList.add('is-dragging');
    const move = (ev) => { wrap.scrollTop = startTop - (ev.clientY - startY); };
    const up = () => {
      wrap.classList.remove('is-dragging');
      wrap.removeEventListener('pointermove', move);
      wrap.removeEventListener('pointerup', up);
      wrap.removeEventListener('pointercancel', up);
    };
    wrap.addEventListener('pointermove', move);
    wrap.addEventListener('pointerup', up);
    wrap.addEventListener('pointercancel', up);
    e.preventDefault();
  });
}

// Wide screens (a PC) show the lists beside the grid; narrow ones (a phone) use the drawer.
const WIDE = matchMedia('(min-width: 800px)');
WIDE.addEventListener('change', () => {
  ui.theoriesOpen = false;
  document.documentElement.style.removeProperty('--panel-h');
  render();
});

const LIST_TYPES = [['rule', 'Rules'], ['practice', 'Practices'], ['theory', 'Theories']];

/** Rules, practices and theories as separate lists, each most active first. */
function philosophyLists(cols, status) {
  const box = h('div', { class: 'philosophy-lists' });
  for (const [type, title] of LIST_TYPES) {
    const items = cols.filter((c) => typeOf(c) === type); // same order as the columns
    if (!items.length) continue;
    box.append(h('section', { class: `list-${type}` },
      h('h2', null, h('span', null, title)),
      h('ul', null, items.map((c) => philosophyItem(c, status[c.id])))));
  }
  if (!box.children.length) box.append(h('p', { class: 'empty' }, t('noPhilosophies')));
  return box;
}

/** "Nickname: Full text. 03/14, 06/02" - the dates are when it was added and each time it was revived. */
function philosophyItem(c, st) {
  const text = fullText(c);
  const sentence = text === c.name ? '' : /[.!?]$/.test(text) ? text : `${text}.`;
  // When it started, then each ðª½ revival, without repeating a date.
  const keys = Object.keys(data.entries).filter((k) => data.entries[k][c.id]).sort();
  const dates = st.start ? [st.start] : [];
  for (const key of keys) {
    if (sameSymbol(splitCell(data.entries[key][c.id]).symbol, REVIVED) && !dates.includes(key)) dates.push(key);
  }
  // The nickname opens the same edit / pin / kill / delete popover as the column heading.
  const name = h('button', { type: 'button', class: 'list-name' }, c.name);
  name.addEventListener('click', (e) => { e.stopPropagation(); openColumnPopover(name, c); });
  return h('li', { class: st.dead ? 'is-dead' : '' },
    h('strong', null, name, sentence ? ':' : ''),
    sentence ? ` ${sentence}` : '',
    dates.length ? ' ' : '',
    dates.length ? h('span', { class: 'list-dates' }, dates.map(listDate).join(', ')) : '');
}

/** mm/dd within the last year, 'yy/mm before that. */
function listDate(key) {
  const [y, m, d] = key.split('-');
  const yearAgo = addDays(ui.today, -365);
  return key > yearAgo ? `${m}/${d}` : `'${y.slice(2)}/${m}`;
}

// A column label reads bottom to top. Text drawn sideways by the font system gets hinted
// along the wrong axis on Windows, which squeezes fonts like Georgia. So the visible copy is
// drawn flat and turned as a finished image; an invisible sideways copy gives the cell its size.
function columnLabel(text) {
  return h('span', { class: 'col-label' },
    h('span', { class: 'col-sizer', 'aria-hidden': 'true' }, text),
    h('span', { class: 'col-text' }, text));
}

const MONTHS = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'Jun.', 'Jul.', 'Aug.', 'Sep.', 'Oct.', 'Nov.', 'Dec.'];
/** "Dec." for a month marker; January also gets its year: "Jan. '27". */
function monthLabel(key) {
  const [y, m] = key.split('-');
  const name = MONTHS[Number(m) - 1];
  return m === '01' ? `${name} '${y.slice(2)}` : name;
}

function barNav() {
  return h('nav', null,
    h('button', { class: 'link', onClick: promptNewPhilosophy }, t('addNew')),
    h('button', { class: 'link', onClick: openSettings }, 'settings'));
}

function render() {
  // The grid scrolls on its own; keep its position measured from the bottom so today stays put.
  const wrapOld = root.querySelector('.grid-wrap');
  const scrollLeft = wrapOld ? wrapOld.scrollLeft : 0;
  const fromBottom = wrapOld ? wrapOld.scrollHeight - wrapOld.scrollTop : 0;
  const sideOld = root.querySelector(".side");
  const sideTop = sideOld ? sideOld.scrollTop : 0;
  if (floating && !floating.el.isConnected) floating = null;
  closeFloating();
  root.replaceChildren();

  const status = columnStatus(data);
  const cols = orderColumns(data, status); // living oldest first, then the dead, most recently died first

  // Bottom bar (added to the page last)
  const syncBtn = h('button', {
    class: 'sync link',
    onClick: async () => {
      if (!connected()) return openSettings();
      if (sync$.state === 'error' || sync$.state === 'offline') toast(sync$.message);
      if (await hasPermission(true)) sync();
    },
  });
  // The philosophy lists: rules, practices and theories, each most active first, dead ones
  // struck through at the end. On a phone they're in the drawer under the bar; on a wide
  // screen they're in a panel to the right of the grid.
  const lists = philosophyLists(cols, status);
  const wide = WIDE.matches;
  let bar;
  if (wide) {
    bar = h('header', { class: 'bar' },
      h('h1', null, 'ledger'),
      barNav(),
      syncBtn);
  } else {
    const drawerList = h('div', { class: 'theories-list' }, lists);
    const drawerBtn = h('button', {
      class: 'handle',
      'aria-label': 'philosophies',
      'aria-expanded': String(ui.theoriesOpen),
      onClick: () => setDrawer(!ui.theoriesOpen),
    });
    bar = h('header', { class: 'bar' + (ui.theoriesOpen ? ' is-open' : '') },
      drawerBtn,
      h('h1', null, 'ledger'),
      barNav(),
      syncBtn,
      h('div', { class: 'theories', 'aria-hidden': String(!ui.theoriesOpen) }, drawerList));
    drawerGestures(bar, drawerList);
  }
  const finish = () => {
    root.append(bar);
    ui.barBaseH = bar.offsetHeight - (ui.theoriesOpen ? ui.panelH : 0);
    document.documentElement.style.setProperty('--bar-h', `${bar.offsetHeight}px`);
    renderSync();
    const wrap = root.querySelector('.grid-wrap');
    if (!wrap) return;
    wrap.scrollLeft = scrollLeft;
    wrap.scrollTop = fromBottom ? wrap.scrollHeight - fromBottom : wrap.scrollHeight;
    // Fill the screen: if every day fits with room to spare, show enough older days to fill it.
    const row = wrap.querySelector('tbody tr');
    const spare = wrap.clientHeight - wrap.scrollHeight;
    if (row && wrap.scrollHeight <= wrap.clientHeight && ui.days < 3660) {
      ui.days += Math.max(7, Math.ceil(spare / row.offsetHeight) + 7);
      render();
    }
  };
  // Scrolling up near the oldest row loads two more weeks above it.
  const loadOlderOnScroll = (wrap) => {
    wrap.addEventListener('scroll', () => {
      if (wrap.scrollTop > 60 || ui.days >= 3660) return;
      ui.days += 14;
      render();
    }, { passive: true });
  };

  if (ui.appUpdate) {
    root.append(h('p', { class: 'notice' },
      tNodes('appUpdate', { link: h('button', { class: 'link', onClick: () => native.openUrl(ui.appUpdate) }, t('appUpdateLink')) })));
  }
  if (!connected() && !localStorage.getItem('habit-ledger-hide-connect')) {
    root.append(
      h('p', { class: 'notice' },
        tNodes('connectNotice', {
          setup: h('button', { class: 'link', onClick: openSettings }, t('connectNoticeSetup')),
          hide: h('button', { class: 'link', onClick: () => { localStorage.setItem('habit-ledger-hide-connect', '1'); render(); } }, t('connectNoticeHide')),
        })));
  }
  if (handle && sync$.state === 'permission') {
    root.append(
      h('p', { class: 'notice' },
        t('needsOk', { file: handle.name }), ' ',
        h('button', { class: 'link', onClick: async () => { if (await hasPermission(true)) sync(); } }, 'Reconnect')));
  }

  if (!cols.length) {
    root.append(h('p', { class: 'empty' }, t('emptyGrid'), ' ', h('button', { class: 'link', onClick: promptNewPhilosophy }, t('emptyGridAdd'))));
    finish();
    return;
  }

  // Grid: one square per day per philosophy, oldest first so today is the bottom row
  const dates = [];
  for (let i = ui.days - 1; i >= 0; i--) dates.push(addDays(ui.today, -i));

  const nameRow = h('tr', null, h('th', { class: 'date' }));
  for (const col of cols) {
    const th = h('th', {
      class: ['col', `t-${typeOf(col)}`, status[col.id].dead ? 'is-abandoned' : '', col.pinned ? 'is-pinned' : ''].filter(Boolean).join(' '),
      tabindex: '0',
      role: 'button',
      'aria-haspopup': 'dialog',
      title: fullText(col),
    }, columnLabel((col.pinned ? '* ' : '') + col.name));
    th.addEventListener('click', () => openColumnPopover(th, col));
    th.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openColumnPopover(th, col); } });
    nameRow.append(th);
  }

  const edited = new Map(cols.map((c) => [c.id, editDays(c)]));
  const body = h('tbody');
  for (const date of dates) {
    const isToday = date === ui.today;
    const tr = h('tr', { class: isToday ? 'is-today' : '' }, h('th', { class: 'date', title: prettyDate(date) }, isToday ? 'today' : shortDate(date)));
    for (const col of cols) {
      const v = getCell(data, date, col.id);
      // A square shows only its symbol (a note-only square looks empty, with the note mark).
      const { symbol } = splitCell(v);
      // The day a philosophy was edited always shows a lightbulb: alone in a square with no
      // symbol, small in the corner next to one. It comes from the history, not the square's value.
      const wasEdited = edited.get(col.id).has(date);
      const shown = symbol || (wasEdited ? NEW : '');
      const kind = shown ? statusKind(shown, settings) : '';
      const lbl = v ? statusLabel(col, v) : null;
      const td = h('td', {
        class: ['cell', kind ? `k-${kind}` : '', hasNote(v) ? 'has-note' : '', status[col.id].dead ? 'is-abandoned' : '', !v && deadBefore(data, col.id, date) ? 'is-dead' : ''].filter(Boolean).join(' '),
        tabindex: '0',
        'aria-label': `${col.name}, ${prettyDate(date)}, ${lbl || v || 'empty'}${wasEdited ? ', edited' : ''}`,
        title: [v ? (lbl ? `${v} ${lbl.toLowerCase()}` : v) : '', wasEdited ? 'philosophy edited' : ''].filter(Boolean).join(' - '),
      }, shown ? emojiImg(shown) : '',
        wasEdited && !sameSymbol(shown, NEW) ? h('span', { class: 'edit-mark' }, emojiImg(NEW)) : '');
      td.addEventListener('click', () => {
        if (td.dataset.longPressed) { delete td.dataset.longPressed; return; }
        onCellClick(td, date, col);
      });
      td.addEventListener('contextmenu', (e) => { e.preventDefault(); openCellMenu(td, date, col); });
      td.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onCellClick(td, date, col); }
        if ((e.key === 'Enter' && e.shiftKey) || e.key === 'ContextMenu') { e.preventDefault(); openCellMenu(td, date, col); }
      });
      // Press and hold on touch screens opens the menu.
      let timer;
      td.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse') return;
        timer = setTimeout(() => { if (ui.theoriesOpen) return; td.dataset.longPressed = '1'; openCellMenu(td, date, col); }, 450);
      });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel', 'pointermove']) {
        td.addEventListener(ev, (e) => { if (ev !== 'pointermove' || Math.abs(e.movementX) + Math.abs(e.movementY) > 4) clearTimeout(timer); });
      }
      tr.append(td);
    }
    // A new month starts here: a line above the row, and the month's name to the right of it.
    if (date.endsWith('-01') && date !== dates[0]) {
      tr.classList.add('month-start');
      tr.append(h('td', { class: 'month-mark', 'aria-hidden': 'true' }, h('span', null, monthLabel(date))));
    }
    body.append(tr);
  }

  // Names sit under today and stay stuck to the bottom of the grid while it scrolls.
  // The scroll area spans the full width, so the empty space beside the grid scrolls it too.
  const table = h('table', { class: 'grid' }, body, h('tfoot', null, nameRow));
  const wrap = h('div', { class: 'grid-wrap' }, table);
  dragToScroll(wrap, table);
  loadOlderOnScroll(wrap);
  if (wide) {
    // Grid on the left, the lists on the right; each side scrolls on its own.
    const side = h('aside', { class: 'side' }, lists);
    root.append(h('div', { class: 'main' }, wrap, side));
    side.scrollTop = sideTop;
  } else {
    root.append(wrap);
  }
  finish();
}

// ---------------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------------

async function start() {
  applyFont();
  db.get('font').then(useFontFile).catch((e) => console.warn('saved font file not loaded', e));
  const emojiReady = loadEmoji(); // quick: the files are in the offline cache
  try {
    const [localText, base, savedHandle, savedGithub] = await Promise.all([db.get('local'), db.get('base'), db.get('handle'), db.get('github')]);
    if (localText) data = parseData(localText);
    baseText = base || null;
    if (savedGithub && savedGithub.repo && savedGithub.token) {
      github = savedGithub;
      setSync('syncing');
    } else if (savedHandle && typeof savedHandle.getFile === 'function') {
      handle = savedHandle;
      setSync('syncing');
    }
  } catch (e) {
    console.error(e);
    toast(t('readFailed'));
  }
  nativeReady = true;
  if (takeFromAndroid()) persistLocal();
  else shareWithAndroid();
  checkAppUpdate();
  // Draw with the symbols ready, but never wait more than a moment for them.
  await Promise.race([emojiReady, new Promise((r) => setTimeout(r, 1500))]);
  render();
  if (connected()) {
    if (await hasPermission(false)) sync();
    else render();
  }
  addEventListener('online', () => { if (github) sync(); });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  setInterval(tick, 400);
  setInterval(poll, 3000);
  addEventListener('focus', () => poll());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') poll(); });

  // Opening a data file (.json) with the installed app (Edge/Chrome "Open with").
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer((params) => {
      if (params.files && params.files.length) useHandle(params.files[0], { fresh: true });
    });
  }

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // When a new version has been downloaded and takes over, reload once so you see it right away
    // (instead of on the next launch). Skipped on the very first install.
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      reloading = true;
      persistLocal().finally(() => location.reload());
    });
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        reg.update().catch(() => {});
        // Also look for a new version whenever you come back to the app.
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
      })
      .catch((e) => console.warn('Service worker not registered', e));
  }
}

// Exposed for automated tests only.
window.habitLedger = {
  useHandle, sync, getData: () => data, setData: (d) => { data = d; persistLocal(); render(); }, ui, settings: () => settings,
};

start();
