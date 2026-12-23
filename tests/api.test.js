import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';

const mongo = await MongoMemoryServer.create();
process.env.MONGODB_URI = mongo.getUri('maidan-test');

const { default: app } = await import('../src/app.js');
const { connectDB } = await import('../src/db.js');
const { setStripe } = await import('../src/services/stripe.js');
const { User } = await import('../src/models/User.js');
const { Booking } = await import('../src/models/Booking.js');
const { Payment } = await import('../src/models/Payment.js');
const { dhakaDate } = await import('../src/utils/time.js');

const sessions = new Map();
let refunds = [];
let refundFails = false;
setStripe({
  checkout: { sessions: {
    create: async (p) => {
      const s = { id: `cs_test_${sessions.size + 1}`, url: 'https://stripe.test/pay', status: 'open', payment_status: 'unpaid', metadata: p.metadata, currency: 'bdt', amount_total: p.line_items[0].price_data.unit_amount, payment_intent: `pi_${sessions.size + 1}` };
      sessions.set(s.id, s);
      return s;
    },
    retrieve: async (id) => sessions.get(id),
    expire: async (id) => { sessions.get(id).status = 'expired'; },
  } },
  refunds: { create: async (p) => { if (refundFails) throw new Error('down'); refunds.push(p.payment_intent); } },
});

const date = dhakaDate(3);
const turfBody = { name: 'Test Turf', sport: 'football', area: 'Mirpur', address: 'Road 1, Mirpur', description: 'A good turf for testing the API.', pricePerHour: 1500, openHour: 6, closeHour: 23, facilities: [] };
let owner, owner2, player, player2, admin, turf;

async function account(name, role) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send({ name, email: `${name}@test.dev`, password: 'secret123', role: role === 'admin' ? 'player' : role });
  assert.equal(res.status, 201);
  agent.id = res.body.user._id;
  if (role === 'admin') await User.updateOne({ _id: agent.id }, { role });
  return agent;
}
const book = (who, startHour = 18, extra = {}) => who.post('/api/bookings').send({ turfId: turf._id, date, startHour, ...extra });
async function paidBooking(who, hour) {
  const { booking } = (await book(who, hour)).body;
  await who.post('/api/payments/checkout').send({ bookingId: booking._id }).expect(200);
  const { checkoutSessionId } = await Booking.findById(booking._id);
  Object.assign(sessions.get(checkoutSessionId), { payment_status: 'paid', status: 'complete' });
  await who.post('/api/payments/verify').send({ sessionId: checkoutSessionId }).expect(200);
  return { ...booking, sessionId: checkoutSessionId };
}

before(() => connectDB());
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Promise.all(Object.values(mongoose.models).map((m) => m.deleteMany({})));
  refunds = []; refundFails = false;
  [owner, owner2, player, player2, admin] = await Promise.all([account('owner', 'owner'), account('owner2', 'owner'), account('player', 'player'), account('player2', 'player'), account('admin', 'admin')]);
  turf = (await owner.post('/api/turfs').send(turfBody).expect(201)).body.turf;
});

test('private APIs need a valid token, and nobody can register as admin', async () => {
  await request(app).get('/api/bookings/mine').expect(401);
  await request(app).get('/api/auth/me').set('Cookie', 'maidan_token=fake').expect(401);
  await request(app).post('/api/auth/register').send({ name: 'Bad', email: 'bad@test.dev', password: 'secret123', role: 'admin' }).expect(400);
  await request(app).post('/api/auth/login').send({ email: 'player@test.dev', password: 'wrong' }).expect(401);
  await request(app).post('/api/auth/login').send({ email: { $ne: null }, password: 'x' }).expect(400);
  const ok = await request(app).post('/api/auth/login').send({ email: 'PLAYER@test.dev', password: 'secret123' }).expect(200);
  assert.match(ok.headers['set-cookie'][0], /HttpOnly/);
  assert.equal(ok.body.user.passwordHash, undefined);
});

test('a valid token with the wrong role gets 403', async () => {
  await player.get('/api/users').expect(403);
  await owner.get('/api/payments').expect(403);
  await player.post('/api/turfs').send(turfBody).expect(403);
  await book(owner).then((r) => assert.equal(r.status, 403));
});

test('owners can change only their own turf', async () => {
  await owner2.patch(`/api/turfs/${turf._id}`).send(turfBody).expect(403);
  await owner2.delete(`/api/turfs/${turf._id}`).expect(403);
  await owner.patch(`/api/turfs/${turf._id}`).send({ ...turfBody, closeHour: 5 }).expect(400);
  const res = await owner.patch(`/api/turfs/${turf._id}`).send({ ...turfBody, pricePerHour: 1700, owner: owner2.id }).expect(200);
  assert.equal(res.body.turf.pricePerHour, 1700);
  assert.equal(res.body.turf.owner, owner.id);
  await owner.delete(`/api/turfs/${turf._id}`).expect(200);
});

test('listing searches, filters, sorts and paginates on the server', async () => {
  for (const [name, pricePerHour, area] of [['Alpha', 900, 'Banani'], ['Beta', 2000, 'Mirpur'], ['Gamma (new)', 500, 'Mirpur']]) {
    await owner.post('/api/turfs').send({ ...turfBody, name, pricePerHour, area }).expect(201);
  }
  const get = async (qs) => (await request(app).get(`/api/turfs?${qs}`).expect(200)).body;
  assert.equal((await get('q=(new')).items[0].name, 'Gamma (new)');
  assert.equal((await get('area=Mirpur')).total, 3);
  assert.deepEqual((await get('sort=price_asc&limit=2')).items.map((t) => t.pricePerHour), [500, 900]);
  const page2 = await get('sort=price_asc&limit=2&page=2');
  assert.deepEqual([page2.items[0].pricePerHour, page2.pages], [1500, 2]);
});

test('20 players race for one slot and exactly one wins', async () => {
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => book(i % 2 ? player : player2)));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 19);
});

test('bad slots are refused and the price cannot be faked', async () => {
  assert.equal((await book(player, 3)).status, 400);
  assert.equal((await player.post('/api/bookings').send({ turfId: turf._id, date: dhakaDate(-1), startHour: 18 })).status, 400);
  assert.equal((await player.post('/api/bookings').send({ turfId: turf._id, date: '2027-02-31', startHour: 18 })).status, 400);
  assert.equal((await book(player, 18, { price: 1 })).body.booking.price, 1500);
});

test('an unpaid hold that expired gives the slot back', async () => {
  const { booking } = (await book(player)).body;
  await Booking.updateOne({ _id: booking._id }, { holdExpiresAt: new Date(Date.now() - 1000) });
  assert.equal((await book(player2)).status, 201);
  assert.equal((await Booking.findById(booking._id)).status, 'cancelled');
});

test('someone who paid but closed the tab keeps the slot when the hold ends', async () => {
  const { booking } = (await book(player)).body;
  await player.post('/api/payments/checkout').send({ bookingId: booking._id }).expect(200);
  const { checkoutSessionId } = await Booking.findById(booking._id);
  sessions.get(checkoutSessionId).payment_status = 'paid';
  await Booking.updateOne({ _id: booking._id }, { holdExpiresAt: new Date(Date.now() - 1000) });
  await book(player2).then((res) => assert.equal(res.status, 409));
  assert.equal((await Booking.findById(booking._id)).status, 'paid');
  assert.equal(await Payment.countDocuments(), 1);
});

test('an opened but unpaid checkout still gives the slot back', async () => {
  const { booking } = (await book(player)).body;
  await player.post('/api/payments/checkout').send({ bookingId: booking._id }).expect(200);
  await Booking.updateOne({ _id: booking._id }, { holdExpiresAt: new Date(Date.now() - 1000) });
  assert.equal((await book(player2)).status, 201);
});

test('a booking is confirmed only when Stripe says it is paid', async () => {
  const { booking } = (await book(player)).body;
  await player2.post('/api/payments/checkout').send({ bookingId: booking._id }).expect(404);
  await player.post('/api/payments/checkout').send({ bookingId: booking._id }).expect(200);
  const { checkoutSessionId: sessionId } = await Booking.findById(booking._id);
  await player.post('/api/payments/verify').send({ sessionId }).expect(402);
  const session = sessions.get(sessionId);
  session.payment_status = 'paid';
  session.amount_total = 100;
  await player.post('/api/payments/verify').send({ sessionId }).expect(400);
  session.amount_total = 150000;
  await player2.post('/api/payments/verify').send({ sessionId }).expect(404);
  await Promise.all([1, 2, 3].map(() => player.post('/api/payments/verify').send({ sessionId }).expect(200)));
  assert.equal(await Payment.countDocuments(), 1);
  assert.equal((await admin.get('/api/payments').expect(200)).body.items[0].amount, 1500);
});

test('money that arrives after cancellation is refunded', async () => {
  const { booking } = (await book(player)).body;
  await player.post('/api/payments/checkout').send({ bookingId: booking._id }).expect(200);
  const { checkoutSessionId: sessionId } = await Booking.findById(booking._id);
  await Booking.updateOne({ _id: booking._id }, { status: 'cancelled', holdsSlot: false });
  sessions.get(sessionId).payment_status = 'paid';
  await player.post('/api/payments/verify').send({ sessionId }).expect(409);
  assert.equal(refunds.length, 1);
});

test('status moves in order and only by the right owner', async () => {
  const b = await paidBooking(player);
  const act = (who, action) => who.patch(`/api/bookings/${b._id}/status`).send({ action });
  assert.equal((await act(owner2, 'approve')).status, 404);
  assert.equal((await act(player, 'approve')).status, 403);
  assert.equal((await act(owner, 'complete')).status, 409);
  assert.equal((await act(owner, 'approve')).status, 200);
  assert.equal((await act(owner, 'complete')).status, 409);
  await Booking.updateOne({ _id: b._id }, { startsAt: new Date(Date.now() - 2 * 3600_000) });
  assert.equal((await act(owner, 'complete')).status, 200);
  await player2.post('/api/reviews').send({ turfId: turf._id, rating: 5, comment: 'Never played' }).expect(403);
  const { review } = (await player.post('/api/reviews').send({ turfId: turf._id, rating: 4, comment: 'Good pitch' }).expect(201)).body;
  await player2.delete(`/api/reviews/${review._id}`).expect(403);
  assert.equal((await request(app).get(`/api/turfs/${turf._id}`)).body.turf.ratingAverage, 4);
});

test('declining refunds the player and frees the slot; failed refunds can be retried', async () => {
  const b = await paidBooking(player);
  refundFails = true;
  const res = await owner.patch(`/api/bookings/${b._id}/status`).send({ action: 'decline' }).expect(200);
  assert.deepEqual([res.body.refunded, res.body.booking.paymentStatus], [false, 'refund_pending']);
  refundFails = false;
  await admin.post(`/api/payments/${(await Payment.findOne())._id}/refund`).expect(200);
  assert.equal((await Booking.findById(b._id)).paymentStatus, 'refunded');
  assert.equal((await book(player2)).status, 201);
});

test('players can move, edit, cancel and delete only their own booking', async () => {
  const { booking } = (await book(player, 18)).body;
  await book(player2, 19);
  const url = `/api/bookings/${booking._id}`;
  await player2.get(url).expect(404);
  await player2.patch(url).send({ note: 'hi' }).expect(404);
  await player.patch(url).send({ startHour: 19 }).expect(409);
  await player.patch(url).send({ startHour: 20, note: 'Bring bibs' }).expect(200);
  await player.delete(url).expect(409);
  await player.post(`${url}/cancel`).expect(200);
  await player.delete(url).expect(200);
});

test('blocking works at once, even with a token issued earlier', async () => {
  await player.patch(`/api/users/${owner.id}/block`).send({ isBlocked: true }).expect(403);
  await admin.patch(`/api/users/${admin.id}/block`).send({ isBlocked: true }).expect(400);
  await admin.patch(`/api/users/${owner.id}/role`).send({ role: 'player' }).expect(409);
  await admin.patch(`/api/users/${owner.id}/block`).send({ isBlocked: true }).expect(200);
  await owner.get('/api/turfs/mine').expect(403);
  assert.equal((await request(app).get('/api/turfs')).body.total, 0);
  await admin.patch(`/api/users/${player2.id}/role`).send({ role: 'owner' }).expect(200);
  await player2.get('/api/turfs/mine').expect(200);
});

test('a squad link lets friends join until it is full', async () => {
  const { booking } = (await book(player, 18, { squadSize: 2 })).body;
  const url = `/api/squad/${booking.squad.code}`;
  await request(app).get(url).expect(404);
  await Booking.updateOne({ _id: booking._id }, { status: 'paid' });
  assert.equal((await request(app).get(url).expect(200)).body.match.perHead, 750);
  const joins = await Promise.all(['Rafi', 'Tanim', 'Sami'].map((name) => request(app).post(`${url}/join`).send({ name })));
  assert.deepEqual(joins.map((r) => r.status).sort(), [201, 201, 409]);
});

test('dashboards add up real records', async () => {
  await paidBooking(player);
  assert.equal((await player.get('/api/stats/player').expect(200)).body.spent, 1500);
  const mine = (await owner.get('/api/stats/owner').expect(200)).body;
  assert.deepEqual([mine.earned, mine.revenue.at(-1).total, mine.upcoming.length], [1500, 1500, 1]);
  assert.equal((await admin.get('/api/stats/admin').expect(200)).body.revenueTotal, 1500);
});
