import mongoose from 'mongoose';

const { ObjectId } = mongoose.Types;

const paymentSchema = new mongoose.Schema(
  {
    booking: { type: ObjectId, ref: 'Booking', required: true, index: true },
    player: { type: ObjectId, ref: 'User', required: true },
    owner: { type: ObjectId, ref: 'User', required: true },
    turfName: String,
    amount: { type: Number, required: true }, // taka
    currency: { type: String, default: 'bdt' },
    sessionId: { type: String, required: true, unique: true },
    paymentIntentId: String,
    status: { type: String, enum: ['paid', 'refund_pending', 'refunded'], default: 'paid' },
  },
  { timestamps: true }
);

export const Payment = mongoose.model('Payment', paymentSchema);
