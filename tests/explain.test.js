// Run with:  node tests/explain.test.js
// No Node on macOS? See README for running these with the built-in JavaScriptCore.
import { parseResponse, parseRequestLine, hostOf } from '../src/parse.js';
import { explain, compare } from '../src/explain.js';
import { statusInfo } from '../src/knowledge/status.js';
import { parseReset, parseRetryAfter, explainHeaders } from '../src/knowledge/headers.js';
import { detectError } from '../src/knowledge/errors.js';
import { explainFields, decodeJwt } from '../src/knowledge/fields.js';
import { EXAMPLES, COMPARE_EXAMPLE } from '../src/examples.js';
import { toMarkdown } from '../src/report.js';

const log = globalThis.console?.log ?? globalThis.print;
let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; } catch (e) { failures.push(`✗ ${name}\n    ${e.message}`); }
}
function eq(actual, expected, msg = '') {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${msg}\n    expected ${JSON.stringify(expected)}\n    got      ${JSON.stringify(actual)}`);
}
function ok(cond, msg) { if (!cond) throw new Error(msg); }
const has = (list, re) => list.some((s) => re.test(s));
const NOW = Date.UTC(2026, 11, 11, 10, 0, 0);

// ---------------------------------------------------------------- parsing

test('body only', () => {
  const p = parseResponse('{"a":1}');
  eq([p.status, p.format, p.json], [null, 'body', { a: 1 }]);
});

test('raw HTTP response with CRLF line endings', () => {
  const p = parseResponse('HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\n\r\n{"error":"nope"}');
  eq([p.status, p.statusText, p.headers, p.json], [404, 'Not Found', [{ name: 'content-type', value: 'application/json' }], { error: 'nope' }]);
});

test('HTTP/2 status line without a reason phrase', () => {
  eq(parseResponse('HTTP/2 429\nretry-after: 30\n\n{}').status, 429);
});

test('curl -i with 100 Continue keeps the final response', () => {
  const p = parseResponse('HTTP/1.1 100 Continue\n\nHTTP/1.1 201 Created\nLocation: /x/1\n\n{"id":1}');
  eq([p.status, p.headers.length, p.json], [201, 1, { id: 1 }]);
});

test('curl -v output: request, last response, body', () => {
  const v = [
    '*   Trying 1.2.3.4:443...',
    '> POST /v1/charges HTTP/2',
    '> Host: api.stripe.com',
    '> authorization: Bearer sk_test_xxx',
    '>',
    '< HTTP/2 402',
    '< content-type: application/json',
    '<',
    '{"error":{"type":"card_error","code":"card_declined","message":"Declined"}}',
    '* Connection #0 left intact',
  ].join('\n');
  const p = parseResponse(v);
  eq([p.format, p.status, p.request], ['curl-verbose', 402, { method: 'POST', url: 'https://api.stripe.com/v1/charges' }]);
  eq(p.json.error.code, 'card_declined');
});

test('invalid JSON body is kept as text', () => {
  const p = parseResponse('HTTP/1.1 200 OK\n\n{"a":');
  ok(p.json === undefined && p.jsonError, 'expected a JSON error');
});

test('host names are read from URLs', () => {
  eq(hostOf('https://API.withmono.com/v3/x?y=1'), 'api.withmono.com');
  eq(hostOf('http://user:pw@localhost:8080/a'), 'localhost');
  eq(hostOf('/relative/path'), null);
});

test('request line parsing', () => {
  eq(parseRequestLine('post https://x.io/a'), { method: 'POST', url: 'https://x.io/a' });
  eq(parseRequestLine('https://x.io/a'), { method: null, url: 'https://x.io/a' });
  eq(parseRequestLine('hello'), null);
});

// ---------------------------------------------------------------- knowledge

test('status info for known, unknown-in-class and invalid codes', () => {
  eq(statusInfo(401).name, 'Unauthorized');
  eq(statusInfo(299).kind, 'success');
  ok(statusInfo(299).unknown, '299 should be marked unknown');
  eq(statusInfo(99), null);
});

test('rate limit reset: unix seconds, milliseconds, and seconds from now', () => {
  eq(parseReset('1800000000', NOW).getTime(), 1800000000 * 1000);
  eq(parseReset('1800000000000', NOW).getTime(), 1800000000000);
  eq(parseReset('60', NOW).getTime(), NOW + 60000);
});

test('Retry-After: seconds and HTTP date', () => {
  eq(parseRetryAfter('120', NOW).seconds, 120);
  eq(parseRetryAfter(new Date(NOW + 300000).toUTCString(), NOW).seconds, 300);
});

test('WWW-Authenticate invalid_token is explained', () => {
  const h = explainHeaders([{ name: 'www-authenticate', value: 'Bearer realm="api", error="invalid_token", error_description="The access token expired"' }], { now: NOW });
  ok(/token is invalid/.test(h.notable[0].text) && /access token expired/.test(h.notable[0].text), h.notable[0].text);
});

test('rate limit headers are combined into one explanation', () => {
  const h = explainHeaders([
    { name: 'x-ratelimit-limit', value: '60' }, { name: 'x-ratelimit-remaining', value: '0' }, { name: 'x-ratelimit-reset', value: String(NOW / 1000 + 600) },
  ], { now: NOW });
  eq(h.notable.length, 1);
  ok(/0 of 60/.test(h.notable[0].text) && /in 10 minutes/.test(h.notable[0].text) && h.notable[0].tone === 'error', h.notable[0].text);
  eq(h.other, []);
});

test('error formats are told apart', () => {
  const f = (json, host) => detectError({ json, host })?.format;
  eq(f({ error: { type: 'card_error', code: 'card_declined' } }), 'Stripe');
  eq(f({ error: { code: 403, message: 'x', status: 'PERMISSION_DENIED' } }, 'sheets.googleapis.com'), 'Google API');
  eq(f({ type: 'https://x.io/probs/out-of-credit', title: 'Out of credit', status: 403, detail: 'Balance is 30' }), 'Problem Details (RFC 9457)');
  eq(f({ errors: [{ status: '422', title: 'Invalid', source: { pointer: '/data/attributes/email' } }] }), 'JSON:API');
  eq(f({ errors: [{ message: 'x' }], data: null }), 'GraphQL');
  eq(f({ error: 'invalid_grant' }), 'OAuth 2.0');
  eq(f({ ok: false, error: 'channel_not_found' }, 'slack.com'), 'Slack');
  eq(f({ message: 'Bad credentials', documentation_url: 'https://docs.github.com/rest' }), 'GitHub');
  eq(f({ status: false, message: 'Invalid key' }, 'api.paystack.co'), 'Paystack');
  eq(f({ status: 'error', message: 'Invalid authorization key', data: null }, 'api.flutterwave.com'), 'Flutterwave');
  eq(f({ detail: [{ loc: ['body', 'email'], msg: 'field required', type: 'value_error.missing' }] }), 'Generic error');
});

test('a successful body with a message is not treated as an error', () => {
  const d = detectError({ json: { status: true, message: 'Authorization URL created', data: {} } });
  eq(d.failed, false);
  eq(detectError({ json: { id: 1, name: 'x' } }), null);
  const m = detectError({ json: { message: 'Order created', id: 5 } });
  ok(!m || m.failed === false, 'plain message should not be a failure');
});

test('validation field errors are collected', () => {
  const fields = (json) => detectError({ json }).fields;
  eq(fields({ message: 'Invalid', errors: { email: ['has already been taken'] } }), [{ field: 'email', message: 'has already been taken' }]);
  eq(fields({ detail: [{ loc: ['body', 'user', 'email'], msg: 'field required' }] }), [{ field: 'user.email', message: 'field required' }]);
});

test('amounts: minor units for Paystack, ambiguous for unknown APIs, as-is for zero-decimal currencies', () => {
  const a = (json, host) => explainFields(json, { host, now: NOW }).fields.find((f) => f.title === 'Amount').text;
  ok(/45,500/.test(a({ amount: 4550000, currency: 'NGN' }, 'api.paystack.co')) && /kobo/.test(a({ amount: 4550000, currency: 'NGN' }, 'api.paystack.co')), a({ amount: 4550000, currency: 'NGN' }, 'api.paystack.co'));
  ok(/^Either/.test(a({ total: 4550, currency: 'USD' })), a({ total: 4550, currency: 'USD' }));
  ok(/no smaller unit/.test(a({ amount: 5000, currency: 'JPY' })), a({ amount: 5000, currency: 'JPY' }));
});

test('timestamps: ISO strings and unix seconds under time-like keys only', () => {
  const f = explainFields({ created_at: '2026-12-11T09:00:00Z', exp: 1765447200, count: 1765447200 }, { now: NOW }).fields;
  eq(f.map((x) => x.path), ['$.created_at', '$.exp']);
  ok(/1 hour ago/.test(f[0].text), f[0].text);
});

test('JWTs are decoded and expiry is checked', () => {
  const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const tok = `${b64({ alg: 'RS256' })}.${b64({ sub: 'usr_1', exp: NOW / 1000 - 3600 })}.sig`;
  eq(decodeJwt(tok).payload.sub, 'usr_1');
  const r = explainFields({ access_token: tok }, { now: NOW });
  ok(/EXPIRED/.test(r.fields[0].text) && r.flags.secret, r.fields[0].text);
});

test('JWTs with long, non-English content decode correctly', () => {
  const utf8b64 = (str) => btoa(unescape(encodeURIComponent(str))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const payload = { name: 'Adéwálé Ọ̀rẹ́ 🚀', scope: 'read '.repeat(200).trim() };
  const tok = `${utf8b64(JSON.stringify({ alg: 'HS256' }))}.${utf8b64(JSON.stringify(payload))}.sig`;
  eq(decodeJwt(tok).payload, payload);
});

test('secret keys are flagged', () => {
  const r = explainFields({ key: 'sk_live_abcdef123' }, { now: NOW });
  eq([r.fields[0].title, r.flags.secret], ['Secret', true]);
});

test('pagination is summarised once per object', () => {
  const f = explainFields({ data: [], meta: { page: 2, total_pages: 7, per_page: 20, total: 134 } }, { now: NOW }).fields;
  const pg = f.filter((x) => x.title === 'Pagination');
  eq(pg.length, 1);
  ok(/Page 2 of 7/.test(pg[0].text) && /134 results/.test(pg[0].text), pg[0].text);
});

// ---------------------------------------------------------------- full reports

const run = (id) => {
  const ex = EXAMPLES.find((e) => e.id === id);
  return explain(ex.response(), { request: ex.request });
};

test('example: invalid Paystack key', () => {
  const r = run('paystack-key');
  eq(r.verdict.tone, 'error');
  ok(/401 Unauthorized/.test(r.verdict.headline), r.verdict.headline);
  ok(/"Invalid key"/.test(r.verdict.summary), r.verdict.summary);
  ok(has(r.checks, /sk_test_/), 'expected test/live key check');
  ok(r.headers.notable.some((h) => h.title === 'Request ID'), 'expected request id');
});

test('example: GraphQL failure hidden behind 200', () => {
  const r = run('graphql-200');
  eq(r.verdict.tone, 'error');
  ok(/even though the status is 200/.test(r.verdict.headline), r.verdict.headline);
  ok(r.error.graphql.partial, 'partial data expected');
  eq(r.error.fields, [{ field: 'orders', message: 'You must be logged in to view orders.' }]);
});

test('example: GitHub rate limit reported as 403', () => {
  const r = run('github-rate');
  ok(/rate limit is used up/.test(r.causes[0]), r.causes[0]);
  eq(r.error.format, 'GitHub');
});

test('example: Stripe card declined', () => {
  const r = run('stripe-declined');
  ok(/insufficient funds|enough funds/i.test(r.verdict.summary), r.verdict.summary);
  eq(r.error.docs, 'https://stripe.com/docs/error-codes/card-declined');
});

test('example: validation errors list each field', () => {
  eq(run('validation').error.fields.map((f) => f.field), ['email', 'phone']);
});

test('example: OAuth invalid_grant', () => {
  const r = run('oauth');
  ok(has(r.checks, /single-use/), 'expected single-use check');
});

test('example: nginx 502 HTML page', () => {
  const r = run('html-502');
  eq([r.html.source, r.html.title], ['nginx', '502 Bad Gateway']);
  ok(/nginx rather than from the API/.test(r.causes[0]), r.causes[0]);
  eq(r.retry.startsWith('Usually temporary'), true);
});

test('example: successful Paystack payment', () => {
  const r = run('paystack-ok');
  eq(r.verdict.tone, 'success');
  ok(/Verification successful/.test(r.verdict.summary), r.verdict.summary);
  const titles = r.fields.fields.map((f) => f.title);
  for (const t of ['Mode', 'Status', 'Amount', 'Processor message', 'Date and time']) ok(titles.includes(t), `missing ${t}: ${titles}`);
  ok(r.fields.fields.find((f) => f.title === 'Amount').text.includes('45,500'), 'amount in naira');
  ok(r.notes.some((n) => /personal data/.test(n.text)), 'personal data note expected');
});

test('body only, no error', () => {
  const r = explain('{"id": 1}');
  eq(r.verdict.tone, 'info');
});

test('empty input gives no verdict', () => {
  eq(explain('   ').verdict, null);
});

test('compare: working vs failing finds type change, null customer and deprecation', () => {
  const c = compare(COMPARE_EXAMPLE.working, COMPARE_EXAMPLE.failing, { request: COMPARE_EXAMPLE.request });
  eq(c.status, null);
  eq(c.body.map((x) => [x.type, x.path]), [['type_changed', '$.data.total'], ['type_changed', '$.data.customer']]);
  eq(c.headers.map((h) => h.name), ['deprecation']);
  ok(c.hints.some((h) => /changed type/.test(h)), c.hints.join(' | '));
});

test('compare: the failing response\'s own message comes first', () => {
  const c = compare('{"status":"successful","message":"Lookup successful","data":{"name":"x"}}',
    '{"status":"failed","message":"Invalid account number provided"}');
  ok(/^The failing response says: "Invalid account number provided"/.test(c.hints[0]), c.hints.join(' | '));
  eq(c.body.map((x) => [x.type, x.path]), [['changed', '$.status'], ['changed', '$.message'], ['removed', '$.data']]);
});

test('Mono-style failure: honest label, fallback checks, personal data warning', () => {
  const body = '{"status":"failed","timestamp":"2026-12-11T13:52:14.637Z","message":"Invalid account number provided"}';
  const r = explain(body);
  eq(r.error.format, 'Status + message');
  eq(explain(body, { request: 'POST https://api.withmono.com/v3/lookup/account-number' }).error.format, 'Mono');
  eq(explain('{"status":"error","message":"x"}').error.format, 'Status + message (the format Flutterwave uses)');
  ok(r.checks.length === 3 && /Invalid account number provided/.test(r.checks[0]), r.checks.join(' | '));
  const ok2 = explain('{"status":"successful","message":"Lookup successful","data":{"bvn":"22000000058","account_number":"2050102826"}}');
  eq(ok2.verdict.tone, 'info');
  ok(ok2.notes.some((n) => /personal data/.test(n.text)), 'expected personal data note');
});

test('markdown report', () => {
  const md = toMarkdown(run('paystack-key'));
  ok(md.startsWith('## The request was rejected: 401 Unauthorized'), md.slice(0, 80));
  ok(md.includes('### What to check next') && md.includes('1. '), md);
});

for (const f of failures) log(f);
log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) throw new Error('tests failed');
