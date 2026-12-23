import { Router } from 'express';
import { z } from 'zod';
import { verifyPlayer } from '../middleware/auth.js';
import { squadLimit } from '../middleware/limits.js';
import { Booking } from '../models/Booking.js';
import { HttpError, validate } from '../utils/http.js';

const router = Router();
const OPEN = ['paid', 'approved'];

// Friends open this without an account, so it only shows what they need to turn up
const view = (b) => ({
  turfName: b.turfName, turfArea: b.turfArea, sport: b.sport, date: b.date, startHour: b.startHour,
  status: b.status, price: b.price, size: b.squad.size, perHead: Math.ceil(b.price / b.squad.size),
  players: b.squad.players,
});

router.get('/:code', async (req, res) => {
  const booking = await Booking.findOne({ 'squad.code': req.params.code, status: { $in: [...OPEN, 'completed'] } }).lean();
  if (!booking) throw new HttpError(404, 'This match link is not active');
  res.json({ match: view(booking) });
});

router.post('/:code/join', squadLimit, async (req, res) => {
  const { name } = validate(z.object({ name: z.string().trim().min(2, 'Enter your name').max(40) }), req.body);
  // "Is there room?" and "add me" happen in one step, so the squad can never overfill
  const booking = await Booking.findOneAndUpdate(
    {
      'squad.code': req.params.code, status: { $in: OPEN }, startsAt: { $gt: new Date() },
      $expr: { $lt: [{ $size: '$squad.players' }, '$squad.size'] },
    },
    { $push: { 'squad.players': { name } } },
    { returnDocument: 'after' }
  ).lean();
  if (!booking) throw new HttpError(409, 'The squad is full or the match has started');
  res.status(201).json({ match: view(booking) });
});

router.delete('/:code/players/:playerId', verifyPlayer, async (req, res) => {
  const booking = await Booking.findOneAndUpdate(
    { 'squad.code': req.params.code, player: req.user._id },
    { $pull: { 'squad.players': { _id: req.params.playerId } } },
    { returnDocument: 'after' }
  );
  if (!booking) throw new HttpError(404, 'Match not found');
  res.json({ message: 'Player removed' });
});

export default router;
