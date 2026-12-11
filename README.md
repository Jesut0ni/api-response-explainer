# API Response Explainer

Paste an API response and find out what happened, why the request may have failed, and what to check next, in plain English.

**[Try it live →](https://jesut0ni.github.io/api-response-explainer/)**

![API Response Explainer explaining a 401 from Paystack: the verdict, the reason, and a checklist of what to check next](docs/screenshot.png)

[![CI](https://github.com/Jesut0ni/api-response-explainer/actions/workflows/ci.yml/badge.svg)](https://github.com/Jesut0ni/api-response-explainer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

## The problem

An API call fails, and what you get back is a status code, a pile of headers and a blob of JSON. Working out what it means takes knowledge spread across RFCs, provider docs and experience:

- `401` and `403` sound alike but need different fixes.
- Some APIs (GraphQL, Slack, many payment APIs) answer **`200 OK` even when the call failed**. The failure is only in the body.
- GitHub reports rate limiting as `403`, so it looks like a permissions problem.
- A `502` with an HTML body never reached the API at all. Something in front of it answered.
- `"amount": 4550000` from Paystack is **₦45,500**, because amounts are in kobo.
- A token in the response may have already expired, which you can only see by decoding it.

## What it does

Paste the body, or the full response with its status line and headers (`curl -i` or `curl -v` output works as is). You get:

1. **A verdict.** What happened, in one sentence, including failures hidden behind a `200`.
2. **Why it may have failed.** Likely causes for this status code and error.
3. **What to check next.** A checklist specific to the error, which you can tick off as you go.
4. **Error details.** The API's own code, message, field errors and documentation link, pulled out of whatever format it uses.
5. **Headers explained.** Rate limits (with the reset time in your time zone), Retry-After, WWW-Authenticate, CORS, deprecation and sunset dates, request IDs to give to support.
6. **Fields explained.** Timestamps turned into real dates, amounts in kobo or cents converted, JWTs decoded with their expiry checked, pagination summarised, test or live mode spotted, and statuses like `requires_action` or `abandoned` explained.
7. **Warnings** when the response contains secret keys, tokens or personal data, so you redact them before sharing.

**Compare mode:** paste a response from when it worked and one from when it broke. It shows what changed in the status, headers and body, ignoring timestamps and request IDs, and highlights type changes and missing fields. Then it explains the failing response. This uses the engine from [JSON Diff](https://github.com/Jesut0ni/json-diff), the first project in this series.

**Copy as Markdown** turns the whole explanation into text for a bug report, pull request or chat message.

## What it recognises

| Area | Covered |
|---|---|
| HTTP status codes | All standard codes, plus nginx `499` and Cloudflare `520`–`524` |
| Error formats | Stripe, Google APIs, RFC 9457 Problem Details, JSON:API, GraphQL, OAuth 2.0, Slack, GitHub, the status + message formats Paystack and Flutterwave use (`"status": false` or `"status": "error"`, plus `message`), whichever API sends them, Rails/Laravel/Django field errors, FastAPI validation errors, and generic `error` / `message` bodies |
| Headers | Rate limit headers (`x-ratelimit-*`, `ratelimit-*`), `Retry-After`, `WWW-Authenticate`, `Location`, `Content-Type`, `Deprecation`, `Sunset`, `Allow`, CORS, `Set-Cookie`, request ID headers, and proxy or CDN `Server` headers |
| Fields | ISO dates, Unix timestamps, amounts and currencies, JWTs, secret keys, pagination, status values, test or live mode, request IDs, next-step URLs, ID prefixes |
| Non-JSON bodies | HTML error pages from nginx, Cloudflare, Apache, AWS and Vercel |

Amounts are converted using what each API actually does: Paystack and Stripe send the smallest unit (kobo, cents), and Flutterwave sends whole units. For other APIs it shows both readings and tells you to check the documentation.

## Private by design

There is no AI and no server. Every explanation comes from built-in rules that run in your browser. Your response is never uploaded or saved, which matters because API responses often contain tokens, keys and customers' personal data.

## Run it locally

There is no build step and there are no dependencies. Serve the folder over HTTP (ES modules don't load from `file://`):

```bash
git clone https://github.com/Jesut0ni/api-response-explainer.git
cd api-response-explainer
python3 -m http.server 8000
# open http://localhost:8000
```

## Tests

```bash
node tests/explain.test.js
# or: npm test
```

On a Mac without Node, macOS's built-in JavaScript engine runs them too:

```bash
/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc -m tests/explain.test.js
```

The tests run every built-in example end to end, plus parsing edge cases (CRLF line endings, `100 Continue`, `curl -v`), each error format, timestamps, amounts, JWTs and pagination. They run on every push through GitHub Actions.

## How it works

```
src/parse.js              splits pasted text into status, headers, body (raw HTTP, curl -i, curl -v)
src/explain.js            builds the report; compare mode
src/knowledge/status.js   every HTTP status code: meaning, causes, checks, whether to retry
src/knowledge/errors.js   error format detectors for each API style
src/knowledge/headers.js  header explanations
src/knowledge/fields.js   field explanations: dates, money, tokens, pagination, statuses
src/knowledge/time.js     "in 12 minutes (Thu 11 Dec, 14:05)"
src/report.js             Markdown output
src/diff.js               structural diff, from JSON Diff
src/app.js                the page
src/examples.js           sample responses for the example buttons
```

All the knowledge is plain data in `src/knowledge/`. Adding a new API's error format means adding one detector function to `errors.js` and a test.

## Limitations

- **Rules, not understanding.** It recognises common formats and field names. A custom error format it has never seen gets a generic explanation, built from whatever `error`, `message` or `errors` fields it can find.
- **The examples are samples.** They show common situations and are written for this tool. Real provider messages vary.
- **Amounts for unknown APIs are ambiguous.** It can't know whether `4550` means 4,550 or 45.50, so it shows both.
- **JWTs are decoded, not verified.** The signature isn't checked.

## Read more

[A 200 OK can still mean your request failed. I built an API Response Explainer to read the rest.](https://medium.com/@jesutoniomiye/a-200-ok-can-still-mean-your-request-failed-i-built-an-api-response-explainer-to-read-the-rest-999b4429a82c), the story behind this tool on Medium.

## License

[MIT](LICENSE)
