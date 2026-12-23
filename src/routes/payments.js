import express, { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { verifyAdmin, verifyPlayer } from '../middleware/auth.js';
import { Booking } from '../models/Booking.js';
import { Payment } from '../models/Payment.js';
import { finalizeSession, refundBooking, releaseExpiredHolds, startCheckout } from '../services/bookings.js';
import { stripe } from '../services/stripe.js';
import { HttpError, paginate, validate } from '../utils/http.js';
import { objectId, pageQuery } from '../utils/schemas.js';

const router = Router();

router.post('/checkout', verifyPlayer, async (req, res) => {
  const { bookingId } = validate(z.object({ bookingId: objectId }), req.body);
  await releaseExpiredHolds({ _id: bookingId });
  const booking = await Booking.findOne({ _id: bookingId, player: req.user._id });
  if (!booking) throw new HttpError(404, 'Booking not found');
  if (booking.status !== 'pending') throw new HttpError(409, `This booking is already ${booking.status}`);
  if (booking.startsAt <= new Date()) throw new HttpError(409, 'This slot has already started');
  res.json({ url: await startCheckout(booking, req.user.email) });
});

// The browser only tells us WHICH session to look at. Stripe tells us if it was paid.
router.post('/verify', verifyPlayer, async (req, res) => {
  const { sessionId } = validate(z.object({ sessionId: z.string().regex(/^cs_\w+$/, 'Invalid payment session').max(200) }), req.body);
  const session = await stripe().checkout.sessions.retrieve(sessionId).catch((err) => {
    if (err.type === 'StripeInvalidRequestError') throw new HttpError(404, 'Payment not found');
    throw err;
  });
  const mine = session.metadata?.bookingId && (await Booking.exists({ _id: session.metadata.bookingId, player: req.user._id }));
  if (!mine) throw new HttpError(404, 'Payment not found');
  res.json({ booking: await finalizeSession(session) });
});

router.get('/', verifyAdmin, async (req, res) => {
  const { page, limit, status } = validate(
    z.object({ ...pageQuery, status: z.enum(['paid', 'refund_pending', 'refunded']).optional().catch(undefined) }), req.query);
  res.json(await paginate(Payment, status ? { status } : {}, {
    page, limit, sort: { createdAt: -1, _id: 1 },
    populate: [{ path: 'player', select: 'name email' }, { path: 'owner', select: 'name' }, { path: 'booking', select: 'date startHour status' }],
  }));
});

router.post('/:id/refund', verifyAdmin, async (req, res) => {
  const payment = await Payment.findById(req.params.id);
  if (payment?.status !== 'refund_pending') throw new HttpError(409, 'Only refunds that are waiting can be retried');
  if (!(await refundBooking(await Booking.findById(payment.booking)))) throw new HttpError(502, 'Stripe could not refund this yet');
  res.json({ message: 'Refunded' });
});

/** Backup path: Stripe calls this even if the player closes the tab after paying. */
export const stripeWebhook = [
  express.raw({ type: 'application/json' }),
  async (req, res) => {
    if (!config.stripeWebhookSecret) throw new HttpError(503, 'Webhook is not set up');
    let event;
    try {
      event = stripe().webhooks.constructEvent(req.body, req.headers['stripe-signature'], config.stripeWebhookSecret);
    } catch {
      throw new HttpError(400, 'Invalid webhook signature');
    }
    if (event.type === 'checkout.session.completed') {
      try {
        await finalizeSession(event.data.object);
      } catch (err) {
        // Our own 4xx answers are final. Anything else is thrown so Stripe tries again.
        if (!(err instanceof HttpError)) throw err;
      }
    }
    res.json({ received: true });
  },
];

export default router;
