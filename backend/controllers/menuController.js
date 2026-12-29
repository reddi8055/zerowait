import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import {
  uploadManagedImage,
  replaceManagedAsset,
  deleteManagedImage,
  resolveCurrentAsset,
  ImageValidationError,
  StorageConfigError,
} from '../utils/imageStorage.js';
import {
  normalizeAvailabilitySchedule,
  validateAvailabilitySchedule,
  evaluateMenuItemAvailability,
} from '../utils/menuAvailability.js';
import {
  resolveItemPrepTimeMinutes,
  validatePrepTimeMinutes,
} from '../utils/scheduling.js';

const VALID_CATEGORIES = new Set(['starter', 'main', 'dessert', 'drink']);

function parseBool(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (lower === 'true' || lower === '1') return true;
    if (lower === 'false' || lower === '0') return false;
  }
  return Boolean(val);
}

function parseReferenceDate(rawBookingTime) {
  if (!rawBookingTime) return new Date();
  const d = new Date(rawBookingTime);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function extractSchedulePayload(data) {
  if (data.availabilitySchedule !== undefined) {
    return validateAvailabilitySchedule(data.availabilitySchedule);
  }
  if (
    data.scheduleEnabled !== undefined ||
    data.availableFrom !== undefined ||
    data.availableTo !== undefined
  ) {
    return validateAvailabilitySchedule({
      enabled: data.scheduleEnabled,
      startTime: data.availableFrom,
      endTime: data.availableTo,
    });
  }
  return null;
}

export function serializeMenuItem(doc, referenceTime = new Date()) {
  const obj = typeof doc?.toObject === 'function' ? doc.toObject() : { ...doc };
  const image = resolveCurrentAsset(obj.image, obj.imageUrl);
  const availabilitySchedule = normalizeAvailabilitySchedule(obj.availabilitySchedule);
  const resolvedPrepTime = resolveItemPrepTimeMinutes(obj);
  const withSchedule = {
    ...obj,
    prepTime: resolvedPrepTime,
    preparationTimeMinutes: resolvedPrepTime,
    description: obj.description || '',
    image,
    imageUrl: image.url,
    availabilitySchedule,
  };
  return {
    ...withSchedule,
    availabilityStatus: evaluateMenuItemAvailability(withSchedule, referenceTime),
  };
}

/**
 * Customer-facing public serializer: explicitly strips internal item preparation times
 * so customers never see restaurant item configuration before live order cooking starts.
 */
export function serializePublicMenuItem(doc, referenceTime = new Date()) {
  const sanitized = serializeMenuItem(doc, referenceTime);
  delete sanitized.prepTime;
  delete sanitized.preparationTimeMinutes;
  return sanitized;
}

export const getMenu = async (req, res) => {
  try {
    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }

    const rawItems = await MenuItem.find({ restaurantId: restaurant._id }).sort({ createdAt: -1 }).lean();
    res.json({ menuItems: rawItems.map(serializeMenuItem), restaurantName: restaurant.name });
  } catch (error) {
    console.error('Menu GET Error:', error);
    res.status(500).json({ error: 'Failed to fetch menu' });
  }
};

export const getPublicMenu = async (req, res) => {
  try {
    const { restaurantId } = req.params;
    if (!mongoose.isValidObjectId(restaurantId)) {
      return res.status(400).json({ error: 'Invalid restaurant ID.' });
    }

    const restaurantExists = await Restaurant.exists({ _id: restaurantId });
    if (!restaurantExists) {
      return res.status(404).json({ error: 'Restaurant not found.' });
    }

    const referenceTime = parseReferenceDate(req.query?.bookingTime);
    const rawItems = await MenuItem.find({ restaurantId })
      .select('-__v -prepTime -preparationTimeMinutes')
      .sort({ category: 1, createdAt: -1 })
      .lean();

    res.json(rawItems.map((m) => serializePublicMenuItem(m, referenceTime)));
  } catch (error) {
    console.error('Public Menu GET Error:', error);
    res.status(500).json({ error: 'Failed to fetch menu' });
  }
};

export const addMenuItem = async (req, res) => {
  let uploadedAsset = null;
  try {
    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const data = req.body || {};
    const name = typeof data.name === 'string' ? data.name.trim() : '';
    const category = typeof data.category === 'string' ? data.category.trim().toLowerCase() : '';
    const price = Number(data.price);
    if (!name || !VALID_CATEGORIES.has(category) || !Number.isFinite(price) || price < 0) {
      return res.status(400).json({ error: 'Valid name, category, and non-negative price are required.' });
    }

    const originalPrice =
      data.originalPrice !== undefined && data.originalPrice !== ''
        ? Number(data.originalPrice)
        : price;
    if (!Number.isFinite(originalPrice) || originalPrice < 0) {
      return res.status(400).json({ error: 'Original price must be a non-negative number.' });
    }

    const rawPrepInput = data.preparationTimeMinutes !== undefined ? data.preparationTimeMinutes : data.prepTime;
    const prepTime = validatePrepTimeMinutes(rawPrepInput, { required: true });
    const description = typeof data.description === 'string' ? data.description.trim().slice(0, 300) : '';
    let availabilitySchedule = { enabled: false, startTime: '', endTime: '' };
    const parsedSchedule = extractSchedulePayload(data);
    if (parsedSchedule) {
      availabilitySchedule = parsedSchedule;
    }

    let imageMeta = { url: '', publicId: '', provider: 'none' };
    if (req.file) {
      uploadedAsset = await uploadManagedImage(req.file, 'menu');
      imageMeta = {
        url: uploadedAsset.url,
        publicId: uploadedAsset.publicId,
        provider: uploadedAsset.provider,
      };
    } else if (typeof data.imageUrl === 'string' && data.imageUrl.trim()) {
      const candidate = data.imageUrl.trim();
      if (/^https?:\/\//i.test(candidate)) {
        imageMeta = { url: candidate, publicId: '', provider: 'external' };
      } else if (candidate.startsWith('/uploads/')) {
        imageMeta = { url: candidate, publicId: candidate.slice('/uploads/'.length), provider: 'local' };
      }
    }

    const newItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name,
      description,
      category,
      price,
      originalPrice,
      prepTime,
      preparationTimeMinutes: prepTime,
      imageUrl: imageMeta.url,
      image: imageMeta,
      isVegetarian: parseBool(data.isVegetarian, true),
      quantity: (typeof data.quantity === 'string' && data.quantity.trim()) || '1 Portion',
      isAvailable: parseBool(data.isAvailable, true),
      availabilitySchedule,
    });

    res.status(201).json(serializeMenuItem(newItem));
  } catch (error) {
    if (uploadedAsset) {
      await deleteManagedImage(uploadedAsset, { strict: false });
    }
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    if (error instanceof ImageValidationError || error instanceof StorageConfigError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Menu POST Error:', error);
    res.status(500).json({ error: 'Failed to add item' });
  }
};

export const updateMenuItem = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid menu item ID.' });
    }

    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const existing = await MenuItem.findById(id);
    if (!existing) return res.status(404).json({ error: 'Menu item not found.' });
    if (existing.restaurantId.toString() !== restaurant._id.toString()) {
      return res.status(403).json({ error: 'You are not authorized to edit another restaurant\'s menu item.' });
    }

    const data = req.body || {};
    const updates = {};

    if (data.name !== undefined) {
      const trimmed = String(data.name).trim();
      if (!trimmed) return res.status(400).json({ error: 'Item name cannot be empty.' });
      updates.name = trimmed;
    }

    if (data.description !== undefined) {
      updates.description = String(data.description).trim().slice(0, 300);
    }

    if (data.category !== undefined) {
      const cat = String(data.category).trim().toLowerCase();
      if (!VALID_CATEGORIES.has(cat)) return res.status(400).json({ error: 'Invalid menu category.' });
      updates.category = cat;
    }

    if (data.price !== undefined) {
      const price = Number(data.price);
      if (!Number.isFinite(price) || price < 0) {
        return res.status(400).json({ error: 'Price must be a non-negative number.' });
      }
      updates.price = price;
    }

    if (data.originalPrice !== undefined) {
      const orig = data.originalPrice === '' ? (updates.price ?? existing.price) : Number(data.originalPrice);
      if (!Number.isFinite(orig) || orig < 0) {
        return res.status(400).json({ error: 'Original price must be a non-negative number.' });
      }
      updates.originalPrice = orig;
    }

    if (data.preparationTimeMinutes !== undefined || data.prepTime !== undefined) {
      const rawPrep = data.preparationTimeMinutes !== undefined ? data.preparationTimeMinutes : data.prepTime;
      const prep = validatePrepTimeMinutes(rawPrep, { required: true });
      updates.prepTime = prep;
      updates.preparationTimeMinutes = prep;
    }

    if (data.isVegetarian !== undefined) updates.isVegetarian = parseBool(data.isVegetarian, existing.isVegetarian);
    if (data.isAvailable !== undefined) updates.isAvailable = parseBool(data.isAvailable, existing.isAvailable);
    if (data.quantity !== undefined && String(data.quantity).trim()) {
      updates.quantity = String(data.quantity).trim();
    }
    const parsedSchedule = extractSchedulePayload(data);
    if (parsedSchedule) {
      updates.availabilitySchedule = parsedSchedule;
    }

    let updated;
    if (req.file) {
      const oldAsset = resolveCurrentAsset(existing.image, existing.imageUrl);
      const { updatedRecord } = await replaceManagedAsset({
        file: req.file,
        kind: 'menu',
        oldAsset,
        persistFn: (newAsset) =>
          MenuItem.findByIdAndUpdate(
            existing._id,
            {
              $set: {
                ...updates,
                imageUrl: newAsset.url,
                image: { url: newAsset.url, publicId: newAsset.publicId, provider: newAsset.provider },
              },
            },
            { new: true }
          ),
      });
      updated = updatedRecord;
    } else {
      // Strictly preserve existing image when no replacement file is provided
      updated = await MenuItem.findByIdAndUpdate(
        existing._id,
        { $set: updates },
        { new: true }
      );
    }

    return res.json({
      message: 'Menu item updated successfully.',
      menuItem: serializeMenuItem(updated),
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    if (error instanceof ImageValidationError || error instanceof StorageConfigError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Menu PATCH Error:', error);
    return res.status(500).json({ error: 'Failed to update menu item.' });
  }
};

export const uploadMenuItemImage = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid menu item ID.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No image file provided.' });
    }

    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const existing = await MenuItem.findById(id);
    if (!existing) return res.status(404).json({ error: 'Menu item not found.' });
    if (existing.restaurantId.toString() !== restaurant._id.toString()) {
      return res.status(403).json({ error: 'You are not authorized to modify another restaurant\'s menu item photo.' });
    }

    const oldAsset = resolveCurrentAsset(existing.image, existing.imageUrl);
    const { updatedRecord } = await replaceManagedAsset({
      file: req.file,
      kind: 'menu',
      oldAsset,
      persistFn: (newAsset) =>
        MenuItem.findByIdAndUpdate(
          existing._id,
          {
            $set: {
              imageUrl: newAsset.url,
              image: { url: newAsset.url, publicId: newAsset.publicId, provider: newAsset.provider },
            },
          },
          { new: true }
        ),
    });

    return res.json({
      message: 'Food image updated successfully.',
      menuItem: serializeMenuItem(updatedRecord),
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    if (error instanceof ImageValidationError || error instanceof StorageConfigError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Menu Image PATCH Error:', error);
    return res.status(500).json({ error: 'Failed to update food image.' });
  }
};

export const deleteMenuItemImage = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid menu item ID.' });
    }

    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const existing = await MenuItem.findById(id);
    if (!existing) return res.status(404).json({ error: 'Menu item not found.' });
    if (existing.restaurantId.toString() !== restaurant._id.toString()) {
      return res.status(403).json({ error: 'You are not authorized to delete another restaurant\'s menu item photo.' });
    }

    const oldAsset = resolveCurrentAsset(existing.image, existing.imageUrl);
    try {
      await deleteManagedImage(oldAsset, { strict: true });
    } catch (storageErr) {
      console.error('[Menu] Storage deletion aborted image clear:', storageErr.message);
      return res.status(502).json({
        error: 'Could not delete the managed image from storage. Item photo reference preserved.',
      });
    }

    const updated = await MenuItem.findByIdAndUpdate(
      existing._id,
      {
        $set: {
          imageUrl: '',
          image: { url: '', publicId: '', provider: 'none' },
        },
      },
      { new: true }
    );

    return res.json({
      message: 'Food photo removed. Default placeholder image will be shown.',
      menuItem: serializeMenuItem(updated),
    });
  } catch (error) {
    console.error('Menu Image DELETE Error:', error);
    return res.status(500).json({ error: 'Failed to delete food photo.' });
  }
};

export const deleteMenuItem = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid menu item ID.' });
    }
    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const existing = await MenuItem.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Item not found' });
    if (existing.restaurantId.toString() !== restaurant._id.toString()) {
      return res.status(403).json({ error: 'You are not authorized to delete another restaurant\'s menu item.' });
    }

    const oldAsset = resolveCurrentAsset(existing.image, existing.imageUrl);
    await MenuItem.findByIdAndDelete(existing._id);
    await deleteManagedImage(oldAsset, { strict: false });

    res.json({ message: 'Item deleted' });
  } catch (error) {
    console.error('Menu DELETE Error:', error);
    res.status(500).json({ error: 'Failed to delete item' });
  }
};
