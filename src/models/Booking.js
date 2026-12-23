import mongoose from 'mongoose';

const { ObjectId } = mongoose.Types;

const bookingSchema = new mongoose.Schema(
  {
    turf: { type: ObjectId, ref: 'Turf', required: true },
    player: { type: ObjectId, ref: 'User', required: true, index: true },
    owner: { type: ObjectId, ref: 'User', required: true, index: true },

    // Copied from the turf, so later price or name edits never change old bookings
    turfName: { type: String, required: true },
    turfArea: String,
    sport: String,
    price: { type: Number, required: true },

    date: { type: String, required: true }, // YYYY-MM-DD in Dhaka
    startHour: { type: Number, required: true },
    startsAt: { type: Date, required: true },
    note: { type: String, default: '' },

    status: { type: String, enum: ['pending', 'paid', 'approved', 'completed', 'cancelled'], default: 'pending', index: true },
    paymentStatus: { type: String, enum: ['unpaid', 'paid', 'refund_pending', 'refunded'], default: 'unpaid' },
    cancelReason: String,

    // true while this booking occupies its slot; false once it is cancelled
    holdsSlot: { type: Boolean, default: true },
    // An unpaid booking only keeps the slot until this time
    holdExpiresAt: { type: Date, required: true },

    checkoutSessionId: String,
    paidSessionId: String,

    squad: {
      code: { type: String, required: true, unique: true },
      size: { type: Number, default: 10 },
      players: [{ name: { type: String, required: true } }],
    },
  },
  { timestamps: true }
);

// NO DOUBLE BOOKING.
// The database itself refuses a second active booking for the same turf, date and hour.
// Cancelled bookings (holdsSlot: false) are outside the index, so the slot opens up again.
bookingSchema.index(
  { turf: 1, date: 1, startHour: 1 },
  { unique: true, partialFilterExpression: { holdsSlot: true }, name: 'one_active_booking_per_slot' }
);

export const Booking = mongoose.model('Booking', bookingSchema);
