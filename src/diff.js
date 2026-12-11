// Copied from github.com/Jesut0ni/json-diff (src/diff.js). Keep the two in sync.
// JSON Diff engine. Pure functions, no DOM: runs in the browser, Node or any JS runtime.
//
// diffTree(before, after, options) -> a tree describing both documents together.
// diff(before, after, options)     -> a flat list of changes, one per difference.
//
// Options:
//   arrayKey:    string | null   Match array items that are objects by this field (e.g. "id")
//                                instead of by position. Falls back to position when the
//                                field is missing or not unique.
//   ignore:      string[]        Fields to skip. A bare name ("updated_at") is ignored at
//                                any depth; a path ("meta.request_id", "data[*].etag")
//                                is ignored only there. [*] matches any array position;
//                                ["odd-key"] names a field that isn't a plain identifier.

export const STATUS = Object.freeze({
  SAME: 'same',
  ADDED: 'added',
  REMOVED: 'removed',
  CHANGED: 'changed',           // same type, different value
  TYPE_CHANGED: 'type_changed', // e.g. 42 -> "42", object -> null
  NESTED: 'nested',             // object/array present on both sides with differences inside
});

export function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value; // object, string, number, boolean
}

const isContainer = (t) => t === 'object' || t === 'array';

// ---------- paths ----------

// A path is an array of segments:
//   { key: "name" }            object field
//   { index: 3 }               array position
//   { index: 3, match: {k,v} } array item matched by key (arrayKey option)

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export function formatPath(path) {
  let out = '$';
  for (const seg of path) {
    if (seg.match) out += `[${seg.match.k}=${JSON.stringify(seg.match.v)}]`;
    else if ('index' in seg) out += `[${seg.index}]`;
    else if (IDENT.test(seg.key)) out += `.${seg.key}`;
    else out += `[${JSON.stringify(seg.key)}]`;
  }
  return out;
}

// Turns an ignore pattern into a matcher over path segments.
function compileIgnore(pattern) {
  const p = pattern.trim().replace(/^\$\.?/, '');
  if (!p) return null;
  // A bare field name matches that field anywhere.
  if (!/[.[]/.test(p)) return (path) => {
    const last = path[path.length - 1];
    return !!last && 'key' in last && last.key === p;
  };
  const segs = [];
  const re = /\[("(?:[^"\\]|\\.)*")\]|\[(\*|\d+)\]|([^.[\]]+)/g;
  let m;
  while ((m = re.exec(p))) {
    if (m[1] !== undefined) segs.push({ key: JSON.parse(m[1]) });
    else if (m[2] !== undefined) segs.push(m[2] === '*' ? { any: true } : { index: Number(m[2]) });
    else segs.push({ key: m[3] });
  }
  return (path) => {
    if (path.length !== segs.length) return false;
    return segs.every((s, i) => {
      const seg = path[i];
      if (s.any) return 'index' in seg;
      if ('index' in s) return seg.index === s.index;
      return seg.key === s.key;
    });
  };
}

// ---------- tree ----------

function node(status, path, before, after, children) {
  const n = { status, path, before, after };
  if (children) n.children = children;
  return n;
}

export function diffTree(before, after, options = {}) {
  const ctx = {
    arrayKey: options.arrayKey ? String(options.arrayKey).trim() || null : null,
    ignore: (options.ignore || []).map(compileIgnore).filter(Boolean),
  };
  return compare(before, after, [], ctx);
}

function isIgnored(path, ctx) {
  return ctx.ignore.some((fn) => fn(path));
}

function compare(a, b, path, ctx) {
  const ta = typeOf(a);
  const tb = typeOf(b);
  if (ta !== tb) return node(STATUS.TYPE_CHANGED, path, a, b);
  if (ta === 'object') return compareObjects(a, b, path, ctx);
  if (ta === 'array') return compareArrays(a, b, path, ctx);
  return node(a === b ? STATUS.SAME : STATUS.CHANGED, path, a, b);
}

function rollUp(children, path, a, b) {
  const status = children.every((c) => c.status === STATUS.SAME) ? STATUS.SAME : STATUS.NESTED;
  return node(status, path, a, b, children);
}

function compareObjects(a, b, path, ctx) {
  const children = [];
  // Keep "after" order, then append keys only in "before". Key order is never a difference.
  const keys = [...Object.keys(b), ...Object.keys(a).filter((k) => !Object.hasOwn(b, k))];
  for (const key of keys) {
    const p = [...path, { key }];
    if (isIgnored(p, ctx)) continue;
    const inA = Object.hasOwn(a, key);
    const inB = Object.hasOwn(b, key);
    if (inA && inB) children.push(compare(a[key], b[key], p, ctx));
    else if (inB) children.push(node(STATUS.ADDED, p, undefined, b[key]));
    else children.push(node(STATUS.REMOVED, p, a[key], undefined));
  }
  return rollUp(children, path, a, b);
}

function keyedIndex(arr, key) {
  const map = new Map();
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i];
    if (typeOf(item) !== 'object' || !Object.hasOwn(item, key)) return null;
    const v = item[key];
    if (isContainer(typeOf(v))) return null;
    const id = `${typeOf(v)}:${String(v)}`;
    if (map.has(id)) return null; // not unique, can't match by key
    map.set(id, i);
  }
  return map;
}

function compareArrays(a, b, path, ctx) {
  if (ctx.arrayKey) {
    const ia = keyedIndex(a, ctx.arrayKey);
    const ib = keyedIndex(b, ctx.arrayKey);
    if (ia && ib) return compareKeyedArrays(a, b, ia, ib, path, ctx);
  }
  const children = [];
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const p = [...path, { index: i }];
    if (isIgnored(p, ctx)) continue;
    if (i < a.length && i < b.length) children.push(compare(a[i], b[i], p, ctx));
    else if (i < b.length) children.push(node(STATUS.ADDED, p, undefined, b[i]));
    else children.push(node(STATUS.REMOVED, p, a[i], undefined));
  }
  return rollUp(children, path, a, b);
}

function compareKeyedArrays(a, b, ia, ib, path, ctx) {
  const k = ctx.arrayKey;
  const children = [];
  // Items in "after" order, then items only in "before".
  for (let i = 0; i < b.length; i++) {
    const id = `${typeOf(b[i][k])}:${String(b[i][k])}`;
    const p = [...path, { index: i, match: { k, v: b[i][k] } }];
    if (isIgnored(p, ctx)) continue;
    if (ia.has(id)) children.push(compare(a[ia.get(id)], b[i], p, ctx));
    else children.push(node(STATUS.ADDED, p, undefined, b[i]));
  }
  for (let i = 0; i < a.length; i++) {
    const id = `${typeOf(a[i][k])}:${String(a[i][k])}`;
    if (ib.has(id)) continue;
    const p = [...path, { index: i, match: { k, v: a[i][k] } }];
    if (isIgnored(p, ctx)) continue;
    children.push(node(STATUS.REMOVED, p, a[i], undefined));
  }
  return rollUp(children, path, a, b);
}

// ---------- flat list ----------

export function flatten(tree) {
  const out = [];
  (function walk(n) {
    if (n.status === STATUS.SAME) return;
    if (n.status === STATUS.NESTED) return n.children.forEach(walk);
    out.push({
      type: n.status,
      path: formatPath(n.path),
      segments: n.path,
      before: n.before,
      after: n.after,
    });
  })(tree);
  return out;
}

export function diff(before, after, options) {
  return flatten(diffTree(before, after, options));
}

export function summarize(changes) {
  const s = { added: 0, removed: 0, changed: 0, type_changed: 0, total: changes.length };
  for (const c of changes) s[c.type]++;
  return s;
}

// ---------- parsing ----------

// JSON.parse with a readable error that includes line and column, whatever the browser.
export function parseJSON(text) {
  if (!text.trim()) return { ok: false, error: 'Empty. Paste some JSON.' };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    const msg = String(e.message || e);
    let line, col;
    const pos = msg.match(/position (\d+)/);
    const lc = msg.match(/line (\d+) column (\d+)/);
    if (lc) { line = +lc[1]; col = +lc[2]; }
    else if (pos) {
      const before = text.slice(0, +pos[1]).split('\n');
      line = before.length;
      col = before[before.length - 1].length + 1;
    }
    const where = line ? ` (line ${line}, column ${col})` : '';
    return { ok: false, error: `Invalid JSON${where}: ${msg.replace(/^JSON\.parse: /, '')}`, line, col };
  }
}
