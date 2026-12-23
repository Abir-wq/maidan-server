import 'dotenv/config';

// Every secret comes from environment variables. Nothing sensitive is in the code.
export const config = {
  port: Number(process.env.PORT) || 5000,
  mongoUri: process.env.MONGODB_URI,
  clientUrl: (process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/$/, ''),
  jwtSecret: process.env.JWT_SECRET,
  googleClientId: process.env.GOOGLE_CLIENT_ID,
  stripeKey: process.env.STRIPE_SECRET_KEY,
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
  isProd: process.env.NODE_ENV === 'production',
};

if (!config.jwtSecret) throw new Error('JWT_SECRET is missing. Copy .env.example to .env and fill it in.');
