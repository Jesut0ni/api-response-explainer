// Turns a pasted response into a report: verdict, causes, checks, headers and fields.
import { parseResponse, header, parseRequestLine, hostOf } from './parse.js';
import { statusInfo, RETRY_TEXT } from './knowledge/status.js';
import { explainHeaders } from './knowledge/headers.js';
import { detectError, htmlError } from './knowledge/errors.js';
import { explainFields } from './knowledge/fields.js';
import { diff } from './diff.js';

const uniq = (list) => [...new Set(list.filter(Boolean))];

export function explain(text, { request = null, now = Date.now() } = {}) {
  const parsed = parseResponse(text);
  const req = parseRequestLine(request) || parsed.request;
  const host = req ? hostOf(req.url) : null;
  const contentType = header(parsed, 'content-type') || '';
  const status = statusInfo(parsed.status);
  const html = parsed.json === undefined ? htmlError(parsed.body) : null;
  const detected = parsed.json !== undefined ? detectError({ json: parsed.json, host, contentType }) : null;
  const error = detected && detected.failed ? detected : null;
  const headers = explainHeaders(parsed.headers, { now, isApi: true });
  const fields = parsed.json !== undefined ? explainFields(parsed.json, { host, now }) : { fields: [], flags: {} };

  const r = {
    parsed, request: req, host, status, error, html, headers, fields,
    apiMessage: detected && !detected.failed ? detected.message : null,
    verdict: null, causes: [], checks: [], retry: null, notes: [],
  };

  if (!parsed.body && !parsed.status) return r;

  const code = parsed.status;
  const failedByStatus = code >= 400;
  const hidden = !!error && code !== null && code < 400;
  const failed = failedByStatus || !!error;

  // ---------- verdict
  const said = error?.message ? `The API says: "${error.message}".` : '';
  if (code === null) {
    r.verdict = error
      ? { tone: 'error', headline: 'The response says the request failed', short: 'The response says the request failed', summary: uniq([error.explain, said]).join(' ') }
      : { tone: 'info', headline: 'No error found in this response', short: 'No error found in this response', summary: uniq([r.apiMessage ? `The API says: "${r.apiMessage}".` : null, 'No status line was included, so this is based on the body alone. Paste the full response (for example, the output of curl -i) to get the status code and headers explained too.']).join(' ') };
  } else if (hidden) {
    r.verdict = { tone: 'error', headline: `The request failed, even though the status is ${code} ${status?.name || ''}`.trim(),
      short: 'It failed, even though the status says success',
      summary: uniq(['The HTTP status says success, but the body says it failed. Some APIs report errors this way, so always check the body, not just the status code.', error.explain, said]).join(' ') };
  } else if (code >= 500) {
    r.verdict = { tone: 'error', headline: `The server failed: ${code} ${status.name}`, short: 'The server failed', summary: uniq([status.meaning, error?.explain, said]).join(' ') };
  } else if (code >= 400) {
    r.verdict = { tone: 'error', headline: `The request was rejected: ${code} ${status.name}`, short: 'The request was rejected', summary: uniq([status.meaning, error?.explain, said]).join(' ') };
  } else if (code >= 300) {
    r.verdict = { tone: 'warn', headline: `Redirected: ${code} ${status.name}`, short: 'You were redirected', summary: status.meaning };
  } else if (status) {
    r.verdict = { tone: 'success', headline: `It worked: ${code} ${status.name}`, short: 'It worked', summary: uniq([status.meaning, r.apiMessage ? `The API says: "${r.apiMessage}".` : null]).join(' ') };
  } else {
    r.verdict = { tone: 'info', headline: `Status ${code}`, short: 'An unrecognised status code', summary: 'This is not a standard HTTP status code.' };
  }

  // ---------- causes and checks
  if (failed) {
    if (error) r.causes.push(...error.causes);
    if (status && failedByStatus) r.causes.push(...(status.causes || []));
    if (error) r.checks.push(...error.checks);
    if (status && (failedByStatus || code >= 300)) r.checks.push(...(status.checks || []));
  } else if (status?.checks) {
    r.checks.push(...status.checks);
  }

  if (html) {
    const where = html.source ? `${html.source}` : 'a web server, proxy or CDN';
    r.causes.unshift(`The body is an HTML page${html.title ? ` titled "${html.title}"` : ''}, not JSON. It most likely came from ${where} rather than from the API itself.`);
    r.checks.push('Check that the URL points to the API host and path, not the website.', 'If the page comes from a firewall or CDN, your request may have been blocked before it reached the API.');
  }

  const rem = header(parsed, 'x-ratelimit-remaining') ?? header(parsed, 'ratelimit-remaining');
  if (rem !== null && Number(rem) === 0 && code !== 429) {
    r.causes.unshift('Your rate limit is used up (remaining: 0). This is likely the real reason, whatever the status code says.');
  }

  // Unknown error codes still deserve a starting point.
  if (failed && !r.checks.length) {
    r.checks.push(
      error?.message ? `Read the API's message closely: "${error.message}". It usually names the exact field or value that is wrong.` : 'Look for an error or message field in the body. It usually names the problem.',
      'Check the request against the API documentation: the URL, method, headers and every field in the body.',
      'Try the same request with known-good test data from the documentation, to tell a data problem from a code problem.',
    );
  }

  if (failed && fields.flags.testMode !== null && fields.flags.testMode !== undefined) {
    r.checks.push(`This was created in ${fields.flags.testMode ? 'test' : 'live'} mode. Make sure every call uses keys for the same mode.`);
  }

  if (parsed.body && parsed.json === undefined && !html) {
    if (/json/i.test(contentType)) r.notes.push({ tone: 'warn', text: `The Content-Type says JSON, but the body is not valid JSON (${parsed.jsonError}). The response may be cut off, or the server sent something else by mistake.` });
    else r.notes.push({ tone: 'info', text: 'The body is not JSON, so field explanations are not available.' });
  }
  if (fields.flags.secret) r.notes.push({ tone: 'error', text: 'This response contains a secret key or token. Remove it before you share this response anywhere.' });
  if (fields.flags.personal) r.notes.push({ tone: 'warn', text: 'This response contains personal data, such as names, emails, phone numbers, account numbers or ID numbers (like a BVN). Redact it before sharing.' });

  if (failed && status && RETRY_TEXT[status.retry]) r.retry = RETRY_TEXT[status.retry];
  else if (hidden) r.retry = RETRY_TEXT.no;

  r.causes = uniq(r.causes);
  r.checks = uniq(r.checks);
  return r;
}

// ---------- working vs failing

// Fields that differ between any two requests and are never the reason one failed.
export const NOISE = ['request_id', 'requestId', 'trace_id', 'traceId', 'timestamp', 'created_at', 'updated_at',
  'createdAt', 'updatedAt', 'date', 'time', 'server_time', 'nonce', 'etag'];
const NOISY_HEADERS = new Set(['date', 'x-request-id', 'request-id', 'cf-ray', 'etag', 'age', 'x-amzn-requestid',
  'x-github-request-id', 'set-cookie', 'content-length', 'x-runtime', 'x-response-time', 'report-to', 'nel', 'server-timing',
  'x-ratelimit-reset', 'ratelimit-reset', 'x-vercel-id', 'x-amz-cf-id', 'x-cloud-trace-context', 'traceparent']);

export function compare(workingText, failingText, opts = {}) {
  const good = explain(workingText, opts);
  const bad = explain(failingText, opts);
  const result = { good, bad, status: null, headers: [], body: [], hints: [] };

  const gs = good.parsed.status;
  const bs = bad.parsed.status;
  if (gs !== bs && (gs || bs)) result.status = { before: gs, after: bs };

  const gh = new Map(good.parsed.headers.map((h) => [h.name, h.value]));
  const bh = new Map(bad.parsed.headers.map((h) => [h.name, h.value]));
  for (const name of new Set([...gh.keys(), ...bh.keys()])) {
    if (NOISY_HEADERS.has(name)) continue;
    if (gh.get(name) !== bh.get(name)) result.headers.push({ name, before: gh.get(name) ?? null, after: bh.get(name) ?? null });
  }

  if (good.parsed.json !== undefined && bad.parsed.json !== undefined) {
    result.body = diff(good.parsed.json, bad.parsed.json, { ignore: NOISE, arrayKey: opts.arrayKey || 'id' });
    const typeChanges = result.body.filter((c) => c.type === 'type_changed');
    const removed = result.body.filter((c) => c.type === 'removed');
    if (typeChanges.length) result.hints.push(`${typeChanges.length} field${typeChanges.length === 1 ? '' : 's'} changed type (for example ${typeChanges[0].path}). Type changes are a common cause of failures in the code that reads the response.`);
    if (removed.length) result.hints.push(`${removed.length} field${removed.length === 1 ? ' is' : 's are'} missing from the failing response (for example ${removed[0].path}). Code that expects ${removed.length === 1 ? 'it' : 'them'} will break.`);
  }
  const ct = result.headers.find((h) => h.name === 'content-type');
  if (ct) result.hints.unshift(`The content type changed from ${ct.before || 'nothing'} to ${ct.after || 'nothing'}. The failing response may not have come from the API at all.`);
  if (bad.error?.message) result.hints.unshift(`The failing response says: "${bad.error.message}". This is most likely the real reason.`);
  if (result.status && bs >= 400) result.hints.unshift(`The status changed from ${gs ?? 'unknown'} to ${bs}. See the explanation of the failing response below.`);
  return result;
}
