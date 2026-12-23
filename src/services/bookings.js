import { config } from '../config.js';
import { Booking } from '../models/Booking.js';
import { Payment } from '../models/Payment.js';
import { HttpError } from '../utils/http.js';
import { dhakaDate, slotStart } from '../utils/time.js';
import { stripe } from './stripe.js';

// Stripe's shortest checkout lifetime is 30 minutes. We hold the slot a little
// longer, so a slot is never released while its checkout page can still be paid.
const CHECKOUT_MINUTES = 31;
const HOLD_MINUTES = 35;
export const BOOKING_WINDOW_DAYS = 30;

const minutesFromNow = (n) => new Date(Date.now() + n * 60_000);
export const newHold = () => minutesFromNow(HOLD_MINUTES);

/**
 * Bookings whose hold ran out give their slot back. Someone may have paid and closed
 * the tab before returning to us, so we ask Stripe before treating one as unpaid.
 */
export async function releaseExpiredHolds(filter = {}) {
  const expired = { ...filter, status: 'pending', holdExpiresAt: { $lt: new Date() } };
  const started = await Booking.find({ ...expired, checkoutSessionId: { $exists: true } }).select('checkoutSessionId').lean();
  const unsure = [];
  await Promise.all(started.map(async ({ _id, checkoutSessionId }) => {
    try {
      const session = await stripe().checkout.sessions.retrieve(checkoutSessionId);
      if (session.payment_status === 'paid') await finalizeSession(session);
    } catch (err) {
      console.error('Could not check an expired hold', String(_id), err.message);
      unsure.push(_id); // keep the slot until Stripe can answer
    }
  }));
  await Booking.updateMany(
    { ...expired, $and: [{ _id: { $nin: unsure } }] },
    { status: 'cancelled', holdsSlot: false, cancelReason: 'Payment was not completed in time' }
  );
}

export function assertBookable(turf, date, hour) {
  if (hour < turf.openHour || hour >= turf.closeHour) throw new HttpError(400, 'The turf is closed at that hour');
  const startsAt = slotStart(date, hour);
  if (startsAt <= new Date()) throw new HttpError(400, 'That slot has already started');
  if (date > dhakaDate(BOOKING_WINDOW_DAYS)) throw new HttpError(400, `You can book up to ${BOOKING_WINDOW_DAYS} days ahead`);
  return startsAt;
}

/** Turn MongoDB's "duplicate key" error into a message a player understands. */
export async function claimSlot(write) {
  try {
    return await write();
  } catch (err) {
    if (err.code === 11000 && err.keyPattern?.startHour) {
      throw new HttpError(409, 'Someone just booked this slot. Please choose another one');
    }
    throw err;
  }
}

export async function startCheckout(booking, email) {
  // Reuse a page that is still open, so one booking never has two payable pages
  if (booking.checkoutSessionId) {
    const old = await stripe().checkout.sessions.retrieve(booking.checkoutSessionId);
    if (old.payment_status === 'paid') {
      await finalizeSession(old);
      throw new HttpError(409, 'This booking is already paid');
    }
    if (old.status === 'open') return old.url;
  }

  // Extend the hold before creating the page. This also proves it is still pending.
  const held = await Booking.updateOne({ _id: booking._id, status: 'pending' }, { holdExpiresAt: newHold() });
  if (!held.matchedCount) throw new HttpError(409, 'This booking can no longer be paid');

  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    customer_email: email,
    line_items: [{
      quantity: 1,
      price_data: {
        currency: 'bdt',
        unit_amount: booking.price * 100, // Stripe counts in paisa
        product_data: { name: `${booking.turfName}, 1 hour`, description: `${booking.date} at ${booking.startHour}:00` },
      },
    }],
    metadata: { bookingId: String(booking._id) },
    expires_at: Math.floor(minutesFromNow(CHECKOUT_MINUTES).getTime() / 1000),
    success_url: `${config.clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${config.clientUrl}/dashboard/player/bookings/${booking._id}`,
  });
  await Booking.updateOne({ _id: booking._id }, { checkoutSessionId: session.id });
  return session.url;
}

/**
 * Confirm a payment. `session` must come from Stripe itself, never from the browser.
 * The success page and the webhook may both call this, so running it twice is safe.
 */
export async function finalizeSession(session) {
  const bookingId = session.metadata?.bookingId;
  if (!bookingId) throw new HttpError(400, 'This payment does not belong to a booking');
  if (session.payment_status !== 'paid') throw new HttpError(402, 'The payment is not complete yet');

  const booking = await Booking.findById(bookingId);
  if (booking && (session.currency !== 'bdt' || session.amount_total !== booking.price * 100)) {
    throw new HttpError(400, 'The paid amount does not match this booking');
  }

  // Only a pending booking can become paid, and only one request can win this update.
  const paid = await Booking.findOneAndUpdate(
    { _id: bookingId, status: 'pending' },
    { status: 'paid', paymentStatus: 'paid', paidSessionId: session.id },
    { returnDocument: 'after' }
  );
  const current = paid || (await Booking.findById(bookingId));

  if (!current || current.paidSessionId !== session.id) {
    // The money arrived for a booking that is gone or already paid: give it back.
    await stripe().refunds.create({ payment_intent: session.payment_intent }, { idempotencyKey: `late-${session.id}` });
    throw new HttpError(409, 'This booking was no longer available, so your payment has been refunded');
  }

  await Payment.updateOne(
    { sessionId: session.id },
    {
      $setOnInsert: {
        booking: current._id, player: current.player, owner: current.owner, turfName: current.turfName,
        amount: current.price, currency: 'bdt', paymentIntentId: session.payment_intent,
        status: current.paymentStatus,
      },
    },
    { upsert: true }
  );
  return current;
}

/** Send the money back. If Stripe is down, the refund stays "refund_pending" for the admin to retry. */
export async function refundBooking(booking) {
  const payment = await Payment.findOne({ sessionId: booking.paidSessionId });
  if (!payment || payment.status === 'refunded') return true;
  try {
    // Seeded demo payments never went through Stripe, so there is nothing to send back
    if (!payment.sessionId.startsWith('demo_')) {
      await stripe().refunds.create({ payment_intent: payment.paymentIntentId }, { idempotencyKey: `refund-${booking._id}` });
    }
  } catch (err) {
    console.error('Refund failed', String(booking._id), err.message);
    await Payment.updateOne({ _id: payment._id }, { status: 'refund_pending' });
    return false;
  }
  await Payment.updateOne({ _id: payment._id }, { status: 'refunded' });
  await Booking.updateOne({ _id: booking._id }, { paymentStatus: 'refunded' });
  return true;
}

/** Cancel in one atomic step, then refund if it was paid. */
export async function cancelBooking(booking, from, reason) {
  if (booking.status === 'pending' && booking.checkoutSessionId) {
    const session = await stripe().checkout.sessions.retrieve(booking.checkoutSessionId);
    if (session.payment_status === 'paid') {
      await finalizeSession(session);
      throw new HttpError(409, 'Your payment just went through. Refresh to see the paid booking');
    }
    if (session.status === 'open') await stripe().checkout.sessions.expire(session.id);
  }
  const wasPaid = booking.status !== 'pending';
  const cancelled = await Booking.findOneAndUpdate(
    // Matching the exact status we just read stops two people changing it at once
    { _id: booking._id, status: { $in: from, $eq: booking.status } },
    { status: 'cancelled', holdsSlot: false, cancelReason: reason, ...(wasPaid && { paymentStatus: 'refund_pending' }) },
    { returnDocument: 'after' }
  );
  if (!cancelled) throw new HttpError(409, 'This booking can no longer be cancelled');
  const refunded = wasPaid ? await refundBooking(cancelled) : null;
  return { booking: await Booking.findById(booking._id).lean(), refunded };
}
