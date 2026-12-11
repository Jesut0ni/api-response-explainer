// Recognises the error formats of common APIs and explains them.
//
// detectError({ json, status, host, contentType }) returns null when the body has no error, or:
// {
//   format:   short name of the format, e.g. "Stripe" or "GraphQL"
//   failed:   true when the body itself says the request failed
//   message:  the human message from the API
//   code:     the machine-readable error code, if any
//   type, param, docs, requestId
//   fields:   [{ field, message }] for validation errors
//   explain:  plain-English explanation of the code, if we know it
//   causes, checks: extra items for the report
// }

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const httpUrl = (v) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : null);

function base(format, extra) {
  return { format, failed: true, message: null, code: null, type: null, param: null, docs: null, requestId: null,
    fields: [], explain: null, causes: [], checks: [], ...extra };
}

// ---------------------------------------------------------------- Stripe

const STRIPE_TYPES = {
  card_error: 'The card could not be charged. This is about the customer\'s card, not your code.',
  invalid_request_error: 'The request had invalid parameters, or referred to something that does not exist.',
  api_error: 'Something went wrong on Stripe\'s side. These are rare.',
  idempotency_error: 'An idempotency key was reused with different request parameters.',
  authentication_error: 'Stripe could not authenticate you. Check your API key.',
  rate_limit_error: 'Too many requests hit the API too quickly.',
};

const STRIPE_CODES = {
  card_declined: ['The card was declined.', ['Look at decline_code for the bank\'s reason.', 'Ask the customer to use another card or contact their bank. Do not retry the same card repeatedly.']],
  expired_card: ['The card has expired.', ['Ask the customer for a card with a valid expiry date.']],
  incorrect_cvc: ['The security code (CVC) is wrong.', ['Ask the customer to re-enter the CVC.']],
  incorrect_number: ['The card number is wrong.', ['Ask the customer to re-enter the card number.']],
  processing_error: ['An error happened while processing the card.', ['Retry once. If it fails again, try later or use another card.']],
  resource_missing: ['The ID you referred to does not exist.', ['Check the ID for typos.', 'Make sure it was created with the same API key: test-mode and live-mode objects are separate, and so are different Stripe accounts.']],
  parameter_missing: ['A required parameter is missing.', ['Add the parameter named in "param".']],
  parameter_unknown: ['You sent a parameter Stripe does not recognise.', ['Check the spelling of the parameter in "param", and that your API version supports it.']],
  parameter_invalid_integer: ['A parameter that must be a whole number was not.', ['Amounts are whole numbers in the smallest currency unit, such as 1000 for $10.00.']],
  parameter_invalid_empty: ['A parameter was sent empty.', ['Send a value, or leave the parameter out entirely.']],
  amount_too_small: ['The amount is below the minimum Stripe allows for this currency.', ['Remember amounts are in the smallest currency unit (cents, kobo, pence).']],
  amount_too_large: ['The amount is above the maximum allowed.', ['Check that you did not multiply by 100 twice.']],
  api_key_expired: ['The API key has expired.', ['Create or roll a new key in the Stripe dashboard and update your configuration.']],
  authentication_required: ['The bank requires the customer to authenticate, for example with 3D Secure.', ['Use a flow that supports authentication, such as Payment Intents with confirmation on the client.']],
  idempotency_key_in_use: ['Another request with the same idempotency key is still being processed.', ['Wait for the first request to finish, then retry.']],
  rate_limit: ['Too many requests in a short time.', ['Slow down and retry with exponential backoff.']],
};

const STRIPE_DECLINES = {
  insufficient_funds: 'The card does not have enough funds.',
  lost_card: 'The card was reported lost.',
  stolen_card: 'The card was reported stolen.',
  generic_decline: 'The bank declined without giving a reason.',
  do_not_honor: 'The bank declined without giving a reason.',
  fraudulent: 'The payment was flagged as possibly fraudulent.',
  card_velocity_exceeded: 'The card has gone over its spending or transaction limit.',
  expired_card: 'The card has expired.',
  incorrect_cvc: 'The security code (CVC) is wrong.',
  processing_error: 'An error happened while processing the card.',
};

function stripe(j, host) {
  const e = j.error;
  if (!isObj(e)) return null;
  if (!(host?.endsWith('stripe.com') || (str(e.type) && STRIPE_TYPES[e.type]))) return null;
  const r = base('Stripe', {
    message: str(e.message), code: str(e.code), type: str(e.type), param: str(e.param),
    docs: httpUrl(e.doc_url),
  });
  const parts = [];
  if (STRIPE_TYPES[e.type]) parts.push(STRIPE_TYPES[e.type]);
  const known = STRIPE_CODES[e.code];
  if (known) { parts.push(known[0]); r.checks.push(...known[1]); }
  if (str(e.decline_code)) {
    r.details = [{ label: 'Decline code', value: e.decline_code }];
    if (STRIPE_DECLINES[e.decline_code]) parts.push(`Bank's reason: ${STRIPE_DECLINES[e.decline_code]}`);
  }
  if (r.param) r.fields.push({ field: r.param, message: r.message || 'This parameter has a problem.' });
  r.explain = parts.join(' ') || null;
  return r;
}

// ---------------------------------------------------------------- Google APIs

const GOOGLE_STATUS = {
  INVALID_ARGUMENT: 'A value you sent is invalid, regardless of the current state of the system.',
  FAILED_PRECONDITION: 'The request is valid, but the system is not in a state where it can be done yet (for example, a required API is not enabled, or the resource is not ready).',
  OUT_OF_RANGE: 'A value is outside the allowed range, such as reading past the end of a list.',
  UNAUTHENTICATED: 'Your credentials are missing, invalid or expired.',
  PERMISSION_DENIED: 'Your credentials are valid but do not have permission for this. The API may also not be enabled for your project.',
  NOT_FOUND: 'The resource does not exist, or you cannot see it.',
  ABORTED: 'The operation clashed with another one, such as two edits at once. Retry the whole sequence.',
  ALREADY_EXISTS: 'The resource you tried to create already exists.',
  RESOURCE_EXHAUSTED: 'You hit a quota or rate limit.',
  CANCELLED: 'The request was cancelled, usually by the caller.',
  DATA_LOSS: 'Unrecoverable data loss or corruption.',
  UNKNOWN: 'An unknown server error.',
  INTERNAL: 'An internal server error.',
  NOT_IMPLEMENTED: 'This method is not supported.',
  UNAVAILABLE: 'The service is temporarily unavailable. Retry with backoff.',
  DEADLINE_EXCEEDED: 'The request took longer than its deadline.',
};

function google(j, host) {
  const e = j.error;
  if (!isObj(e) || typeof e.code !== 'number' || !(str(e.status) && /^[A-Z_]+$/.test(e.status))) return null;
  const r = base(host?.endsWith('googleapis.com') ? 'Google API' : 'Code + status (the format Google APIs use)', {
    message: str(e.message), code: e.status,
  });
  r.explain = GOOGLE_STATUS[e.status] || null;
  for (const d of Array.isArray(e.details) ? e.details : []) {
    if (!isObj(d)) continue;
    const t = String(d['@type'] || '');
    if (t.endsWith('ErrorInfo') && str(d.reason)) {
      r.details = [...(r.details || []), { label: 'Reason', value: d.reason }];
      if (isObj(d.metadata) && str(d.metadata.activationUrl)) r.docs = d.metadata.activationUrl;
      if (d.reason === 'SERVICE_DISABLED' || d.reason === 'API_DISABLED') r.checks.push('Enable this API for your project in the Google Cloud console, then wait a few minutes and retry.');
      if (d.reason === 'API_KEY_INVALID') r.checks.push('The API key is invalid. Copy it again from the Google Cloud console.');
      if (d.reason === 'RATE_LIMIT_EXCEEDED') r.checks.push('Slow down, or request a higher quota in the Google Cloud console.');
    }
    if (t.endsWith('BadRequest') && Array.isArray(d.fieldViolations)) {
      for (const v of d.fieldViolations) if (isObj(v)) r.fields.push({ field: v.field || '(unknown field)', message: v.description || '' });
    }
    if (t.endsWith('Help') && Array.isArray(d.links) && d.links[0] && httpUrl(d.links[0].url)) r.docs ||= d.links[0].url;
  }
  return r;
}

// ---------------------------------------------------------------- RFC 9457 problem details

function problem(j, contentType) {
  const looks = /problem\+json/i.test(contentType || '') || (str(j.title) && (str(j.type) || typeof j.status === 'number') && 'detail' in j);
  if (!looks) return null;
  const r = base('Problem Details (RFC 9457)', {
    message: [str(j.title), str(j.detail)].filter(Boolean).join(': ') || null,
    type: str(j.type) && j.type !== 'about:blank' ? j.type : null,
    docs: httpUrl(j.type),
  });
  const list = j.errors || j['invalid-params'] || j.invalid_params;
  if (Array.isArray(list)) {
    for (const v of list) if (isObj(v)) r.fields.push({ field: v.name || v.field || v.pointer || v.property || '(field)', message: v.reason || v.detail || v.message || '' });
  } else if (isObj(list)) {
    fieldMap(list, r.fields); // ASP.NET style: { "Email": ["The Email field is required."] }
  }
  return r;
}

// ---------------------------------------------------------------- GraphQL and JSON:API

const GQL_CODES = {
  UNAUTHENTICATED: 'You are not logged in, or your token was not accepted.',
  FORBIDDEN: 'You are logged in but not allowed to do this.',
  BAD_USER_INPUT: 'An argument you passed is invalid.',
  GRAPHQL_VALIDATION_FAILED: 'The query asks for a field or argument that does not exist in the schema, or uses one incorrectly.',
  GRAPHQL_PARSE_FAILED: 'The query is not valid GraphQL syntax.',
  PERSISTED_QUERY_NOT_FOUND: 'The server does not know this persisted query hash yet. Clients normally resend the full query automatically.',
  INTERNAL_SERVER_ERROR: 'Something broke on the server while resolving the query.',
};

function jsonApi(j) {
  if (!Array.isArray(j.errors) || !j.errors.length) return null;
  const e0 = j.errors[0];
  if (!isObj(e0) || 'message' in e0 || !(str(e0.title) || str(e0.detail))) return null;
  const r = base('JSON:API', { message: [str(e0.title), str(e0.detail)].filter(Boolean).join(': '), code: str(e0.code) });
  for (const e of j.errors) {
    if (!isObj(e)) continue;
    const ptr = isObj(e.source) ? e.source.pointer || e.source.parameter : null;
    if (ptr) r.fields.push({ field: ptr, message: e.detail || e.title || '' });
  }
  if (j.errors.length > 1) r.extra = `${j.errors.length} errors in total.`;
  return r;
}

function graphql(j) {
  if (!Array.isArray(j.errors) || !j.errors.length || !isObj(j.errors[0]) || !('message' in j.errors[0])) return null;
  const e0 = j.errors[0];
  const code = isObj(e0.extensions) ? str(e0.extensions.code) : null;
  const r = base('GraphQL', { message: str(e0.message), code });
  r.explain = GQL_CODES[code] || null;
  r.graphql = {
    errors: j.errors.filter(isObj).map((e) => ({
      message: e.message, path: Array.isArray(e.path) ? e.path.join('.') : null,
      code: isObj(e.extensions) ? e.extensions.code ?? null : null,
    })),
    partial: isObj(j.data) && Object.values(j.data).some((v) => v !== null),
  };
  r.causes.push('GraphQL servers usually answer with HTTP 200 even when the query fails. The errors array is what counts.');
  if (r.graphql.partial) r.checks.push('Some fields in "data" were still returned. Only the fields named in each error\'s path failed, and they are null.');
  for (const e of r.graphql.errors) if (e.path) r.fields.push({ field: e.path, message: e.message });
  return r;
}

// ---------------------------------------------------------------- OAuth 2.0

const OAUTH = {
  invalid_request: ['The token request is malformed: a parameter is missing, repeated or invalid.', ['Check grant_type, client_id, redirect_uri and code are all sent, as form data (application/x-www-form-urlencoded) unless the provider says otherwise.']],
  invalid_client: ['The server could not authenticate your app: wrong client ID or secret, or the wrong way of sending them.', ['Check the client ID and secret.', 'Check whether the provider wants them in a Basic Authorization header or in the body.']],
  invalid_grant: ['The code, refresh token or credentials you exchanged are invalid, expired, already used, or were issued to another app or redirect URI.', ['Authorization codes are single-use and short-lived. Get a fresh one.', 'The redirect_uri must exactly match the one used to get the code.', 'If this is a refresh token, the user may have revoked access or the token may have expired. Ask the user to log in again.', 'Check the server clock: large clock drift can make tokens look expired.']],
  unauthorized_client: ['Your app is not allowed to use this grant type.', ['Enable the grant type for your app in the provider\'s settings.']],
  unsupported_grant_type: ['The server does not support this grant_type.', ['Check the spelling of grant_type, e.g. "authorization_code", "refresh_token" or "client_credentials".']],
  invalid_scope: ['A requested scope is invalid, unknown or not allowed for your app.', ['Check the scope names against the provider\'s documentation.']],
  access_denied: ['The user or the server refused the request.', ['The user may have clicked "Deny". Let them try again.']],
  invalid_token: ['The access token is invalid: expired, revoked or malformed.', ['Refresh the token, or ask the user to log in again.']],
  insufficient_scope: ['The token is valid but does not have the permission this needs.', ['Request the extra scope and ask the user to approve it.']],
  server_error: ['The authorization server hit an unexpected error.', ['Retry later.']],
  temporarily_unavailable: ['The authorization server is temporarily overloaded or down.', ['Retry later.']],
};

function oauth(j) {
  if (!str(j.error) || !OAUTH[j.error]) return null;
  const [explain, checks] = OAUTH[j.error];
  return base('OAuth 2.0', { message: str(j.error_description) || null, code: j.error, docs: httpUrl(j.error_uri), explain, checks: [...checks] });
}

// ---------------------------------------------------------------- Slack

const SLACK = {
  not_authed: 'No token was sent.',
  invalid_auth: 'The token is invalid or was revoked.',
  account_inactive: 'The token belongs to a deleted user or a disabled app.',
  token_revoked: 'The token was revoked.',
  missing_scope: 'The token lacks a scope this method needs. Check "needed" in the body.',
  channel_not_found: 'The channel ID is wrong, or the app cannot see that channel.',
  not_in_channel: 'The app is not a member of that channel. Invite it first.',
  ratelimited: 'You are being rate limited. Respect the Retry-After header.',
};

function slack(j, host) {
  if (j.ok !== false || !str(j.error)) return null;
  const r = base(host?.endsWith('slack.com') ? 'Slack' : 'ok + error (the format Slack uses)', { code: j.error, explain: SLACK[j.error] || null });
  if (str(j.needed)) r.details = [{ label: 'Scope needed', value: j.needed }];
  r.causes.push('This style of API often answers with HTTP 200 even when the call fails. "ok": false is what counts.');
  return r;
}

// ---------------------------------------------------------------- GitHub

function github(j, host) {
  const gh = host === 'api.github.com' || /docs\.github\.com|developer\.github\.com/.test(String(j.documentation_url || ''));
  if (!gh || !str(j.message)) return null;
  const r = base('GitHub', { message: j.message, docs: httpUrl(j.documentation_url) });
  const m = j.message.toLowerCase();
  if (m.includes('rate limit')) {
    r.explain = m.includes('secondary') ? 'You hit GitHub\'s secondary rate limit, which kicks in for bursts of requests or too many at once.' : 'You used up your GitHub API rate limit.';
    r.checks.push('Check x-ratelimit-reset to see when the limit resets.', 'Unauthenticated requests get a much lower limit. Send a token if you are not.', 'Slow down, and avoid making many requests in parallel.');
  } else if (m === 'bad credentials') {
    r.explain = 'The token is invalid, expired or revoked.';
    r.checks.push('Create a new token and update it in your configuration.');
  } else if (m === 'requires authentication') {
    r.explain = 'This endpoint needs a token, and none was sent.';
  } else if (m.includes('resource not accessible by')) {
    r.explain = 'The token (often a GitHub App or the Actions GITHUB_TOKEN) does not have the permission this needs.';
    r.checks.push('Add the needed permission to the app or token. In Actions, set "permissions:" in the workflow.');
  } else if (m === 'not found') {
    r.checks.push('GitHub returns 404, not 403, for private resources your token cannot see. Check the token has access to this repository or organisation.');
  }
  if (Array.isArray(j.errors)) {
    for (const e of j.errors) if (isObj(e)) r.fields.push({ field: [e.resource, e.field].filter(Boolean).join('.') || '(field)', message: e.message || e.code || '' });
  }
  return r;
}

// ---------------------------------------------------------------- "status + message" APIs (Paystack and others)

function paystackStyle(j, host) {
  if (typeof j.status !== 'boolean' || !str(j.message)) return null;
  const isPaystack = host?.endsWith('paystack.co');
  if (j.status !== false) return { failed: false, format: isPaystack ? 'Paystack' : 'Status + message (the format Paystack uses)', message: j.message };
  const r = base(isPaystack ? 'Paystack' : 'Status + message (the format Paystack uses)', {
    message: j.message, code: str(j.code), type: str(j.type),
  });
  if (isObj(j.meta) && str(j.meta.nextStep)) r.checks.push(j.meta.nextStep);
  const m = j.message.toLowerCase();
  if (m.includes('invalid key')) {
    r.explain = 'The secret key in your Authorization header was not accepted.';
    r.checks.push('Send "Authorization: Bearer sk_..." with your secret key (not the public pk_ key).', 'Use the test secret key (sk_test_) with test transactions and the live key (sk_live_) with live ones.');
  } else if (m.includes('reference') && m.includes('not found')) {
    r.explain = 'No transaction with that reference exists for this account and mode.';
    r.checks.push('Check the reference for typos, and that it was created with the same key (test or live).');
  } else if (m.includes('duplicate') && m.includes('reference')) {
    r.explain = 'That transaction reference has already been used.';
    r.checks.push('Generate a new, unique reference for every transaction.');
  }
  if (isObj(j.errors)) fieldMap(j.errors, r.fields);
  if (isObj(j.data) && !r.fields.length) fieldMap(j.data, r.fields, true);
  return r;
}

// ---------------------------------------------------------------- "status": "error" APIs (Flutterwave and others)

function flutterwaveStyle(j, host) {
  if (!['error', 'success', 'successful', 'failed', 'fail'].includes(String(j.status).toLowerCase()) || !str(j.message)) return null;
  const st = String(j.status).toLowerCase();
  // Name the API when the request address says which one it is; otherwise describe the shape.
  const known = host?.endsWith('flutterwave.com') ? 'Flutterwave' : host?.endsWith('withmono.com') ? 'Mono' : null;
  const label = known || (st === 'error' || st === 'success' ? 'Status + message (the format Flutterwave uses)' : 'Status + message');
  if (st === 'success' || st === 'successful') return { failed: false, format: label, message: j.message };
  const r = base(label, { message: j.message });
  const m = j.message.toLowerCase();
  if (m.includes('invalid authorization key') || m.includes('invalid secret key')) {
    r.explain = 'The secret key in your Authorization header was not accepted.';
    r.checks.push('Send "Authorization: Bearer <secret key>" and make sure test and live keys are not mixed up.');
  }
  if (isObj(j.data)) fieldMap(j.data, r.fields, true);
  return r;
}

// ---------------------------------------------------------------- everything else

// Rails / Laravel / Django style: { "email": ["has already been taken"] }
function fieldMap(obj, into, onlyArrays = false) {
  for (const [k, v] of Object.entries(obj)) {
    if (Array.isArray(v) && v.every((x) => typeof x === 'string')) into.push({ field: k, message: v.join(' ') });
    else if (!onlyArrays && typeof v === 'string') into.push({ field: k, message: v });
  }
}

function generic(j) {
  const r = base('Generic error', {});
  if (str(j.error)) r.message = j.error;
  else if (isObj(j.error)) {
    r.message = str(j.error.message) || str(j.error.description) || str(j.error.detail);
    r.code = str(j.error.code) || (typeof j.error.code === 'number' ? String(j.error.code) : null) || str(j.error.type);
  }
  r.message ||= str(j.message) || str(j.detail) || str(j.error_message) || str(j.error_description) || str(j.msg) || str(j.title);
  r.code ||= str(j.code) || str(j.error_code) || str(j.errorCode);
  if (Array.isArray(j.errors)) {
    for (const e of j.errors) {
      if (typeof e === 'string') r.fields.push({ field: '', message: e });
      else if (isObj(e)) r.fields.push({ field: e.field || e.param || e.path || e.property || '', message: e.message || e.msg || e.detail || '' });
    }
  } else if (isObj(j.errors)) fieldMap(j.errors, r.fields);
  if (isObj(j.detail) || Array.isArray(j.detail)) {
    // FastAPI: { "detail": [{ "loc": ["body", "email"], "msg": "field required" }] }
    for (const e of [].concat(j.detail)) if (isObj(e) && Array.isArray(e.loc)) r.fields.push({ field: e.loc.filter((x) => x !== 'body').join('.'), message: e.msg || '' });
  }
  const saysFailed = j.success === false || j.ok === false
    || (j.error !== undefined && j.error !== null && j.error !== false)
    || (Array.isArray(j.errors) && j.errors.length > 0)
    || (isObj(j.errors) && Object.keys(j.errors).length > 0);
  if (!r.message && !r.fields.length && !r.code) return null;
  r.failed = saysFailed;
  if (!r.message && r.fields.length) r.message = r.fields.map((f) => (f.field ? `${f.field}: ${f.message}` : f.message)).join('; ');
  return r;
}

// ---------------------------------------------------------------- HTML error pages

export function htmlError(body) {
  if (!/<html|<!doctype html|<head|<body/i.test(body || '')) return null;
  const pick = (re) => {
    const m = body.match(re);
    return m ? m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() : null;
  };
  const title = pick(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const h1 = pick(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  let source = null;
  if (/cloudflare/i.test(body)) source = 'Cloudflare';
  else if (/<center>nginx/i.test(body) || /nginx/i.test(title || '')) source = 'nginx';
  else if (/Apache/i.test(body) && /Server at/i.test(body)) source = 'Apache';
  else if (/awselb|Amazon CloudFront|cloudfront/i.test(body)) source = 'AWS load balancer or CloudFront';
  else if (/vercel/i.test(body)) source = 'Vercel';
  return { title, h1, source };
}

export function detectError({ json, host, contentType }) {
  if (Array.isArray(json)) return null;
  if (!isObj(json)) return null;
  return stripe(json, host)
    || google(json, host)
    || problem(json, contentType)
    || jsonApi(json)
    || graphql(json)
    || oauth(json)
    || slack(json, host)
    || github(json, host)
    || paystackStyle(json, host)
    || flutterwaveStyle(json, host)
    || generic(json);
}
