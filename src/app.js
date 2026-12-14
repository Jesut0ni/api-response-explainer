import { explain, compare } from './explain.js';
import { toMarkdown, compareToMarkdown } from './report.js';
import { EXAMPLES, COMPARE_EXAMPLE } from './examples.js';

const $ = (sel) => document.querySelector(sel);
const els = {
  request: $('#request'),
  response: $('#response'),
  working: $('#working'),
  failing: $('#failing'),
  output: $('#output'),
  copy: $('#copyMd'),
  fileInput: $('#fileInput'),
  toast: $('#toast'),
};
const state = { mode: 'explain', markdown: '' };

// Build DOM with textContent only, so pasted responses can never inject HTML.
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const clip = (s, n = 160) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const show = (v) => JSON.stringify(v);

// Links only to http(s) addresses, so a crafted response can't produce a javascript: link.
function link(url, text = url) {
  return /^https?:\/\//i.test(url) ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : text;
}

// A report section that can be folded away. Open by default.
function section(title, count, ...content) {
  return h('details', { class: 'sec', open: true },
    h('summary', {}, h('span', { class: 'sec-title' }, title), count != null && h('span', { class: 'count' }, count)),
    h('div', { class: 'sec-body' }, content));
}

// ---------- verdict

function bodyKind(p) {
  if (!p.body) return 'no body';
  if (p.json !== undefined) return Array.isArray(p.json) ? 'JSON list' : 'JSON body';
  return /<html|<!doctype/i.test(p.body) ? 'HTML page' : 'text body';
}

function verdictBlock(r) {
  const v = r.verdict;
  const p = r.parsed;
  const code = p.status;
  const pill = code === null ? 'Body only' : `${code} ${r.status?.name || ''}`.trim();
  const meta = [
    { body: 'Body only', http: 'Full response', 'curl-verbose': 'curl -v output' }[p.format],
    `${p.headers.length} header${p.headers.length === 1 ? '' : 's'}`,
    bodyKind(p),
    r.error?.format || (r.html?.source ? `${r.html.source} error page` : null),
  ].filter(Boolean);
  return h('div', { class: `verdict ${v.tone}` },
    h('span', { class: `pill ${code === null ? 'neutral' : v.tone}` }, pill),
    h('h3', {}, v.short || v.headline),
    h('p', { class: 'summary' }, v.summary),
    r.retry && h('p', { class: 'retry' }, h('strong', {}, 'Retrying: '), r.retry),
    h('p', { class: 'meta' }, meta.join(' · ')),
    r.request?.url && h('p', { class: 'req' }, `${r.request.method ? r.request.method + ' ' : ''}${r.request.url}`));
}

// ---------- sections

function checklist(checks) {
  if (!checks.length) return null;
  return h('div', { class: 'todo' },
    h('h4', {}, 'What to check next'),
    h('ol', { class: 'checklist' }, checks.map((c) => h('li', {},
      h('label', {}, h('input', { type: 'checkbox' }), h('span', {}, c))))));
}

function causes(list, title = 'Why it may have failed') {
  if (!list.length) return null;
  return section(title, null, h('ul', { class: 'causes' }, list.map((c) => h('li', {}, c))));
}

function errorSection(e) {
  if (!e) return null;
  const rows = [['Format', e.format]];
  if (e.code) rows.push(['Code', h('code', {}, e.code)]);
  if (e.type) rows.push(['Type', h('code', {}, e.type)]);
  if (e.message) rows.push(['Message', e.message]);
  for (const d of e.details || []) rows.push([d.label, h('code', {}, d.value)]);
  if (e.extra) rows.push(['Note', e.extra]);
  if (e.docs) rows.push(['Docs', link(e.docs)]);
  return section('Error details', null,
    h('dl', { class: 'details' }, rows.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    e.fields.length > 0 && h('div', { class: 'notes' }, e.fields.map((f) =>
      note(f.field ? f.field : '(general)', f.field ? 'Field error' : 'Error', f.message || '(no message)', 'error'))));
}

// A margin note: the line from the response on the left, what it means on the right.
function note(line, title, text, tone = '') {
  return h('div', { class: `note-row ${tone}` },
    h('code', { class: 'line' }, line),
    h('div', { class: 'gloss' }, h('strong', {}, title), h('span', {}, text)));
}

function headersSection(hd) {
  if (!hd.notable.length && !hd.other.length) return null;
  return section('Headers', `${hd.notable.length} explained${hd.other.length ? `, ${hd.other.length} other` : ''}`,
    hd.notable.length > 0 && h('div', { class: 'notes' }, hd.notable.map((x) => note(`${x.name}: ${clip(x.value, 90)}`, x.title, x.text, x.tone))),
    hd.other.length > 0 && h('details', { class: 'more' },
      h('summary', {}, `Show ${hd.other.length} other header${hd.other.length === 1 ? '' : 's'}`),
      h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, hd.other.map((x) => h('tr', {}, h('td', {}, x.name), h('td', {}, clip(x.value, 200)))))))));
}

function fieldsSection(f) {
  if (!f.fields.length) return null;
  return section('Fields', `${f.fields.length}${f.truncated ? '+' : ''} explained`,
    h('div', { class: 'notes' }, f.fields.map((x) => {
      const hide = x.title === 'Secret' || x.title === 'Token' || x.value === undefined;
      return note(hide ? x.path : `${x.path} = ${clip(show(x.value), 60)}`, x.title, x.text, x.tone);
    })));
}

function warnings(r) {
  return r.notes.map((n) => h('div', { class: `warning ${n.tone}` }, n.text));
}

function reportNodes(r) {
  return [
    verdictBlock(r),
    ...warnings(r),
    checklist(r.checks),
    causes(r.causes),
    errorSection(r.error),
    headersSection(r.headers),
    fieldsSection(r.fields),
  ].filter(Boolean);
}

function emptyState() {
  const item = (t, d) => h('li', {}, h('strong', {}, t), h('span', {}, d));
  return h('div', { class: 'empty' },
    h('h3', {}, 'Paste a response to get started'),
    h('p', {}, 'Paste just the JSON body, or the whole response with its status line and headers. You will get:'),
    h('ul', { class: 'gets' },
      item('What happened', 'in one plain sentence, even when the status says 200 but the body says it failed.'),
      item('What to check next', 'a checklist for this exact error.'),
      item('What the headers mean', 'rate limits, when to retry, and the request ID for support.'),
      item('What the fields mean', 'dates, amounts in kobo or cents, tokens and pagination.')),
    h('p', { class: 'tip' }, 'Tip: ', h('code', {}, 'curl -i <url>'), ' prints the whole response. ', h('code', {}, 'curl -v'), ' output works too.'));
}

// ---------- compare

function compareNodes(c) {
  const count = (c.status ? 1 : 0) + c.headers.length + c.body.length;
  const nodes = [h('div', { class: `verdict ${count ? 'warn' : 'info'}` },
    h('span', { class: `pill ${count ? 'warn' : 'info'}` }, `${count} difference${count === 1 ? '' : 's'}`),
    h('h3', {}, count ? 'What is different in the failing response' : 'No meaningful differences found'),
    h('p', { class: 'summary' }, count
      ? 'Timestamps, request IDs and other values that change on every request are ignored. List items are matched by their id.'
      : 'The two responses are the same apart from timestamps and request IDs, so the problem is probably in the request, or in what your code does after the response arrives.'))];

  if (c.hints.length) nodes.push(h('div', { class: 'todo' }, h('h4', {}, 'Likely causes'), h('ul', { class: 'causes' }, c.hints.map((x) => h('li', {}, x)))));

  if (c.status || c.headers.length) {
    const rows = [];
    if (c.status) rows.push(['status', c.status.before ?? '(none)', c.status.after ?? '(none)']);
    for (const x of c.headers) rows.push([x.name, x.before ?? '(none)', x.after ?? '(none)']);
    nodes.push(section('Status and headers', rows.length,
      h('div', { class: 'scroll' }, h('table', { class: 'diff' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Working'), h('th', {}, 'Failing'))),
        h('tbody', {}, rows.map(([n, a, b]) => h('tr', {}, h('td', { class: 'path' }, n), h('td', {}, clip(String(a), 80)), h('td', {}, clip(String(b), 80)))))))));
  }
  if (c.body.length) {
    const label = { added: 'Added', removed: 'Missing', changed: 'Changed', type_changed: 'Type changed' };
    nodes.push(section('Body', c.body.length,
      h('div', { class: 'scroll' }, h('table', { class: 'diff' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Change'), h('th', {}, 'Path'), h('th', {}, 'Working'), h('th', {}, 'Failing'))),
        h('tbody', {}, c.body.map((d) => h('tr', {},
          h('td', { class: 'kind' }, h('span', { class: `badge ${d.type}` }, label[d.type])),
          h('td', { class: 'path' }, d.path),
          h('td', {}, d.before === undefined ? '—' : clip(JSON.stringify(d.before), 60)),
          h('td', {}, d.after === undefined ? '—' : clip(JSON.stringify(d.after), 60)))))))));
  }
  if (c.bad.verdict) {
    nodes.push(h('div', { class: 'divider' }, 'The failing response on its own'));
    nodes.push(...reportNodes(c.bad));
  }
  return nodes;
}

// ---------- run

function run() {
  const opts = { request: els.request.value };
  let nodes;
  if (state.mode === 'explain') {
    const r = explain(els.response.value, opts);
    state.markdown = r.verdict ? toMarkdown(r) : '';
    nodes = r.verdict ? reportNodes(r) : [emptyState()];
  } else {
    const hasBoth = els.working.value.trim() && els.failing.value.trim();
    if (!hasBoth) {
      state.markdown = '';
      nodes = [h('div', { class: 'empty' }, h('h3', {}, 'Paste both responses'),
        h('p', {}, 'Paste a response from when it worked and one from when it broke. You will see exactly what changed, and an explanation of the failing one.'))];
    } else {
      const c = compare(els.working.value, els.failing.value, opts);
      state.markdown = compareToMarkdown(c);
      nodes = compareNodes(c);
    }
  }
  els.output.replaceChildren(...nodes);
  els.copy.hidden = !state.markdown;
}

let timer;
const schedule = () => { clearTimeout(timer); timer = setTimeout(run, 200); };

// ---------- events

function setMode(mode) {
  state.mode = mode;
  $('#tab-explain').setAttribute('aria-selected', String(mode === 'explain'));
  $('#tab-compare').setAttribute('aria-selected', String(mode === 'compare'));
  $('#panel-explain').hidden = mode !== 'explain';
  $('#panel-compare').hidden = mode !== 'compare';
  run();
}
$('#tab-explain').addEventListener('click', () => setMode('explain'));
$('#tab-compare').addEventListener('click', () => setMode('compare'));

for (const el of [els.request, els.response, els.working, els.failing]) el.addEventListener('input', schedule);

$('#exampleList').append(...EXAMPLES.map((ex) => h('button', {
  type: 'button',
  onclick: () => {
    els.request.value = ex.request;
    els.response.value = ex.response();
    run();
    els.output.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  },
}, h('span', { class: `sc s${String(ex.status)[0]}` }, ex.status), ex.label)));

$('#compareExample').addEventListener('click', () => {
  els.request.value = COMPARE_EXAMPLE.request;
  els.working.value = COMPARE_EXAMPLE.working;
  els.failing.value = COMPARE_EXAMPLE.failing;
  run();
});

document.addEventListener('click', (e) => {
  const clear = e.target.closest('[data-clear]')?.dataset.clear;
  if (clear) { els[clear].value = ''; run(); els[clear].focus(); }
  const file = e.target.closest('[data-file]')?.dataset.file;
  if (file) { fileTarget = file; els.fileInput.click(); }
});

let fileTarget = null;
async function loadFile(f, target) {
  if (!f || !target) return;
  if (f.size > 10 * 1024 * 1024) return toast('That file is over 10 MB. Try a smaller one.');
  els[target].value = await f.text();
  run();
}
els.fileInput.addEventListener('change', () => { loadFile(els.fileInput.files[0], fileTarget); els.fileInput.value = ''; });

for (const id of ['response', 'working', 'failing']) {
  const pane = els[id].closest('.pane');
  pane.addEventListener('dragover', (e) => { e.preventDefault(); pane.classList.add('drop'); });
  pane.addEventListener('dragleave', () => pane.classList.remove('drop'));
  pane.addEventListener('drop', (e) => { e.preventDefault(); pane.classList.remove('drop'); loadFile(e.dataTransfer.files[0], id); });
}

let toastTimer;
function toast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 1800);
}

els.copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(state.markdown);
    toast('Copied as Markdown');
  } catch {
    toast('Copy failed. Your browser blocked clipboard access.');
  }
});

// Webhook Inspector opens a body here as #body=<base64url>. The part after # never reaches a server.
function readBodyFromLink() {
  const m = location.hash.match(/^#body=([A-Za-z0-9_-]+)$/);
  if (!m) return;
  try {
    const bin = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
    els.response.value = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch { /* not a valid link: start empty */ }
  history.replaceState(null, '', location.pathname + location.search);
}

readBodyFromLink();
run();
