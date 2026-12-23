import Stripe from 'stripe';
import { config } from '../config.js';
import { HttpError } from '../utils/http.js';

let client = null;

export function stripe() {
  if (!client && config.stripeKey) client = new Stripe(config.stripeKey);
  if (!client) throw new HttpError(503, 'Online payment is not set up yet. Add STRIPE_SECRET_KEY on the server');
  return client;
}

/** Tests replace Stripe with a fake one. */
export const setStripe = (fake) => {
  client = fake;
};
