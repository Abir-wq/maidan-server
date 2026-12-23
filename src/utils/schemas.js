import { z } from 'zod';
import { isRealDate } from './time.js';

export const SPORTS = ['football', 'cricket', 'badminton', 'basketball'];
export const FACILITIES = ['Floodlights', 'Parking', 'Changing room', 'Shower', 'Drinking water', 'Equipment rental', 'Cafe', 'Prayer room'];

const hour = z.coerce.number().int();
const name = z.string().trim().min(2, 'Name must be at least 2 characters').max(60);
const phone = z.string().trim().regex(/^(\+?88)?01[3-9]\d{8}$/, 'Enter a valid Bangladeshi mobile number');
const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email'));

export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
export const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine(isRealDate, 'That date does not exist');
export const pageQuery = {
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
  limit: z.coerce.number().int().min(1).max(50).catch(9),
};

export const registerSchema = z.object({
  name,
  email,
  phone: phone.optional().or(z.literal('')),
  // bcrypt only reads the first 72 bytes, so longer passwords are refused
  password: z.string().min(8, 'Password must be at least 8 characters').max(72)
    .regex(/[A-Za-z]/, 'Password needs a letter').regex(/\d/, 'Password needs a number'),
  // "admin" is not an option here: nobody can register as an admin
  role: z.enum(['player', 'owner']).default('player'),
});
export const loginSchema = z.object({ email, password: z.string().min(1, 'Password is required').max(200) });
export const profileSchema = z.object({ name, phone: phone.or(z.literal('')) });

const turfFields = z.object({
  name: z.string().trim().min(3, 'Turf name must be at least 3 characters').max(80),
  sport: z.enum(SPORTS),
  area: z.string().trim().min(2, 'Area is required').max(60),
  address: z.string().trim().min(5, 'Address is required').max(200),
  description: z.string().trim().min(20, 'Write at least 20 characters').max(1500),
  pricePerHour: z.coerce.number().int('Use whole taka').min(100, 'Minimum price is 100 taka').max(50_000),
  openHour: hour.min(0).max(23),
  closeHour: hour.min(1).max(24),
  facilities: z.array(z.enum(FACILITIES)).max(FACILITIES.length).default([]),
  imageUrl: z.url({ protocol: /^https$/, message: 'Use an https image link' }).max(500).or(z.literal('')).default(''),
  isActive: z.boolean().default(true),
});
export const turfSchema = turfFields.refine((t) => t.closeHour > t.openHour, {
  message: 'Closing time must be after opening time', path: ['closeHour'],
});

export const turfQuery = z.object({
  ...pageQuery,
  q: z.string().trim().max(80).optional(),
  sport: z.enum(SPORTS).optional().catch(undefined),
  area: z.string().trim().max(60).optional(),
  maxPrice: z.coerce.number().positive().optional().catch(undefined),
  sort: z.enum(['newest', 'price_asc', 'price_desc', 'rating']).catch('newest'),
});

const squadSize = z.coerce.number().int().min(2, 'At least 2 players').max(30, 'At most 30 players');
const note = z.string().trim().max(300, 'Keep the note under 300 characters');
export const bookingSchema = z.object({
  turfId: objectId, date: dateString, startHour: hour.min(0).max(23),
  squadSize: squadSize.default(10), note: note.default(''),
});
export const bookingUpdateSchema = z.object({
  date: dateString.optional(), startHour: hour.min(0).max(23).optional(),
  squadSize: squadSize.optional(), note: note.optional(),
});
export const reviewSchema = z.object({
  rating: z.coerce.number().int().min(1, 'Choose a rating').max(5),
  comment: z.string().trim().min(5, 'Write at least 5 characters').max(500),
});
