// Checks that MONGODB_URI works, without printing it.
import mongoose from 'mongoose';
import { config } from '../src/config.js';

try {
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 15_000 });
  console.log('Database connection works.');
} catch (err) {
  console.log(err.code === 8000 ? 'Wrong database username or password.' : `Could not connect (${err.name}).`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
