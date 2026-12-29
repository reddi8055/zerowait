import mongoose from 'mongoose';

const ManagedImageSchema = new mongoose.Schema(
  {
    url: { type: String, default: '' },
    publicId: { type: String, default: '' },
    provider: { type: String, enum: ['none', 'cloudinary', 'local', 'external'], default: 'none' },
  },
  { _id: false }
);

const AvailabilityScheduleSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: false },
    startTime: { type: String, default: '' },
    endTime: { type: String, default: '' },
  },
  { _id: false }
);

const MenuItemSchema = new mongoose.Schema(
  {
    restaurantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true },
    description: { type: String, default: '', trim: true, maxlength: 300 },
    category: { type: String, enum: ['starter', 'main', 'dessert', 'drink'], required: true },
    price: { type: Number, required: true },
    originalPrice: { type: Number },
    prepTime: { type: Number, required: true, default: 15, min: 1, max: 180 }, // Legacy default 15 mins (in minutes)
    preparationTimeMinutes: { type: Number, default: 15, min: 1, max: 180 }, // Canonical restaurant prep duration (synced with prepTime)
    imageUrl: { type: String, default: '' },
    image: { type: ManagedImageSchema, default: () => ({}) },
    isVegetarian: { type: Boolean, default: true },
    quantity: { type: String, default: '1 Portion' },
    isAvailable: { type: Boolean, default: true },
    availabilitySchedule: { type: AvailabilityScheduleSchema, default: () => ({}) },
  },
  { timestamps: true }
);

export default mongoose.models.MenuItem || mongoose.model('MenuItem', MenuItemSchema);
