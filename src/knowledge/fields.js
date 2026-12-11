// Finds the fields in a response body worth explaining, and explains them.
import { formatPath } from '../diff.js';
import { formatWhen, formatDuration } from './time.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const MAX = 40;

// ---------- money

const CURRENCIES = {
  NGN: 'Nigerian naira', GHS: 'Ghanaian cedi', KES: 'Kenyan shilling', ZAR: 'South African rand', UGX: 'Ugandan shilling',
  TZS: 'Tanzanian shilling', RWF: 'Rwandan franc', XOF: 'West African CFA franc', XAF: 'Central African CFA franc',
  EGP: 'Egyptian pound', MAD: 'Moroccan dirham', USD: 'US dollar', EUR: 'Euro', GBP: 'British pound', CAD: 'Canadian dollar',
  AUD: 'Australian dollar', INR: 'Indian rupee', JPY: 'Japanese yen', CNY: 'Chinese yuan', BRL: 'Brazilian real',
};
const MINOR_NAME = { NGN: 'kobo', GHS: 'pesewas', KES: 'cents', ZAR: 'cents', USD: 'cents', EUR: 'cents', GBP: 'pence', CAD: 'cents', AUD: 'cents', EGP: 'piastres', INR: 'paise' };
// Currencies with no minor unit in practice: an amount is never divided by 100.
const ZERO_DECIMAL = new Set(['JPY', 'UGX', 'RWF', 'XOF', 'XAF', 'KRW', 'VND', 'CLP']);

function money(n, cur) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur }).format(n);
  } catch {
    return `${cur} ${n.toLocaleString()}`;
  }
}

// Which unit does this API use for amounts? 'minor' (kobo, cents), 'major', or null if unknown.
function amountUnit(host) {
  if (!host) return null;
  if (host.endsWith('paystack.co') || host.endsWith('stripe.com')) return 'minor';
  if (host.endsWith('flutterwave.com')) return 'major';
  return null;
}

function explainAmount(key, value, cur, host) {
  const cname = CURRENCIES[cur] ? ` (${CURRENCIES[cur]})` : '';
  if (ZERO_DECIMAL.has(cur)) return `${money(value, cur)}${cname}. This currency has no smaller unit, so the amount is used as is.`;
  const unit = amountUnit(host);
  const minorName = MINOR_NAME[cur] || 'smallest units';
  if (unit === 'minor') return `${money(value / 100, cur)}${cname}. This API sends amounts in ${minorName}, so ${value.toLocaleString()} ${minorName} is ${money(value / 100, cur)}.`;
  if (unit === 'major') return `${money(value, cur)}${cname}. This API sends amounts in whole currency units.`;
  if (!Number.isInteger(value)) return `${money(value, cur)}${cname}.`;
  return `Either ${money(value, cur)} or ${money(value / 100, cur)}${cname}, depending on the API. Many payment APIs (Paystack, Stripe) send amounts in ${minorName}, so ${value.toLocaleString()} would mean ${money(value / 100, cur)}. Check the documentation, because mixing these up is a common cause of charging 100 times too much or too little.`;
}

// ---------- tokens and secrets

// Base64url to text, in plain JavaScript so it runs anywhere (no atob or TextDecoder needed).
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function b64urlDecode(s) {
  const clean = s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  let bits = 0, acc = 0, hex = '';
  for (const ch of clean) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error('not base64url');
    acc = ((acc << 6) | v) & 0x3fff; // only the low bits are still needed
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      hex += '%' + ((acc >> bits) & 0xff).toString(16).padStart(2, '0');
    }
  }
  return decodeURIComponent(hex); // also decodes UTF-8
}

export function decodeJwt(token) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    return { header: JSON.parse(b64urlDecode(parts[0])), payload: JSON.parse(b64urlDecode(parts[1])) };
  } catch {
    return null;
  }
}

function explainJwt(value, now) {
  const d = decodeJwt(value);
  if (!d) return null;
  const p = d.payload || {};
  const bits = ['A JWT (JSON Web Token), usually an access or ID token. Treat it like a password.'];
  if (p.sub !== undefined) bits.push(`Subject (who it is for): ${p.sub}.`);
  if (p.iss) bits.push(`Issued by: ${p.iss}.`);
  if (p.aud) bits.push(`Intended for: ${[].concat(p.aud).join(', ')}.`);
  if (p.scope || p.scp) bits.push(`Scopes: ${[].concat(p.scope || p.scp).join(' ')}.`);
  if (typeof p.iat === 'number') bits.push(`Issued ${formatWhen(new Date(p.iat * 1000), now)}.`);
  if (typeof p.exp === 'number') {
    const exp = new Date(p.exp * 1000);
    bits.push(exp.getTime() < now ? `It EXPIRED ${formatWhen(exp, now)}.` : `It expires ${formatWhen(exp, now)}.`);
  }
  if (d.header && d.header.alg) bits.push(`Signed with ${d.header.alg}.`);
  bits.push('Decoded here without checking the signature.');
  return { title: 'Token', text: bits.join(' '), tone: typeof p.exp === 'number' && p.exp * 1000 < now ? 'error' : 'warn' };
}

const SECRET_PREFIX = /^(sk_live_|sk_test_|rk_live_|rk_test_|whsec_|FLWSECK|xox[abposr]-|ghp_|gho_|github_pat_|AKIA[0-9A-Z]{12}|AIza)/;

// ---------- dates

const ISO = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const TIME_KEY = /(^|_|[a-z])(at|At|time|Time|timestamp|Timestamp|date|Date|exp|iat|nbf|created|Created|updated|Updated|expires|Expires|expiry|reset|since|until|paid|Paid)$/;

function explainTime(key, value, now) {
  if (typeof value === 'string' && ISO.test(value)) {
    const d = new Date(value.replace(' ', 'T'));
    if (isNaN(d)) return null;
    const tz = /Z$|[+-]\d{2}:?\d{2}$/.test(value) ? '' : ' No time zone is given, so it is read as your local time.';
    return { title: 'Date and time', text: `${formatWhen(d, now)}.${tz}` };
  }
  if (typeof value === 'string' && DATE_ONLY.test(value)) {
    const d = new Date(`${value}T00:00:00`);
    if (!isNaN(d)) return { title: 'Date', text: d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + '.' };
  }
  if (typeof value === 'number' && Number.isInteger(value) && TIME_KEY.test(key)) {
    let d = null;
    let unit = '';
    if (value > 1e9 && value < 1e10) { d = new Date(value * 1000); unit = 'seconds'; }
    else if (value > 1e12 && value < 1e13) { d = new Date(value); unit = 'milliseconds'; }
    if (d) return { title: 'Unix timestamp', text: `${formatWhen(d, now)}. Stored as ${unit} since 1 January 1970 (UTC).` };
  }
  return null;
}

// ---------- statuses

const STATES = {
  pending: 'Started but not finished yet. Wait, or check again later (or listen for a webhook).',
  processing: 'Being processed. The final result is not known yet.',
  ongoing: 'Still in progress.',
  queued: 'Waiting in a queue to be processed.',
  success: 'Completed successfully.', successful: 'Completed successfully.', succeeded: 'Completed successfully.',
  completed: 'Completed.', paid: 'Paid.', active: 'Active.',
  failed: 'Failed. Look for a reason or message field nearby.',
  abandoned: 'The customer started but did not complete it (for example, closed the payment page).',
  reversed: 'Reversed: the money was returned.',
  refunded: 'Refunded.',
  cancelled: 'Cancelled.', canceled: 'Cancelled.',
  expired: 'Expired. It can no longer be used or completed.',
  requires_action: 'Waiting for the customer to do something, usually authenticate the payment (for example, 3D Secure).',
  requires_payment_method: 'Needs a payment method. The last attempt may have failed.',
  requires_confirmation: 'Needs to be confirmed before it is processed.',
  requires_capture: 'Authorised but not yet captured. Capture it to actually take the money.',
  declined: 'Declined.',
  inactive: 'Not active.',
};

// ---------- ID prefixes

const ID_PREFIX = {
  cus: 'customer', ch: 'charge', pi: 'payment intent', pm: 'payment method', in: 'invoice', sub: 'subscription',
  txn: 'transaction', trx: 'transaction', ord: 'order', prod: 'product', price: 'price', evt: 'event', acct: 'account',
  re: 'refund', po: 'payout', seti: 'setup intent', cs: 'checkout session', src: 'source', tok: 'token', card: 'card',
  ba: 'bank account', file: 'file', usr: 'user', user: 'user', org: 'organisation', itm: 'item', sess: 'session',
  req: 'request', PLN: 'plan', SUB: 'subscription', CUS: 'customer', TRF: 'transfer', RCP: 'transfer recipient',
};

// ---------- the walk

export function explainFields(json, { host = null, now = Date.now() } = {}) {
  const out = [];
  const flags = { personal: false, secret: false, testMode: null };

  function add(path, value, info) {
    if (out.length < MAX) out.push({ path: formatPath(path), value, ...info });
  }

  function visitObject(obj, path) {
    // Pagination is a property of the whole object, not one field.
    const pg = pagination(obj);
    if (pg) add(path, undefined, { title: 'Pagination', text: pg });

    const cur = typeof obj.currency === 'string' ? obj.currency.toUpperCase()
      : typeof obj.currency_code === 'string' ? obj.currency_code.toUpperCase() : null;

    for (const [key, value] of Object.entries(obj)) {
      const p = [...path, { key }];
      const k = key.toLowerCase();

      if (isObj(value)) { visitObject(value, p); continue; }
      if (Array.isArray(value)) { value.forEach((v, i) => visit(v, [...p, { index: i }])); continue; }

      if (typeof value === 'string') {
        if (SECRET_PREFIX.test(value)) {
          flags.secret = true;
          add(p, value, { title: 'Secret', text: 'This looks like a secret key or token. Never share it or commit it to code. If it has been exposed, revoke it.', tone: 'error' });
          continue;
        }
        if (/^eyJ[\w-]+\.[\w-]+\.[\w-]*$/.test(value)) {
          const j = explainJwt(value, now);
          if (j) { flags.secret = true; add(p, value, j); continue; }
        }
        if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(value)) flags.personal = true;
        if (/^\+\d{8,15}$/.test(value) || /phone|mobile|msisdn/.test(k)) flags.personal = true;
        if (/^(bvn|nin|ssn|tin|dob|date_of_birth|birth_?date|account_?number|acct_?no|iban|passport(_number)?|national_id)$/.test(k)) flags.personal = true;
      }

      if (typeof value === 'number' && /(^|_)(amount|total|price|fee|fees|balance|subtotal|cost|charge|requested_amount|amount_paid|amount_due)$/.test(k) && cur) {
        add(p, value, { title: 'Amount', text: explainAmount(k, value, cur, host) });
        continue;
      }

      const t = explainTime(key, value, now);
      if (t) { add(p, value, t); continue; }

      if (typeof value === 'number' && /^(expires_in|expiresin|ttl|max_age)$/.test(k)) {
        add(p, value, { title: 'Lifetime', text: `Valid for ${formatDuration(value)} from when it was issued.` });
        continue;
      }

      if (typeof value === 'string' && (k === 'status' || k.endsWith('_status') || k === 'state') && STATES[value.toLowerCase()]) {
        add(p, value, { title: 'Status', text: STATES[value.toLowerCase()] });
        continue;
      }

      if (typeof value === 'string' && /^(currency|currency_code)$/.test(k) && CURRENCIES[value.toUpperCase()]) {
        add(p, value, { title: 'Currency', text: `${CURRENCIES[value.toUpperCase()]}.` });
        continue;
      }

      if (/^(request_?id|requestid|trace_?id|traceid|correlation_?id|correlationid)$/.test(k)) {
        add(p, value, { title: 'Request ID', text: 'An ID for this exact request. Include it when you contact support.' });
        continue;
      }

      if (typeof value === 'string' && /(authorization_url|checkout_url|payment_link|redirect_url|hosted_url|approval_url|link)$/.test(k) && /^https?:\/\//.test(value)) {
        add(p, value, { title: 'Next step URL', text: 'Send the user (or customer) to this address to continue, for example to complete a payment.' });
        continue;
      }

      if ((k === 'livemode' || k === 'live_mode') && typeof value === 'boolean') {
        flags.testMode = !value;
        add(p, value, { title: 'Mode', text: value ? 'Created in live mode, with real money and real data.' : 'Created in test mode. It will not be visible with live keys, and the other way round.' });
        continue;
      }
      if (k === 'domain' && (value === 'test' || value === 'live')) {
        flags.testMode = value === 'test';
        add(p, value, { title: 'Mode', text: value === 'test' ? 'Created in test mode. It will not be visible with live keys.' : 'Created in live mode, with real money and real data.' });
        continue;
      }

      if (k === 'gateway_response' && typeof value === 'string') {
        add(p, value, { title: 'Processor message', text: 'The message from the bank or payment processor about this transaction. Often the most specific reason it failed or succeeded.' });
        continue;
      }

      if (typeof value === 'string' && (k === 'id' || k.endsWith('_id') || k === 'reference' || k === 'ref')) {
        const m = value.match(/^([A-Za-z]+)_/);
        if (m && ID_PREFIX[m[1]]) add(p, value, { title: 'ID', text: `An ID. The "${m[1]}_" prefix usually means a ${ID_PREFIX[m[1]]}.` });
      }
    }
  }

  function visit(v, path) {
    if (isObj(v)) visitObject(v, path);
    else if (Array.isArray(v)) v.forEach((x, i) => visit(x, [...path, { index: i }]));
  }

  visit(json, []);
  return { fields: out, flags, truncated: out.length >= MAX };
}

function pagination(o) {
  const bits = [];
  const page = o.page ?? o.current_page ?? o.currentPage ?? o.pageNumber;
  const pages = o.total_pages ?? o.totalPages ?? o.last_page ?? o.pageCount ?? o.page_count;
  const per = o.per_page ?? o.perPage ?? o.page_size ?? o.pageSize ?? o.limit;
  const total = o.total ?? o.total_count ?? o.totalCount ?? o.total_results ?? o.totalResults;
  const hasMore = o.has_more ?? o.hasMore ?? o.has_next ?? o.hasNextPage ?? o.has_next_page;
  const next = o.next ?? o.next_page_url ?? o.nextPageToken ?? o.next_cursor ?? o.nextCursor ?? o.cursor
    ?? (isObj(o.links) ? o.links.next : undefined);
  const num = (x) => typeof x === 'number' || (typeof x === 'string' && /^\d+$/.test(x));

  if (num(page) && num(pages)) bits.push(`Page ${page} of ${pages}.`);
  else if (num(page) && (num(per) || num(total))) bits.push(`Page ${page}.`);
  if (num(per) && (num(page) || num(total) || hasMore !== undefined)) bits.push(`${per} per page.`);
  if (num(total) && (num(page) || num(per) || hasMore !== undefined || next)) bits.push(`${total} results in total.`);
  if (typeof hasMore === 'boolean') bits.push(hasMore ? 'There are more results after these.' : 'This is the last page.');
  if (typeof next === 'string' && next) bits.push('To get the next page, use the "next" value or URL given here.');
  else if (next === null && hasMore === undefined && bits.length) bits.push('There is no next page.');
  if (num(page) && num(pages) && Number(page) >= Number(pages) && hasMore === undefined) bits.push('This is the last page.');
  return bits.length >= 2 ? `The results are split into pages. ${bits.join(' ')}` : null;
}
