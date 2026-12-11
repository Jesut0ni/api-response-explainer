// Turns a report into Markdown for a bug report, pull request or chat message.

const clip = (s, n = 120) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const val = (v) => clip(typeof v === 'string' ? v : JSON.stringify(v));

// Inline code that survives backticks and table pipes.
function code(s) {
  s = String(s).replace(/\|/g, '\\|');
  return s.includes('`') ? '`` ' + s + ' ``' : '`' + s + '`';
}

export function toMarkdown(r) {
  if (!r.verdict) return '';
  const out = [`## ${r.verdict.headline}`, '', r.verdict.summary];
  if (r.request?.url) out.push('', `Request: ${code(`${r.request.method ? r.request.method + ' ' : ''}${r.request.url}`)}`);

  if (r.causes.length) out.push('', '### Why it may have failed', '', ...r.causes.map((c) => `- ${c}`));
  if (r.checks.length) out.push('', '### What to check next', '', ...r.checks.map((c, i) => `${i + 1}. ${c}`));
  if (r.retry) out.push('', `**Retrying:** ${r.retry}`);

  const e = r.error;
  if (e) {
    out.push('', '### Error details', '', `- Format: ${e.format}`);
    if (e.code) out.push(`- Code: ${code(e.code)}`);
    if (e.type) out.push(`- Type: ${code(e.type)}`);
    if (e.message) out.push(`- Message: ${e.message}`);
    for (const d of e.details || []) out.push(`- ${d.label}: ${code(d.value)}`);
    for (const f of e.fields) out.push(`- Field ${f.field ? code(f.field) : ''}: ${f.message}`.replace('Field : ', 'Error: '));
    if (e.docs) out.push(`- Docs: ${e.docs}`);
  }

  if (r.headers.notable.length) {
    out.push('', '### Headers', '');
    for (const h of r.headers.notable) out.push(`- **${h.title}** (${code(h.name)}): ${h.text}`);
  }
  if (r.fields.fields.length) {
    out.push('', '### Fields', '');
    for (const f of r.fields.fields) out.push(`- **${f.title}** ${code(f.path)}${f.value !== undefined && f.title !== 'Secret' && f.title !== 'Token' ? ` = ${code(val(f.value))}` : ''}: ${f.text}`);
  }
  for (const n of r.notes) out.push('', `> ${n.text}`);
  return out.join('\n');
}

export function compareToMarkdown(c) {
  const out = ['## Working vs failing response', ''];
  if (c.hints.length) out.push(...c.hints.map((h) => `- ${h}`), '');
  if (c.status) out.push(`Status: ${c.status.before ?? '?'} → ${c.status.after ?? '?'}`, '');
  if (c.headers.length) {
    out.push('### Header differences', '');
    for (const h of c.headers) out.push(`- ${code(h.name)}: ${h.before === null ? '(none)' : code(h.before)} → ${h.after === null ? '(none)' : code(h.after)}`);
    out.push('');
  }
  if (c.body.length) {
    out.push('### Body differences', '', '| Change | Path | Working | Failing |', '|---|---|---|---|');
    const label = { added: 'Added', removed: 'Removed', changed: 'Changed', type_changed: 'Type changed' };
    for (const d of c.body) {
      out.push(`| ${label[d.type]} | ${code(d.path)} | ${d.before === undefined ? '' : code(val(d.before))} | ${d.after === undefined ? '' : code(val(d.after))} |`);
    }
  }
  if (c.bad.verdict) out.push('', toMarkdown(c.bad).replace(/^## /, '### Failing response: '));
  return out.join('\n');
}
