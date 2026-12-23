import { Router } from 'express';
import { verifyOwner } from '../middleware/auth.js';
import { Booking } from '../models/Booking.js';
import { Review } from '../models/Review.js';
import { LISTED, Turf } from '../models/Turf.js';
import { releaseExpiredHolds } from '../services/bookings.js';
import { escapeRegex, HttpError, paginate, validate } from '../utils/http.js';
import { dateString, turfQuery, turfSchema } from '../utils/schemas.js';
import { slotStart } from '../utils/time.js';

const router = Router();

const SORTS = {
  newest: { createdAt: -1, _id: 1 },
  price_asc: { pricePerHour: 1, _id: 1 },
  price_desc: { pricePerHour: -1, _id: 1 },
  rating: { ratingAverage: -1, ratingCount: -1, _id: 1 },
};

// Search, filter, sort and pagination all happen in the database
router.get('/', async (req, res) => {
  const { q, sport, area, maxPrice, sort, page, limit } = validate(turfQuery, req.query);
  const filter = { ...LISTED };
  if (q) {
    const match = { $regex: escapeRegex(q), $options: 'i' };
    filter.$or = [{ name: match }, { area: match }, { address: match }];
  }
  if (sport) filter.sport = sport;
  if (area) filter.area = area;
  if (maxPrice) filter.pricePerHour = { $lte: maxPrice };
  res.json(await paginate(Turf, filter, { page, limit, sort: SORTS[sort] }));
});

router.get('/areas', async (_req, res) => res.json({ areas: (await Turf.distinct('area', LISTED)).sort() }));

router.get('/mine', verifyOwner, async (req, res) => {
  res.json({ items: await Turf.find({ owner: req.user._id }).sort({ createdAt: -1 }).lean() });
});

router.get('/:id', async (req, res) => {
  const turf = await Turf.findOne({ _id: req.params.id, ...LISTED }).populate('owner', 'name').lean();
  if (!turf) throw new HttpError(404, 'This turf was not found');
  res.json({ turf });
});

router.get('/:id/slots', async (req, res) => {
  const date = validate(dateString, req.query.date);
  const turf = await Turf.findOne({ _id: req.params.id, ...LISTED }).lean();
  if (!turf) throw new HttpError(404, 'This turf was not found');
  await releaseExpiredHolds({ turf: turf._id, date });
  const taken = new Set(await Booking.distinct('startHour', { turf: turf._id, date, holdsSlot: true }));
  const now = new Date();
  const slots = [];
  for (let hour = turf.openHour; hour < turf.closeHour; hour++) {
    const state = slotStart(date, hour) <= now ? 'past' : taken.has(hour) ? 'taken' : 'free';
    slots.push({ hour, state });
  }
  res.json({ date, slots });
});

router.post('/', verifyOwner, async (req, res) => {
  const data = validate(turfSchema, req.body);
  // The owner is taken from the token, never from the request body
  res.status(201).json({ turf: await Turf.create({ ...data, owner: req.user._id }) });
});

/** Ownership check: find the turf only if it belongs to this owner. */
async function ownTurf(req) {
  const turf = await Turf.findById(req.params.id);
  if (!turf) throw new HttpError(404, 'This turf was not found');
  if (!turf.owner.equals(req.user._id)) throw new HttpError(403, 'You can only change your own turfs');
  return turf;
}

router.patch('/:id', verifyOwner, async (req, res) => {
  const turf = await ownTurf(req);
  turf.set(validate(turfSchema, req.body));
  res.json({ turf: await turf.save() });
});

router.delete('/:id', verifyOwner, async (req, res) => {
  const turf = await ownTurf(req);
  await releaseExpiredHolds({ turf: turf._id });
  const active = await Booking.countDocuments({ turf: turf._id, status: { $in: ['pending', 'paid', 'approved'] } });
  if (active) throw new HttpError(409, `This turf still has ${active} active booking${active > 1 ? 's' : ''}. Finish or decline them first`);
  await Promise.all([turf.deleteOne(), Review.deleteMany({ turf: turf._id })]);
  res.json({ message: 'Turf deleted' });
});

export default router;
