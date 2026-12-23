import 'dotenv/config';

// Hosting dashboards make it easy to paste a stray quote, space or slash around the
// address, so we keep only the part that really is a MongoDB connection string.
export function cleanMongoUri(value = '') {
  const found = value.match(/mongodb(?:\+srv)?:\/\/[^\s"'`]+/);
  if (found) return found[0];
  // The start is easily cut off when copying ("//user:pass@cluster.mongodb.net"),
  // and the database name with it. Atlas hosts always use mongodb+srv, so restore both.
  const atlas = value.trim().match(/^[\\/]*([^\s/:@]+:[^\s/@]+@[\w.-]+\.mongodb\.net)\/?([\w-]*)/);
  if (atlas) return `mongodb+srv://${atlas[1]}/${atlas[2] || 'maidan'}?retryWrites=true&w=majority`;
  if (value) {
    // Describe the mistake without ever logging the value: it contains a password.
    console.error('MONGODB_URI is not a connection string', {
      length: value.length,
      hasAtSign: value.includes('@'),
      hasAtlasHost: value.includes('.mongodb.net'),
      hasLineBreak: /[\r\n]/.test(value),
      startsWithSlash: /^[\\/]/.test(value),
    });
  }
  return undefined;
}

// Every secret comes from environment variables. Nothing sensitive is in the code.
export const config = {
  port: Number(process.env.PORT) || 5000,
  mongoUri: cleanMongoUri(process.env.MONGODB_URI),
  clientUrl: (process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/$/, ''),
  jwtSecret: process.env.JWT_SECRET,
  googleClientId: process.env.GOOGLE_CLIENT_ID,
  stripeKey: process.env.STRIPE_SECRET_KEY,
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
  isProd: process.env.NODE_ENV === 'production',
};

if (!config.jwtSecret) throw new Error('JWT_SECRET is missing. Copy .env.example to .env and fill it in.');
