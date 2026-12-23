import mongoose from 'mongoose';
import { connectDB } from '../src/db.js';
import { seed } from './seed-data.js';

try {
  await connectDB();
  await seed();
  console.log('Demo users, turfs, bookings and reviews were added.');
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
