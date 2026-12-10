// Live visit notifications. The cookieless beacon (scripts/visit-beacon.js, injected into
// production pages only) posts one small JSON event here; we add a rough region from Vercel's geo
// headers and forward it to the private webhook (api/_lib/forward.js). Nothing is stored or logged,
// and the visitor's IP is used only as an in-memory rate-limit key (hashed with a per-instance salt) -
// it never leaves this function and is never part of the forwarded payload.
//
// Every path answers 204 (the beacon never reads the response); the only exception is 405 for
// non-POST requests. checkout_start is not accepted from browsers; only the checkout function sends it.

const crypto = require('node:crypto');
const { allowedOrigin, text, region, notify, notifierConfigured } = require('./_lib/forward.js');

const BROWSER_EVENTS = ['pageview', 'booking_click'];
const DEVICES = ['mobile', 'tablet', 'desktop'];

const MAX_BODY_BYTES = 2048;
const RATE_LIMIT = 30; // requests per window per IP, per function instance
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_KEYS = 5000;

const BOT_UA = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|curl|wget|python-requests|python-urllib|httpclient|okhttp|go-http-client|axios|node-fetch|postman|monitor|uptime|pingdom/i;

const salt = crypto.randomBytes(16);
const hits = new Map(); // hashed ip -> { start, count }

function clientKey(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = fwd || String(req.headers['x-real-ip'] || '') || (req.socket && req.socket.remoteAddress) || '';
  return crypto.createHash('sha256').update(salt).update(ip).digest('hex');
}

function overLimit(key, now) {
  if (hits.size > RATE_MAX_KEYS) {
    for (const [k, v] of hits) if (now - v.start >= RATE_WINDOW_MS) hits.delete(k);
    if (hits.size > RATE_MAX_KEYS) hits.clear();
  }
  const entry = hits.get(key);
  if (!entry || now - entry.start >= RATE_WINDOW_MS) {
    hits.set(key, { start: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT;
}

async function readBody(req) {
  const declared = Number(req.headers['content-length']);
  if (declared > MAX_BODY_BYTES) return null;
  let body = req.body;
  if (body === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) return null;
      chunks.push(chunk);
    }
    body = Buffer.concat(chunks).toString('utf8');
  }
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') {
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) return null;
    body = JSON.parse(body);
  } else if (JSON.stringify(body).length > MAX_BODY_BYTES) {
    return null;
  }
  return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
}

function withoutQueryOrFragment(value) {
  return text(value).split(/[?#]/)[0];
}

function cleanEvent(body) {
  if (!BROWSER_EVENTS.includes(body.event)) return null;
  const path = withoutQueryOrFragment(body.path);
  if (!path.startsWith('/')) return null;
  const referrer = withoutQueryOrFragment(body.referrer);
  return {
    event: body.event,
    path,
    referrer: /^https?:\/\//i.test(referrer) ? referrer : '',
    utm_source: text(body.utm_source),
    utm_campaign: text(body.utm_campaign),
    device: DEVICES.includes(body.device) ? body.device : 'unknown',
  };
}

async function record(req) {
  if (!allowedOrigin(req.headers.origin)) return;
  if (!notifierConfigured()) return;
  const ua = String(req.headers['user-agent'] || '');
  if (!ua || BOT_UA.test(ua)) return;
  if (overLimit(clientKey(req), Date.now())) return;
  const body = await readBody(req);
  const visit = body && cleanEvent(body);
  if (!visit) return;
  await notify({ ...visit, ...region(req) });
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Allow', 'POST');
    return res.end();
  }
  try {
    await record(req);
  } catch (e) {
    // Swallowed on purpose: visit tracking must never surface errors or log request data.
  }
  res.statusCode = 204;
  res.setHeader('Cache-Control', 'no-store');
  return res.end();
};
