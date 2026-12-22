// From a Vercel (or plain Node) request to a plain handle({ body, headers, ip, now }) call, and back.
// No Firebase here. Logs never carry the request body, customer data or error messages: only the error kind.

const MAX_BODY = 64 * 1024;

// The caller's IP from the proxy headers. Vercel's exact headers are checked at release 1 and this is the
// one place to change. No usable header gives "unknown", which the rate limits count as one shared caller.
export const clientIp = headers => {
  const h = headers || {};
  const first = v => String(Array.isArray(v) ? v[0] : v ?? "").split(",")[0].trim().slice(0, 64);
  return first(h["x-vercel-forwarded-for"]) || first(h["x-forwarded-for"]) || first(h["x-real-ip"]) || "unknown";
};

const STATUS = {
  bad_input: 400, bad_action: 400,
  unauthorized: 401, forbidden: 403, site_closed: 403,
  not_found: 404, bad_promo: 404,
  rate_limited: 429, not_configured: 503,
  email_not_configured: 503, email_failed: 502,
};
// Any other domain refusal (out_of_stock, total_changed, needs_review, not_payable, ...) is a conflict.
export const statusOf = code => STATUS[code] ?? 409;

// The token of an "Authorization: Bearer <token>" header, or null.
export const bearer = headers => {
  const m = /^Bearer\s+(\S+)$/i.exec(String(headers?.authorization || "").trim());
  return m ? m[1] : null;
};

export const errorBody = (code, detail) => (detail === undefined ? { error: code } : { error: code, detail });

// A store result { ok: false, code, detail? } as a response.
export const reply = r => ({ status: statusOf(r.code), body: errorBody(r.code, r.detail) });

class BodyError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

const readBody = async req => {
  // Vercel may hand over a body it already read and parsed: the size limit still applies.
  if (req.body !== undefined) {
    const text = typeof req.body === "string" ? req.body : JSON.stringify(req.body) ?? "";
    if (Buffer.byteLength(text, "utf8") > MAX_BODY) throw new BodyError(413, "too_large");
    return typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new BodyError(413, "too_large");
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
};

const send = (res, status, body) => {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
};

export const vercelHandler = handle => async (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, errorBody("method_not_allowed"));
  }
  // Only JSON: a cross-site HTML form cannot send it without the browser asking first.
  const type = String(req.headers?.["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return send(res, 415, errorBody("unsupported_media_type"));
  let body;
  try {
    body = await readBody(req);
  } catch (e) {
    if (e instanceof BodyError) return send(res, e.status, errorBody(e.code));
    return send(res, 400, errorBody("bad_input"));
  }
  try {
    const out = await handle({ body, headers: req.headers || {}, ip: clientIp(req.headers), now: Date.now() });
    return send(res, out.status, out.body);
  } catch (e) {
    if (e && e.message === "NOT_CONFIGURED") return send(res, 503, errorBody("not_configured"));
    console.error("api error:", (e && (e.code || e.name)) || typeof e);
    return send(res, 500, errorBody("server"));
  }
};
