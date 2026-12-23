import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { verifyAdmin, verifyOwner, verifyPlayer, verifyToken } from '../middleware/auth.js';
import { Booking } from '../models/Booking.js';
import { LISTED, Turf } from '../models/Turf.js';
import { assertBookable, cancelBooking, claimSlot, newHold, releaseExpiredHolds } from '../services/bookings.js';
import { HttpError, paginate, validate } from '../utils/http.js';
import { bookingSchema, bookingUpdateSchema, pageQuery } from '../utils/schemas.js';

const router = Router();
const FREE_CANCEL_HOURS = 6;
const SLOT_MS = 60 * 60 * 1000;

const listQuery = z.object({
  ...pageQuery,
  status: z.enum(['pending', 'paid', 'approved', 'completed', 'cancelled']).optional().catch(undefined),
});

async function listBookings(req, res, scope, populate) {
  const { status, page, limit } = validate(listQuery, req.query);
  await releaseExpiredHolds(scope);
  res.json(await paginate(Booking, { ...scope, ...(status && { status }) }, { page, limit, sort: { createdAt: -1, _id: 1 }, populate }));
}

router.get('/mine', verifyPlayer, (req, res) => listBookings(req, res, { player: req.user._id }));
router.get('/owner', verifyOwner, (req, res) =>
  listBookings(req, res, { owner: req.user._id }, [{ path: 'player', select: 'name phone email' }]));
router.get('/', verifyAdmin, (req, res) =>
  listBookings(req, res, {}, [{ path: 'player', select: 'name email' }, { path: 'owner', select: 'name email' }]));

router.post('/', verifyPlayer, async (req, res) => {
  const { turfId, date, startHour, squadSize, note } = validate(bookingSchema, req.body);
  const turf = await Turf.findOne({ _id: turfId, ...LISTED }).lean();
  if (!turf) throw new HttpError(404, 'This turf is not taking bookings');
  const startsAt = assertBookable(turf, date, startHour);
  await releaseExpiredHolds({ turf: turf._id, date, startHour });

  // No "is it free?" check here. Two requests could both see "free" at the same moment.
  // We simply try to save, and the unique index lets exactly one of them in.
  const booking = await claimSlot(() =>
    Booking.create({
      turf: turf._id, player: req.user._id, owner: turf.owner,
      turfName: turf.name, turfArea: turf.area, sport: turf.sport,
      price: turf.pricePerHour, // the price comes from our database, not from the browser
      date, startHour, startsAt, note,
      holdExpiresAt: newHold(),
      squad: { code: randomBytes(9).toString('base64url'), size: squadSize },
    })
  );
  res.status(201).json({ booking });
});

router.get('/:id', verifyToken, async (req, res) => {
  await releaseExpiredHolds({ _id: req.params.id });
  const booking = await Booking.findById(req.params.id)
    .populate('player', 'name email phone').populate('owner', 'name email phone').lean();
  const me = String(req.user._id);
  const allowed = booking && (req.user.role === 'admin' || [booking.player, booking.owner].some((u) => String(u?._id) === me));
  // The same answer for "missing" and "not yours", so ids cannot be probed
  if (!allowed) throw new HttpError(404, 'Booking not found');
  res.json({ booking });
});

async function ownBooking(req) {
  await releaseExpiredHolds({ _id: req.params.id });
  const booking = await Booking.findOne({ _id: req.params.id, player: req.user._id });
  if (!booking) throw new HttpError(404, 'Booking not found');
  return booking;
}

// Edit: move to another hour, change the note or the squad size
router.patch('/:id', verifyPlayer, async (req, res) => {
  const booking = await ownBooking(req);
  const input = validate(bookingUpdateSchema, req.body);
  const date = input.date ?? booking.date;
  const startHour = input.startHour ?? booking.startHour;
  const moving = date !== booking.date || startHour !== booking.startHour;
  const changes = {};

  if (input.note !== undefined) changes.note = input.note;
  if (input.squadSize !== undefined) {
    if (input.squadSize < booking.squad.players.length) throw new HttpError(400, 'More players than that have already joined');
    changes['squad.size'] = input.squadSize;
  }
  if (moving) {
    if (!['pending', 'paid'].includes(booking.status)) throw new HttpError(409, 'The time can only change before the owner approves it');
    if (booking.startsAt <= new Date()) throw new HttpError(409, 'This slot has already started');
    const turf = await Turf.findOne({ _id: booking.turf, ...LISTED }).lean();
    if (!turf) throw new HttpError(409, 'This turf is not taking bookings right now');
    changes.startsAt = assertBookable(turf, date, startHour);
    Object.assign(changes, { date, startHour });
    await releaseExpiredHolds({ turf: turf._id, date, startHour });
  }
  const allowedStatus = moving ? ['pending', 'paid'] : ['pending', 'paid', 'approved'];
  const updated = await claimSlot(() =>
    Booking.findOneAndUpdate(
      { _id: booking._id, status: { $in: allowedStatus } },
      { $set: changes },
      { returnDocument: 'after' }
    )
  );
  if (!updated) throw new HttpError(409, 'This booking can no longer be edited');
  res.json({ booking: updated });
});

router.post('/:id/cancel', verifyPlayer, async (req, res) => {
  const booking = await ownBooking(req);
  const hoursLeft = (booking.startsAt - Date.now()) / SLOT_MS;
  if (booking.status !== 'pending' && hoursLeft < FREE_CANCEL_HOURS) {
    throw new HttpError(409, `Paid bookings can be cancelled up to ${FREE_CANCEL_HOURS} hours before the start`);
  }
  res.json(await cancelBooking(booking, ['pending', 'paid', 'approved'], 'Cancelled by the player'));
});

router.delete('/:id', verifyPlayer, async (req, res) => {
  const booking = await ownBooking(req);
  const { deletedCount } = await Booking.deleteOne({ _id: booking._id, status: 'cancelled', paymentStatus: 'unpaid' });
  if (!deletedCount) throw new HttpError(409, 'Only cancelled bookings without a payment can be deleted. Paid ones are kept as records');
  res.json({ message: 'Booking deleted' });
});

// The turf owner moves a paid booking forward: paid -> approved -> completed, or declines it
router.patch('/:id/status', verifyOwner, async (req, res) => {
  const { action } = validate(z.object({ action: z.enum(['approve', 'decline', 'complete']) }), req.body);
  const booking = await Booking.findOne({ _id: req.params.id, owner: req.user._id });
  if (!booking) throw new HttpError(404, 'Booking not found');

  if (action === 'decline') {
    if (!['paid', 'approved'].includes(booking.status) || booking.startsAt <= new Date()) {
      throw new HttpError(409, 'Only upcoming paid bookings can be declined');
    }
    return res.json(await cancelBooking(booking, ['paid', 'approved'], 'Declined by the turf owner'));
  }
  if (action === 'complete' && Date.now() < booking.startsAt.getTime() + SLOT_MS) {
    throw new HttpError(409, 'You can complete a booking after its hour has ended');
  }
  const [from, to] = action === 'approve' ? ['paid', 'approved'] : ['approved', 'completed'];
  const updated = await Booking.findOneAndUpdate({ _id: booking._id, status: from }, { status: to }, { returnDocument: 'after' });
  if (!updated) throw new HttpError(409, `Only ${from} bookings can be ${to}`);
  res.json({ booking: updated });
});

export default router;
