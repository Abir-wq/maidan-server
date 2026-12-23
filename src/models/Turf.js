import mongoose from 'mongoose';
import { SPORTS } from '../utils/schemas.js';

const turfSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true },
    sport: { type: String, enum: SPORTS, required: true },
    area: { type: String, required: true, index: true },
    address: { type: String, required: true },
    description: { type: String, required: true },
    pricePerHour: { type: Number, required: true },
    openHour: { type: Number, required: true },
    closeHour: { type: Number, required: true },
    facilities: [String],
    imageUrl: { type: String, default: '' },
    isActive: { type: Boolean, default: true },
    // Set when an admin blocks the owner, so their turfs disappear from the listing
    ownerBlocked: { type: Boolean, default: false },
    ratingAverage: { type: Number, default: 0 },
    ratingCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export const Turf = mongoose.model('Turf', turfSchema);
export const LISTED = { isActive: true, ownerBlocked: false };
