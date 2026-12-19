// HTTP helpers both signed-in sites use (services/admin/, services/beta/): JSON logging for Cloud Logging, responses,
// bounded JSON bodies, the same-origin check on writes, and the sign-in page's headers.

export function log(severity, message, fields = {}) {
  const line = JSON.stringify({ severity, message, ...fields });
  (severity === "ERROR" || severity === "WARNING" ? console.error : console.log)(line);
}

/** A string or Buffer as text/plain, anything else as JSON; never cached. */
export function send(res, status, body, headers = {}) {
  const isJson = typeof body !== "string" && !Buffer.isBuffer(body);
  res.writeHead(status, {
    "Content-Type": isJson ? "application/json; charset=utf-8" : "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}

/** The request's JSON object; 413 past `max` bytes, 400 if it isn't a JSON object. */
export async function readJsonBody(req, max = 16_384) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > max) throw Object.assign(new Error("body too large"), { status: 413 });
    chunks.push(c);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw Object.assign(new Error("bad JSON"), { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw Object.assign(new Error("expected a JSON object"), { status: 400 });
  return body;
}

export const isLocal = (req) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(String(req.headers.host || ""));
export const selfOrigin = (req) => `${isLocal(req) ? "http" : "https"}://${req.headers["x-forwarded-host"] || req.headers.host}`;

/**
 * Requests that change something must be JSON (a cross-site form can't send that without a CORS preflight we never
 * answer) from our own origin; the session cookie's SameSite is on top of that.
 */
export function sameOriginJson(req) {
  const ct = String(req.headers["content-type"] || "");
  const origin = req.headers.origin;
  return ct.startsWith("application/json") && (!origin || origin === selfOrigin(req));
}

/** Headers for a page that signs in with Google Identity Services and loads only its own files. */
export const SIGNIN_PAGE_HEADERS = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self' https://accounts.google.com/gsi/client",
    "frame-src https://accounts.google.com/gsi/",
    "connect-src 'self' https://accounts.google.com/gsi/",
    "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
    "img-src 'self' data: https://*.googleusercontent.com",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; "),
  // GIS needs the origin in the referrer; no-referrer breaks its button
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};
