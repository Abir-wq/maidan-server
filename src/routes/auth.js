import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { OAuth2Client } from 'google-auth-library';
import { z } from 'zod';
import { config } from '../config.js';
import { clearToken, issueToken, verifyToken } from '../middleware/auth.js';
import { loginLimit } from '../middleware/limits.js';
import { User } from '../models/User.js';
import { HttpError, validate } from '../utils/http.js';
import { loginSchema, profileSchema, registerSchema } from '../utils/schemas.js';

const router = Router();
const google = new OAuth2Client();
// Compared when the email is unknown, so both cases take the same time
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

const publicUser = (u) => ({ _id: u._id, name: u.name, email: u.email, phone: u.phone, avatar: u.avatar, role: u.role });

function logIn(res, user, status = 200) {
  if (user.isBlocked) throw new HttpError(403, 'Your account is blocked. Contact the admin');
  issueToken(res, user);
  res.status(status).json({ user: publicUser(user) });
}

router.post('/register', async (req, res) => {
  const { password, ...data } = validate(registerSchema, req.body);
  const passwordHash = await bcrypt.hash(password, 10);
  try {
    logIn(res, await User.create({ ...data, passwordHash }), 201);
  } catch (err) {
    if (err.code === 11000) throw new HttpError(409, 'An account with this email already exists', { email: 'This email is already registered' });
    throw err;
  }
});

router.post('/login', loginLimit, async (req, res) => {
  const { email, password } = validate(loginSchema, req.body);
  const user = await User.findOne({ email }).select('+passwordHash');
  const ok = await bcrypt.compare(password, user?.passwordHash || DUMMY_HASH);
  if (!ok || !user?.passwordHash) {
    throw new HttpError(401, 'Wrong email or password. If you joined with Google, use the Google button');
  }
  logIn(res, user);
});

router.post('/google', async (req, res) => {
  if (!config.googleClientId) throw new HttpError(503, 'Google login is not set up yet');
  const { credential } = validate(z.object({ credential: z.string().min(20).max(5000) }), req.body);
  let profile;
  try {
    // Google signed this token. We check the signature and that it was made for OUR app.
    const ticket = await google.verifyIdToken({ idToken: credential, audience: config.googleClientId });
    profile = ticket.getPayload();
  } catch {
    throw new HttpError(401, 'Google could not confirm this login');
  }
  if (!profile.email_verified) throw new HttpError(401, 'Verify your email with Google first');

  let user = await User.findOne({ googleId: profile.sub });
  if (!user) {
    // First Google login: join the account with the same email, or create a player.
    // We never verified who typed that email at sign-up, so the old password is removed
    // to stop a stranger who registered it first from keeping access.
    user = await User.findOneAndUpdate(
      { email: profile.email.toLowerCase() },
      {
        $set: { googleId: profile.sub, avatar: profile.picture || '' },
        $unset: { passwordHash: 1 },
        $setOnInsert: { name: profile.name || profile.email.split('@')[0], role: 'player' },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
  }
  logIn(res, user);
});

router.post('/logout', (_req, res) => {
  clearToken(res);
  res.json({ message: 'Logged out' });
});

router.get('/me', verifyToken, (req, res) => res.json({ user: publicUser(req.user) }));

router.patch('/me', verifyToken, async (req, res) => {
  const data = validate(profileSchema, req.body);
  const user = await User.findByIdAndUpdate(req.user._id, data, { returnDocument: 'after' });
  res.json({ user: publicUser(user) });
});

export default router;
