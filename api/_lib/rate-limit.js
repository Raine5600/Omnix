// Per-IP rate limiter, in memory per function instance (best effort; no storage).
// The IP is hashed with a random per-instance salt and used only as a Map key: it is never
// returned, logged, or forwarded.

const crypto = require('node:crypto');

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || String(req.headers['x-real-ip'] || '') || (req.socket && req.socket.remoteAddress) || '';
}

// Returns isLimited(req, now?) -> true once a key exceeds 'limit' requests in a fixed window.
function createRateLimiter({ limit, windowMs, maxKeys = 5000 }) {
  const salt = crypto.randomBytes(16);
  const hits = new Map(); // hashed ip -> { start, count }
  return function isLimited(req, now = Date.now()) {
    if (hits.size > maxKeys) {
      for (const [k, v] of hits) if (now - v.start >= windowMs) hits.delete(k);
      if (hits.size > maxKeys) hits.clear();
    }
    const key = crypto.createHash('sha256').update(salt).update(clientIp(req)).digest('hex');
    const entry = hits.get(key);
    if (!entry || now - entry.start >= windowMs) {
      hits.set(key, { start: now, count: 1 });
      return false;
    }
    entry.count += 1;
    return entry.count > limit;
  };
}

module.exports = { createRateLimiter };
