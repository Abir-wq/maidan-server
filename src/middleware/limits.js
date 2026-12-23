import { rateLimit } from 'express-rate-limit';

const message = { message: 'Too many attempts. Please wait a few minutes and try again' };
const base = { standardHeaders: 'draft-8', legacyHeaders: false, message };

// Requests arrive through the Next.js proxy, so many users can share one IP.
// Failed logins are therefore counted per email address instead.
export const loginLimit = rateLimit({
  ...base, windowMs: 10 * 60_000, limit: 10, skipSuccessfulRequests: true,
  keyGenerator: (req) => `login:${String(req.body?.email || '').trim().toLowerCase()}`,
});
export const squadLimit = rateLimit({
  ...base, windowMs: 10 * 60_000, limit: 40,
  keyGenerator: (req) => `squad:${req.params.code}`,
});
