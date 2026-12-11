// Reads whatever the user pasted and splits it into status, headers and body.
//
// Accepts:
//   - just a body (JSON or text)
//   - a raw HTTP response:          HTTP/1.1 401 Unauthorized \n Header: value \n\n {body}
//   - `curl -i` output, including several responses in a row (redirects, 100 Continue)
//   - `curl -v` output, where request lines start with "> " and response lines with "< "

const STATUS_LINE = /^HTTP\/[\d.]+\s+(\d{3})(?:\s+(.*))?$/i;
const HEADER_LINE = /^([A-Za-z0-9!#$%&'*+.^_`|~-]+):\s*(.*)$/;
const REQUEST_LINE = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+)(?:\s+HTTP\/[\d.]+)?$/i;

export function parseResponse(text) {
  const raw = String(text ?? '').replace(/\r\n?/g, '\n');
  const result = {
    status: null,
    statusText: null,
    headers: [],          // [{ name, value }] in original order, names lower-cased
    body: '',
    json: undefined,      // parsed body, if it is JSON
    jsonError: null,
    request: null,        // { method, url } when curl -v shows the request
    format: 'body',       // body | http | curl-verbose
  };

  const lines = raw.split('\n');
  const verbose = lines.some((l) => /^< HTTP\//i.test(l));
  let bodyLines;

  if (verbose) {
    result.format = 'curl-verbose';
    const reqHeaders = {};
    let reqLine = null;
    const other = [];
    for (const l of lines) {
      if (l === '>' || l.startsWith('> ')) {
        const s = l.slice(1).trim();
        const m = s.match(REQUEST_LINE);
        if (m) reqLine = { method: m[1].toUpperCase(), path: m[2] };
        const h = s.match(HEADER_LINE);
        if (h) reqHeaders[h[1].toLowerCase()] = h[2];
      } else if (l === '<' || l.startsWith('< ')) {
        const s = l.slice(1).trim();
        const m = s.match(STATUS_LINE);
        if (m) {
          // A new response starts (after a redirect or 100 Continue): keep only the last one.
          result.status = Number(m[1]);
          result.statusText = m[2] || null;
          result.headers = [];
        } else {
          const h = s.match(HEADER_LINE);
          if (h) result.headers.push({ name: h[1].toLowerCase(), value: h[2] });
        }
      } else if (!/^[*{}] /.test(l) && !/^\s*% Total|^\s*Dload|^\s*\d+\s+\d+\s+\d+/.test(l)) {
        other.push(l); // curl's "* " info lines and progress meter are dropped
      }
    }
    if (reqLine) {
      const host = reqHeaders.host;
      const url = /^https?:/i.test(reqLine.path) || !host ? reqLine.path : `https://${host}${reqLine.path}`;
      result.request = { method: reqLine.method, url };
    }
    bodyLines = other;
  } else {
    // Skip anything before the first status line, then take the LAST response block.
    let i = lines.findIndex((l) => STATUS_LINE.test(l.trim()));
    if (i === -1) {
      bodyLines = lines;
    } else {
      result.format = 'http';
      for (;;) {
        const m = lines[i].trim().match(STATUS_LINE);
        result.status = Number(m[1]);
        result.statusText = m[2] || null;
        result.headers = [];
        i++;
        while (i < lines.length && lines[i].trim() !== '') {
          const h = lines[i].trim().match(HEADER_LINE);
          if (h) result.headers.push({ name: h[1].toLowerCase(), value: h[2] });
          i++;
        }
        i++; // blank line
        // Another status line right after (e.g. "HTTP/1.1 100 Continue" then the real one)?
        let j = i;
        while (j < lines.length && lines[j].trim() === '') j++;
        if (j < lines.length && STATUS_LINE.test(lines[j].trim())) { i = j; continue; }
        break;
      }
      bodyLines = lines.slice(i);
    }
  }

  result.body = bodyLines.join('\n').trim();
  if (result.body) {
    try {
      result.json = JSON.parse(result.body);
    } catch (e) {
      result.jsonError = String(e.message || e);
    }
  }
  return result;
}

export function header(parsed, name) {
  const h = parsed.headers.find((x) => x.name === name.toLowerCase());
  return h ? h.value : null;
}

// "POST https://api.paystack.co/transaction/initialize" or just a URL.
export function parseRequestLine(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const m = s.match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+)/i);
  if (m) return { method: m[1].toUpperCase(), url: m[2] };
  if (/^(https?:\/\/|\/)\S+$/i.test(s)) return { method: null, url: s };
  return null;
}

// Host name from a URL, without relying on the URL class (not every JS runtime has it).
export function hostOf(url) {
  const m = String(url ?? '').match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?(\[[^\]]+\]|[^:/?#]+)/i);
  return m ? m[1].toLowerCase() : null;
}
