import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { config } from './config.js';
import { connectDB } from './db.js';
import { errorHandler, notFound } from './middleware/errors.js';
import authRoutes from './routes/auth.js';
import bookingRoutes from './routes/bookings.js';
import paymentRoutes, { stripeWebhook } from './routes/payments.js';
import reviewRoutes from './routes/reviews.js';
import squadRoutes from './routes/squad.js';
import statsRoutes from './routes/stats.js';
import turfRoutes from './routes/turfs.js';
import userRoutes from './routes/users.js';

const app = express();
app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin: config.clientUrl, credentials: true }));
if (process.env.NODE_ENV !== 'test') app.use(morgan('dev'));

app.get('/', (_req, res) => res.json({ name: 'Maidan API', status: 'ok' }));

app.use(async (_req, _res, next) => {
  await connectDB();
  next();
});

// Stripe signs the raw body, so this route must come before express.json()
app.post('/api/payments/webhook', stripeWebhook);

app.use(express.json({ limit: '50kb' }));
app.use(cookieParser());

app.get('/api/health', (_req, res) => res.json({ status: 'ok', database: 'connected' }));
app.use('/api/auth', authRoutes);
app.use('/api/turfs', turfRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/squad', squadRoutes);
app.use('/api/stats', statsRoutes);
app.use('/api/users', userRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;
