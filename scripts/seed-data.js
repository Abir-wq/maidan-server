import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Booking } from '../src/models/Booking.js';
import { Payment } from '../src/models/Payment.js';
import { refreshRating, Review } from '../src/models/Review.js';
import { Turf } from '../src/models/Turf.js';
import { User } from '../src/models/User.js';
import { dhakaDate, slotStart } from '../src/utils/time.js';

// Public demo logins, so reviewers can try every role. They are test accounts only.
export const DEMO = {
  admin: { name: 'Maidan Admin', email: 'admin@maidan.test', password: process.env.SEED_ADMIN_PASSWORD || 'Admin1234' },
  owner: { name: 'Demo Owner', email: 'owner@maidan.test', password: 'Owner1234' },
  player: { name: 'Demo Player', email: 'player@maidan.test', password: 'Player1234' },
};

const TURFS = [
  ['Kick Off Arena', 'football', 'Mirpur', 'Road 11, Section 12, Mirpur, Dhaka', 1800, 6, 24, ['Floodlights', 'Parking', 'Changing room', 'Drinking water'], 'Five-a-side artificial turf with a high net on every side, so the ball stays in play. Good drainage keeps it playable soon after rain.'],
  ['Banani Sports Deck', 'football', 'Banani', 'Road 27, Block K, Banani, Dhaka', 3200, 7, 23, ['Floodlights', 'Changing room', 'Shower', 'Cafe'], 'Rooftop seven-a-side pitch with soft infill and bright, even lighting. The cafe opens until the last match ends.'],
  ['Uttara Cricket Nets', 'cricket', 'Uttara', 'Sector 13, Uttara, Dhaka', 1200, 6, 22, ['Floodlights', 'Equipment rental', 'Drinking water'], 'Enclosed box cricket for six to eight players a side. Bats, stumps and tape-tennis balls can be rented at the gate.'],
  ['Shuttle House', 'badminton', 'Dhanmondi', 'Road 8A, Dhanmondi, Dhaka', 700, 6, 23, ['Parking', 'Changing room', 'Shower', 'Prayer room'], 'Indoor wooden court with a proper high ceiling and no wind. Bring non-marking shoes, or borrow a pair at the desk.'],
  ['Bashundhara Hoops', 'basketball', 'Bashundhara', 'Block D, Bashundhara R/A, Dhaka', 1500, 8, 22, ['Floodlights', 'Parking', 'Drinking water'], 'Full outdoor court with fresh line markings and two adjustable hoops. Popular with university teams in the evening.'],
  ['Mohammadpur Playground', 'football', 'Mohammadpur', 'Ring Road, Shyamoli, Dhaka', 1500, 6, 23, ['Floodlights', 'Drinking water', 'Prayer room'], 'A friendly neighbourhood turf for six-a-side matches, a short walk from the Shyamoli bus stop.'],
  ['Green Box Cricket', 'cricket', 'Mirpur', 'DOHS Gate 2, Mirpur, Dhaka', 1400, 7, 24, ['Floodlights', 'Parking', 'Equipment rental', 'Cafe'], 'Box cricket with a hard, true pitch and a scoreboard your scorer can control from a phone.'],
  ['Smash Court Uttara', 'badminton', 'Uttara', 'Sector 7, Uttara, Dhaka', 650, 7, 22, ['Changing room', 'Drinking water'], 'Synthetic mat court that is easy on the knees. Rackets are available for beginners who want to try the game.'],
  ['Riverside Turf', 'football', 'Bashundhara', '300 Feet Road, Bashundhara, Dhaka', 2500, 6, 24, ['Floodlights', 'Parking', 'Changing room', 'Shower', 'Cafe'], 'A large nine-a-side field with space for families to watch. There is plenty of parking beside the pitch.'],
  ['Dhanmondi Hoop Yard', 'basketball', 'Dhanmondi', 'Road 4, Dhanmondi, Dhaka', 1100, 7, 21, ['Drinking water', 'Parking'], 'Half court for three-on-three games. A relaxed place to practise shooting before the evening crowd arrives.'],
];

const COMMENTS = ['Grass is in good shape and the lights are bright.', 'Smooth booking, and the staff were ready when we arrived.', 'Good value for the area. We will play here again.', 'Clean changing room and easy parking.'];

export async function seed() {
  // Safety: never write demo data over a database that is already in use
  if (await User.exists({})) throw new Error('The database already has users. Seed only an empty database.');

  const make = async ({ password, ...u }, role) => User.create({ ...u, role, phone: '01700000000', passwordHash: await bcrypt.hash(password, 10) });
  await make(DEMO.admin, 'admin');
  const owner = await make(DEMO.owner, 'owner');
  const player = await make(DEMO.player, 'player');
  // Extra people for realistic lists. Nobody can log in as them.
  const extra = (name, role) => User.create({ name, role, email: `${name.toLowerCase().replace(' ', '.')}@maidan.test` });
  const owner2 = await extra('Second Owner', 'owner');
  const others = [await extra('Sample PlayerOne', 'player'), await extra('Sample PlayerTwo', 'player')];

  const turfs = [];
  for (const [i, [name, sport, area, address, pricePerHour, openHour, closeHour, facilities, description]] of TURFS.entries()) {
    turfs.push(await Turf.create({ owner: i % 3 === 2 ? owner2._id : owner._id, name, sport, area, address, pricePerHour, openHour, closeHour, facilities, description }));
  }

  const book = async (turf, who, addDays, hour, status) => {
    const date = dhakaDate(addDays);
    const sessionId = `demo_${randomBytes(8).toString('hex')}`;
    const booking = await Booking.create({
      turf: turf._id, player: who._id, owner: turf.owner, turfName: turf.name, turfArea: turf.area, sport: turf.sport,
      price: turf.pricePerHour, date, startHour: hour, startsAt: slotStart(date, hour), holdExpiresAt: new Date(),
      status, paymentStatus: 'paid', paidSessionId: sessionId, squad: { code: randomBytes(9).toString('base64url'), size: 10 },
    });
    const paidAt = new Date(Math.min(Date.now(), slotStart(date, hour) - 24 * 3600_000));
    await Payment.create({
      booking: booking._id, player: who._id, owner: turf.owner, turfName: turf.name, amount: turf.pricePerHour, sessionId, createdAt: paidAt,
    });
  };

  const people = [player, ...others];
  for (let i = 0; i < 14; i++) await book(turfs[i % turfs.length], people[i % 3], -1 - (i % 12), 16 + (i % 5), 'completed');
  await book(turfs[0], player, 2, 19, 'approved');
  await book(turfs[1], player, 4, 20, 'paid');
  for (const hour of [17, 18, 21]) await book(turfs[0], others[0], 1, hour, 'approved');
  await book(turfs[3], others[1], 1, 18, 'paid');
  await book(turfs[8], others[0], 3, 20, 'paid');

  for (const [i, turf] of turfs.slice(0, 8).entries()) {
    await Review.create({ turf: turf._id, player: people[i % 3]._id, rating: 4 + (i % 2), comment: COMMENTS[i % COMMENTS.length] });
    await refreshRating(turf._id);
  }
}
