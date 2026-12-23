import { Router } from 'express';
import { z } from 'zod';
import { verifyAdmin } from '../middleware/auth.js';
import { Turf } from '../models/Turf.js';
import { User } from '../models/User.js';
import { escapeRegex, HttpError, paginate, validate } from '../utils/http.js';
import { pageQuery } from '../utils/schemas.js';

const router = Router();
router.use(verifyAdmin);

const role = z.enum(['player', 'owner', 'admin']);

router.get('/', async (req, res) => {
  const query = validate(z.object({ ...pageQuery, q: z.string().trim().max(80).optional(), role: role.optional().catch(undefined) }), req.query);
  const filter = {};
  if (query.role) filter.role = query.role;
  if (query.q) {
    const match = { $regex: escapeRegex(query.q), $options: 'i' };
    filter.$or = [{ name: match }, { email: match }];
  }
  res.json(await paginate(User, filter, { page: query.page, limit: query.limit, sort: { createdAt: -1, _id: 1 } }));
});

async function findTarget(req) {
  // An admin who demotes or blocks themselves could lock everyone out
  if (req.params.id === String(req.user._id)) throw new HttpError(400, 'You cannot change your own role or block yourself');
  const user = await User.findById(req.params.id);
  if (!user) throw new HttpError(404, 'User not found');
  return user;
}

router.patch('/:id/role', async (req, res) => {
  const user = await findTarget(req);
  const next = validate(z.object({ role }), req.body).role;
  if (user.role === 'owner' && next !== 'owner' && (await Turf.exists({ owner: user._id }))) {
    throw new HttpError(409, 'This owner still has turfs. They must delete them before the role can change');
  }
  user.role = next;
  res.json({ user: await user.save() });
});

router.patch('/:id/block', async (req, res) => {
  const user = await findTarget(req);
  user.isBlocked = validate(z.object({ isBlocked: z.boolean() }), req.body).isBlocked;
  await user.save();
  await Turf.updateMany({ owner: user._id }, { ownerBlocked: user.isBlocked });
  res.json({ user });
});

export default router;
