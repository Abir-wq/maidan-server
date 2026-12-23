import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { User } from '../models/User.js';
import { HttpError } from '../utils/http.js';

const COOKIE = 'maidan_token';
const WEEK = 7 * 24 * 60 * 60;

const cookieOptions = {
  httpOnly: true, // JavaScript in the browser cannot read it
  secure: config.isProd, // HTTPS only in production
  sameSite: 'lax', // other sites cannot send it with their POST requests
  path: '/',
};

/** Sign a JWT and hand it to the browser in an httpOnly cookie. */
export function issueToken(res, user) {
  const token = jwt.sign({ role: user.role }, config.jwtSecret, {
    subject: String(user._id),
    expiresIn: WEEK,
    algorithm: 'HS256',
  });
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: WEEK * 1000 });
}

export const clearToken = (res) => res.clearCookie(COOKIE, cookieOptions);

/** Step 1: who are you? Runs before every private API. */
export async function verifyToken(req, res, next) {
  const token = req.cookies?.[COOKIE];
  if (!token) throw new HttpError(401, 'Please log in first');

  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    clearToken(res);
    throw new HttpError(401, 'Your session has expired. Please log in again');
  }

  // A token lives for a week, but a role or block can change today.
  // Reading the user from the database makes admin changes work immediately.
  const user = await User.findById(payload.sub).lean();
  if (!user) {
    clearToken(res);
    throw new HttpError(401, 'This account no longer exists');
  }
  if (user.isBlocked) {
    clearToken(res);
    throw new HttpError(403, 'Your account is blocked. Contact the admin');
  }
  req.user = user;
  next();
}

/** Step 2: are you allowed? A valid token with the wrong role gets a 403. */
export const verifyRole = (...roles) => (req, _res, next) => {
  if (!roles.includes(req.user.role)) throw new HttpError(403, `Only ${roles.join(' or ')} accounts can do this`);
  next();
};

export const verifyPlayer = [verifyToken, verifyRole('player')];
export const verifyOwner = [verifyToken, verifyRole('owner')];
export const verifyAdmin = [verifyToken, verifyRole('admin')];
