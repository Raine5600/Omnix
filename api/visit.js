// Live visit notifications. The cookieless beacon (scripts/visit-beacon.js, injected into
// production pages only) posts one small JSON event here; we add a rough region from Vercel's geo
// headers and forward it to the private webhook (api/_lib/forward.js). Nothing is stored or logged,
// and the visitor's IP is used only as an in-memory rate-limit key (hashed with a per-instance salt) -
// it never leaves this function and is never part of the forwarded payload.
//
// Every path answers 204 (the beacon never reads the response); the only exception is 405 for
// non-POST requests. checkout_start is not accepted from browsers; only the checkout function sends it.

const { allowedOrigin, text, region, notify, notifierConfigured } = require('./_lib/forward.js');
const { createRateLimiter } = require('./_lib/rate-limit.js');

const BROWSER_EVENTS = ['pageview', 'booking_click'];
const DEVICES = ['mobile', 'tablet', 'desktop'];

const MAX_BODY_BYTES = 2048;

const BOT_UA = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|curl|wget|python-requests|python-urllib|httpclient|okhttp|go-http-client|axios|node-fetch|postman|monitor|uptime|pingdom/i;

// 30 requests per minute per IP, per function instance.
const isLimited = createRateLimiter({ limit: 30, windowMs: 60 * 1000 });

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
  if (isLimited(req)) return;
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
