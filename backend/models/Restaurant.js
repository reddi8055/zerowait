import mongoose from 'mongoose';

const ManagedImageSchema = new mongoose.Schema(
  {
    url:      { type: String, default: '' },
    publicId: { type: String, default: '' },
    provider: { type: String, enum: ['none', 'cloudinary', 'local', 'external'], default: 'none' },
  },
  { _id: false }
);

const RestaurantSchema = new mongoose.Schema(
  {
    ownerId:        { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name:           { type: String, required: true },
    cuisineType:    { type: String, required: true },
    mapX:           { type: Number, required: true },
    mapY:           { type: Number, required: true },
    address:        { type: String },
    city:           { type: String },
    phone:          { type: String },
    // ─── Owner notification channels (B2B) ───────────────────────
    ownerEmail:     { type: String, default: '' },  // Where confirmation emails are FROM / replyTo
    ownerPhone:     { type: String, default: '' },  // Where WhatsApp is dispatched
    // ─────────────────────────────────────────────────────────────
    openingHours:   { type: String },
    isOpen:         { type: Boolean, default: false },
    currentWaitTime:{ type: Number, default: 0 },
    rating:         { type: Number, default: 0 },
    imageUrl:       { type: String, default: '' },
    coverImage:     { type: ManagedImageSchema, default: () => ({}) },
    logo:           { type: ManagedImageSchema, default: () => ({}) },
    description:    { type: String },
    capacity:       { type: Number, default: 0 },
    seatsPerTable:  { type: Number, default: 4 },
    // ─── Notification channel preferences ─────────────────────────
    notifyViaWhatsApp: { type: Boolean, default: true },
    notifyViaEmail:    { type: Boolean, default: true },
    // ──────────────────────────────────────────────────────────────
    totalReviews:   { type: Number, default: 0 },
    reviews: [
      {
        userId:    { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        userName:  { type: String, required: true },
        rating:    { type: Number, required: true },
        comment:   { type: String },
        createdAt: { type: Date, default: Date.now }
      }
    ]
  },
  { timestamps: true }
);

export default mongoose.models.Restaurant || mongoose.model('Restaurant', RestaurantSchema);
