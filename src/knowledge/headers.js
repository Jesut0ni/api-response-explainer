// Explains the response headers that matter when debugging.
import { formatWhen, formatDuration } from './time.js';

const REQUEST_ID = ['x-request-id', 'request-id', 'x-correlation-id', 'x-amzn-requestid', 'x-amz-request-id',
  'x-github-request-id', 'cf-ray', 'x-cloud-trace-context', 'x-trace-id', 'traceparent', 'x-vercel-id'];

// Rate limit headers come in a few dialects.
const RL = {
  limit: ['x-ratelimit-limit', 'ratelimit-limit', 'x-rate-limit-limit'],
  remaining: ['x-ratelimit-remaining', 'ratelimit-remaining', 'x-rate-limit-remaining'],
  reset: ['x-ratelimit-reset', 'ratelimit-reset', 'x-rate-limit-reset'],
};

function get(headers, names) {
  for (const n of [].concat(names)) {
    const h = headers.find((x) => x.name === n);
    if (h) return h;
  }
  return null;
}

// Reset values are either a Unix timestamp or a number of seconds from now.
export function parseReset(value, now = Date.now()) {
  const n = Number(String(value).trim());
  if (!Number.isFinite(n) || n < 0) return null;
  if (n > 1e12) return new Date(n);              // milliseconds since 1970
  if (n > 1e9) return new Date(n * 1000);        // seconds since 1970
  return new Date(now + n * 1000);               // seconds from now
}

export function parseRetryAfter(value, now = Date.now()) {
  const s = String(value).trim();
  if (/^\d+$/.test(s)) return { seconds: Number(s), at: new Date(now + Number(s) * 1000) };
  const d = new Date(s);
  if (!isNaN(d)) return { seconds: Math.max(0, Math.round((d - now) / 1000)), at: d };
  return null;
}

// Pulls error="..." and error_description="..." out of WWW-Authenticate.
export function parseAuthChallenge(value) {
  const scheme = (String(value).match(/^\s*([A-Za-z-]+)/) || [])[1] || null;
  const params = {};
  for (const m of String(value).matchAll(/([a-z_]+)="([^"]*)"/gi)) params[m[1].toLowerCase()] = m[2];
  return { scheme, ...params };
}

export function explainHeaders(headers, { now = Date.now(), isApi = true } = {}) {
  const out = [];
  const used = new Set();
  const add = (h, title, text, tone = 'info') => {
    used.add(h.name);
    out.push({ name: h.name, value: h.value, title, text, tone });
  };

  const ra = get(headers, 'retry-after');
  if (ra) {
    const p = parseRetryAfter(ra.value, now);
    add(ra, 'When to retry',
      p ? `Wait ${formatDuration(p.seconds)} before trying again (until ${formatWhen(p.at, now)}).` : 'The server is telling you to wait before retrying.',
      'warn');
  }

  const lim = get(headers, RL.limit);
  const rem = get(headers, RL.remaining);
  const rst = get(headers, RL.reset);
  if (lim || rem || rst) {
    const parts = [];
    if (rem && lim) parts.push(`You have ${rem.value} of ${lim.value} requests left in the current window.`);
    else if (rem) parts.push(`You have ${rem.value} requests left in the current window.`);
    else if (lim) parts.push(`Your limit is ${lim.value} requests per window.`);
    const at = rst && parseReset(rst.value, now);
    if (at) parts.push(`The window resets ${formatWhen(at, now)}.`);
    const out0 = rem && Number(rem.value) === 0;
    if (out0) parts.push('You have run out, so requests will be refused until then.');
    const present = [lim, rem, rst].filter(Boolean);
    present.forEach((h) => used.add(h.name));
    add({ name: present.map((h) => h.name).join(', '), value: present.map((h) => h.value).join(', ') },
      'Rate limit', parts.join(' '), out0 ? 'error' : 'info');
  }

  const wa = get(headers, 'www-authenticate');
  if (wa) {
    const c = parseAuthChallenge(wa.value);
    let text = `The server wants ${c.scheme ? `"${c.scheme}"` : 'some form of'} authentication.`;
    if (c.error === 'invalid_token') text += ' It says your token is invalid: expired, revoked, malformed or for the wrong server.';
    else if (c.error === 'insufficient_scope') text += ` It says your token is valid but lacks the permission needed${c.scope ? ` (needs: ${c.scope})` : ''}.`;
    else if (c.error === 'invalid_request') text += ' It says the request was malformed, for example a missing or duplicated token.';
    if (c.error_description) text += ` Details: "${c.error_description}".`;
    add(wa, 'Authentication required', text, 'warn');
  }

  const loc = get(headers, 'location');
  if (loc) add(loc, 'Redirect target', /login|signin|sign-in|auth/i.test(loc.value)
    ? 'This points to a login page. Your request was probably treated as not logged in.'
    : 'The address the server is sending you to.');

  const ct = get(headers, 'content-type');
  if (ct) {
    if (/text\/html/i.test(ct.value) && isApi) add(ct, 'Response format', 'The server sent an HTML page, not JSON. For an API call, that usually means a proxy, firewall, CDN or the web server answered instead of the API itself. Look at the page title for clues.', 'warn');
    else if (/problem\+json/i.test(ct.value)) add(ct, 'Response format', 'A standard error format (RFC 9457 "problem details") with type, title, status and detail fields.');
    else used.add(ct.name);
  }

  const dep = get(headers, 'deprecation');
  if (dep) add(dep, 'Deprecated', 'This endpoint or version is deprecated. It still works for now, but plan to move off it.', 'warn');
  const sun = get(headers, 'sunset');
  if (sun) {
    const d = new Date(sun.value);
    add(sun, 'Shutdown date', isNaN(d) ? 'This endpoint has a planned shutdown date.' : `This endpoint is planned to stop working ${formatWhen(d, now)}.`, 'warn');
  }

  const allow = get(headers, 'allow');
  if (allow) add(allow, 'Allowed methods', `This URL accepts: ${allow.value}.`);

  const acao = get(headers, 'access-control-allow-origin');
  if (acao) add(acao, 'CORS', acao.value === '*'
    ? 'Browsers on any website may read this response.'
    : `Browsers may read this response only from ${acao.value}. If you call this API from a web page on another domain, the browser will block it, even though the request itself succeeded.`);

  const sc = get(headers, 'set-cookie');
  if (sc) add({ name: sc.name, value: sc.value.replace(/=([^;]{6})[^;]*/, '=$1…') }, 'Cookie', 'The server is setting a cookie, often a session. Treat its value like a password and do not share it.', 'warn');

  for (const n of REQUEST_ID) {
    const h = get(headers, n);
    if (h) {
      add(h, 'Request ID', 'An ID for this exact request. Include it when you contact the provider\'s support, so they can find it in their logs.');
      break;
    }
  }

  const srv = get(headers, 'server');
  if (srv && /cloudflare|nginx|apache|envoy|awselb|cloudfront|vercel|varnish|akamai/i.test(srv.value)) {
    add(srv, 'Answered by', `The response came through ${srv.value}. If this is an error page, it may have come from this layer rather than from the API itself.`);
  }

  return { notable: out, other: headers.filter((h) => !used.has(h.name)) };
}
