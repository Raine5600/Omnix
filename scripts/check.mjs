// Acceptance checks on the build output (public/). Run: node scripts/build.mjs && node scripts/check.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { BOOKING_URL, CONTACT_URL } = require('../config/offers.js');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'public');

let failures = 0;
const fail = (msg) => { failures++; console.log('  FAIL ' + msg); };
const pass = (msg) => console.log('  PASS ' + msg);

function walk(dir, list = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, list);
    else list.push(p);
  }
  return list;
}
const textExt = /\.(html|js|mjs|css|json|txt|xml|svg)$/i;
const outFiles = walk(OUT).filter((f) => textExt.test(f));
const pages = outFiles.filter((f) => f.endsWith('.html'));
const rel = (f) => path.relative(OUT, f);

// (a) $ allowlist
console.log('(a) $ amounts in build output');
const allowedCard = new Set(['$297', '$397', '$29/mo']);
const allowedTerms = new Set(['$297', '$397', '$49', '$29/mo', '$229']);
const hits = [];
for (const f of outFiles) {
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  let card = null;
  let inTerms = false;
  lines.forEach((line, i) => {
    const m = line.match(/data-offer="([^"]+)"/);
    if (m) card = m[1];
    if (/<\/article>/.test(line)) card = null;
    if (/class="terms-rebuild"/.test(line)) inTerms = true;
    else if (inTerms && /^<\/div>/.test(line.trim())) inTerms = false;
    for (const d of line.match(/\$\s?\d[\d,]*(\.\d+)?(\/mo)?/g) || []) {
      const amount = d.replace(/\s/g, '');
      let ok = false;
      if (card === 'website-rebuild' && allowedCard.has(amount)) ok = true;
      if (inTerms && rel(f) === 'terms.html' && allowedTerms.has(amount)) ok = true;
      const priceLine = rel(f) === 'terms.html' && /class="rebuild-price-line"/.test(line);
      if (priceLine && allowedCard.has(amount)) ok = true;
      hits.push({ file: rel(f), line: i + 1, amount, where: card ? 'card:' + card : inTerms ? 'terms-rebuild' : /class="rebuild-price-line"/.test(line) ? 'terms-price-line' : 'elsewhere', ok, text: line.trim().slice(0, 140) });
    }
  });
}
for (const h of hits) console.log(`  ${h.ok ? 'ok  ' : 'BAD '} ${h.file}:${h.line} ${h.amount} [${h.where}] ${h.text}`);
const bad = hits.filter((h) => !h.ok);
const banned = hits.filter((h) => ['$350', '$97', '$500', '$197'].includes(h.amount));
if (bad.length) fail(`${bad.length} disallowed $ hits`); else pass(`${hits.length} $ hits, all inside the Website Rebuild card, the /terms Rebuild section or its price sentence`);
if (banned.length) fail('$350/$97/$500/$197 present'); else pass('$350, $97, $500, $197 absent');
for (const f of pages) {
  const html = fs.readFileSync(f, 'utf8');
  const head = (html.match(/<head[\s\S]*?<\/head>/i) || [''])[0];
  if (/\$\s?\d/.test(head)) fail(`${rel(f)} head/meta/OG has a $ amount`);
  for (const ld of html.match(/<script[^>]*application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi) || []) {
    if (/\$\s?\d/.test(ld)) fail(`${rel(f)} JSON-LD has a $ amount`);
  }
  for (const foot of html.match(/<footer[\s\S]*?<\/footer>/gi) || []) {
    if (/\$\s?\d/.test(foot)) fail(`${rel(f)} footer has a $ amount`);
  }
}
pass('meta, OG, JSON-LD and footers checked');
const d229 = hits.filter((h) => h.amount === '$229');
if (d229.length === 1 && d229[0].file === 'terms.html' && d229[0].where === 'terms-rebuild') pass('$229 appears once, in the /terms Rebuild section');
else fail('$229 placement: ' + JSON.stringify(d229.map((h) => h.file + ':' + h.line + ' ' + h.where)));

// (b) Stripe links / keys
console.log('(b) Stripe checkout links and keys');
const repoFiles = walk(ROOT).filter((f) => textExt.test(f) && !/\/(\.git|node_modules|public)\//.test(f) && !f.endsWith('scripts/check.mjs'));
let bBad = 0;
const STRIPE_RE = new RegExp(['checkout\\.stripe\\.com', 'buy\\.stripe\\.com', 'pk_' + 'live', '\\b' + 'sk' + '_'].join('|'), 'g');
for (const f of [...repoFiles, ...outFiles]) {
  const s = fs.readFileSync(f, 'utf8');
  const m = s.match(STRIPE_RE);
  if (m) { bBad++; fail(`${path.relative(ROOT, f)}: ${m.join(', ')}`); }
}
if (!bBad) pass('no checkout.stripe.com / buy.stripe.com / pk_live / sk_ in repo or build');
let stripeJs = 0;
const CHECKOUT_FORM = '<form class="offer-form" method="post" action="/api/create-checkout-session">';
for (const f of pages) {
  // Remove the one allowed reference (the form inside the Website Rebuild card), then nothing may remain.
  const s = fs.readFileSync(f, 'utf8').replace(/<article class="offer-card" data-offer="website-rebuild"[\s\S]*?<\/article>/g, (card) => card.split(CHECKOUT_FORM).join(''));
  if (/checkout\.js|js\.stripe\.com|create-checkout-session|startPackageCheckout|startCoreCheckout/.test(s)) { stripeJs++; fail(`${rel(f)} loads or calls checkout outside the Website Rebuild form`); }
}
if (!stripeJs) pass('the only checkout reference is the Website Rebuild form posting to /api/create-checkout-session; no Stripe.js');

// (c) offer buttons: AI card -> one booking link, no checkout; Rebuild card -> one checkout form + Book a call link
console.log('(c) offer buttons');
let cBad = 0;
let cCards = 0;
for (const f of pages) {
  const s = fs.readFileSync(f, 'utf8');
  for (const card of s.match(/<article class="offer-card"[\s\S]*?<\/article>/g) || []) {
    cCards++;
    const id = card.match(/data-offer="([^"]+)"/)[1];
    const links = [...card.matchAll(/<a class="cta-button offer-button" href="([^"]+)">/g)].map((m) => m[1]);
    const forms = card.match(/<form\b[\s\S]*?<\/form>/g) || [];
    const buttons = (card.match(/<button\b/g) || []).length;
    const where = rel(f) + ' ' + id;
    if (id === 'business-ai-integration') {
      if (links.length !== 1 || links[0] !== BOOKING_URL) { cBad++; fail(where + ': expected one button linking to the booking page'); }
      if (forms.length || buttons || /checkout/i.test(card)) { cBad++; fail(where + ': has a checkout form or button'); }
      if (/\$\s?\d/.test(card)) { cBad++; fail(where + ': shows a price'); }
    } else if (id === 'website-rebuild') {
      const form = forms[0] || '';
      const ok = forms.length === 1 && links.length === 0 && buttons === 1 &&
        form.startsWith(CHECKOUT_FORM) && /<input type="hidden" name="offer" value="website_rebuild">/.test(form) &&
        /<button class="cta-button offer-button" type="submit">Buy now<\/button>/.test(form);
      if (!ok) { cBad++; fail(where + ': expected one Buy now form posting offer=website_rebuild to /api/create-checkout-session'); }
      if (!card.includes('<a class="offer-fallback" href="' + BOOKING_URL + '">Book a call</a>')) { cBad++; fail(where + ': missing the Book a call text link'); }
      if (/get a quote/i.test(card)) { cBad++; fail(where + ': still says Get a quote'); }
    } else { cBad++; fail(where + ': unknown offer card'); }
  }
}
if (!cBad) pass(cCards + ' cards: AI Integration -> one booking button, no checkout; Website Rebuild -> one Buy now form (offer=website_rebuild) + Book a call link');

// (d) noindex meta: required on preview and local builds; production keeps the source robots tags
console.log('(d) noindex meta in build');
if (process.env.VERCEL_ENV === 'production') {
  pass('production build (VERCEL_ENV=production): noindex not required');
} else {
  let dBad = 0;
  for (const f of pages) {
    const s = fs.readFileSync(f, 'utf8');
    if (!/<meta name="robots" content="noindex">/.test(s)) { dBad++; fail(`${rel(f)} missing noindex meta`); }
  }
  if (!dBad) pass(`all ${pages.length} built pages have <meta name="robots" content="noindex">`);
}

// (e) example rows
console.log('(e) example rows');
let eBad = 0;
for (const f of pages) {
  const s = fs.readFileSync(f, 'utf8');
  const cards = s.match(/<article class="offer-card"[\s\S]*?<\/article>/g) || [];
  const total = (s.match(/class="offer-example"/g) || []).length;
  const ai = cards.find((c) => c.includes('business-ai-integration')) || '';
  const inAi = (ai.match(/class="offer-example"/g) || []).length;
  if (total !== inAi) { eBad++; fail(`${rel(f)} example rows outside AI card`); }
  if (/class="offer-example"[\s\S]*?(<a |<button|\$\d)/.test(ai.match(/<div class="offer-examples">[\s\S]*?<\/div>/)?.[0] || '')) { eBad++; fail(`${rel(f)} example rows have a link, button or price`); }
  if (cards.length && inAi !== 2) { eBad++; fail(`${rel(f)} expected 2 example rows, found ${inAi}`); }
}
if (!eBad) pass('example rows (Answer the Call, Never Miss a Job) only inside the AI Integration card, no prices, no buttons');

// (f) terms refunds
console.log('(f) /terms refunds');
const terms = fs.readFileSync(path.join(OUT, 'terms.html'), 'utf8');
if (/ai chat|chatbot|\bchat\b/i.test(terms)) fail('/terms mentions chat'); else pass('/terms has no AI chat mention');
const general = terms.match(/<h2 id="guarantee"[\s\S]*?<\/p>/)?.[0] || '';
if (/contact\.html/.test(general) && /mailto:contact@omnixgenerational\.com/.test(general)) pass('general guarantee sends refund requests to the contact page or email');
else fail('general refund line missing contact page or email');

// (g) published files: server code, build config and Stripe helpers never ship as static files
console.log('(g) published files');
const bannedFile = /^(api\/|middleware\.js$|package(-lock)?\.json$|vercel\.json$|setup-stripe\.js$|checkout\.js$|scripts\/|config\/)|\.mjs$/;
const leaked = walk(OUT).map(rel).filter((f) => bannedFile.test(f.split(path.sep).join('/')));
if (leaked.length) fail('server or config files in public/: ' + leaked.join(', '));
else pass('no server code, config or Stripe helpers in public/');

// (h) HubSpot meetings script loads only on /start
console.log('(h) HubSpot script');
const hs = pages.filter((f) => /hsappstatic\.net|hs-scripts\.com|js\.hs-analytics/.test(fs.readFileSync(f, 'utf8'))).map(rel);
if (hs.some((f) => f !== 'start.html')) fail('HubSpot script outside /start: ' + hs.join(', '));
else pass('HubSpot meetings script only on /start');

// (i) old example names only inside the AI card's examples block
console.log('(i) example names outside the AI card');
const exampleName = /never miss a job|answer the call/gi;
let iBad = 0;
let iInside = 0;
for (const f of pages) {
  const s = fs.readFileSync(f, 'utf8');
  const blocks = [...s.matchAll(/<div class="offer-examples">[\s\S]*?<\/div>/g)].map((m) => [m.index, m.index + m[0].length]);
  for (const m of s.matchAll(exampleName)) {
    if (blocks.some(([a, b]) => m.index >= a && m.index < b)) { iInside++; continue; }
    iBad++;
    const line = s.slice(0, m.index).split('\n').length;
    fail(`${rel(f)}:${line} "${m[0]}" outside the AI card examples block`);
  }
}
if (!iBad) pass(`"Never Miss a Job" / "Answer the Call" appear only inside the AI card examples block (${iInside} inside)`);

// (j) privacy policy matches the third-party services the built pages load or post to
console.log('(j) privacy policy vendors');
const privacyPath = path.join(OUT, 'privacy.html');
const privacy = fs.existsSync(privacyPath) ? fs.readFileSync(privacyPath, 'utf8') : '';
let jBad = 0;
const jFail = (m) => { jBad++; fail(m); };

// 1. Morgan's 2026 date
if (/Last updated:\s*[A-Z][a-z]+ \d{1,2}, 2026/.test(privacy)) pass('privacy carries Morgan\'s 2026 "Last updated" date');
else jFail('privacy.html has no 2026 "Last updated" date');

// 2. no Google Analytics / gtag / GA
const ga = privacy.match(/google analytics|\bgtag\b|\bGA\b/gi) || [];
if (ga.length) jFail('privacy.html mentions ' + [...new Set(ga)].join(', '));
else pass('privacy does not mention Google Analytics, gtag or GA');

// 3. external origins actually referenced by built pages -> vendor
const OWN_HOSTS = new Set(['omnixgenerational.com', 'www.omnixgenerational.com']);
const VENDORS = [
  { vendor: 'HubSpot', host: /(^|\.)hubspot\.com$|hsappstatic\.net$|(^|\.)hs-scripts\.com$|(^|\.)hs-analytics\.net$|hubspot\.net$/ },
  { vendor: 'Web3Forms', host: /(^|\.)web3forms\.com$/ },
  { vendor: 'Font Awesome', host: /^cdnjs\.cloudflare\.com$|^use\.fontawesome\.com$|^kit\.fontawesome\.com$/ },
  { vendor: 'Google Fonts', host: /^fonts\.googleapis\.com$|^fonts\.gstatic\.com$/ },
  { vendor: 'Vercel', host: /(^|\.)vercel\.app$|(^|\.)vercel\.com$/ },
  { vendor: 'Stripe', host: /(^|\.)stripe\.com$/ },
];
const vendorOf = (host) => VENDORS.find((v) => v.host.test(host))?.vendor;
const origins = new Map(); // host -> Set(files)
const addOrigin = (url, file) => {
  const m = url.match(/^(?:https?:)?\/\/([^/"'\s?#]+)/i);
  if (!m) return;
  const host = m[1].toLowerCase();
  if (OWN_HOSTS.has(host)) return;
  if (!origins.has(host)) origins.set(host, new Set());
  origins.get(host).add(file);
};
const URL_PATTERNS = [
  /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi,
  /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi,
  /<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi,
  /<form\b[^>]*\baction\s*=\s*["']([^"']+)["']/gi,
  /\bfetch\s*\(\s*["'`]([^"'`]+)["'`]/gi,
  /\.open\s*\(\s*["'][A-Z]+["']\s*,\s*["'`]([^"'`]+)["'`]/gi,
];
// Only our own HTML counts; files a third-party script pulls in (e.g. fonts inside HubSpot's frame) do not.
for (const f of pages) {
  const s = fs.readFileSync(f, 'utf8');
  for (const re of URL_PATTERNS) for (const m of s.matchAll(re)) addOrigin(m[1], rel(f));
}
const usedVendors = new Set();
for (const [host, files] of [...origins].sort()) {
  const v = vendorOf(host);
  console.log(`  origin ${host} -> ${v || 'UNMAPPED'} (${[...files].sort().join(', ')})`);
  if (!v) { jFail(`unmapped external origin: ${host}`); continue; }
  usedVendors.add(v);
}
const named = (vendor) => new RegExp(vendor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(privacy);
for (const v of [...usedVendors].sort()) {
  if (named(v)) pass(`privacy names ${v}, which the built pages load or post to`);
  else jFail(`privacy does not name ${v}, which the built pages load or post to`);
}
// vendors the policy's provider table names but the build never loads
const table = privacy.match(/<table class="privacy-table">[\s\S]*?<\/table>/)?.[0] || '';
for (const row of table.match(/<tbody>[\s\S]*<\/tbody>/)?.[0].match(/<tr>[\s\S]*?<\/tr>/g) || []) {
  const first = (row.match(/<td>([\s\S]*?)<\/td>/)?.[1] || '').replace(/<[^>]+>/g, '').trim();
  const known = VENDORS.find((v) => first.toLowerCase().startsWith(v.vendor.toLowerCase()))?.vendor;
  if (known && !usedVendors.has(known)) {
    // Hosting and Stripe (reached by a server redirect to its hosted checkout) are never loaded by our HTML.
    if (known === 'Vercel' || known === 'Stripe') console.log(`  note: privacy names ${known}; not a browser-loaded origin`);
    else jFail(`privacy names ${known}, but the built pages do not load or post to it`);
  }
}
if (!jBad) pass('privacy vendor list matches the built pages');

// (k) visit beacon: production pages only, exactly once; no webhook env names or values in public/
console.log('(k) visit beacon and webhook secrecy');
const isProd = process.env.VERCEL_ENV === 'production';
let kBad = 0;
for (const f of pages) {
  const n = (fs.readFileSync(f, 'utf8').match(/<script id="visit-beacon">/g) || []).length;
  if (n !== (isProd ? 1 : 0)) { kBad++; fail(`${rel(f)} has ${n} visit beacon(s), expected ${isProd ? 1 : 0}`); }
}
if (!kBad) pass(isProd ? `all ${pages.length} pages have the visit beacon exactly once` : 'no page has the visit beacon (non-production build)');
const secretNeedles = ['OMNIX_VISIT'];
if (process.env.OMNIX_VISIT_WEBHOOK_URL) secretNeedles.push(process.env.OMNIX_VISIT_WEBHOOK_URL);
if (process.env.OMNIX_VISIT_WEBHOOK_SECRET) secretNeedles.push(process.env.OMNIX_VISIT_WEBHOOK_SECRET);
const secretHits = walk(OUT).filter((f) => {
  const buf = fs.readFileSync(f).toString('latin1');
  return secretNeedles.some((n) => buf.includes(n));
}).map(rel);
if (secretHits.length) fail('webhook env name or value in public/: ' + secretHits.join(', '));
else pass('no OMNIX_VISIT name or webhook value anywhere in public/');
const beaconSrc = fs.readFileSync(path.join(ROOT, 'scripts/visit-beacon.js'), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
if (/cookie|localStorage|sessionStorage|indexedDB/i.test(beaconSrc)) fail('visit beacon touches cookies or browser storage');
else pass('visit beacon uses no cookies or browser storage');
if (/console\./.test(fs.readFileSync(path.join(ROOT, 'api/visit.js'), 'utf8'))) fail('api/visit.js calls console.*');
else pass('api/visit.js does not log');

// (l) launch price: pages ship the regular price; only offer-launch.js may swap in the launch price
console.log('(l) launch price default');
{
  const { OFFERS: offers, formatUsd: usd } = require('../config/offers.js');
  const p = offers.find((o) => o.id === 'website-rebuild').price;
  const regular = usd(p.regularPriceCents);
  const launch = usd(p.launchPriceCents);
  const pricing = fs.readFileSync(path.join(OUT, 'pricing.html'), 'utf8');
  const card = pricing.match(/<article class="offer-card" data-offer="website-rebuild"[\s\S]*?<\/article>/)?.[0] || '';
  const amount = card.match(/<span class="offer-amount" data-launch-amount="([^"]+)">([^<]+)<\/span>/);
  const shown = card.replace(/data-launch-amount="[^"]*"/g, '');
  if (amount && amount[2] === regular && amount[1] === launch) pass('/pricing Rebuild card shows ' + regular + ' by default');
  else fail('/pricing Rebuild card default price is not ' + regular);
  if (shown.includes(launch)) fail('/pricing Rebuild card shows ' + launch + ' in its HTML');
  else pass(launch + ' appears on /pricing only as the swap value');
  if (/<p class="offer-note offer-launch-note" data-launch-note>/.test(card)) pass('launch line is in the layout (hidden by CSS until confirmed)');
  else fail('/pricing Rebuild card is missing the hidden launch line');
  let lBad = 0;
  for (const f of pages) {
    const s = fs.readFileSync(f, 'utf8');
    const want = s.includes('data-launch-amount=') ? 1 : 0;
    const n = (s.match(/<script id="offer-launch">/g) || []).length;
    if (n !== want) { lBad++; fail(rel(f) + ': ' + n + ' launch-price scripts, expected ' + want); }
  }
  if (!lBad) pass('every page with offer cards has the launch-price script exactly once');
}

console.log('(m) hidden attribute wins over component CSS');
{
  const success = fs.readFileSync(path.join(OUT, 'success.html'), 'utf8');
  if (/\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/.test(success)) pass('success.html forces [hidden] to display:none');
  else fail('success.html is missing [hidden] { display: none !important; }');
}

console.log(failures ? `\nRESULT: ${failures} failure(s)` : '\nRESULT: all checks passed');
process.exit(failures ? 1 : 0);
