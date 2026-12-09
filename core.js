// Habit Ledger core logic: data model, scoring, ordering, merging.
// Shared by the web app; mirrors the Obsidian plugin so both read and write the same .habits files.

export const DEFAULT_SETTINGS = {
  halfLifeDays: 14,
  emptyMarkers: '-, —',
  daysShown: 14,
  autoReorder: true,
};

// ---------------------------------------------------------------------------
// Philosophy types: each has its own symbols, plus three every type shares
// ---------------------------------------------------------------------------

export const NEW = '💡';
export const DEAD = '🪦';
export const REVIVED = '🪽';

export const COMMON_STATUSES = [
  { symbol: NEW, label: 'new' },
  { symbol: DEAD, label: 'dead' },
  { symbol: REVIVED, label: 'revived' },
];

export const TYPES = {
  rule: [
    { symbol: '✅', label: 'followed (positive result)' },
    { symbol: '☑️', label: 'followed (neutral result)' },
    { symbol: '❌', label: 'violated' },
  ],
  practice: [
    { symbol: '✅', label: 'used' },
    { symbol: '✖️', label: 'unused (no opportunity)' },
    { symbol: '❌', label: 'unused (opportunity existed)' },
  ],
  theory: [
    { symbol: '❇️', label: 'resonates' },
    { symbol: '➖', label: 'stable' },
    { symbol: '❓', label: 'doubting' },
  ],
};

/** A philosophy's type; ones saved before types existed count as rules. */
export function typeOf(col) {
  return col && TYPES[col.type] ? col.type : 'rule';
}

/** Everything the menu offers for this philosophy: its type's symbols, then the shared ones. */
export function statusesFor(col) {
  return [...TYPES[typeOf(col)], ...COMMON_STATUSES];
}

/** What a click cycles through: the type's own three symbols. */
export function cycleFor(col) {
  return TYPES[typeOf(col)].map((s) => s.symbol);
}

/** Compare symbols ignoring the invisible emoji-style marker (☑ vs ☑️). */
export const sameSymbol = (a, b) => String(a).replace(/️/g, '') === String(b).replace(/️/g, '');

/** The label for a cell's symbol in this philosophy, if it's one of its statuses. */
export function statusLabel(col, v) {
  const s = statusesFor(col).find((x) => sameSymbol(x.symbol, firstChar(v)));
  return s ? s.label : null;
}

// ---------------------------------------------------------------------------
// Dates: keys are local calendar days, "YYYY-MM-DD"
// ---------------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');

export function dateKey(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseKey(k) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(k));
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return dateKey(d) === k ? d : null;
}

/** Whole days from `from` to `to` (both date keys). */
export function daysBetween(from, to) {
  const a = parseKey(from);
  const b = parseKey(to);
  if (!a || !b) return NaN;
  return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5);
}

export function addDays(key, n) {
  const d = parseKey(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

export function prettyDate(key) {
  const d = parseKey(key);
  if (!d) return key;
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

/** Compact grid label, e.g. "w 9" (weekday initial + day of month). */
export function shortDate(key) {
  const d = parseKey(key);
  if (!d) return key;
  return `${d.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 2).toLowerCase()} ${d.getDate()}`;
}

// ---------------------------------------------------------------------------
// Settings helpers
// ---------------------------------------------------------------------------

export function parseList(s, lower = true) {
  return String(s || '')
    .split(',')
    .map((x) => (lower ? x.trim().toLowerCase() : x.trim()))
    .filter(Boolean);
}

export function isEmptyValue(v, settings) {
  const t = String(v == null ? '' : v).trim().toLowerCase();
  return t === '' || parseList((settings && settings.emptyMarkers) || DEFAULT_SETTINGS.emptyMarkers).includes(t);
}

/** A cell marking the philosophy dead (🪦; older files may say "abandoned" or "dropped"). */
export function isAbandonValue(v) {
  const t = String(v == null ? '' : v).trim().toLowerCase();
  return t.startsWith(DEAD) || t.includes('abandoned') || t.includes('dropped');
}

// ---------------------------------------------------------------------------
// Cell display: one character, colored by what kind of status it is
// ---------------------------------------------------------------------------

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/** First visible character (whole emoji, not half of one). */
export function firstChar(v) {
  const t = String(v == null ? '' : v).trim();
  if (!t) return '';
  if (segmenter) for (const s of segmenter.segment(t)) return s.segment;
  return [...t][0];
}

// Background color of a square, by symbol (the same symbol means the same color in every type).
const KINDS = {
  yes: ['✅', '❇', '👍', '🟢', '✓'], // followed / used / resonates

  no: ['❌', '✗', '👎', '🔴', '⛔', '✘'], // violated / passed up a chance
  ok: ['☑', '✔'], // followed with a neutral result: grey with a green inner border
  skip: ['✖', '➖', '⏭', '⚪', '⏸', '-'], // no opportunity / stable
  doubt: ['❓'],
  idea: ['💡', '✨'],
  dead: ['🪦', '⚰', '💀'],
  revived: ['🪽'],
};

/** 'yes' | 'ok' | 'no' | 'skip' | 'doubt' | 'idea' | 'dead' | 'revived' | 'other' | '' (empty) */
export function statusKind(v, settings) {
  if (isEmptyValue(v, settings)) return '';
  if (isAbandonValue(v)) return 'dead';
  const c = firstChar(v).replace(/️/g, '');
  for (const [kind, chars] of Object.entries(KINDS)) if (chars.includes(c)) return kind;
  return 'other';
}

/**
 * Split a square into its symbol and its note: "✅ only half a pill" → ✅ + "only half a pill".
 * Anything that doesn't start with a symbol is all note.
 */
export function splitCell(v) {
  const t = String(v == null ? '' : v).trim();
  const ch = firstChar(t);
  const symbol = !ch || /[\p{L}\p{N}]/u.test(ch) ? '' : ch;
  return { symbol, note: t.slice(symbol.length).trim() };
}

/** Put a symbol and a note back together. */
export function joinCell(symbol, note) {
  return [symbol, String(note || '').replace(/\s+/g, ' ').trim()].filter(Boolean).join(' ');
}

/** True when the cell holds a written note. */
export function hasNote(v) {
  return !!splitCell(v).note;
}

// ---------------------------------------------------------------------------
// File format
// ---------------------------------------------------------------------------

export function emptyData() {
  return { version: 1, columns: [], entries: {} };
}

export function parseData(text) {
  if (!String(text || '').trim()) return emptyData();
  const d = JSON.parse(text);
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('Expected a JSON object');
  const columns = Array.isArray(d.columns) ? d.columns.filter((c) => c && c.id) : [];
  columns.forEach((c) => { c.name = String(c.name == null ? '' : c.name); });
  const entries = d.entries && typeof d.entries === 'object' && !Array.isArray(d.entries) ? d.entries : {};
  // ✔️ was the old "followed (neutral result)" symbol; it's ☑️ now.
  for (const day of Object.values(entries)) {
    if (!day || typeof day !== 'object') continue;
    for (const [id, v] of Object.entries(day)) {
      if (typeof v === 'string' && v.startsWith('✔')) day[id] = '☑️' + v.replace(/^✔️?/u, '');
    }
  }
  return Object.assign({}, d, { version: 1, columns, entries });
}

/** JSON with one line per column and per day (same layout as the Obsidian plugin). */
export function serialize(d) {
  const cols = d.columns.map((c) => '    ' + JSON.stringify(c));
  const days = Object.keys(d.entries)
    .filter((k) => d.entries[k] && Object.keys(d.entries[k]).length)
    .sort()
    .reverse()
    .map((k) => `    ${JSON.stringify(k)}: ${JSON.stringify(d.entries[k])}`);
  const block = (open, items, close) => (items.length ? `${open}\n${items.join(',\n')}\n  ${close}` : `${open}${close}`);
  const extra = Object.keys(d)
    .filter((k) => !['version', 'columns', 'entries'].includes(k))
    .map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(d[k])},\n`)
    .join('');
  return `{\n  "version": 1,\n${extra}  "columns": ${block('[', cols, ']')},\n  "entries": ${block('{', days, '}')}\n}\n`;
}

export function clone(d) {
  return JSON.parse(JSON.stringify(d));
}

// ---------------------------------------------------------------------------
// Columns and cells
// ---------------------------------------------------------------------------

export function newId(d) {
  let id;
  do id = 'c' + Math.random().toString(36).slice(2, 8);
  while (d.columns.some((c) => c.id === id));
  return id;
}

export function nicknameFrom(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  let out = '';
  for (const w of words) {
    const next = out ? `${out} ${w}` : w;
    if (out && (next.length > 24 || next.split(' ').length > 4)) break;
    out = next;
  }
  return out.length > 28 ? out.slice(0, 27) + '…' : out;
}

export function fullText(col) {
  return (col.text && col.text.trim()) || col.name;
}

export function columnFields(d, nickname, text, except) {
  const t = String(text || '').trim();
  const name = String(nickname || '').trim() || nicknameFrom(t);
  if (!name) return { error: 'empty' };
  if (d.columns.some((c) => c !== except && c.name.trim().toLowerCase() === name.toLowerCase())) return { error: 'duplicate' };
  return { name, text: t && t !== name ? t : '' };
}

export function getCell(d, date, id) {
  return (d.entries[date] && d.entries[date][id]) || '';
}

export function setCell(d, date, id, value, settings) {
  const v = String(value == null ? '' : value).replace(/\s*\n\s*/g, ' ').trim();
  if (isEmptyValue(v, settings)) {
    if (d.entries[date]) {
      delete d.entries[date][id];
      if (!Object.keys(d.entries[date]).length) delete d.entries[date];
    }
  } else {
    (d.entries[date] = d.entries[date] || {})[id] = v;
  }
}

/** The value after one click, cycling through `cycle` (a list of symbols) then empty. */
export function nextInCycle(current, cycle) {
  if (!cycle || !cycle.length) return null;
  if (isEmptyValue(current)) return cycle[0];
  const { symbol: head, note } = splitCell(current);
  // Symbols that aren't in the cycle (💡, 🪦, …) restart it.
  const i = head ? cycle.findIndex((c) => sameSymbol(c, head)) : -1;
  let next = i === -1 ? cycle[0] : i + 1 < cycle.length ? cycle[i + 1] : '';
  // Never wipe a note by clicking: wrap around instead of going empty.
  if (!next && note) next = cycle[0];
  return note ? `${next} ${note}` : next;
}

// ---------------------------------------------------------------------------
// The dead rule: after 🪦, the next entry in that philosophy must be 🪽 (or nothing yet)
// ---------------------------------------------------------------------------

export const isRevive = (v) => sameSymbol(firstChar(v), REVIVED);

/** This philosophy's entries in date order: [[date, value], …] */
function columnEntries(d, id) {
  return Object.keys(d.entries)
    .filter((k) => d.entries[k] && d.entries[k][id] && !isEmptyValue(d.entries[k][id]))
    .sort()
    .map((k) => [k, d.entries[k][id]]);
}

/** True if the philosophy is dead going into `date` (its last entry before that day is 🪦). */
export function deadBefore(d, id, date) {
  const before = columnEntries(d, id).filter(([k]) => k < date);
  return before.length > 0 && isAbandonValue(before[before.length - 1][1]);
}

/** The first date where something other than 🪽 follows a 🪦, or null if the rule holds. */
export function deadRuleBroken(d, id) {
  let prevDead = false;
  for (const [k, v] of columnEntries(d, id)) {
    if (prevDead && !isRevive(v)) return k;
    prevDead = isAbandonValue(v);
  }
  return null;
}

/** Adds a philosophy of the given type and marks today 💡 (new). */
export function addColumn(d, name, settings, today, text, type = 'rule') {
  const f = columnFields(d, name, text);
  if (f.error) return f;
  const col = { id: newId(d), name: f.name, type: TYPES[type] ? type : 'rule', created: today };
  if (f.text) col.text = f.text;
  const at = d.columns.filter((c) => c.pinned).length;
  d.columns.splice(at, 0, col);
  setCell(d, today, col.id, NEW, settings);
  return { id: col.id };
}

export function deleteColumn(d, id) {
  d.columns = d.columns.filter((c) => c.id !== id);
  for (const k of Object.keys(d.entries)) {
    delete d.entries[k][id];
    if (!Object.keys(d.entries[k]).length) delete d.entries[k];
  }
}

// ---------------------------------------------------------------------------
// Scoring and ordering
// ---------------------------------------------------------------------------

/** Each entry adds 0.5^(days ago / half-life); a column whose latest entry is an abandon marker scores -1. */
export function scoreColumns(d, settings, today) {
  const halfLife = Math.max(0.5, Number(settings.halfLifeDays) || 14);
  const scores = {};
  const latest = {};
  d.columns.forEach((c) => { scores[c.id] = 0; });
  for (const key of Object.keys(d.entries)) {
    const ago = daysBetween(key, today);
    if (Number.isNaN(ago)) continue;
    const age = Math.max(0, ago);
    const row = d.entries[key] || {};
    for (const id of Object.keys(row)) {
      if (!(id in scores) || isEmptyValue(row[id], settings)) continue;
      const abandon = isAbandonValue(row[id]);
      if (!abandon) scores[id] += Math.pow(0.5, age / halfLife);
      if (!latest[id] || age <= latest[id].age) latest[id] = { age, abandon };
    }
  }
  for (const id of Object.keys(latest)) if (latest[id].abandon) scores[id] = -1;
  return scores;
}

export function reorderColumns(d, settings, today) {
  const scores = scoreColumns(d, settings, today);
  const idx = new Map(d.columns.map((c, i) => [c.id, i]));
  const pinned = d.columns.filter((c) => c.pinned);
  const rest = d.columns
    .filter((c) => !c.pinned)
    .sort((a, b) => {
      const diff = scores[b.id] - scores[a.id];
      return Math.abs(diff) < 1e-9 ? idx.get(a.id) - idx.get(b.id) : diff;
    });
  return [...pinned, ...rest];
}

export function sameOrder(a, b) {
  return a.length === b.length && a.every((c, i) => c.id === b[i].id);
}

// ---------------------------------------------------------------------------
// Three-way merge: combine this device's copy with the file, given the last synced version
// ---------------------------------------------------------------------------

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Whatever changed on one side since `base` is kept. If both sides changed the
 * same thing differently, `local` (this device) wins. Nothing that only one
 * side touched is ever lost.
 */
export function merge3(base, local, remote) {
  base = base || emptyData();
  const bCols = new Map(base.columns.map((c) => [c.id, c]));
  const lCols = new Map(local.columns.map((c) => [c.id, c]));
  const rCols = new Map(remote.columns.map((c) => [c.id, c]));

  // Columns: merge each field; a deletion sticks unless the other side edited the column.
  const columns = new Map();
  const deleted = new Set();
  for (const id of new Set([...bCols.keys(), ...lCols.keys(), ...rCols.keys()])) {
    const b = bCols.get(id);
    const l = lCols.get(id);
    const r = rCols.get(id);
    if (b && !l && (!r || same(r, b))) { deleted.add(id); continue; }
    if (b && !r && (!l || same(l, b))) { deleted.add(id); continue; }
    if (!l || !r) { columns.set(id, clone(l || r)); continue; }
    const out = {};
    for (const k of new Set([...Object.keys(b || {}), ...Object.keys(l), ...Object.keys(r)])) {
      const bv = b ? b[k] : undefined;
      const v = !same(l[k], bv) ? l[k] : r[k];
      if (v !== undefined) out[k] = v;
    }
    columns.set(id, out);
  }

  // Order: take the side that reordered (local wins ties), then add anything missing.
  const ids = (d) => d.columns.map((c) => c.id);
  const orderSrc = !same(ids(local), ids(base)) ? ids(local) : ids(remote);
  const order = orderSrc.filter((id) => columns.has(id));
  for (const id of [...ids(remote), ...ids(local)]) if (columns.has(id) && !order.includes(id)) order.push(id);

  // Cells
  const entries = {};
  const dates = new Set([...Object.keys(base.entries), ...Object.keys(local.entries), ...Object.keys(remote.entries)]);
  for (const date of dates) {
    const b = base.entries[date] || {};
    const l = local.entries[date] || {};
    const r = remote.entries[date] || {};
    for (const id of new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)])) {
      if (deleted.has(id) || !columns.has(id)) continue;
      const v = (l[id] || '') !== (b[id] || '') ? l[id] : r[id];
      if (v) (entries[date] = entries[date] || {})[id] = v;
    }
  }

  // Other top-level keys
  const extra = {};
  const skip = ['version', 'columns', 'entries'];
  for (const k of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
    if (skip.includes(k)) continue;
    const v = !same(local[k], base[k]) ? local[k] : remote[k];
    if (v !== undefined) extra[k] = v;
  }

  return Object.assign({ version: 1 }, extra, { columns: order.map((id) => columns.get(id)), entries });
}
