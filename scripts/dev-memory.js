// Try the API without installing MongoDB: starts a temporary database with demo data.
// Everything is lost when you stop it.
import { MongoMemoryServer } from 'mongodb-memory-server';

const mongo = await MongoMemoryServer.create();
process.env.MONGODB_URI = mongo.getUri('maidan');
process.env.JWT_SECRET ||= 'local-development-only';
const { connectDB } = await import('../src/db.js');
const { seed } = await import('./seed-data.js');
await connectDB();
await seed();
await import('../src/index.js');
