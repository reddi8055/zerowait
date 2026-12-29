import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import User from '../models/User.js';
import MenuItem from '../models/MenuItem.js';
import Booking from '../models/Booking.js';
import { hashPassword, verifyPassword } from '../utils/auth.js';
import { computeLivePreparationView } from '../utils/scheduling.js';
import {
  uploadManagedImage,
  replaceManagedAsset,
  deleteManagedImage,
  resolveCurrentAsset,
  ImageValidationError,
  StorageConfigError,
} from '../utils/imageStorage.js';
import { serializePublicMenuItem } from './menuController.js';
import {
  createTableCheckInToken,
  generateBookingQRCode,
} from '../utils/qr.js';

import {
  getDefaultBillingSettings,
  normalizeBillingSettings,
  validateBillingSettingsInput,
} from '../utils/pricing.js';

export function serializeRestaurant(doc) {
  if (!doc) return doc;
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const coverImage = resolveCurrentAsset(obj.coverImage, obj.imageUrl);
  const logo = resolveCurrentAsset(obj.logo, '');
  return {
    ...obj,
    coverImage,
    logo,
    imageUrl: coverImage.url,
    billingSettings: obj.billingSettings
      ? normalizeBillingSettings(obj.billingSettings)
      : getDefaultBillingSettings(),
  };
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeRegex(value = '') {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function doesIntervalOverlap(aStartMs, aEndMs, bStartMs, bEndMs) {
  return aStartMs < bEndMs && aEndMs > bStartMs;
}

function parseStrictPositiveInt(raw) {
  if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean') return null;
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1) return null;
  return num;
}

async function findTableNameConflict(restaurantId, tableName, excludeTableId = null) {
  const query = {
    restaurantId,
    tableName: { $regex: new RegExp(`^${escapeRegex(tableName)}$`, 'i') },
  };
  if (excludeTableId) query._id = { $ne: excludeTableId };
  return Table.findOne(query).lean();
}

async function findSeatReductionConflict(restaurantId, tableId, proposedSeats) {
  const activeBookings = await Booking.find({
    restaurantId,
    $or: [{ tableIds: tableId }, { tableId }],
    status: { $in: ['confirmed', 'preparing', 'ready', 'served'] },
  })
    .populate('tableIds', 'tableName seats')
    .lean();

  for (const bk of activeBookings) {
    const requiredGuests = Number(bk.numberOfPeople || 1);
    const assigned = Array.isArray(bk.tableIds) && bk.tableIds.length > 0
      ? bk.tableIds
      : (bk.tableId ? [{ _id: bk.tableId, seats: proposedSeats }] : []);
    const totalSeatsAfterChange = assigned.reduce((sum, tbl) => {
      const tid = tbl?._id ? tbl._id.toString() : String(tbl);
      if (tid === tableId.toString()) return sum + proposedSeats;
      return sum + Number(tbl?.seats || 0);
    }, 0);

    if (totalSeatsAfterChange < requiredGuests) {
      return { booking: bk, totalSeatsAfterChange, requiredGuests };
    }
  }
  return null;
}

async function tableHasActiveReservation(restaurantId, table) {
  if (table.operationalStatus === 'occupied') return true;
  const active = await Booking.exists({
    restaurantId,
    $or: [{ tableIds: table._id }, { tableId: table._id }],
    status: { $in: ['confirmed', 'preparing', 'ready', 'served'] },
  });
  return Boolean(active);
}

async function syncRestaurantTables(restaurantId, targetCapacity, seatsPerTable = 4) {
  const newCapacity = Math.max(0, parseInt(targetCapacity, 10) || 0);
  const currentTables = await Table.find({ restaurantId }).sort({ createdAt: 1 });
  const currentCount = currentTables.length;

  if (newCapacity > currentCount) {
    const existingNames = new Set(currentTables.map((t) => String(t.tableName || '').trim().toLowerCase()));
    const tablesToInsert = [];
    const seatsCount = Math.max(1, parseInt(seatsPerTable, 10) || 4);
    let candidateNum = 1;
    while (tablesToInsert.length < newCapacity - currentCount) {
      const candidateName = `Table ${candidateNum}`;
      candidateNum += 1;
      if (existingNames.has(candidateName.toLowerCase())) continue;
      existingNames.add(candidateName.toLowerCase());
      tablesToInsert.push({
        restaurantId,
        tableName: candidateName,
        seats: seatsCount,
        isAvailable: true,
        operationalStatus: 'available',
      });
    }
    if (tablesToInsert.length > 0) {
      await Table.insertMany(tablesToInsert);
    }
  } else if (newCapacity < currentCount) {
    const tablesToCheck = currentTables.slice(newCapacity);
    for (const tbl of tablesToCheck) {
      const inUse = await tableHasActiveReservation(restaurantId, tbl);
      if (inUse) {
        const err = new Error(
          `Cannot remove ${tbl.tableName} while it is occupied or has active/upcoming reservations.`
        );
        err.statusCode = 409;
        throw err;
      }
    }
    const tablesToRemove = tablesToCheck.map((t) => t._id);
    if (tablesToRemove.length > 0) {
      await Table.deleteMany({ _id: { $in: tablesToRemove } });
    }
  }
}

export const createRestaurant = async (req, res) => {
  let createdOwner = null;
  let createdRestaurant = null;
  let uploadedCover = null;
  let uploadedLogo = null;

  try {
    const data = req.body || {};
    const name = typeof data.name === 'string' ? data.name.trim() : '';
    const ownerName = typeof data.ownerName === 'string' ? data.ownerName.trim() : '';
    const cuisineType = typeof data.cuisineType === 'string' ? data.cuisineType.trim() : '';
    const ownerEmail = typeof data.ownerEmail === 'string' ? data.ownerEmail.trim().toLowerCase() : '';
    const ownerPassword = typeof data.ownerPassword === 'string' ? data.ownerPassword : '';
    const address = typeof data.address === 'string' ? data.address.trim() : '';
    const city = typeof data.city === 'string' ? data.city.trim() : '';
    const description = typeof data.description === 'string' ? data.description.trim() : '';
    const mapX = data.mapX !== undefined && data.mapX !== '' ? Number(data.mapX) : 500;
    const mapY = data.mapY !== undefined && data.mapY !== '' ? Number(data.mapY) : 500;

    if (!name || !ownerName || !cuisineType || !ownerEmail || !ownerPassword) {
      return res.status(400).json({
        error: 'Restaurant name, owner name, cuisine type, owner email, and initial password are required.',
      });
    }

    if (!EMAIL_REGEX.test(ownerEmail)) {
      return res.status(400).json({ error: 'Please enter a valid owner email address.' });
    }

    if (ownerPassword.length < 6) {
      return res.status(400).json({ error: 'Initial password must be at least 6 characters.' });
    }

    if (!Number.isFinite(mapX) || !Number.isFinite(mapY)) {
      return res.status(400).json({ error: 'Map X and Y coordinates must be valid numbers.' });
    }

    const rawTables = data.numTables !== undefined ? data.numTables : data.capacity;
    const numTables = rawTables !== undefined && rawTables !== '' ? parseInt(rawTables, 10) : 5;
    if (isNaN(numTables) || numTables < 1) {
      return res.status(400).json({ error: 'Number of tables must be at least 1.' });
    }

    const seatsPerTable = data.seatsPerTable !== undefined && data.seatsPerTable !== ''
      ? Math.max(1, parseInt(data.seatsPerTable, 10) || 4)
      : 4;

    const existingUser = await User.findOne({
      email: { $regex: new RegExp(`^${escapeRegex(ownerEmail)}$`, 'i') },
    });
    if (existingUser) {
      return res.status(409).json({ error: 'An account with this owner email already exists.' });
    }

    const existingRestaurant = await Restaurant.findOne({
      name: { $regex: new RegExp(`^${escapeRegex(name)}$`, 'i') },
    });
    if (existingRestaurant) {
      return res.status(409).json({ error: 'A restaurant with this name already exists.' });
    }

    const coverFile = req.files?.coverImage?.[0];
    const logoFile = req.files?.logo?.[0];
    if (coverFile) {
      uploadedCover = await uploadManagedImage(coverFile, 'cover');
    }
    if (logoFile) {
      uploadedLogo = await uploadManagedImage(logoFile, 'logo');
    }

    const hashedPassword = await hashPassword(ownerPassword);
    createdOwner = await User.create({
      name: ownerName,
      email: ownerEmail,
      password: hashedPassword,
      phone: typeof data.ownerPhone === 'string' ? data.ownerPhone.trim() : '',
      role: 'restaurant',
    });

    createdRestaurant = await Restaurant.create({
      ownerId: createdOwner._id,
      name,
      cuisineType,
      mapX,
      mapY,
      address,
      city,
      description,
      capacity: numTables,
      seatsPerTable,
      ownerEmail,
      ownerPhone: typeof data.ownerPhone === 'string' ? data.ownerPhone.trim() : '',
      imageUrl: uploadedCover ? uploadedCover.url : '',
      coverImage: uploadedCover
        ? { url: uploadedCover.url, publicId: uploadedCover.publicId, provider: uploadedCover.provider }
        : { url: '', publicId: '', provider: 'none' },
      logo: uploadedLogo
        ? { url: uploadedLogo.url, publicId: uploadedLogo.publicId, provider: uploadedLogo.provider }
        : { url: '', publicId: '', provider: 'none' },
      isOpen: true,
      currentWaitTime: 0,
      rating: 5.0,
    });

    const tablesToInsert = [];
    for (let i = 1; i <= numTables; i++) {
      tablesToInsert.push({
        restaurantId: createdRestaurant._id,
        tableName: `Table ${i}`,
        seats: seatsPerTable,
        isAvailable: true,
        operationalStatus: 'available',
      });
    }
    if (tablesToInsert.length > 0) {
      await Table.insertMany(tablesToInsert);
    }

    const populated = await Restaurant.findById(createdRestaurant._id)
      .populate('ownerId', 'name email role')
      .lean();

    res.status(201).json({
      message: 'Restaurant and owner account created successfully',
      restaurant: {
        ...serializeRestaurant(populated),
        tableCount: tablesToInsert.length,
        activeBookingsCount: 0,
        totalBookingsCount: 0,
      },
    });
  } catch (error) {
    // Roll back partially created records and uploaded media if creation failed mid-step
    if (uploadedCover) await deleteManagedImage(uploadedCover, { strict: false });
    if (uploadedLogo) await deleteManagedImage(uploadedLogo, { strict: false });
    if (createdRestaurant?._id) {
      await Table.deleteMany({ restaurantId: createdRestaurant._id }).catch(() => {});
      await Restaurant.findByIdAndDelete(createdRestaurant._id).catch(() => {});
    }
    if (createdOwner?._id) {
      await User.findByIdAndDelete(createdOwner._id).catch(() => {});
    }
    if (error instanceof ImageValidationError || error instanceof StorageConfigError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Error creating restaurant:', error);
    res.status(500).json({ error: 'Failed to create restaurant' });
  }
};

export const getRestaurants = async (req, res) => {
  try {
    const restaurants = await Restaurant.find({}).sort({ createdAt: -1 }).lean();
    res.json(restaurants.map(serializeRestaurant));
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch restaurants' });
  }
};

export const getRestaurantDetails = async (req, res) => {
  try {
    const restaurantId = req.params.id;
    if (!mongoose.isValidObjectId(restaurantId)) {
      return res.status(400).json({ error: 'Invalid restaurant ID' });
    }
    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const requestedMs = req.query?.bookingTime
      ? new Date(req.query.bookingTime).getTime()
      : Date.now();
    const slotStartMs = Number.isFinite(requestedMs) ? requestedMs : Date.now();
    const slotEndMs = slotStartMs + 90 * 60 * 1000;
    const isNearTermRequest = slotStartMs <= Date.now() + 45 * 60 * 1000;

    const [rawTables, rawMenuItems, activeBookings] = await Promise.all([
      Table.find({ restaurantId }).sort({ createdAt: 1 }).lean(),
      MenuItem.find({ restaurantId }).lean(),
      Booking.find({
        restaurantId,
        status: { $in: ['confirmed', 'preparing', 'ready'] },
      })
        .select('tableIds tableId reservationStart reservationEnd bookingTime createdAt')
        .lean(),
    ]);

    const tables = rawTables.map((table) => {
      const opStatus = table.operationalStatus || (table.isAvailable === false ? 'reserved' : 'available');
      const blockedByOp =
        opStatus === 'unavailable' ||
        (isNearTermRequest && (opStatus === 'occupied' || opStatus === 'cleaning'));

      const hasOverlap = activeBookings.some((bk) => {
        const matchesList = Array.isArray(bk.tableIds)
          && bk.tableIds.some((tid) => tid.toString() === table._id.toString());
        const matchesLegacy = bk.tableId && bk.tableId.toString() === table._id.toString();
        if (!matchesList && !matchesLegacy) {
          return false;
        }
        const bkStart = bk.reservationStart
          ? new Date(bk.reservationStart).getTime()
          : new Date(bk.bookingTime || bk.createdAt).getTime();
        const bkEnd = bk.reservationEnd
          ? new Date(bk.reservationEnd).getTime()
          : bkStart + 90 * 60 * 1000;
        return doesIntervalOverlap(slotStartMs, slotEndMs, bkStart, bkEnd);
      });

      return {
        ...table,
        operationalStatus: opStatus,
        isAvailable: !blockedByOp && !hasOverlap,
      };
    });

    const refDate = new Date(slotStartMs);
    const menuItems = rawMenuItems.map((m) => serializePublicMenuItem(m, refDate));

    res.json({ restaurant: serializeRestaurant(restaurant), tables, menuItems });
  } catch (error) {
    console.error('Error fetching restaurant details:', error);
    res.status(500).json({ error: 'Failed to fetch details' });
  }
};

export const updateRestaurantByAdmin = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid restaurant ID' });
    }

    const existing = await Restaurant.findById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }

    const data = req.body || {};
    const updates = {};

    if (data.name !== undefined) {
      const trimmedName = String(data.name).trim();
      if (!trimmedName) {
        return res.status(400).json({ error: 'Restaurant name cannot be empty.' });
      }
      const duplicate = await Restaurant.findOne({
        _id: { $ne: id },
        name: { $regex: new RegExp(`^${escapeRegex(trimmedName)}$`, 'i') },
      });
      if (duplicate) {
        return res.status(409).json({ error: 'Another restaurant with this name already exists.' });
      }
      updates.name = trimmedName;
    }

    if (data.cuisineType !== undefined) {
      const trimmedCuisine = String(data.cuisineType).trim();
      if (!trimmedCuisine) {
        return res.status(400).json({ error: 'Cuisine type cannot be empty.' });
      }
      updates.cuisineType = trimmedCuisine;
    }

    if (data.address !== undefined) updates.address = String(data.address).trim();
    if (data.city !== undefined) updates.city = String(data.city).trim();
    if (data.description !== undefined) updates.description = String(data.description).trim();
    if (data.isOpen !== undefined) updates.isOpen = data.isOpen === 'true' || data.isOpen === true;

    if (data.mapX !== undefined) {
      const mapX = Number(data.mapX);
      if (!Number.isFinite(mapX)) return res.status(400).json({ error: 'Map X must be a valid number.' });
      updates.mapX = mapX;
    }
    if (data.mapY !== undefined) {
      const mapY = Number(data.mapY);
      if (!Number.isFinite(mapY)) return res.status(400).json({ error: 'Map Y must be a valid number.' });
      updates.mapY = mapY;
    }

    const rawCapacity = data.numTables !== undefined ? data.numTables : data.capacity;
    if (rawCapacity !== undefined) {
      const parsedCap = parseInt(rawCapacity, 10);
      if (isNaN(parsedCap) || parsedCap < 1) {
        return res.status(400).json({ error: 'Number of tables must be at least 1.' });
      }
      updates.capacity = parsedCap;
    }

    const coverFile = req.files?.coverImage?.[0];
    const logoFile = req.files?.logo?.[0];
    let oldCoverToDelete = null;
    let oldLogoToDelete = null;
    let uploadedCover = null;
    let uploadedLogo = null;

    if (coverFile) {
      oldCoverToDelete = resolveCurrentAsset(existing.coverImage, existing.imageUrl);
      uploadedCover = await uploadManagedImage(coverFile, 'cover');
      updates.coverImage = {
        url: uploadedCover.url,
        publicId: uploadedCover.publicId,
        provider: uploadedCover.provider,
      };
      updates.imageUrl = uploadedCover.url;
    }
    if (logoFile) {
      oldLogoToDelete = resolveCurrentAsset(existing.logo, '');
      uploadedLogo = await uploadManagedImage(logoFile, 'logo');
      updates.logo = {
        url: uploadedLogo.url,
        publicId: uploadedLogo.publicId,
        provider: uploadedLogo.provider,
      };
    }

    if (data.ownerName !== undefined) {
      const trimmedOwnerName = String(data.ownerName).trim();
      if (!trimmedOwnerName) {
        if (uploadedCover) await deleteManagedImage(uploadedCover, { strict: false });
        if (uploadedLogo) await deleteManagedImage(uploadedLogo, { strict: false });
        return res.status(400).json({ error: 'Owner name cannot be empty.' });
      }
      await User.findByIdAndUpdate(existing.ownerId, { name: trimmedOwnerName });
    }

    let updated;
    try {
      updated = await Restaurant.findByIdAndUpdate(
        id,
        { $set: updates },
        { new: true }
      ).populate('ownerId', 'name email role');
    } catch (dbErr) {
      if (uploadedCover) await deleteManagedImage(uploadedCover, { strict: false });
      if (uploadedLogo) await deleteManagedImage(uploadedLogo, { strict: false });
      throw dbErr;
    }

    if (oldCoverToDelete && uploadedCover && oldCoverToDelete.publicId !== uploadedCover.publicId) {
      await deleteManagedImage(oldCoverToDelete, { strict: false });
    }
    if (oldLogoToDelete && uploadedLogo && oldLogoToDelete.publicId !== uploadedLogo.publicId) {
      await deleteManagedImage(oldLogoToDelete, { strict: false });
    }

    if (updates.capacity !== undefined) {
      await syncRestaurantTables(existing._id, updates.capacity, updated.seatsPerTable || 4);
    }

    const [tableCount, activeBookingsCount, totalBookingsCount] = await Promise.all([
      Table.countDocuments({ restaurantId: existing._id }),
      Booking.countDocuments({ restaurantId: existing._id, status: { $in: ['confirmed', 'preparing', 'ready'] } }),
      Booking.countDocuments({ restaurantId: existing._id }),
    ]);

    res.json({
      message: 'Restaurant updated successfully',
      restaurant: {
        ...serializeRestaurant(updated),
        tableCount,
        activeBookingsCount,
        totalBookingsCount,
      },
    });
  } catch (error) {
    if (error instanceof ImageValidationError || error instanceof StorageConfigError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Error updating restaurant by admin:', error);
    res.status(500).json({ error: 'Failed to update restaurant' });
  }
};

export const deleteRestaurant = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid restaurant ID' });
    }

    const restaurant = await Restaurant.findById(id);
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }

    // Check active bookings before removing restaurant to protect live customer orders
    const activeBookingsCount = await Booking.countDocuments({
      restaurantId: id,
      status: { $in: ['confirmed', 'preparing', 'ready'] },
    });

    if (activeBookingsCount > 0) {
      return res.status(409).json({
        error: `Cannot delete "${restaurant.name}" while it has ${activeBookingsCount} active booking(s). Please serve or cancel active orders first.`,
      });
    }

    const [historicalBookingsCount, menuAssets] = await Promise.all([
      Booking.countDocuments({ restaurantId: id }),
      MenuItem.find({ restaurantId: id }).select('image imageUrl').lean(),
    ]);

    const coverAsset = resolveCurrentAsset(restaurant.coverImage, restaurant.imageUrl);
    const logoAsset = resolveCurrentAsset(restaurant.logo, '');

    const [tableDeleteResult, menuDeleteResult] = await Promise.all([
      Table.deleteMany({ restaurantId: id }),
      MenuItem.deleteMany({ restaurantId: id }),
    ]);

    await Restaurant.findByIdAndDelete(id);

    // Best-effort cleanup of managed cover, logo, and dish assets
    await Promise.all([
      deleteManagedImage(coverAsset, { strict: false }),
      deleteManagedImage(logoAsset, { strict: false }),
      ...menuAssets.map((item) => deleteManagedImage(resolveCurrentAsset(item.image, item.imageUrl), { strict: false })),
    ]);

    // Clean up the linked owner account only if it is a restaurant-role user owning no other restaurants
    let deletedOwnerAccount = false;
    if (restaurant.ownerId) {
      const [otherOwnedCount, ownerUser] = await Promise.all([
        Restaurant.countDocuments({ ownerId: restaurant.ownerId }),
        User.findById(restaurant.ownerId),
      ]);
      if (ownerUser && ownerUser.role === 'restaurant' && otherOwnedCount === 0) {
        await User.findByIdAndDelete(ownerUser._id);
        deletedOwnerAccount = true;
      }
    }

    res.json({
      message: `Restaurant "${restaurant.name}" deleted successfully`,
      relatedData: {
        deletedTables: tableDeleteResult.deletedCount || 0,
        deletedMenuItems: menuDeleteResult.deletedCount || 0,
        deletedOwnerAccount,
        preservedHistoricalBookings: historicalBookingsCount,
      },
    });
  } catch (error) {
    console.error('Error deleting restaurant:', error);
    res.status(500).json({ error: 'Failed to delete restaurant' });
  }
};

export const getMyRestaurant = async (req, res) => {
  try {
    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'No restaurant found for this account' });
    res.json(serializeRestaurant(restaurant));
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch restaurant' });
  }
};

export const updateMyRestaurant = async (req, res) => {
  try {
    const allowed = [
      'name', 'cuisineType', 'address', 'phone', 'openingHours',
      'description', 'isOpen', 'currentWaitTime', 'capacity',
      'ownerEmail', 'ownerPhone', 'seatsPerTable',   // ← B2B notification channels
      'notifyViaWhatsApp', 'notifyViaEmail'           // ← Channel preferences
    ];
    const updates = {};
    allowed.forEach(key => { if (req.body[key] !== undefined) updates[key] = req.body[key]; });

    const existing = await Restaurant.findOne({ ownerId: req.user.id });
    if (!existing) return res.status(404).json({ error: 'Restaurant not found' });

    if (req.body.billingSettings !== undefined) {
      updates.billingSettings = validateBillingSettingsInput(req.body.billingSettings);
    }

    if (req.body.capacity !== undefined) {
      const parsedCap = parseInt(req.body.capacity, 10);
      if (!Number.isInteger(parsedCap) || parsedCap < 0) {
        return res.status(400).json({ error: 'Capacity must be zero or a positive whole number.' });
      }
      const seatsCount = req.body.seatsPerTable !== undefined
        ? (parseStrictPositiveInt(req.body.seatsPerTable) || existing.seatsPerTable || 4)
        : (existing.seatsPerTable || 4);
      await syncRestaurantTables(existing._id, parsedCap, seatsCount);
      updates.capacity = await Table.countDocuments({ restaurantId: existing._id });
    }

    if (req.body.seatsPerTable !== undefined) {
      const newSeats = parseStrictPositiveInt(req.body.seatsPerTable);
      if (!newSeats) {
        return res.status(400).json({ error: 'Seats per table must be a positive whole number (at least 1).' });
      }
      const allTables = await Table.find({ restaurantId: existing._id }).lean();
      for (const tbl of allTables) {
        if (newSeats < Number(tbl.seats || 0)) {
          const conflict = await findSeatReductionConflict(existing._id, tbl._id, newSeats);
          if (conflict) {
            return res.status(409).json({
              error: `Cannot reduce ${tbl.tableName} to ${newSeats} seat(s): an active reservation for ${conflict.requiredGuests} guest(s) needs at least ${conflict.requiredGuests} seats.`,
            });
          }
        }
      }
      await Table.updateMany({ restaurantId: existing._id }, { $set: { seats: newSeats } });
    }

    const restaurant = await Restaurant.findOneAndUpdate(
      { _id: existing._id },
      { $set: updates },
      { new: true }
    );

    res.json(serializeRestaurant(restaurant));
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Error updating restaurant:', error);
    res.status(500).json({ error: 'Failed to update restaurant' });
  }
};

async function findAuthorizedRestaurant(req, res) {
  if (req.params.id) {
    if (!mongoose.isValidObjectId(req.params.id)) {
      res.status(400).json({ error: 'Invalid restaurant ID.' });
      return null;
    }
    const restaurant = await Restaurant.findById(req.params.id);
    if (!restaurant) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return null;
    }
    if (req.user.role === 'restaurant' && restaurant.ownerId.toString() !== req.user.id) {
      res.status(403).json({ error: 'You are not authorized to manage images for another restaurant.' });
      return null;
    }
    return restaurant;
  }

  const own = await Restaurant.findOne({ ownerId: req.user.id });
  if (!own) {
    res.status(404).json({ error: 'Restaurant not found for your account.' });
    return null;
  }
  return own;
}

export const uploadRestaurantCover = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No cover image file provided.' });
    }
    const restaurant = await findAuthorizedRestaurant(req, res);
    if (!restaurant) return;

    const oldCover = resolveCurrentAsset(restaurant.coverImage, restaurant.imageUrl);
    const { newAsset, updatedRecord } = await replaceManagedAsset({
      file: req.file,
      kind: 'cover',
      oldAsset: oldCover,
      persistFn: (asset) =>
        Restaurant.findByIdAndUpdate(
          restaurant._id,
          {
            $set: {
              imageUrl: asset.url,
              coverImage: { url: asset.url, publicId: asset.publicId, provider: asset.provider },
            },
          },
          { new: true }
        ),
    });

    return res.json({
      message: 'Cover image uploaded successfully.',
      coverImage: newAsset,
      restaurant: serializeRestaurant(updatedRecord),
    });
  } catch (error) {
    if (error instanceof ImageValidationError || error instanceof StorageConfigError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('[Restaurant] Cover upload error:', error);
    return res.status(500).json({ error: 'Failed to upload restaurant cover image.' });
  }
};

export const deleteRestaurantCover = async (req, res) => {
  try {
    const restaurant = await findAuthorizedRestaurant(req, res);
    if (!restaurant) return;

    const oldCover = resolveCurrentAsset(restaurant.coverImage, restaurant.imageUrl);
    try {
      await deleteManagedImage(oldCover, { strict: true });
    } catch (storageErr) {
      console.error('[Restaurant] Cover deletion aborted:', storageErr.message);
      return res.status(502).json({
        error: 'Could not delete the managed cover image from storage. Cover reference preserved.',
      });
    }

    const updated = await Restaurant.findByIdAndUpdate(
      restaurant._id,
      {
        $set: {
          imageUrl: '',
          coverImage: { url: '', publicId: '', provider: 'none' },
        },
      },
      { new: true }
    );

    return res.json({
      message: 'Cover image removed. Default cover will be displayed.',
      restaurant: serializeRestaurant(updated),
    });
  } catch (error) {
    console.error('[Restaurant] Cover delete error:', error);
    return res.status(500).json({ error: 'Failed to delete restaurant cover image.' });
  }
};

export const uploadRestaurantLogo = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No logo image file provided.' });
    }
    const restaurant = await findAuthorizedRestaurant(req, res);
    if (!restaurant) return;

    const oldLogo = resolveCurrentAsset(restaurant.logo, '');
    const { newAsset, updatedRecord } = await replaceManagedAsset({
      file: req.file,
      kind: 'logo',
      oldAsset: oldLogo,
      persistFn: (asset) =>
        Restaurant.findByIdAndUpdate(
          restaurant._id,
          {
            $set: {
              logo: { url: asset.url, publicId: asset.publicId, provider: asset.provider },
            },
          },
          { new: true }
        ),
    });

    return res.json({
      message: 'Restaurant logo updated successfully.',
      logo: newAsset,
      restaurant: serializeRestaurant(updatedRecord),
    });
  } catch (error) {
    if (error instanceof ImageValidationError || error instanceof StorageConfigError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('[Restaurant] Logo upload error:', error);
    return res.status(500).json({ error: 'Failed to upload restaurant logo.' });
  }
};

export const deleteRestaurantLogo = async (req, res) => {
  try {
    const restaurant = await findAuthorizedRestaurant(req, res);
    if (!restaurant) return;

    const oldLogo = resolveCurrentAsset(restaurant.logo, '');
    try {
      await deleteManagedImage(oldLogo, { strict: true });
    } catch (storageErr) {
      console.error('[Restaurant] Logo deletion aborted:', storageErr.message);
      return res.status(502).json({
        error: 'Could not delete the managed logo from storage. Logo reference preserved.',
      });
    }

    const updated = await Restaurant.findByIdAndUpdate(
      restaurant._id,
      {
        $set: {
          logo: { url: '', publicId: '', provider: 'none' },
        },
      },
      { new: true }
    );

    return res.json({
      message: 'Restaurant logo removed.',
      restaurant: serializeRestaurant(updated),
    });
  } catch (error) {
    console.error('[Restaurant] Logo delete error:', error);
    return res.status(500).json({ error: 'Failed to delete restaurant logo.' });
  }
};

export const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Both passwords are required' });
    if (newPassword.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters' });
    const user = await User.findById(req.user.id);
    const valid = await verifyPassword(currentPassword, user.password);
    if (!valid) return res.status(401).json({ error: 'Current password is incorrect' });
    user.password = await hashPassword(newPassword);
    await user.save();
    res.json({ message: 'Password changed successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to change password' });
  }
};

export const addReview = async (req, res) => {
  try {
    const { rating, comment, bookingId } = req.body;
    const restaurantId = req.params.id;

    if (!rating || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Please provide a valid rating between 1 and 5' });
    }

    // Verify the user has a served/completed booking that hasn't been reviewed yet
    const BookingModel = (await import('../models/Booking.js')).default;
    const booking = await BookingModel.findOne({
      _id: bookingId,
      userId: req.user.id,
      restaurantId,
      status: { $in: ['served', 'completed'] },
    });

    if (!booking) {
      return res.status(400).json({ error: 'You can only review after your meal has been served.' });
    }
    if (booking.isReviewed) {
      return res.status(400).json({ error: 'You have already reviewed this booking.' });
    }

    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    // Add review
    const user = await (await import('../models/User.js')).default.findById(req.user.id);
    const review = {
      userId: req.user.id,
      userName: user ? user.name : 'Customer',
      rating: Number(rating),
      comment
    };

    restaurant.reviews.push(review);
    restaurant.totalReviews = restaurant.reviews.length;
    
    // Calculate new average
    const sum = restaurant.reviews.reduce((acc, rev) => acc + rev.rating, 0);
    restaurant.rating = (sum / restaurant.reviews.length).toFixed(1);

    await restaurant.save();

    // Mark booking as reviewed
    booking.isReviewed = true;
    await booking.save();

    res.status(201).json({ message: 'Review added successfully', restaurant });
  } catch (error) {
    console.error('Error adding review:', error);
    res.status(500).json({ error: 'Failed to add review' });
  }
};

export const getMyTableQR = async (req, res) => {
  try {
    const { tableId } = req.params;
    if (!mongoose.isValidObjectId(tableId)) {
      return res.status(400).json({ error: 'Invalid table ID.' });
    }

    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const table = await Table.findOne({
      _id: tableId,
      restaurantId: restaurant._id,
    }).select('+checkInNonce +checkInTokenHash');
    if (!table) return res.status(404).json({ error: 'Table not found for your restaurant.' });

    const { nonce, tokenHash, payload } = createTableCheckInToken(
      restaurant._id.toString(),
      table._id.toString(),
      table.checkInNonce || null
    );
    if (!table.checkInNonce || table.checkInTokenHash !== tokenHash) {
      table.checkInNonce = nonce;
      table.checkInTokenHash = tokenHash;
      await table.save();
    }

    const { qrDataUrl } = await generateBookingQRCode(payload);
    return res.json({
      tableId: table._id.toString(),
      tableName: table.tableName,
      restaurantId: restaurant._id.toString(),
      qrDataUrl,
      qrPayload: payload,
      limitation:
        'A QR alone proves that both valid codes were presented, but cannot independently prove a person is physically at the table if the codes are copied.',
    });
  } catch (error) {
    console.error('[Table] getMyTableQR error:', error);
    return res.status(500).json({ error: 'Failed to generate table check-in QR.' });
  }
};

export const getMyTables = async (req, res) => {
  try {
    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const [tables, activeBookings] = await Promise.all([
      Table.find({ restaurantId: restaurant._id }).sort({ createdAt: 1 }).lean(),
      Booking.find({
        restaurantId: restaurant._id,
        status: { $in: ['confirmed', 'preparing', 'ready', 'served'] },
      })
        .select('tableIds customerName bookingFor recipient bookingTime reservationStart reservationEnd numberOfPeople status kitchenStatus totalAmount advanceAmount remainingAmount paymentStatus items')
        .sort({ reservationStart: 1, createdAt: 1 })
        .lean(),
    ]);

    const now = new Date();
    const enrichedTables = tables.map((tbl) => {
      const tblIdStr = tbl._id.toString();
      const matchingBookings = activeBookings.filter(
        (b) => Array.isArray(b.tableIds) && b.tableIds.some((tid) => tid.toString() === tblIdStr)
      );

      // Find seated booking first if marked occupied, otherwise nearest relevant upcoming active booking
      let activeBooking = null;
      if (tbl.currentBookingId) {
        activeBooking = matchingBookings.find((b) => b._id.toString() === tbl.currentBookingId.toString()) || null;
      }
      if (!activeBooking) {
        activeBooking =
          matchingBookings.find((b) => ['confirmed', 'preparing', 'ready'].includes(b.status)) ||
          null;
      }

      let operationalStatus = tbl.operationalStatus || (tbl.isAvailable === false ? 'reserved' : 'available');
      if (operationalStatus === 'available' && activeBooking) {
        const view = computeLivePreparationView(activeBooking, now);
        if (!view.isStaleHistorical && view.minutesUntilReservation <= 180) {
          operationalStatus = 'reserved';
        }
      }

      let bookingPreview = null;
      if (activeBooking) {
        const view = computeLivePreparationView(activeBooking, now);
        if (!view.isStaleHistorical || (tbl.currentBookingId && activeBooking._id.toString() === tbl.currentBookingId.toString())) {
          const tblNameById = new Map(tables.map((t) => [t._id.toString(), t.tableName]));
          const linkedNames = Array.isArray(activeBooking.tableIds)
            ? activeBooking.tableIds.map((tid) => tblNameById.get(tid.toString())).filter(Boolean)
            : [];
          bookingPreview = {
            _id: activeBooking._id.toString(),
            customerName: activeBooking.recipient?.name || activeBooking.customerName || 'Guest',
            bookingFor: activeBooking.bookingFor || 'self',
            numberOfPeople: activeBooking.numberOfPeople,
            bookingTime: activeBooking.bookingTime || activeBooking.reservationStart,
            reservationStart: view.reservationStart,
            status: activeBooking.status,
            kitchenStatus: view.kitchenStatus,
            kitchenCategory: view.kitchenCategory,
            assignedTableNames: linkedNames,
            isCombinedBooking: linkedNames.length > 1,
            totalAmount: activeBooking.totalAmount,
            remainingAmount: view.remainingAmount,
            paymentStatus: view.paymentStatus,
            itemsCount: Array.isArray(activeBooking.items)
              ? activeBooking.items.reduce((s, it) => s + Number(it.quantity || 1), 0)
              : 0,
          };
        }
      }

      return {
        ...tbl,
        operationalStatus,
        isAvailable: operationalStatus !== 'unavailable',
        activeBooking: bookingPreview,
      };
    });

    res.json(enrichedTables);
  } catch (error) {
    console.error('Error fetching tables:', error);
    res.status(500).json({ error: 'Failed to fetch tables' });
  }
};

export const createMyTable = async (req, res) => {
  try {
    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const tableName = typeof req.body?.tableName === 'string' ? req.body.tableName.trim() : '';
    if (!tableName) {
      return res.status(400).json({ error: 'Table name or number is required.' });
    }
    if (tableName.length > 50) {
      return res.status(400).json({ error: 'Table name cannot exceed 50 characters.' });
    }

    const seats = parseStrictPositiveInt(req.body?.seats);
    if (!seats) {
      return res.status(400).json({ error: 'Seating capacity must be a positive whole number (at least 1).' });
    }

    const duplicate = await findTableNameConflict(restaurant._id, tableName);
    if (duplicate) {
      return res.status(409).json({
        error: `A table named "${duplicate.tableName}" already exists in your restaurant.`,
      });
    }

    const created = await Table.create({
      restaurantId: restaurant._id,
      tableName,
      seats,
      isAvailable: true,
      operationalStatus: 'available',
      statusUpdatedAt: new Date(),
    });

    const totalTables = await Table.countDocuments({ restaurantId: restaurant._id });
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { capacity: totalTables } });

    return res.status(201).json({
      message: `${created.tableName} (${created.seats} seats) added.`,
      table: {
        ...created.toObject(),
        operationalStatus: 'available',
        isAvailable: true,
        activeBooking: null,
      },
      capacity: totalTables,
    });
  } catch (error) {
    console.error('Error creating table:', error);
    return res.status(500).json({ error: 'Failed to create table.' });
  }
};

export const updateMyTable = async (req, res) => {
  try {
    const tableId = req.params.tableId;
    if (!mongoose.isValidObjectId(tableId)) {
      return res.status(400).json({ error: 'Invalid table ID.' });
    }
    const { seats, tableName } = req.body || {};
    if (seats === undefined && tableName === undefined) {
      return res.status(400).json({ error: 'Provide tableName or seats to update.' });
    }

    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const table = await Table.findOne({ _id: tableId, restaurantId: restaurant._id });
    if (!table) return res.status(404).json({ error: 'Table not found for your restaurant.' });

    if (tableName !== undefined) {
      const trimmedName = typeof tableName === 'string' ? tableName.trim() : '';
      if (!trimmedName) {
        return res.status(400).json({ error: 'Table name or number cannot be empty.' });
      }
      if (trimmedName.length > 50) {
        return res.status(400).json({ error: 'Table name cannot exceed 50 characters.' });
      }
      const duplicate = await findTableNameConflict(restaurant._id, trimmedName, table._id);
      if (duplicate) {
        return res.status(409).json({
          error: `A table named "${duplicate.tableName}" already exists in your restaurant.`,
        });
      }
      table.tableName = trimmedName;
    }

    if (seats !== undefined) {
      const parsedSeats = parseStrictPositiveInt(seats);
      if (!parsedSeats) {
        return res.status(400).json({ error: 'Seating capacity must be a positive whole number (at least 1).' });
      }
      if (parsedSeats < Number(table.seats || 0)) {
        const conflict = await findSeatReductionConflict(restaurant._id, table._id, parsedSeats);
        if (conflict) {
          return res.status(409).json({
            error: `Cannot reduce ${table.tableName} to ${parsedSeats} seat(s): an active or upcoming reservation for ${conflict.requiredGuests} guest(s) requires at least ${conflict.requiredGuests} seats.`,
          });
        }
      }
      table.seats = parsedSeats;
    }

    table.statusUpdatedAt = new Date();
    await table.save();
    return res.json(table);
  } catch (error) {
    console.error('Error updating table:', error);
    return res.status(500).json({ error: 'Failed to update table.' });
  }
};

export const deleteMyTable = async (req, res) => {
  try {
    const { tableId } = req.params;
    if (!mongoose.isValidObjectId(tableId)) {
      return res.status(400).json({ error: 'Invalid table ID.' });
    }

    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const table = await Table.findOne({ _id: tableId, restaurantId: restaurant._id });
    if (!table) return res.status(404).json({ error: 'Table not found for your restaurant.' });

    const inUse = await tableHasActiveReservation(restaurant._id, table);
    if (inUse) {
      return res.status(409).json({
        error: `Cannot delete ${table.tableName} because it is occupied or assigned to an active/upcoming reservation.`,
      });
    }

    await Table.deleteOne({ _id: table._id, restaurantId: restaurant._id });

    const remainingCount = await Table.countDocuments({ restaurantId: restaurant._id });
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { capacity: remainingCount } });

    return res.json({
      message: `${table.tableName} deleted.`,
      deletedTableId: table._id.toString(),
      capacity: remainingCount,
    });
  } catch (error) {
    console.error('Error deleting table:', error);
    return res.status(500).json({ error: 'Failed to delete table.' });
  }
};

export const updateMyTableStatus = async (req, res) => {
  try {
    const { tableId } = req.params;
    if (!mongoose.isValidObjectId(tableId)) {
      return res.status(400).json({ error: 'Invalid table ID.' });
    }

    const rawStatus = req.body?.operationalStatus ?? req.body?.status ?? '';
    const nextStatus = String(rawStatus).trim().toLowerCase();
    const ALLOWED_STATUSES = ['available', 'reserved', 'occupied', 'cleaning', 'unavailable'];
    if (!ALLOWED_STATUSES.includes(nextStatus)) {
      return res.status(400).json({
        error: `Invalid table status. Allowed values: ${ALLOWED_STATUSES.join(', ')}.`,
      });
    }

    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const table = await Table.findOne({ _id: tableId, restaurantId: restaurant._id });
    if (!table) return res.status(404).json({ error: 'Table not found for your restaurant.' });

    let linkedBookingId = table.currentBookingId || null;
    if (nextStatus === 'occupied') {
      const requestedBookingId = req.body?.bookingId;
      if (requestedBookingId) {
        if (!mongoose.isValidObjectId(requestedBookingId)) {
          return res.status(400).json({ error: 'Invalid booking ID.' });
        }
        const bk = await Booking.findOne({
          _id: requestedBookingId,
          restaurantId: restaurant._id,
          tableIds: table._id,
          status: { $in: ['confirmed', 'preparing', 'ready', 'served'] },
        });
        if (!bk) {
          return res.status(404).json({ error: 'Matching reservation not found for this table.' });
        }
        linkedBookingId = bk._id;
      } else {
        const nearest = await Booking.findOne({
          restaurantId: restaurant._id,
          tableIds: table._id,
          status: { $in: ['confirmed', 'preparing', 'ready', 'served'] },
        }).sort({ reservationStart: 1, createdAt: 1 });
        linkedBookingId = nearest ? nearest._id : null;
      }
    } else if (nextStatus === 'available' || nextStatus === 'cleaning' || nextStatus === 'unavailable') {
      linkedBookingId = null;
    }

    const updated = await Table.findOneAndUpdate(
      { _id: table._id, restaurantId: restaurant._id },
      {
        $set: {
          operationalStatus: nextStatus,
          currentBookingId: linkedBookingId,
          isAvailable: nextStatus !== 'unavailable',
          statusUpdatedAt: new Date(),
        },
      },
      { new: true }
    ).lean();

    return res.json({
      message: `${table.tableName} marked as ${nextStatus}.`,
      table: updated,
    });
  } catch (error) {
    console.error('Error updating table status:', error);
    return res.status(500).json({ error: 'Failed to update table status.' });
  }
};

export const getMyBillingSettings = async (req, res) => {
  try {
    const restaurant = await Restaurant.findOne({ ownerId: req.user.id }).lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found for your account.' });
    }
    return res.json({
      restaurantId: restaurant._id,
      restaurantName: restaurant.name,
      billingSettings: normalizeBillingSettings(restaurant.billingSettings),
    });
  } catch (error) {
    console.error('Error fetching billing settings:', error);
    return res.status(500).json({ error: 'Failed to load billing settings.' });
  }
};

export const updateMyBillingSettings = async (req, res) => {
  try {
    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found for your account.' });
    }

    const payload = req.body?.billingSettings || req.body;
    const validated = validateBillingSettingsInput(payload);

    restaurant.billingSettings = validated;
    await restaurant.save();

    return res.json({
      message: 'Billing settings updated successfully.',
      billingSettings: normalizeBillingSettings(restaurant.billingSettings),
      restaurant: serializeRestaurant(restaurant),
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Error updating billing settings:', error);
    return res.status(500).json({ error: 'Failed to update billing settings.' });
  }
};
