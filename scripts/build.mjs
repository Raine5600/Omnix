// Renders the offer cards and the /terms "Website Rebuild" section from
// config/offers.js into the pages, and writes the result to the build output.
//
//   node scripts/build.mjs            -> writes ./public (VERCEL_ENV decides noindex and the visit beacon)
//
// Placeholders in the source HTML:
//   <!--OFFERS:cards-->          the two lead offer cards
//   <!--OFFERS:terms-rebuild-->  the /terms Website Rebuild section
//   <!--OFFERS:terms-price-line-->  the /terms section 2 Website Rebuild price sentence
//
// Offer cards ship the regular price. scripts/offer-launch.js (inlined after the cards) asks
// /api/offer and swaps in the launch price only when the launch coupon is still valid.
//
// Vercel itself sends X-Robots-Tag: noindex on preview URLs.
// On non-production builds (VERCEL_ENV !== 'production') every page gets
// <meta name="robots" content="noindex">. Production builds keep the source
// robots tags unchanged.
//
// Visit beacon: production builds only (VERCEL_ENV=production) inline scripts/visit-beacon.js before
// </body> on every page. Preview and local builds get none, so they never report visits. To test the
// beacon locally: VERCEL_ENV=production node scripts/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { OFFERS, formatUsd } = require('../config/offers.js');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'public');
// Stripe helper scripts stay in the repo but are not published (they list old prices).
// Server code, build files and unused images are not published as static files.
const SKIP = new Set([
  '.git', 'node_modules', 'public', 'scripts', 'config', '.vercel', 'setup-stripe.js', 'checkout.js',
  'api', 'package.json', 'package-lock.json', 'vercel.json', 'avatars', 'omnix-logo-cutout.png',
]);

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Regular price by default; data-launch-amount and the hidden launch line are for offer-launch.js.
function renderPrice(price) {
  if (!price) return '';
  return [
    '      <p class="offer-price"><span class="offer-amount" data-launch-amount="' + esc(formatUsd(price.launchPriceCents)) + '">' +
      esc(formatUsd(price.regularPriceCents)) + '</span><span class="offer-unit">one-time</span></p>',
    '      <p class="offer-note offer-launch-note" data-launch-note>Launch price for the first ' + price.launchClientLimit +
      ' clients, then&nbsp;' + esc(formatUsd(price.regularPriceCents)) + '</p>',
  ].join('\n');
}

function renderPrimary(cta) {
  if (cta.kind === 'checkout') {
    return [
      '        <form class="offer-form" method="post" action="/api/create-checkout-session">',
      '          <input type="hidden" name="offer" value="' + esc(cta.offer) + '">',
      '          <button class="cta-button offer-button" type="submit">' + esc(cta.label) + '</button>',
      '        </form>',
    ].join('\n');
  }
  return '        <a class="cta-button offer-button" href="' + esc(cta.href) + '">' + esc(cta.label) + '</a>';
}

function renderExamples(offer) {
  if (!offer.examples.length) return '';
  const rows = offer.examples
    .map((e) => '        <p class="offer-example"><strong>' + esc(e.name) + '</strong><span>' + esc(e.line) + '</span></p>')
    .join('\n');
  return [
    '      <div class="offer-examples">',
    '        <p class="offer-examples-label">' + esc(offer.examplesLabel || 'Examples') + '</p>',
    rows,
    '      </div>',
  ].join('\n');
}

function renderCard(offer) {
  const lines = [
    '    <article class="offer-card" data-offer="' + esc(offer.id) + '" aria-labelledby="offer-' + esc(offer.id) + '">',
    '      <h2 class="offer-title" id="offer-' + esc(offer.id) + '">' + esc(offer.name) + '</h2>',
    '      <p class="offer-outcome">' + esc(offer.outcome) + '</p>',
  ];
  const price = renderPrice(offer.price);
  if (price) lines.push(price);
  lines.push('      <ul class="offer-points">');
  for (const p of offer.points) lines.push('        <li>' + esc(p) + '</li>');
  lines.push('      </ul>');
  if (offer.timing) lines.push('      <p class="offer-timing">' + esc(offer.timing) + '</p>');
  const examples = renderExamples(offer);
  if (examples) lines.push(examples);
  lines.push('      <div class="offer-actions">');
  if (offer.hosting && offer.price) {
    const hosting = offer.hosting.replace('{careMonthly}', formatUsd(offer.price.careMonthlyCents));
    lines.push('        <p class="offer-hosting">' + esc(hosting) + '</p>');
  }
  // Both cards end with the button and then one small text link, so the buttons line up.
  lines.push(renderPrimary(offer.cta));
  if (offer.fallback) {
    lines.push('        <a class="offer-fallback" href="' + esc(offer.fallback.href) + '">' + esc(offer.fallback.label) + '</a>');
  }
  lines.push('      </div>');
  lines.push('    </article>');
  return lines.join('\n');
}

const inlineScript = (file) => fs.readFileSync(path.join(ROOT, 'scripts', file), 'utf8')
  .split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//')).join('\n');
const offerLaunchSource = inlineScript('offer-launch.js');

function renderCards() {
  return [
    '<section class="offers-section" id="offers" aria-label="Offers">',
    '  <div class="offers-grid">',
    OFFERS.map(renderCard).join('\n'),
    '  </div>',
    '</section>',
    '<script id="offer-launch">\n' + offerLaunchSource + '\n</script>',
  ].join('\n');
}

function renderTermsPriceLine() {
  const p = OFFERS.find((o) => o.id === 'website-rebuild').price;
  return '<p class="rebuild-price-line">Website Rebuild is ' + esc(formatUsd(p.launchPriceCents)) + ' for the first ' +
    p.launchClientLimit + ' clients, then ' + esc(formatUsd(p.regularPriceCents)) + '.</p>';
}

function renderTermsRebuild() {
  const rebuild = OFFERS.find((o) => o.id === 'website-rebuild');
  const p = rebuild.price;
  const launch = esc(formatUsd(p.launchPriceCents));
  const regular = esc(formatUsd(p.regularPriceCents));
  const extra = esc(formatUsd(p.extraRoundOrPageCents));
  const care = esc(formatUsd(p.careMonthlyCents));
  const points = [
    'The rebuild (' + launch + ' launch price for the first ' + p.launchClientLimit + ' clients, then ' + regular +
      ') includes up to 5 pages, mobile-first design, basic SEO, and a contact form. Anything outside that scope is quoted separately.',
    'It includes 2 revision rounds. A round is one consolidated list of changes. Each extra round or extra page is ' + extra + '.',
    'We aim to launch within 7 days of receiving all content. The clock pauses while we wait on content, and the date is an estimate, not a guarantee.',
    'The client confirms they have the rights to all content they provide.',
    'Hosting is either a handoff (after which the client owns hosting, renewals and upkeep) or Omnix Care at ' + care +
      '/mo, which includes hosting and small edits, renews monthly, can be cancelled anytime, and gets the client their site files on cancellation.',
    'The client owns the delivered site after full payment. Third-party assets stay under their own licenses.',
    'No guarantee of rankings, traffic, leads or revenue.',
    esc(formatUsd(p.designFeeCents)) +
      ' of the rebuild price is a design fee and becomes non-refundable once design work starts. If you cancel after that, any remainder is refundable on request through our <a href="/contact">contact page</a>.',
  ];
  return [
    '<div class="terms-rebuild" id="website-rebuild">',
    '  <h2>Website Rebuild</h2>',
    '  <ul>',
    ...points.map((t) => '    <li>' + t + '</li>'),
    '  </ul>',
    '</div>',
  ].join('\n');
}

const BEACON_ID = 'visit-beacon';
const beaconSource = inlineScript('visit-beacon.js');

function injectBeacon(html, file) {
  const at = html.lastIndexOf('</body>');
  if (at === -1) throw new Error('No </body> to inject the visit beacon into: ' + file);
  return html.slice(0, at) + '<script id="' + BEACON_ID + '">\n' + beaconSource + '\n</script>\n' + html.slice(at);
}

const NOINDEX_META = '<meta name="robots" content="noindex">';

function applyNoindex(html) {
  if (/<meta\s+name="robots"[^>]*>/i.test(html)) {
    return html.replace(/<meta\s+name="robots"[^>]*>/i, NOINDEX_META);
  }
  return html.replace(/<\/head>/i, '  ' + NOINDEX_META + '\n</head>');
}

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (src === ROOT && SKIP.has(entry.name)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyTree(s, d);
    else fs.copyFileSync(s, d);
  }
}

const isProduction = process.env.VERCEL_ENV === 'production';

fs.rmSync(OUT, { recursive: true, force: true });
copyTree(ROOT, OUT);

let rendered = 0;
for (const file of fs.readdirSync(OUT)) {
  if (!file.endsWith('.html')) continue;
  const full = path.join(OUT, file);
  let html = fs.readFileSync(full, 'utf8');
  if (html.includes('<!--OFFERS:cards-->')) {
    html = html.split('<!--OFFERS:cards-->').join(renderCards());
    rendered++;
  }
  if (html.includes('<!--OFFERS:terms-price-line-->')) {
    html = html.split('<!--OFFERS:terms-price-line-->').join(renderTermsPriceLine());
  }
  if (html.includes('<!--OFFERS:terms-rebuild-->')) {
    html = html.split('<!--OFFERS:terms-rebuild-->').join(renderTermsRebuild());
  }
  if (!isProduction) html = applyNoindex(html);
  else html = injectBeacon(html, file);
  fs.writeFileSync(full, html);
}

const leftover = fs.readdirSync(OUT).filter((f) => f.endsWith('.html') && fs.readFileSync(path.join(OUT, f), 'utf8').includes('<!--OFFERS:'));
if (leftover.length) throw new Error('Unrendered offer placeholder in: ' + leftover.join(', '));

// Unfilled placeholders must not reach production: bracket text that opens with an
// ALL-CAPS word, e.g. [LEGAL ENTITY NAME] or [LEGAL ENTITY NAME, e.g., Omnix LLC].
const PLACEHOLDER = /\[[A-Z]{2,}[A-Z0-9 _&-]*(?:,[^\]\n]*)?\]/g;
const placeholders = [];
for (const f of fs.readdirSync(OUT).filter((f) => f.endsWith('.html')).sort()) {
  const lines = fs.readFileSync(path.join(OUT, f), 'utf8').split('\n');
  lines.forEach((line, i) => {
    for (const m of line.match(PLACEHOLDER) || []) placeholders.push(`${f}:${i + 1} ${m}`);
  });
}
if (placeholders.length) {
  const label = isProduction ? 'ERROR' : 'WARNING';
  console[isProduction ? 'error' : 'warn'](`${label}: ${placeholders.length} unfilled placeholder(s) in public/:`);
  for (const p of placeholders) console[isProduction ? 'error' : 'warn']('  ' + p);
  if (isProduction) process.exit(1);
}

console.log(`build: wrote public/ (${rendered} pages with offer cards, noindex=${!isProduction}, beacon=${isProduction}, VERCEL_ENV=${process.env.VERCEL_ENV || 'unset'})`);
