import mongoose from 'mongoose';

const ManagedImageSchema = new mongoose.Schema(
  {
    url: { type: String, default: '' },
    publicId: { type: String, default: '' },
    provider: { type: String, enum: ['none', 'cloudinary', 'local', 'external'], default: 'none' },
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
    prepTime: { type: Number, required: true, default: 20, min: 1 }, // in minutes
    preparationTimeMinutes: { type: Number, min: 1 }, // optional alias kept synced with prepTime
    imageUrl: { type: String, default: '' },
    image: { type: ManagedImageSchema, default: () => ({}) },
    isVegetarian: { type: Boolean, default: true },
    quantity: { type: String, default: '1 Portion' },
    isAvailable: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export default mongoose.models.MenuItem || mongoose.model('MenuItem', MenuItemSchema);
