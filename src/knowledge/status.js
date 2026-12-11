// Plain-English knowledge about HTTP status codes.
// retry: 'no' = sending the same request again will fail the same way
//        'wait' = retry after waiting (respect Retry-After)
//        'yes' = usually safe to retry, ideally with backoff
//        'n/a' = not an error

export const STATUS = {
  100: { name: 'Continue', meaning: 'The server got the request headers and is ready for the body. This is an in-between step, not a final answer.', retry: 'n/a' },
  101: { name: 'Switching Protocols', meaning: 'The server agreed to switch protocols, usually to a WebSocket.', retry: 'n/a' },

  200: { name: 'OK', meaning: 'The request worked.', retry: 'n/a' },
  201: { name: 'Created', meaning: 'The request worked and a new resource was created.', retry: 'n/a',
    checks: ['Save the ID of the new resource from the body, or the Location header if there is one.', 'Do not resend the same request unless the API supports idempotency keys, or you may create a duplicate.'] },
  202: { name: 'Accepted', meaning: 'The server accepted the request but has not finished processing it. The work happens later.', retry: 'n/a',
    checks: ['Look for a job ID, status URL or webhook to find out when the work actually finishes.', 'Do not treat this as "done". The work can still fail.'] },
  204: { name: 'No Content', meaning: 'The request worked and there is deliberately no body.', retry: 'n/a' },
  206: { name: 'Partial Content', meaning: 'The server returned only part of the resource, as asked for by a Range header.', retry: 'n/a' },

  301: { name: 'Moved Permanently', meaning: 'The resource has a new permanent address, given in the Location header.', retry: 'no',
    causes: ['The endpoint moved, or you called http:// on an API that only serves https://.', 'A trailing slash difference, such as /users versus /users/.'],
    checks: ['Update your code to call the URL in the Location header directly.', 'Some clients turn a POST into a GET when following this redirect, which silently drops your body. Call the final URL directly.'] },
  302: { name: 'Found (temporary redirect)', meaning: 'The resource is temporarily at another address, given in the Location header.', retry: 'no',
    causes: ['You are being redirected to a login page, which usually means you are not authenticated.', 'The API sends you to a signed download URL.'],
    checks: ['Look at the Location header. If it points to a login page, your credentials are missing or were not accepted.', 'Make sure your HTTP client follows redirects if that is what you want (curl needs -L).'] },
  303: { name: 'See Other', meaning: 'The result is at another URL, which you should fetch with GET.', retry: 'no' },
  304: { name: 'Not Modified', meaning: 'The resource has not changed since the version you already have, so the body is empty on purpose.', retry: 'n/a',
    checks: ['This is a response to an If-None-Match or If-Modified-Since header. Use your cached copy.'] },
  307: { name: 'Temporary Redirect', meaning: 'Repeat the same request, with the same method and body, at the URL in the Location header.', retry: 'no' },
  308: { name: 'Permanent Redirect', meaning: 'The resource has moved permanently. Repeat the same request, with the same method and body, at the URL in the Location header.', retry: 'no',
    checks: ['Update your code to use the new URL.'] },

  400: { name: 'Bad Request', meaning: 'The server could not accept the request because something about it is malformed or invalid.', retry: 'no',
    causes: ['The body is not valid JSON, or is missing a Content-Type: application/json header.', 'A required field is missing, or a field has the wrong type or format.', 'A query parameter has an invalid value.'],
    checks: ['Read the error message and any field or "param" it names. It usually points at the exact problem.', 'Check that you send Content-Type: application/json and that your body is valid JSON.', 'Compare your request with an example from the API documentation, field by field.', 'Check types: numbers sent as strings, or strings sent as numbers, are a common cause.'] },
  401: { name: 'Unauthorized', meaning: 'The server does not know who you are. Your credentials are missing, wrong or expired.', retry: 'no',
    causes: ['No Authorization header was sent, or it has the wrong format (for example, missing "Bearer ").', 'The API key or token is wrong, revoked or expired.', 'You are using a test key against live mode, or the other way round.', 'The key belongs to a different account or environment.'],
    checks: ['Check that the Authorization header is actually being sent. Print the outgoing request.', 'Check the format: usually "Authorization: Bearer <token>", with one space and no quotes.', 'Make sure the key matches the environment: test keys for test mode, live keys for live mode.', 'If you use access tokens, check whether it has expired and refresh it.', 'Look for stray spaces or newlines in the key, especially if it comes from an environment variable.'] },
  402: { name: 'Payment Required', meaning: 'Payment is needed. Payment APIs use this when a charge fails, and other services use it when a plan or quota needs upgrading.', retry: 'no',
    causes: ['A card was declined, or a charge could not be completed.', 'Your account has run out of credits, or the feature needs a paid plan.'],
    checks: ['Read the error code and message. Payment APIs usually say exactly why, such as insufficient funds or an expired card.', 'Check your account billing and plan limits with the provider.'] },
  403: { name: 'Forbidden', meaning: 'The server knows who you are, but you are not allowed to do this.', retry: 'no',
    causes: ['Your key or token does not have the permission or scope this action needs.', 'The resource belongs to another account or organisation.', 'Your IP address is not on an allowlist, or the request was blocked by a firewall or WAF.', 'Some APIs (such as GitHub) also use 403 for rate limiting.'],
    checks: ['Check which scopes or permissions your key has, and which ones this endpoint needs.', 'Confirm the resource belongs to the account your key is for.', 'If the body is an HTML page, a firewall or CDN probably blocked you before the request reached the API.', 'Check the rate limit headers. If the remaining count is 0, this is rate limiting, not permissions.'] },
  404: { name: 'Not Found', meaning: 'There is nothing at this URL, or the specific item you asked for does not exist.', retry: 'no',
    causes: ['A typo in the path, a missing or extra version prefix (/v1/), or a trailing slash difference.', 'The ID is wrong, was deleted, or belongs to a different account or environment.', 'You are calling the test environment for something created in live, or the other way round.', 'Some APIs return 404 instead of 403 to hide resources you are not allowed to see.'],
    checks: ['Check the full URL character by character against the documentation, including the version prefix.', 'Check that the ID exists and was created with the same key and environment.', 'If the body is an HTML page, you may be hitting the wrong host altogether.'] },
  405: { name: 'Method Not Allowed', meaning: 'The URL exists, but it does not accept this HTTP method.', retry: 'no',
    causes: ['Using GET where the endpoint expects POST, or the other way round.', 'A redirect turned your POST into a GET.'],
    checks: ['Check the method in the documentation. The Allow header, if present, lists the accepted methods.', 'Make sure no redirect is happening on the way.'] },
  406: { name: 'Not Acceptable', meaning: 'The server cannot produce a response in the format your Accept header asked for.', retry: 'no',
    checks: ['Set Accept: application/json, or remove an unusual Accept header.'] },
  408: { name: 'Request Timeout', meaning: 'The server gave up waiting for your request to arrive in full.', retry: 'yes',
    checks: ['Retry. If it keeps happening, check for a slow network or a very large upload.'] },
  409: { name: 'Conflict', meaning: 'The request clashes with the current state of the resource.', retry: 'no',
    causes: ['Creating something that already exists, such as a duplicate email or reference.', 'Two updates to the same resource happened at the same time.', 'Reusing an idempotency key with a different request body.'],
    checks: ['Fetch the current state of the resource and decide whether your change still makes sense.', 'If you are creating something, check whether it already exists, and use a fresh unique reference.'] },
  410: { name: 'Gone', meaning: 'The resource used to exist and has been removed for good.', retry: 'no',
    checks: ['The endpoint or API version may be retired. Check the provider\'s changelog for a replacement.'] },
  411: { name: 'Length Required', meaning: 'The server needs a Content-Length header.', retry: 'no',
    checks: ['Send a Content-Length header, or send an empty body ("{}" or "") with POST requests instead of none.'] },
  412: { name: 'Precondition Failed', meaning: 'A condition you sent, such as If-Match, was not met, usually because someone else changed the resource first.', retry: 'no',
    checks: ['Fetch the latest version (and its ETag), reapply your change, and try again.'] },
  413: { name: 'Content Too Large', meaning: 'The request body is bigger than the server accepts.', retry: 'no',
    checks: ['Check the size limits in the documentation. Compress, split or upload large files another way.'] },
  414: { name: 'URI Too Long', meaning: 'The URL is too long for the server.', retry: 'no',
    checks: ['Move large parameters from the query string into a POST body.'] },
  415: { name: 'Unsupported Media Type', meaning: 'The server does not accept the format of the body you sent.', retry: 'no',
    causes: ['Missing or wrong Content-Type header, such as sending JSON as text/plain or as form data.'],
    checks: ['Set Content-Type: application/json when sending JSON, or whatever format the documentation asks for.'] },
  416: { name: 'Range Not Satisfiable', meaning: 'The Range header asked for a part of the file that does not exist.', retry: 'no' },
  418: { name: "I'm a teapot", meaning: 'A joke status code. Some services use it to block bots or unwanted requests.', retry: 'no' },
  421: { name: 'Misdirected Request', meaning: 'The request reached a server that cannot answer for this host.', retry: 'yes' },
  422: { name: 'Unprocessable Content', meaning: 'The request is well formed, but the data in it does not pass validation.', retry: 'no',
    causes: ['A field fails a rule: too short, out of range, an invalid email, a date in the past, and so on.', 'A combination of fields is not allowed together.'],
    checks: ['Look for a list of field errors in the body. It usually names each field and what is wrong with it.', 'Fix the values, not the format. The JSON itself was understood.'] },
  423: { name: 'Locked', meaning: 'The resource is locked and cannot be changed right now.', retry: 'wait' },
  425: { name: 'Too Early', meaning: 'The server will not process a request that might be replayed.', retry: 'yes' },
  426: { name: 'Upgrade Required', meaning: 'The server wants you to use a different protocol, such as a newer TLS or HTTP version.', retry: 'no',
    checks: ['Check the Upgrade header and the API\'s minimum TLS version.'] },
  428: { name: 'Precondition Required', meaning: 'The server requires a conditional request, such as one with an If-Match header.', retry: 'no' },
  429: { name: 'Too Many Requests', meaning: 'You have sent too many requests in a given time and hit a rate limit.', retry: 'wait',
    causes: ['A loop or retry logic sending requests too quickly.', 'Several servers or workers sharing the same key and limit.', 'A daily or monthly quota has been used up.'],
    checks: ['Wait before retrying. If there is a Retry-After header, wait at least that long.', 'Check the rate limit headers to see your limit and when it resets.', 'Add exponential backoff to your retries, and cache responses you fetch often.', 'If this is a quota rather than a short-term limit, retrying will not help until it resets.'] },
  431: { name: 'Request Header Fields Too Large', meaning: 'The headers you sent are too large, often because of big cookies or tokens.', retry: 'no',
    checks: ['Check for oversized cookies or Authorization tokens.'] },
  451: { name: 'Unavailable For Legal Reasons', meaning: 'The resource is blocked for legal reasons, often in certain countries.', retry: 'no' },
  499: { name: 'Client Closed Request', meaning: 'Not a standard code. Nginx logs it when the client hung up before the server answered.', retry: 'yes',
    checks: ['Your client timeout may be shorter than the time the server needs. Raise it, or make the operation faster or asynchronous.'] },

  500: { name: 'Internal Server Error', meaning: 'Something broke on the server while handling your request. This is usually not your fault.', retry: 'yes',
    causes: ['A bug or unhandled case on the server, sometimes triggered by unusual input.', 'A failure in something the server depends on, such as its database.'],
    checks: ['Retry once or twice with a delay. If it is temporary, it will pass.', 'If the same request always fails, an unusual input may be triggering a server bug. Try a simpler request to narrow it down.', 'Note the request ID from the headers or body and include it when you contact the provider\'s support.', 'Check the provider\'s status page.'] },
  501: { name: 'Not Implemented', meaning: 'The server does not support this functionality at all.', retry: 'no',
    checks: ['Check the method and endpoint against the documentation.'] },
  502: { name: 'Bad Gateway', meaning: 'A server in the middle, such as a load balancer or proxy, got an invalid answer from the server behind it.', retry: 'yes',
    causes: ['The application server crashed or restarted.', 'A deployment was in progress.', 'The upstream server took too long or closed the connection.'],
    checks: ['Retry with backoff. These are usually temporary.', 'If the body is an HTML error page from nginx, Cloudflare or a load balancer, the request never reached the application.', 'Check the provider\'s status page. If it is your own server, check whether the app process is running and look at its logs.'] },
  503: { name: 'Service Unavailable', meaning: 'The server is temporarily unable to handle requests, because of maintenance or overload.', retry: 'wait',
    checks: ['Wait and retry. If there is a Retry-After header, it says how long.', 'Check the provider\'s status page for maintenance or an incident.'] },
  504: { name: 'Gateway Timeout', meaning: 'A server in the middle gave up waiting for the server behind it to answer.', retry: 'yes',
    causes: ['The operation takes longer than the proxy\'s timeout, such as a big report or slow query.', 'The upstream server is overloaded or stuck.'],
    checks: ['Retry once. If it keeps happening, the request may be too slow. Ask for less data or use pagination.', 'Careful with retries for payments or other actions that change things: the first attempt may still have gone through. Check before retrying.'] },
  505: { name: 'HTTP Version Not Supported', meaning: 'The server does not support the HTTP version you used.', retry: 'no' },
  507: { name: 'Insufficient Storage', meaning: 'The server has run out of space to complete the request.', retry: 'wait' },
  508: { name: 'Loop Detected', meaning: 'The server found an infinite loop while processing the request.', retry: 'no' },
  511: { name: 'Network Authentication Required', meaning: 'You need to log in to the network first, such as a hotel or office Wi-Fi portal.', retry: 'no' },
  520: { name: 'Unknown Error (Cloudflare)', meaning: 'Not a standard code. Cloudflare got an empty or unexpected answer from the origin server.', retry: 'yes' },
  521: { name: 'Web Server Is Down (Cloudflare)', meaning: 'Not a standard code. Cloudflare could not connect to the origin server.', retry: 'yes' },
  522: { name: 'Connection Timed Out (Cloudflare)', meaning: 'Not a standard code. Cloudflare timed out connecting to the origin server.', retry: 'yes' },
  523: { name: 'Origin Is Unreachable (Cloudflare)', meaning: 'Not a standard code. Cloudflare could not reach the origin server.', retry: 'yes' },
  524: { name: 'A Timeout Occurred (Cloudflare)', meaning: 'Not a standard code. The origin server accepted the connection but took too long to answer (over 100 seconds by default).', retry: 'yes',
    checks: ['The operation is too slow for Cloudflare\'s timeout. Make it faster, or run it in the background and poll for the result.'] },
};

const CLASS = {
  1: { name: 'Informational', meaning: 'An in-between response, not a final answer.', retry: 'n/a' },
  2: { name: 'Success', meaning: 'The request worked.', retry: 'n/a' },
  3: { name: 'Redirect', meaning: 'The answer is somewhere else. Look at the Location header.', retry: 'no' },
  4: { name: 'Client error', meaning: 'The server says something is wrong with the request.', retry: 'no' },
  5: { name: 'Server error', meaning: 'Something went wrong on the server side.', retry: 'yes' },
};

export function statusInfo(code) {
  if (!Number.isInteger(code)) return null;
  const known = STATUS[code];
  const cls = CLASS[Math.floor(code / 100)];
  if (!known && !cls) return null;
  const base = known || { ...cls, name: `${cls.name} (${code})`, unknown: true };
  return { code, kind: kindOf(code), causes: [], checks: [], ...base };
}

export function kindOf(code) {
  if (code >= 500) return 'server';
  if (code >= 400) return 'client';
  if (code >= 300) return 'redirect';
  if (code >= 200) return 'success';
  return 'info';
}

export const RETRY_TEXT = {
  no: 'Retrying the same request will fail the same way. Something needs to change first.',
  wait: 'Retrying can work, but only after waiting.',
  yes: 'Usually temporary. Retrying with a delay often works.',
};
