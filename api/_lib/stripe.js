// Minimal Stripe REST client: form-encoded requests with fetch, no SDK. Never logs.
// Env: STRIPE_SECRET_KEY.

const API = 'https://api.stripe.com/v1/';
const TIMEOUT_MS = 8000;

// Stripe's bracket encoding: { a: [{ b: 1 }] } -> a[0][b]=1
function encode(params, prefix, out) {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? prefix + '[' + key + ']' : key;
    if (typeof value === 'object') encode(value, name, out);
    else out.push(encodeURIComponent(name) + '=' + encodeURIComponent(String(value)));
  }
  return out;
}

const stripeConfigured = () => Boolean(process.env.STRIPE_SECRET_KEY);

// Resolves { ok, status, data, error } where error is Stripe's error object on failure.
// Network errors and timeouts resolve as { ok: false, status: 0 }.
async function stripe(method, path, params, timeoutMs = TIMEOUT_MS) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return { ok: false, status: 0, data: null, error: null };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const body = params ? encode(params, '', []).join('&') : undefined;
    const res = await fetch(API + path, {
      method,
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    return res.ok
      ? { ok: true, status: res.status, data, error: null }
      : { ok: false, status: res.status, data: null, error: (data && data.error) || null };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: null };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { stripe, stripeConfigured, encode };
