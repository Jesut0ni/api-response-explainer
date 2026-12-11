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

const ICON = { error: '✕', warn: '!', success: '✓', info: 'i' };
const clip = (s, n = 160) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const show = (v) => (typeof v === 'string' ? v : JSON.stringify(v));

// Links only to http(s) addresses, so a crafted response can't produce a javascript: link.
function link(url, text = url) {
  return /^https?:\/\//i.test(url) ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : text;
}

// ---------- report pieces

function verdictBlock(r) {
  const v = r.verdict;
  return h('div', { class: `verdict ${v.tone}` },
    h('h3', {}, h('span', { class: 'icon', 'aria-hidden': 'true' }, ICON[v.tone]), v.headline),
    h('p', {}, v.summary),
    r.retry && h('p', { class: 'retry' }, h('strong', {}, 'Retrying: '), r.retry),
    r.request?.url && h('p', { class: 'req' }, `${r.request.method ? r.request.method + ' ' : ''}${r.request.url}`),
  );
}

function listBlock(title, items) {
  if (!items.length) return null;
  return h('div', { class: 'block' }, h('h4', {}, title), h('ul', {}, items.map((c) => h('li', {}, c))));
}

let checkId = 0;
function checklistBlock(checks) {
  if (!checks.length) return null;
  return h('div', { class: 'block' },
    h('h4', {}, 'What to check next'),
    h('ol', { class: 'checklist' }, checks.map((c) => {
      const id = `chk-${++checkId}`;
      return h('li', {}, h('input', { type: 'checkbox', id }), h('label', { for: id }, c));
    })));
}

function errorBlock(e) {
  if (!e) return null;
  const rows = [['Format', e.format]];
  if (e.code) rows.push(['Code', h('code', {}, e.code)]);
  if (e.type) rows.push(['Type', h('code', {}, e.type)]);
  if (e.message) rows.push(['Message', e.message]);
  for (const d of e.details || []) rows.push([d.label, h('code', {}, d.value)]);
  if (e.extra) rows.push(['Note', e.extra]);
  if (e.docs) rows.push(['Docs', link(e.docs)]);
  return h('div', { class: 'block' },
    h('h4', {}, 'Error details'),
    h('dl', { class: 'details' }, rows.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    e.fields.length > 0 && h('div', { class: 'items', style: 'margin-top:12px' }, e.fields.map((f) => h('div', { class: 'item' },
      h('span', { class: 'tag error' }, f.field ? 'Field' : 'Error'),
      h('div', {}, f.field && h('code', {}, f.field), h('p', {}, f.message || '(no message)'))))),
  );
}

function headersBlock(hd) {
  if (!hd.notable.length && !hd.other.length) return null;
  return h('div', { class: 'block' },
    h('h4', {}, 'Headers'),
    hd.notable.length > 0 && h('div', { class: 'items' }, hd.notable.map((x) => h('div', { class: 'item' },
      h('span', { class: `tag ${x.tone || ''}` }, x.title),
      h('div', {}, h('div', { class: 'where' }, h('code', {}, x.name), h('span', { class: 'val mono' }, clip(x.value, 120))), h('p', {}, x.text))))),
    hd.other.length > 0 && h('details', { class: 'more' },
      h('summary', {}, `${hd.notable.length ? 'Other headers' : 'Headers'} (${hd.other.length})`),
      h('table', {}, h('tbody', {}, hd.other.map((x) => h('tr', {}, h('td', { class: 'mono' }, x.name), h('td', { class: 'mono' }, clip(x.value, 200))))))),
  );
}

function fieldsBlock(f) {
  if (!f.fields.length) return null;
  return h('div', { class: 'block' },
    h('h4', {}, 'Fields worth knowing about ', h('span', { class: 'count' }, `(${f.fields.length}${f.truncated ? '+' : ''})`)),
    h('div', { class: 'items' }, f.fields.map((x) => {
      const hide = x.title === 'Secret' || x.title === 'Token';
      return h('div', { class: 'item' },
        h('span', { class: `tag ${x.tone || ''}` }, x.title),
        h('div', {},
          h('div', { class: 'where' }, h('code', {}, x.path), x.value !== undefined && !hide && h('span', { class: 'val mono' }, clip(show(x.value), 80))),
          h('p', {}, x.text)));
    })));
}

function notes(r) {
  return r.notes.map((n) => h('div', { class: `note ${n.tone}` }, n.text));
}

function reportNodes(r) {
  return [
    verdictBlock(r),
    ...notes(r),
    listBlock('Why it may have failed', r.causes),
    checklistBlock(r.checks),
    errorBlock(r.error),
    headersBlock(r.headers),
    fieldsBlock(r.fields),
  ].filter(Boolean);
}

function emptyState() {
  return h('div', { class: 'empty' },
    h('h3', {}, 'Paste a response to get started'),
    h('p', {}, 'You will get a plain-English explanation of what happened, why it may have failed, what to check next, and what the headers and fields mean.'),
    h('p', {}, 'Paste just the JSON body, or the full response with its status line and headers for a fuller explanation. ', h('code', {}, 'curl -i'), ' prints all of it.'),
    h('p', {}, 'Or click one of the examples.'));
}

// ---------- compare pieces

function compareNodes(c) {
  const nodes = [];
  const anyDiff = c.status || c.headers.length || c.body.length;
  nodes.push(h('div', { class: `verdict ${anyDiff ? 'warn' : 'info'}` },
    h('h3', {}, h('span', { class: 'icon', 'aria-hidden': 'true' }, anyDiff ? '!' : 'i'),
      anyDiff ? 'What is different in the failing response' : 'No meaningful differences found'),
    h('p', {}, anyDiff
      ? 'Timestamps, request IDs and other values that change on every request are ignored. List items are matched by their id.'
      : 'The two responses are the same apart from timestamps and request IDs, so the problem is probably in what happens after the response arrives, or in the request itself.')));
  if (c.hints.length) nodes.push(listBlock('Likely causes', c.hints));
  if (c.status || c.headers.length) {
    const rows = [];
    if (c.status) rows.push(['status', c.status.before ?? '(none)', c.status.after ?? '(none)']);
    for (const x of c.headers) rows.push([x.name, x.before ?? '(none)', x.after ?? '(none)']);
    nodes.push(h('div', { class: 'block' }, h('h4', {}, 'Status and header differences'),
      h('table', { class: 'diff' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Working'), h('th', {}, 'Failing'))),
        h('tbody', {}, rows.map(([n, a, b]) => h('tr', {}, h('td', { class: 'mono' }, n), h('td', { class: 'mono' }, clip(String(a), 80)), h('td', { class: 'mono' }, clip(String(b), 80))))))));
  }
  if (c.body.length) {
    const label = { added: 'Added', removed: 'Missing', changed: 'Changed', type_changed: 'Type changed' };
    nodes.push(h('div', { class: 'block' }, h('h4', {}, 'Body differences ', h('span', { class: 'count' }, `(${c.body.length})`)),
      h('table', { class: 'diff' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Change'), h('th', {}, 'Path'), h('th', {}, 'Working'), h('th', {}, 'Failing'))),
        h('tbody', {}, c.body.map((d) => h('tr', {},
          h('td', {}, h('span', { class: `badge ${d.type}` }, label[d.type])),
          h('td', { class: 'mono' }, d.path),
          h('td', { class: 'mono' }, d.before === undefined ? '—' : clip(JSON.stringify(d.before), 60)),
          h('td', { class: 'mono' }, d.after === undefined ? '—' : clip(JSON.stringify(d.after), 60))))))));
  }
  if (c.bad.verdict) {
    nodes.push(h('div', { class: 'block' }, h('h4', {}, 'The failing response on its own')));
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
}, ex.label)));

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

run();
