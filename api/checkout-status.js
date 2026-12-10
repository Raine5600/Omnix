// GET /api/checkout-status?session_id=cs_... -> { paid: true | false }, nothing else.
// The /success page uses this instead of trusting its URL. Never returns email or amount. Never logs.

const { stripe, stripeConfigured } = require('./_lib/stripe.js');

const SESSION_ID = /^cs_[A-Za-z0-9_]{8,250}$/;

function reply(res, status, paid) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  return res.end(JSON.stringify({ paid }));
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return reply(res, 405, false);
  }
  const id = req.query && req.query.session_id;
  if (typeof id !== 'string' || !SESSION_ID.test(id)) return reply(res, 400, false);
  if (!stripeConfigured()) return reply(res, 200, false);
  try {
    const r = await stripe('GET', 'checkout/sessions/' + encodeURIComponent(id), null, 5000);
    return reply(res, 200, Boolean(r.ok && r.data && r.data.payment_status === 'paid'));
  } catch (e) {
    return reply(res, 200, false);
  }
};
