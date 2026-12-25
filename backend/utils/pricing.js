import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';

export const GST_RATE = 0.05;
export const ADVANCE_RATE = 0.30;

export function roundCurrency(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/**
 * Validates selected menu items against MongoDB and computes authoritative
 * subtotal, GST (5%), totalAmount, and advanceAmount (30%) on the server.
 */
export async function validateAndCalculateBookingPricing(restaurantId, rawItems = []) {
  if (rawItems !== undefined && !Array.isArray(rawItems)) {
    const err = new Error('Items must be an array.');
    err.statusCode = 400;
    throw err;
  }

  const itemsList = rawItems || [];
  if (itemsList.length === 0) {
    return {
      validatedItems: [],
      subtotal: 0,
      taxAmount: 0,
      totalAmount: 0,
      advanceAmount: 0,
    };
  }

  const qtyById = new Map();
  for (const entry of itemsList) {
    const idStr = entry?.menuItemId ? String(entry.menuItemId).trim() : '';
    if (!mongoose.isValidObjectId(idStr)) {
      const err = new Error('Invalid menu item ID.');
      err.statusCode = 400;
      throw err;
    }

    const qty = Number(entry.quantity);
    if (!Number.isInteger(qty) || qty < 1) {
      const err = new Error('Item quantity must be a positive integer.');
      err.statusCode = 400;
      throw err;
    }

    qtyById.set(idStr, (qtyById.get(idStr) || 0) + qty);
  }

  const uniqueIds = Array.from(qtyById.keys());
  const dbItems = await MenuItem.find({ _id: { $in: uniqueIds } }).lean();

  if (dbItems.length !== uniqueIds.length) {
    const err = new Error('One or more selected menu items were not found.');
    err.statusCode = 404;
    throw err;
  }

  const dbItemMap = new Map(dbItems.map((item) => [item._id.toString(), item]));
  const validatedItems = [];
  let subtotalRaw = 0;

  for (const [idStr, qty] of qtyById.entries()) {
    const dbItem = dbItemMap.get(idStr);
    if (dbItem.restaurantId.toString() !== restaurantId.toString()) {
      const err = new Error(`Menu item "${dbItem.name}" does not belong to this restaurant.`);
      err.statusCode = 400;
      throw err;
    }
    if (dbItem.isAvailable === false) {
      const err = new Error(`Menu item "${dbItem.name}" is currently unavailable.`);
      err.statusCode = 400;
      throw err;
    }

    subtotalRaw += Number(dbItem.price) * qty;
    const itemPrepTime = Number(dbItem.prepTime || dbItem.preparationTimeMinutes || 20);
    validatedItems.push({
      menuItemId: dbItem._id,
      name: dbItem.name,
      quantity: qty,
      priceAtBooking: Number(dbItem.price),
      prepTime: Number.isFinite(itemPrepTime) && itemPrepTime > 0 ? itemPrepTime : 20,
    });
  }

  const subtotal = roundCurrency(subtotalRaw);
  const taxAmount = roundCurrency(subtotal * GST_RATE);
  const totalAmount = roundCurrency(subtotal + taxAmount);
  const advanceAmount = roundCurrency(totalAmount * ADVANCE_RATE);
  const remainingAmount = roundCurrency(Math.max(0, totalAmount - advanceAmount));
  const maxPrepTimeMinutes = validatedItems.length
    ? Math.max(...validatedItems.map((i) => i.prepTime || 20))
    : 0;

  return {
    validatedItems,
    subtotal,
    taxAmount,
    totalAmount,
    advanceAmount,
    remainingAmount,
    maxPrepTimeMinutes,
  };
}

