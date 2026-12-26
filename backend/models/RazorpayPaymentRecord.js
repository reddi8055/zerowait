import mongoose from 'mongoose';

const RazorpayPaymentRecordSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true, index: true },
    paymentId: { type: String, default: '' },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    bookingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', default: null },
    kind: { type: String, enum: ['advance', 'remaining'], required: true },
    expectedAmountPaise: { type: Number, required: true, min: 1 },
    currency: { type: String, default: 'INR' },
    status: { type: String, enum: ['created', 'consumed', 'paid', 'failed'], default: 'created' },
    itemFingerprint: { type: String, default: '' },
  },
  { timestamps: true }
);

export default mongoose.models.RazorpayPaymentRecord ||
  mongoose.model('RazorpayPaymentRecord', RazorpayPaymentRecordSchema);
