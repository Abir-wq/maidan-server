import { Router } from 'express';
import { verifyAdmin, verifyOwner, verifyPlayer } from '../middleware/auth.js';
import { Booking } from '../models/Booking.js';
import { Payment } from '../models/Payment.js';
import { Turf } from '../models/Turf.js';
import { User } from '../models/User.js';
import { releaseExpiredHolds } from '../services/bookings.js';
import { dhakaDate } from '../utils/time.js';

const router = Router();

const countBy = async (Model, field, match = {}) => {
  const rows = await Model.aggregate([{ $match: match }, { $group: { _id: `$${field}`, count: { $sum: 1 } } }]);
  return Object.fromEntries(rows.map((r) => [r._id, r.count]));
};

const totalPaid = async (match = {}) => {
  const [row] = await Payment.aggregate([{ $match: { ...match, status: 'paid' } }, { $group: { _id: null, total: { $sum: '$amount' } } }]);
  return row?.total || 0;
};

/** Money received per day for the last 14 days, with zeros for quiet days. */
async function dailyRevenue(match = {}) {
  const days = Array.from({ length: 14 }, (_, i) => dhakaDate(i - 13));
  const rows = await Payment.aggregate([
    { $match: { ...match, status: 'paid', createdAt: { $gte: new Date(`${days[0]}T00:00:00+06:00`) } } },
    { $group: { _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: '+06:00' } }, total: { $sum: '$amount' } } },
  ]);
  const byDay = new Map(rows.map((r) => [r._id, r.total]));
  return days.map((date) => ({ date, total: byDay.get(date) || 0 }));
}

const upcoming = (match, populate) => {
  const query = Booking.find({ ...match, status: { $in: ['paid', 'approved'] }, startsAt: { $gt: new Date() } }).sort({ startsAt: 1 }).limit(5);
  return (populate ? query.populate(populate) : query).lean();
};

router.get('/player', verifyPlayer, async (req, res) => {
  const me = { player: req.user._id };
  await releaseExpiredHolds(me);
  const [byStatus, spent, next] = await Promise.all([countBy(Booking, 'status', me), totalPaid(me), upcoming(me)]);
  res.json({ byStatus, spent, upcoming: next });
});

router.get('/owner', verifyOwner, async (req, res) => {
  const me = { owner: req.user._id };
  await releaseExpiredHolds(me);
  const [byStatus, earned, turfs, revenue, next, busyHours] = await Promise.all([
    countBy(Booking, 'status', me), totalPaid(me), Turf.countDocuments(me), dailyRevenue(me),
    upcoming(me, { path: 'player', select: 'name phone' }),
    countBy(Booking, 'startHour', { ...me, status: { $in: ['paid', 'approved', 'completed'] } }),
  ]);
  res.json({ byStatus, earned, turfs, revenue, upcoming: next, busyHours });
});

router.get('/admin', verifyAdmin, async (_req, res) => {
  await releaseExpiredHolds();
  const [byStatus, revenueTotal, turfs, revenue, usersByRole, blocked] = await Promise.all([
    countBy(Booking, 'status'), totalPaid(), Turf.countDocuments(), dailyRevenue(), countBy(User, 'role'), User.countDocuments({ isBlocked: true }),
  ]);
  res.json({ byStatus, revenueTotal, turfs, revenue, usersByRole, blocked });
});

export default router;
