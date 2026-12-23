// Why "check first, then save" is not enough, and how a unique index fixes it.
// Run:  node teaching/race-demo.js
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

const mongo = await MongoMemoryServer.create();
await mongoose.connect(mongo.getUri());

const slot = { turf: 'Kick Off Arena', date: '2026-12-25', startHour: 19 };
const fields = { turf: String, date: String, startHour: Number, player: String, holdsSlot: { type: Boolean, default: true } };

// ---------- Version 1: check, then save ----------
const Unsafe = mongoose.model('UnsafeBooking', new mongoose.Schema(fields));

async function unsafeBook(player) {
  const taken = await Unsafe.findOne({ ...slot, holdsSlot: true });
  if (taken) return 'refused';
  await Unsafe.create({ ...slot, player });
  return 'booked';
}

// ---------- Version 2: let the database decide ----------
const safeSchema = new mongoose.Schema(fields);
safeSchema.index({ turf: 1, date: 1, startHour: 1 }, { unique: true, partialFilterExpression: { holdsSlot: true } });
const Safe = mongoose.model('SafeBooking', safeSchema);
await Safe.init(); // wait until the index is ready

async function safeBook(player) {
  try {
    await Safe.create({ ...slot, player });
    return 'booked';
  } catch (err) {
    if (err.code === 11000) return 'refused'; // duplicate key
    throw err;
  }
}

// ---------- Ten players press "Book" at the same moment ----------
async function race(name, book) {
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => book(`Player ${i + 1}`)));
  console.log(`${name}: ${results.filter((r) => r === 'booked').length} of 10 players got the same slot`);
}

await race('Check then save', unsafeBook);
await race('Unique index   ', safeBook);

// Cancel the winner: the slot must open again
await Safe.updateOne({ holdsSlot: true }, { holdsSlot: false });
console.log(`After cancelling: ${await safeBook('Player 11')}`);

await mongoose.disconnect();
await mongo.stop();
