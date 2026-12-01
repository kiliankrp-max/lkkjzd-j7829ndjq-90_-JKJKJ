'use strict';
const { updateUser, findById } = require('./auth');

const KEY = process.env.STRIPE_SECRET_KEY || '';
const PRICES = {
  day: process.env.STRIPE_PRICE_DAY || '',
  month: process.env.STRIPE_PRICE_MONTH || process.env.STRIPE_PRICE_ID || '',
  year: process.env.STRIPE_PRICE_YEAR || '',
};
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const PUBLIC_URL = process.env.PUBLIC_URL || 'http://localhost:3000';

let stripe = null;
if (KEY) {
  try { stripe = require('stripe')(KEY); }
  catch (e) { console.warn('stripe lib indispo:', e.message); }
}

function enabled() { return !!stripe && !!(PRICES.day || PRICES.month || PRICES.year); }
function availablePlans() {
  const out = {};
  for (const [k, v] of Object.entries(PRICES)) if (v) out[k] = true;
  return out;
}

async function getOrCreateCustomer(user) {
  if (!stripe) throw new Error('Stripe non configure');
  if (user.stripeCustomerId) return user.stripeCustomerId;
  const c = await stripe.customers.create({ email: user.email, metadata: { uid: user.id } });
  updateUser(user.id, { stripeCustomerId: c.id });
  return c.id;
}

async function checkoutUrl(user, plan = 'month') {
  if (!stripe) throw new Error('Stripe non configure');
  const price = PRICES[plan];
  if (!price) throw new Error(`plan ${plan} indisponible`);
  const customer = await getOrCreateCustomer(user);
  const s = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer,
    line_items: [{ price, quantity: 1 }],
    success_url: `${PUBLIC_URL}/app?checkout=success`,
    cancel_url: `${PUBLIC_URL}/?checkout=cancel`,
    allow_promotion_codes: true,
    subscription_data: { metadata: { uid: user.id, plan } },
  });
  return s.url;
}

async function portalUrl(user) {
  if (!stripe) throw new Error('Stripe non configure');
  if (!user.stripeCustomerId) throw new Error('aucun abonnement');
  const p = await stripe.billingPortal.sessions.create({
    customer: user.stripeCustomerId,
    return_url: `${PUBLIC_URL}/`,
  });
  return p.url;
}

function verifyWebhook(rawBody, sigHeader) {
  if (!stripe) throw new Error('Stripe non configure');
  if (!WEBHOOK_SECRET) throw new Error('STRIPE_WEBHOOK_SECRET manquant');
  return stripe.webhooks.constructEvent(rawBody, sigHeader, WEBHOOK_SECRET);
}

function handleEvent(evt) {
  const type = evt.type;
  const obj = evt.data.object;
  const uidFromCustomer = cid => {
    const data = require('./auth').loadUsers();
    return (data.users.find(u => u.stripeCustomerId === cid) || {}).id;
  };
  if (type === 'checkout.session.completed') {
    const uid = (obj.metadata && obj.metadata.uid) || (obj.subscription_data && obj.subscription_data.metadata && obj.subscription_data.metadata.uid) || uidFromCustomer(obj.customer);
    if (uid) updateUser(uid, { subscriptionStatus: 'active' });
  } else if (type === 'customer.subscription.updated' || type === 'customer.subscription.created') {
    const uid = (obj.metadata && obj.metadata.uid) || uidFromCustomer(obj.customer);
    if (uid) updateUser(uid, {
      subscriptionStatus: obj.status,
      subscriptionEndsAt: (obj.current_period_end || 0) * 1000 || null,
    });
  } else if (type === 'customer.subscription.deleted') {
    const uid = uidFromCustomer(obj.customer);
    if (uid) updateUser(uid, { subscriptionStatus: 'canceled' });
  } else if (type === 'invoice.payment_failed') {
    const uid = uidFromCustomer(obj.customer);
    if (uid) updateUser(uid, { subscriptionStatus: 'past_due' });
  }
}

module.exports = { enabled, availablePlans, checkoutUrl, portalUrl, verifyWebhook, handleEvent, PUBLIC_URL };
