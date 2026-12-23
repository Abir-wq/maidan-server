import { Router } from 'express';
import { verifyPlayer } from '../middleware/auth.js';
import { Booking } from '../models/Booking.js';
import { refreshRating, Review } from '../models/Review.js';
import { HttpError, validate } from '../utils/http.js';
import { objectId, reviewSchema } from '../utils/schemas.js';

const router = Router();

router.get('/turf/:turfId', async (req, res) => {
  const items = await Review.find({ turf: req.params.turfId }).sort({ createdAt: -1 }).limit(30).populate('player', 'name avatar').lean();
  res.json({ items });
});

// Only someone who has played on the turf can review it
router.post('/', verifyPlayer, async (req, res) => {
  const turf = validate(objectId, req.body?.turfId);
  const data = validate(reviewSchema, req.body);
  const played = await Booking.exists({ turf, player: req.user._id, status: 'completed' });
  if (!played) throw new HttpError(403, 'You can review a turf after you have played there');
  try {
    const review = await Review.create({ ...data, turf, player: req.user._id });
    await refreshRating(review.turf);
    res.status(201).json({ review });
  } catch (err) {
    if (err.code === 11000) throw new HttpError(409, 'You already reviewed this turf. Edit your review instead');
    throw err;
  }
});

async function ownReview(req) {
  const review = await Review.findById(req.params.id);
  if (!review) throw new HttpError(404, 'Review not found');
  if (!review.player.equals(req.user._id)) throw new HttpError(403, 'You can only change your own review');
  return review;
}

router.patch('/:id', verifyPlayer, async (req, res) => {
  const review = await ownReview(req);
  review.set(validate(reviewSchema, req.body));
  await review.save();
  await refreshRating(review.turf);
  res.json({ review });
});

router.delete('/:id', verifyPlayer, async (req, res) => {
  const review = await ownReview(req);
  await review.deleteOne();
  await refreshRating(review.turf);
  res.json({ message: 'Review deleted' });
});

export default router;
