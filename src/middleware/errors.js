import { HttpError } from '../utils/http.js';

export const notFound = (req) => {
  throw new HttpError(404, `No API route for ${req.method} ${req.path}`);
};

// Express 5 sends rejected async handlers here automatically.
export function errorHandler(err, _req, res, _next) {
  if (err instanceof HttpError) return res.status(err.status).json({ message: err.message, details: err.details });
  if (err.name === 'CastError') return res.status(400).json({ message: 'Invalid id' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'The request body is not valid JSON' });
  if (err.type === 'entity.too.large') return res.status(413).json({ message: 'The request is too large' });
  console.error(err);
  res.status(500).json({ message: 'Something went wrong on the server. Please try again' });
}
