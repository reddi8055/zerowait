import mongoose from 'mongoose';

const OrderItemSchema = new mongoose.Schema({
  menuItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem', required: true },
  name: { type: String, required: true },
  quantity: { type: Number, required: true, min: 1 },
  priceAtBooking: { type: Number, required: true, min: 0 },
  prepTime: { type: Number, default: 15, min: 1, max: 180 },
  preparationTimeMinutes: { type: Number, default: 15, min: 1, max: 180 },
});

const PreparationExtensionSchema = new mongoose.Schema(
  {
    addedMinutes: { type: Number, required: true, min: 1, max: 60 },
    previousEstimatedReadyAt: { type: Date, default: null },
    newEstimatedReadyAt: { type: Date, required: true },
    reason: { type: String, default: '', maxlength: 200 },
    extendedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    extendedAt: { type: Date, required: true },
  },
  { _id: false }
);

const PreparationStateSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: ['pending', 'accepted', 'scheduled', 'preparing', 'ready', 'served', 'completed', 'cancelled', 'not_applicable'],
      default: 'pending',
    },
    startedAt: { type: Date, default: null },
    estimatedReadyAt: { type: Date, default: null },
    initialEstimatedMinutes: { type: Number, default: 0, min: 0 },
    totalAddedMinutes: { type: Number, default: 0, min: 0 },
    readyAt: { type: Date, default: null },
    servedAt: { type: Date, default: null },
    lastExtendedAt: { type: Date, default: null },
    lastExtendedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    version: { type: Number, default: 0, min: 0 },
    extensions: { type: [PreparationExtensionSchema], default: [] },
  },
  { _id: false }
);

const BookingSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    tableIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Table' }],
    tableSnapshots: {
      type: [
        new mongoose.Schema(
          {
            tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table' },
            tableName: { type: String, default: '' },
            seats: { type: Number, default: 0 },
          },
          { _id: false }
        ),
      ],
      default: undefined,
    },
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
    maxPrepTimeMinutes: { type: Number, default: 15, min: 0 },
    recommendedPrepStartAt: { type: Date },
    specialInstructions: { type: String, default: '', maxlength: 250 },
    waitingTimeStatus: { type: String },
    numberOfPeople: { type: Number, required: true, min: 1 },
    arrivalTime: { type: Date, required: false },
    approvalStatus: {
      type: String,
      enum: ['pending', 'accepted', 'rejected'],
      default: 'pending',
    },
    approvedAt:      { type: Date, default: null },
    approvedBy:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    rejectedAt:      { type: Date, default: null },
    rejectedBy:      { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    rejectionReason: { type: String, default: '', maxlength: 300 },
    refundStatus: {
      type: String,
      enum: ['not_required', 'refund_pending', 'refund_initiated', 'refunded', 'refund_failed', 'manual_refund_required'],
      default: 'not_required',
    },
    refundAmount:    { type: Number, default: 0, min: 0 },
    refundId:        { type: String, default: '' },
    refundUpdatedAt: { type: Date, default: null },
    refundNote:      { type: String, default: '', maxlength: 300 },
    tableConfirmationStatus: {
      type: String,
      enum: ['awaiting_confirmation', 'confirmed'],
      default: 'awaiting_confirmation',
    },
    tableConfirmedAt: { type: Date, default: null },
    tableConfirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    status: {
      type: String,
      enum: ['pending', 'confirmed', 'preparing', 'ready', 'served', 'completed', 'cancelled'],
      default: 'confirmed',
    },
    subtotal: { type: Number, default: 0, min: 0 },
    taxAmount: { type: Number, default: 0, min: 0 },
    serviceChargeAmount: { type: Number, default: 0, min: 0 },
    additionalChargesAmount: { type: Number, default: 0, min: 0 },
    tipAmount: { type: Number, default: 0, min: 0 },
    tipUpdatedAt: { type: Date, default: null },
    totalAmount: { type: Number, required: true, min: 0 },
    advanceAmount: { type: Number, required: true, min: 0 },
    finalCollectedAmount: { type: Number, default: 0, min: 0 },
    overpaidAmount: { type: Number, default: 0, min: 0 },
    remainingAmount: { type: Number, default: 0, min: 0 },
    receiptNumber: { type: String, default: '' },
    billingSnapshot: { type: mongoose.Schema.Types.Mixed, default: undefined },
    paymentStatus: {
      type: String,
      enum: ['unpaid', 'partial', 'paid', 'refunded'],
      default: 'partial',
    },
    paymentMode: { type: String, enum: ['demo', 'razorpay', 'none'], default: 'demo' },
    remainingPaymentMode: {
      type: String,
      enum: ['none', 'demo', 'razorpay', 'cash_counter', 'cash_collected', 'upi_collected', 'card_collected', 'other_manual'],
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
    preparation: { type: PreparationStateSchema, default: () => ({ status: 'pending' }) },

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
