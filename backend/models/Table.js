import mongoose from 'mongoose';

const TableSchema = new mongoose.Schema(
  {
    restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    tableName: { type: String, required: true },
    seats: { type: Number, required: true },
    isAvailable: { type: Boolean, default: true },
    operationalStatus: {
      type: String,
      enum: ['available', 'reserved', 'occupied', 'cleaning', 'unavailable'],
      default: 'available',
    },
    currentBookingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', default: null },
    bookingLockExpiresAt: { type: Date, default: null, select: false },
    checkInNonce: { type: String, select: false },
    checkInTokenHash: { type: String, select: false },
    statusUpdatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

TableSchema.index({ restaurantId: 1, tableName: 1 });

export default mongoose.models.Table || mongoose.model('Table', TableSchema);
