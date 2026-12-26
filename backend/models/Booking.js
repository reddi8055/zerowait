import mongoose from 'mongoose';

const OrderItemSchema = new mongoose.Schema({
  menuItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem', required: true },
  name: { type: String, required: true },
  quantity: { type: Number, required: true, min: 1 },
  priceAtBooking: { type: Number, required: true, min: 0 },
  prepTime: { type: Number, default: 20, min: 1 },
});

const BookingSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    tableIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Table' }],
    customerName: { type: String, required: true },
    customerEmail: { type: String },
    customerPhone: { type: String },
    bookingFor: {
      type: String,
      enum: ['self', 'guest'],
      default: 'self',
    },
    recipient: {
      name:  { type: String, default: '' },
      email: { type: String, default: '', select: false },
      phone: { type: String, default: '', select: false },
    },
    city: { type: String },
    bookingTime: { type: String },
    reservationStart: { type: Date },
    reservationEnd: { type: Date },
    maxPrepTimeMinutes: { type: Number, default: 20, min: 0 },
    recommendedPrepStartAt: { type: Date },
    specialInstructions: { type: String, default: '', maxlength: 250 },
    waitingTimeStatus: { type: String },
    numberOfPeople: { type: Number, required: true, min: 1 },
    arrivalTime: { type: Date, required: false },
    status: {
      type: String,
      enum: ['pending', 'confirmed', 'preparing', 'ready', 'served', 'completed', 'cancelled'],
      default: 'confirmed',
    },
    subtotal: { type: Number, default: 0, min: 0 },
    taxAmount: { type: Number, default: 0, min: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    advanceAmount: { type: Number, required: true, min: 0 },
    remainingAmount: { type: Number, default: 0, min: 0 },
    paymentStatus: {
      type: String,
      enum: ['unpaid', 'partial', 'paid', 'refunded'],
      default: 'partial',
    },
    paymentMode: { type: String, enum: ['demo', 'razorpay', 'none'], default: 'demo' },
    remainingPaymentMode: {
      type: String,
      enum: ['none', 'demo', 'razorpay', 'cash_counter'],
      default: 'none',
    },
    remainingPaymentOrderId: { type: String, default: '' },
    remainingPaymentId: { type: String, default: '' },
    remainingPaidAt: { type: Date, default: null },
    items: [OrderItemSchema],
    isReviewed: { type: Boolean, default: false },
    razorpayPaymentId: { type: String },
    razorpayOrderId: { type: String, default: '' },

    // ── Smart Advance Kitchen Preparation & Scheduling ────────────────────
    kitchenStatus: {
      type: String,
      enum: ['not_applicable', 'scheduled', 'preparing', 'ready', 'served', 'cancelled', 'on_hold', 'pending'],
      default: 'scheduled',
    },
    kitchenReleased: { type: Boolean, default: false },
    kitchenReleasedAt: { type: Date, default: null },
    confirmedAt: { type: Date, default: null },
    preparationStartedAt: { type: Date, default: null },
    readyAt: { type: Date, default: null },
    servedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },

    // ── Optional Confirmation Reference & Notification Tracking ─────────────
    checkInNonce: { type: String, select: false },
    checkInTokenHash: { type: String, select: false },
    checkInExpiresAt: { type: Date },
    checkInStatus: {
      type: String,
      enum: ['not_checked_in', 'checked_in'],
      default: 'not_checked_in',
    },
    checkInAt: { type: Date, default: null },
    checkInTableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', default: null },
    checkInVerifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    emailNotificationStatus: {
      type: String,
      enum: ['pending', 'accepted', 'failed', 'skipped'],
      default: 'pending',
    },
    emailNotificationError: { type: String, default: '' },
    whatsappNotificationStatus: {
      type: String,
      enum: ['pending', 'sent', 'unavailable', 'failed', 'skipped'],
      default: 'pending',
    },
    whatsappNotificationError: { type: String, default: '' },
    qrResendCount: { type: Number, default: 0 },
    lastQrResentAt: { type: Date, default: null },
  },
  { timestamps: true }
);

BookingSchema.index({ restaurantId: 1, status: 1, reservationStart: 1 });
BookingSchema.index({ restaurantId: 1, tableIds: 1, status: 1, reservationStart: 1, reservationEnd: 1 });

export default mongoose.models.Booking || mongoose.model('Booking', BookingSchema);
