// Checkout is disabled. This endpoint never creates a payment session.
module.exports = (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(410).json({ error: 'checkout unavailable' });
};
