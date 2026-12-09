// @ts-check
/**
 * Single source for the offers shown on the site and in /terms.
 *
 * Every page's offer cards and the /terms "Website Rebuild" section are
 * rendered from this file by scripts/build.mjs. Do not type offer prices
 * into markup; change them here.
 *
 * Money is stored in integer cents. `null` price fields mean "no price
 * shown" and render nothing (no empty slot, no TBD).
 */

/**
 * @typedef {Object} Example
 * @property {string} name
 * @property {string} line
 */

/**
 * @typedef {Object} RebuildPricing
 * @property {number} launchPriceCents       Launch price (first clients).
 * @property {number} regularPriceCents      Price after the launch window.
 * @property {number} launchClientLimit      How many clients get the launch price.
 * @property {number} extraRoundOrPageCents  Each extra revision round or extra page.
 * @property {number} careMonthlyCents       Omnix Care, monthly.
 * @property {number} designFeeCents         Part of the rebuild price that is a design fee.
 */

/**
 * @typedef {Object} Cta
 * @property {string} label
 * @property {string} href
 */

/**
 * @typedef {Object} Offer
 * @property {string} id
 * @property {string} name
 * @property {string} outcome                One line under the title.
 * @property {string[]} points
 * @property {'quote'} pricing               Both lead offers are quote/contact only (no checkout).
 * @property {RebuildPricing | null} price   Fixed display price, or null for unpriced.
 * @property {string | null} timing          Muted line under the points.
 * @property {string | null} hosting         Small muted line above the button.
 * @property {string | null} examplesLabel
 * @property {Example[]} examples
 * @property {Cta} cta                       The card's only button.
 * @property {Cta | null} fallback           Small text link under the button.
 */

const BOOKING_URL = 'https://meetings-na2.hubspot.com/raine5600';
const CONTACT_URL = '/contact';
const CONTACT_EMAIL = 'contact@omnixgenerational.com';

/** @type {Offer[]} */
const OFFERS = [
  {
    id: 'business-ai-integration',
    name: 'Business AI Integration',
    outcome: 'AI built into the tools and steps your business already runs on.',
    points: [
      'Custom programs, CRMs, or AI across your current workflow',
      'Fewer manual steps in the work you already do',
      'Scoped with you on a call',
    ],
    pricing: 'quote',
    price: null,
    timing: null,
    hosting: null,
    examplesLabel: 'Examples',
    examples: [
      {
        name: 'Answer the Call',
        line: 'Missed-call text-back with after-hours answering, plus a custom website.',
      },
      {
        name: 'Never Miss a Job',
        line: 'Missed-call text-back, review requests after every job, and estimate follow-up.',
      },
    ],
    cta: { label: 'Book a call', href: BOOKING_URL },
    fallback: { label: 'Or contact us', href: CONTACT_URL },
  },
  {
    id: 'website-rebuild',
    name: 'Website Rebuild',
    outcome: 'Professional, custom-built sites',
    points: [
      'Up to 5 mobile-first pages',
      'Basic SEO',
      'Contact form that feeds HubSpot',
      '2 revision rounds',
    ],
    pricing: 'quote',
    price: {
      launchPriceCents: 29700,
      regularPriceCents: 39700,
      launchClientLimit: 10,
      extraRoundOrPageCents: 4900,
      careMonthlyCents: 2900,
      designFeeCents: 22900,
    },
    timing: 'Live within 7 days of receiving your content.',
    hosting: 'Hosting: free handoff to your own Cloudflare, or Omnix Care at {careMonthly}/mo.',
    examplesLabel: null,
    examples: [],
    cta: { label: 'Get a quote', href: CONTACT_URL },
    fallback: null,
  },
];

/**
 * Formats whole dollars without cents, otherwise with two decimals.
 * @param {number} cents
 */
function formatUsd(cents) {
  if (!Number.isInteger(cents) || cents < 0) throw new Error('cents must be a non-negative integer');
  const dollars = cents / 100;
  return '$' + (cents % 100 === 0 ? String(dollars) : dollars.toFixed(2));
}

module.exports = { OFFERS, BOOKING_URL, CONTACT_URL, CONTACT_EMAIL, formatUsd };
