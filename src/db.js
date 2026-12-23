import mongoose from 'mongoose';
import { config } from './config.js';

let connecting = null;

// On serverless hosting the same instance handles many requests,
// so we keep one connection promise and reuse it.
export function connectDB(uri = config.mongoUri) {
  if (mongoose.connection.readyState === 1) return Promise.resolve();
  if (!uri) return Promise.reject(new Error('MONGODB_URI is missing'));
  connecting ??= mongoose
    .connect(uri, { serverSelectionTimeoutMS: 8000 })
    // Wait for indexes: the "no double booking" rule depends on a unique index.
    .then(() => Promise.all(Object.values(mongoose.models).map((m) => m.init())))
    .finally(() => {
      connecting = null;
    });
  return connecting;
}
