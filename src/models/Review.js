import mongoose from 'mongoose';
import { Turf } from './Turf.js';

const reviewSchema = new mongoose.Schema(
  {
    turf: { type: mongoose.Types.ObjectId, ref: 'Turf', required: true },
    player: { type: mongoose.Types.ObjectId, ref: 'User', required: true },
    rating: { type: Number, min: 1, max: 5, required: true },
    comment: { type: String, required: true },
  },
  { timestamps: true }
);
reviewSchema.index({ turf: 1, player: 1 }, { unique: true });

export const Review = mongoose.model('Review', reviewSchema);

/** Recalculate the average from the reviews themselves. */
export async function refreshRating(turfId) {
  const [row] = await Review.aggregate([
    { $match: { turf: turfId } },
    { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  await Turf.updateOne({ _id: turfId }, { ratingAverage: Math.round((row?.average || 0) * 10) / 10, ratingCount: row?.count || 0 });
}
