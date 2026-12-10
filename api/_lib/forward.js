// Shared by api/visit.js and api/create-checkout-session.js: the same-origin gate, Vercel geo
// headers, and the private notification webhook. Nothing here logs, and nothing here ever reads
// the visitor's IP. Env: OMNIX_VISIT_WEBHOOK_URL, OMNIX_VISIT_WEBHOOK_SECRET.
// (Files under api/_lib are not deployed as routes.)

const PROD_ORIGIN = 'https://www.omnixgenerational.com';
const SITE = 'omnixgenerational.com';
const MAX_FIELD_CHARS = 200;
const WEBHOOK_TIMEOUT_MS = 1800;

// Production accepts only the www origin. Previews also accept their own deployment URLs.
function allowedOrigin(origin) {
  const list = [PROD_ORIGIN];
  if (process.env.VERCEL_ENV !== 'production') {
    if (process.env.VERCEL_URL) list.push('https://' + process.env.VERCEL_URL);
    if (process.env.VERCEL_BRANCH_URL) list.push('https://' + process.env.VERCEL_BRANCH_URL);
  }
  return typeof origin === 'string' && list.includes(origin) ? origin : null;
}

// Strings only, control characters removed, capped.
function text(value) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_FIELD_CHARS) : '';
}

function region(req) {
  const country = String(req.headers['x-vercel-ip-country'] || '').toUpperCase();
  let area = '';
  try {
    area = decodeURIComponent(String(req.headers['x-vercel-ip-country-region'] || ''));
  } catch (e) {
    area = '';
  }
  return { country: /^[A-Z]{2}$/.test(country) ? country : '', region: text(area).slice(0, 40) };
}

function webhookTarget() {
  const url = process.env.OMNIX_VISIT_WEBHOOK_URL;
  const secret = process.env.OMNIX_VISIT_WEBHOOK_SECRET;
  if (!url || !secret) return null;
  try {
    const u = new URL(url);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
    return { url: u.toString(), secret };
  } catch (e) {
    return null;
  }
}

const notifierConfigured = () => webhookTarget() !== null;

// Posts one event to the notification webhook. Never throws; resolves when sent, failed or timed out.
// Callers pass only the fields they mean to share; ts and site are added here.
async function notify(event, timeoutMs = WEBHOOK_TIMEOUT_MS) {
  const target = webhookTarget();
  if (!target) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(target.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + target.secret },
      body: JSON.stringify({ ...event, ts: new Date().toISOString(), site: SITE }),
      signal: controller.signal,
    });
  } catch (e) {
    // Swallowed on purpose: notifications must never surface errors or log request data.
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { allowedOrigin, text, region, notify, notifierConfigured };
