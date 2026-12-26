import mongoose from 'mongoose';
import Booking from '../models/Booking.js';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import User from '../models/User.js';
import RazorpayPaymentRecord from '../models/RazorpayPaymentRecord.js';
import { validateAndCalculateBookingPricing, roundCurrency } from '../utils/pricing.js';
import { isDemoPaymentsAllowed } from '../utils/securityConfig.js';
import {
  isVerifiedRazorpayOrder,
  isVerifiedRazorpayPayment,
  verifyRazorpaySignature,
} from '../utils/razorpayVerification.js';
import { normalizeAndValidatePhone, maskPhone } from '../utils/phone.js';
import {
  sanitizeSpecialInstructions,
  calculatePreparationSchedule,
  computeLivePreparationView,
} from '../utils/scheduling.js';
import {
  createCheckInToken,
  createTableCheckInToken,
  parseQrPayload,
  parseTableQrPayload,
  verifyCheckInToken,
  computeCheckInExpiry,
  isCheckInExpired,
  generateBookingQRCode,
} from '../utils/qr.js';
import {
  calculateWaitingTime,
  sendConfirmationEmail,
  sendConfirmationWhatsApp,
  sendStatusUpdateNotifications,
} from '../utils/notifications.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_QR_RESENDS = 5;
const RESEND_COOLDOWN_MS = 30 * 1000;
const LOCK_LEASE_MS = 5000;

async function verifyRazorpayProof({
  userId,
  restaurantId,
  bookingId = null,
  kind,
  expectedAmountPaise,
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
}) {
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    const err = new Error('Valid Razorpay payment verification is required.');
    err.statusCode = 400;
    throw err;
  }

  const record = await RazorpayPaymentRecord.findOne({
    orderId: razorpayOrderId,
    status: 'created',
  });
  if (!record) {
    const err = new Error('Razorpay order is invalid or has already been consumed.');
    err.statusCode = 409;
    throw err;
  }
  if (record.userId.toString() !== userId.toString()) {
    const err = new Error('Razorpay payment does not belong to this customer.');
    err.statusCode = 403;
    throw err;
  }
  if (record.restaurantId.toString() !== restaurantId.toString()) {
    const err = new Error('Razorpay payment belongs to a different restaurant.');
    err.statusCode = 400;
    throw err;
  }
  if (record.kind !== kind || record.expectedAmountPaise !== expectedAmountPaise) {
    const err = new Error('Razorpay payment amount or type mismatch.');
    err.statusCode = 400;
    throw err;
  }
  if (kind === 'remaining' && (!bookingId || record.bookingId?.toString() !== bookingId.toString())) {
    const err = new Error('Razorpay payment does not belong to this booking.');
    err.statusCode = 400;
    throw err;
  }

  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret) {
    const err = new Error('Razorpay is not configured.');
    err.statusCode = 503;
    throw err;
  }
  if (!verifyRazorpaySignature(secret, razorpayOrderId, razorpayPaymentId, razorpaySignature)) {
    const err = new Error('Invalid payment signature.');
    err.statusCode = 400;
    throw err;
  }

  try {
    const mod = await import('razorpay');
    const Razorpay = mod.default;
    const instance = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: secret,
    });
    const [order, payment] = await Promise.all([
      instance.orders.fetch(razorpayOrderId),
      instance.payments.fetch(razorpayPaymentId),
    ]);
    if (!isVerifiedRazorpayOrder(order, razorpayOrderId, expectedAmountPaise)) {
      const err = new Error('Razorpay order amount or currency mismatch.');
      err.statusCode = 400;
      throw err;
    }
    if (!isVerifiedRazorpayPayment(
      payment,
      razorpayOrderId,
      razorpayPaymentId,
      expectedAmountPaise
    )) {
      const err = new Error('Razorpay payment is invalid, unmatched, or not successful.');
      err.statusCode = 400;
      throw err;
    }

    const consumed = await RazorpayPaymentRecord.findOneAndUpdate(
      { _id: record._id, status: 'created' },
      {
        $set: {
          paymentId: razorpayPaymentId,
          bookingId: bookingId || record.bookingId,
          status: 'consumed',
        },
      },
      { new: true }
    );
    if (!consumed) {
      const err = new Error('Razorpay payment has already been confirmed.');
      err.statusCode = 409;
      throw err;
    }
  } catch (err) {
    if (err.statusCode) throw err;
    const wrapped = new Error('Razorpay could not verify this payment.');
    wrapped.statusCode = 502;
    throw wrapped;
  }

  return razorpayPaymentId;
}

async function restoreConsumedRazorpayOrder(orderId, paymentId, bookingId = null) {
  try {
    const restored = await RazorpayPaymentRecord.updateOne(
      { orderId, paymentId, status: 'consumed', bookingId },
      { $set: { status: 'created', paymentId: '' } }
    );
    if (restored.modifiedCount !== 1) {
      console.error(`[Payment] Could not restore failed order ${orderId} for retry.`);
    }
  } catch (error) {
    console.error(`[Payment] Failed to restore order ${orderId}:`, error);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function releaseTableLocks(tableIds) {
  if (!tableIds || tableIds.length === 0) return;
  await Table.updateMany(
    { _id: { $in: tableIds } },
    { $set: { bookingLockExpiresAt: null } }
  );
}

/**
 * Acquires short-lived atomic micro-locks across tables in deterministic sorted order
 * so overlapping time-slot reservations cannot race on standalone MongoDB instances.
 */
async function acquireTableLocks(restaurantId, rawTableIds) {
  const sortedIds = [...new Set(rawTableIds.map((id) => String(id).trim()))].sort();
  const acquired = [];

  for (const tid of sortedIds) {
    let locked = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      const now = new Date();
      locked = await Table.findOneAndUpdate(
        {
          _id: tid,
          restaurantId,
          operationalStatus: { $ne: 'unavailable' },
          $or: [
            { bookingLockExpiresAt: null },
            { bookingLockExpiresAt: { $lte: now } },
          ],
        },
        { $set: { bookingLockExpiresAt: new Date(now.getTime() + LOCK_LEASE_MS) } },
        { new: true }
      ).lean();
      if (locked) break;

      const tblCheck = await Table.findOne({ _id: tid, restaurantId }).lean();
      if (!tblCheck) {
        await releaseTableLocks(acquired);
        const err = new Error('Selected table does not belong to this restaurant.');
        err.statusCode = 400;
        throw err;
      }
      if (tblCheck.operationalStatus === 'unavailable') {
        await releaseTableLocks(acquired);
        const err = new Error(`${tblCheck.tableName} is currently unavailable for reservations.`);
        err.statusCode = 409;
        throw err;
      }
      await sleep(25);
    }

    if (!locked) {
      await releaseTableLocks(acquired);
      const err = new Error('Table is currently being reserved by another customer. Please retry.');
      err.statusCode = 409;
      throw err;
    }
    acquired.push(locked);
  }

  return acquired;
}

async function hasSlotOverlapOnTable(restaurantId, table, reservationStart, reservationEnd) {
  const reqStartMs = reservationStart.getTime();
  const reqEndMs = reservationEnd.getTime();
  const isNearTerm = reqStartMs <= Date.now() + 45 * 60 * 1000;
  const opStatus = table.operationalStatus || (table.isAvailable === false ? 'reserved' : 'available');

  if (opStatus === 'unavailable') return true;
  if (isNearTerm && (opStatus === 'occupied' || opStatus === 'cleaning')) {
    return true;
  }

  const activeBookings = await Booking.find({
    restaurantId,
    tableIds: table._id,
    status: { $in: ['confirmed', 'preparing', 'ready'] },
  })
    .select('reservationStart reservationEnd bookingTime createdAt')
    .lean();

  return activeBookings.some((bk) => {
    const bkStart = bk.reservationStart
      ? new Date(bk.reservationStart).getTime()
      : new Date(bk.bookingTime || bk.createdAt).getTime();
    const bkEnd = bk.reservationEnd
      ? new Date(bk.reservationEnd).getTime()
      : bkStart + 90 * 60 * 1000;
    return reqStartMs < bkEnd && reqEndMs > bkStart;
  });
}

async function lockRequestedTablesForSlot(restaurantId, rawTableIds, numberOfPeople, reservationStart, reservationEnd) {
  const uniqueIds = [...new Set(rawTableIds.map((id) => String(id).trim()))];
  for (const tid of uniqueIds) {
    if (!mongoose.isValidObjectId(tid)) {
      const err = new Error('Invalid table ID.');
      err.statusCode = 400;
      throw err;
    }
  }

  const tables = await Table.find({ _id: { $in: uniqueIds } }).lean();
  if (tables.length !== uniqueIds.length) {
    const err = new Error('One or more selected tables were not found.');
    err.statusCode = 404;
    throw err;
  }

  for (const tbl of tables) {
    if (tbl.restaurantId.toString() !== restaurantId.toString()) {
      const err = new Error('Selected table does not belong to this restaurant.');
      err.statusCode = 400;
      throw err;
    }
  }

  const totalSeats = tables.reduce((sum, t) => sum + Number(t.seats || 0), 0);
  if (totalSeats < numberOfPeople) {
    const err = new Error(
      `Selected tables only seat ${totalSeats} guest(s), which is less than your party size of ${numberOfPeople}.`
    );
    err.statusCode = 400;
    throw err;
  }

  const lockedTables = await acquireTableLocks(restaurantId, uniqueIds);
  const lockedIds = lockedTables.map((t) => t._id);

  for (const tbl of lockedTables) {
    const conflict = await hasSlotOverlapOnTable(restaurantId, tbl, reservationStart, reservationEnd);
    if (conflict) {
      await releaseTableLocks(lockedIds);
      const err = new Error(`${tbl.tableName} is no longer available for this reservation time. Please select another table or time.`);
      err.statusCode = 409;
      throw err;
    }
  }

  return lockedIds;
}

async function autoAssignAndLockTablesForSlot(restaurantId, numberOfPeople, reservationStart, reservationEnd) {
  const allTables = await Table.find({ restaurantId }).sort({ seats: 1, createdAt: 1 }).lean();
  if (allTables.length === 0) {
    const err = new Error('This restaurant has no tables configured for booking.');
    err.statusCode = 409;
    throw err;
  }

  const totalPhysicalSeats = allTables.reduce((sum, t) => sum + Number(t.seats || 0), 0);
  if (numberOfPeople > totalPhysicalSeats) {
    const err = new Error(
      `Party size (${numberOfPeople}) exceeds the restaurant's total seating capacity (${totalPhysicalSeats}).`
    );
    err.statusCode = 400;
    throw err;
  }

  // Acquire locks on candidate operational tables for this reservation commit
  const operationalCandidates = allTables.filter((t) => t.operationalStatus !== 'unavailable');
  if (operationalCandidates.length === 0) {
    const err = new Error('No tables are currently open for reservation at this restaurant.');
    err.statusCode = 409;
    throw err;
  }

  const lockedTables = await acquireTableLocks(
    restaurantId,
    operationalCandidates.map((t) => t._id)
  );
  const allLockedIds = lockedTables.map((t) => t._id);

  const freeForSlot = [];
  for (const tbl of lockedTables) {
    const conflict = await hasSlotOverlapOnTable(restaurantId, tbl, reservationStart, reservationEnd);
    if (!conflict) {
      freeForSlot.push(tbl);
    }
  }

  // Best-fit single table for this time slot
  const singleFit = freeForSlot
    .filter((t) => Number(t.seats || 0) >= numberOfPeople)
    .sort((a, b) => Number(a.seats || 0) - Number(b.seats || 0))[0];

  if (singleFit) {
    const unused = allLockedIds.filter((id) => id.toString() !== singleFit._id.toString());
    await releaseTableLocks(unused);
    return [singleFit._id];
  }

  // Combine tables if party requires multiple tables
  const largestFirst = [...freeForSlot].sort((a, b) => Number(b.seats || 0) - Number(a.seats || 0));
  const chosenIds = [];
  let seatsSum = 0;
  for (const t of largestFirst) {
    if (seatsSum >= numberOfPeople) break;
    chosenIds.push(t._id);
    seatsSum += Number(t.seats || 0);
  }

  if (seatsSum < numberOfPeople) {
    await releaseTableLocks(allLockedIds);
    const err = new Error('Not enough available tables for the selected reservation time.');
    err.statusCode = 409;
    throw err;
  }

  const unused = allLockedIds.filter((id) => !chosenIds.some((c) => c.toString() === id.toString()));
  await releaseTableLocks(unused);
  return chosenIds;
}

function formatTableLabel(tables = []) {
  if (!Array.isArray(tables) || tables.length === 0) return 'Assigned Table';
  return tables.map((t) => t.tableName || 'Table').join(', ');
}

function formatRecipientForOwner(bookingDoc) {
  const rName = bookingDoc.recipient?.name || bookingDoc.customerName || '';
  const rEmail = bookingDoc.recipient?.email || bookingDoc.customerEmail || '';
  const rPhone = bookingDoc.recipient?.phone || bookingDoc.customerPhone || '';
  return {
    name: rName,
    email: rEmail,
    maskedPhone: maskPhone(rPhone),
  };
}

function enrichScheduleFields(cleanDoc) {
  const view = computeLivePreparationView(cleanDoc);
  return {
    ...cleanDoc,
    reservationStart: view.reservationStart,
    reservationEnd: view.reservationEnd,
    maxPrepTimeMinutes: view.maxPrepTimeMinutes,
    recommendedPrepStartAt: view.recommendedPrepStartAt,
    kitchenStatus: view.kitchenStatus,
    kitchenCategory: view.kitchenCategory,
    isDueForPreparation: view.isDueForPreparation,
    isStaleHistorical: view.isStaleHistorical,
    minutesUntilReservation: view.minutesUntilReservation,
    minutesUntilPrep: view.minutesUntilPrep,
    overdueMinutes: view.overdueMinutes,
    paymentStatus: view.paymentStatus,
    remainingAmount: view.remainingAmount,
  };
}

function sanitizeOwnerBooking(bookingDoc) {
  const clean = { ...bookingDoc };
  clean.bookingFor = clean.bookingFor || 'self';
  clean.recipient = formatRecipientForOwner(clean);
  delete clean.checkInNonce;
  delete clean.checkInTokenHash;
  return enrichScheduleFields(clean);
}

function sanitizeStaffBooking(bookingDoc) {
  const clean = { ...bookingDoc };
  clean.bookingFor = clean.bookingFor || 'self';
  clean.recipient = {
    name: clean.recipient?.name || clean.customerName || '',
  };
  delete clean.customerEmail;
  delete clean.customerPhone;
  delete clean.checkInNonce;
  delete clean.checkInTokenHash;
  return enrichScheduleFields(clean);
}

async function dispatchNotifications({
  bookingId,
  recipientName,
  recipientEmail,
  recipientPhone,
  city,
  bookingTime,
  waitingTimeStatus,
  numberOfPeople,
  restaurant,
  tableLabel,
  qrBuffer,
}) {
  const emailPromise = (recipientEmail && restaurant.notifyViaEmail !== false)
    ? sendConfirmationEmail({
        customerName: recipientName,
        restaurantName: restaurant.name || 'Restaurant',
        ownerEmail: restaurant.ownerEmail || '',
        customerEmail: recipientEmail,
        city: city || restaurant.city || '',
        bookingTime,
        waitingTimeStatus,
        bookingId: bookingId.toString(),
        tableLabel,
        numberOfPeople,
        qrPngBuffer: qrBuffer,
      })
    : Promise.resolve({
        ok: false,
        status: 'skipped',
        error: recipientEmail ? 'Email notifications disabled by restaurant.' : 'No recipient email provided.',
      });

  const waPromise = (recipientPhone && restaurant.notifyViaWhatsApp !== false)
    ? sendConfirmationWhatsApp({
        ownerPhone: restaurant.ownerPhone || '',
        customerPhone: recipientPhone,
        customerName: recipientName,
        restaurantName: restaurant.name || 'Restaurant',
        bookingTime,
        waitingTimeStatus,
        bookingId: bookingId.toString(),
        tableLabel,
        numberOfPeople,
        qrPngBuffer: qrBuffer,
      })
    : Promise.resolve({
        ok: false,
        status: 'skipped',
        reason: recipientPhone ? 'WhatsApp notifications disabled by restaurant.' : 'No recipient phone provided.',
      });

  const [emailSettled, waSettled] = await Promise.allSettled([emailPromise, waPromise]);

  const emailResult = emailSettled.status === 'fulfilled'
    ? emailSettled.value
    : { ok: false, status: 'failed', error: 'Email notification error.' };

  const waResult = waSettled.status === 'fulfilled'
    ? waSettled.value
    : { ok: false, status: 'failed', reason: 'WhatsApp notification error.' };

  const emailNotificationStatus = emailResult.status || 'failed';
  const emailNotificationError = emailResult.ok ? '' : (emailResult.error || '');
  const whatsappNotificationStatus = waResult.status || 'failed';
  const whatsappNotificationError = waResult.ok ? '' : (waResult.reason || '');

  await Booking.findByIdAndUpdate(bookingId, {
    $set: {
      emailNotificationStatus,
      emailNotificationError,
      whatsappNotificationStatus,
      whatsappNotificationError,
    },
  }).catch(() => {});

  return {
    email: { status: emailNotificationStatus, ok: Boolean(emailResult.ok), error: emailNotificationError },
    whatsapp: { status: whatsappNotificationStatus, ok: Boolean(waResult.ok), error: whatsappNotificationError },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Customer creates a booking (self/guest + server pricing + slot lock + advance kitchen scheduling)
// @route   POST /api/bookings
// @access  Private (Authenticated User)
// ─────────────────────────────────────────────────────────────────────────────
export const createBooking = async (req, res) => {
  let lockedTableIds = [];
  let verifiedRazorpayOrderId = '';
  let bookingCreated = false;

  try {
    const authUser = await User.findById(req.user.id).select('-password').lean();
    if (!authUser) {
      return res.status(401).json({ error: 'Authenticated user account not found.' });
    }

    const {
      restaurantId,
      tableIds,
      items,
      bookingFor: rawBookingFor,
      recipient: rawRecipient,
      city,
      bookingTime,
      numberOfPeople,
      specialInstructions: rawInstructions,
      razorpayPaymentId,
      razorpayOrderId,
      razorpaySignature,
    } = req.body;

    if (!restaurantId || !mongoose.isValidObjectId(restaurantId)) {
      return res.status(400).json({ error: 'A valid restaurantId is required.' });
    }

    const parsedPeople = Number(numberOfPeople);
    if (!Number.isInteger(parsedPeople) || parsedPeople < 1) {
      return res.status(400).json({ error: 'Number of guests must be a positive whole number.' });
    }

    let specialInstructions = '';
    try {
      specialInstructions = sanitizeSpecialInstructions(rawInstructions);
    } catch (err) {
      return res.status(err.statusCode || 400).json({ error: err.message });
    }

    const bookingFor = rawBookingFor === undefined || rawBookingFor === ''
      ? 'self'
      : String(rawBookingFor).trim().toLowerCase();

    if (bookingFor !== 'self' && bookingFor !== 'guest') {
      return res.status(400).json({ error: 'Invalid bookingFor option. Must be "self" or "guest".' });
    }

    let recipientName = '';
    let recipientEmail = '';
    let recipientPhone = '';

    if (bookingFor === 'self') {
      recipientName = String(authUser.name || '').trim();
      recipientEmail = String(authUser.email || '').trim().toLowerCase();

      if (!recipientName || !recipientEmail) {
        return res.status(400).json({ error: 'Your account name and email are required for self booking.' });
      }

      const phoneCheck = normalizeAndValidatePhone(authUser.phone);
      if (!authUser.phone || !phoneCheck.valid) {
        return res.status(400).json({
          error: 'A valid WhatsApp phone number is required on your profile for self booking. Please add your phone number first.',
        });
      }
      recipientPhone = phoneCheck.normalized;
    } else {
      const guestObj = rawRecipient && typeof rawRecipient === 'object' ? rawRecipient : {};
      recipientName = String(guestObj.name || '').trim();
      recipientEmail = String(guestObj.email || '').trim().toLowerCase();

      if (!recipientName) {
        return res.status(400).json({ error: 'Guest full name is required.' });
      }
      if (!recipientEmail || !EMAIL_REGEX.test(recipientEmail)) {
        return res.status(400).json({ error: 'Please provide a valid guest email address.' });
      }

      const phoneCheck = normalizeAndValidatePhone(guestObj.phone, guestObj.countryCode);
      if (!phoneCheck.valid) {
        return res.status(400).json({ error: phoneCheck.error });
      }
      recipientPhone = phoneCheck.normalized;
    }

    let effectiveBookingTime;
    if (bookingTime !== undefined && bookingTime !== null && String(bookingTime).trim() !== '') {
      const parsedDate = new Date(bookingTime);
      if (isNaN(parsedDate.getTime())) {
        return res.status(400).json({ error: 'Invalid booking date or time.' });
      }
      if (parsedDate.getTime() < Date.now() - 5 * 60 * 1000) {
        return res.status(400).json({ error: 'Booking date and time cannot be in the past.' });
      }
      effectiveBookingTime = parsedDate.toISOString();
    } else {
      effectiveBookingTime = new Date().toISOString();
    }

    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found.' });
    }

    let pricing;
    try {
      pricing = await validateAndCalculateBookingPricing(restaurantId, items);
    } catch (err) {
      return res.status(err.statusCode || 400).json({ error: err.message });
    }

    const hasLiveRazorpay = Boolean(
      process.env.RAZORPAY_KEY_ID &&
      process.env.RAZORPAY_KEY_SECRET &&
      process.env.RAZORPAY_KEY_ID !== 'rzp_test_XXXXXXXX'
    );

    let paymentMode = 'none';
    let verifiedPaymentId = '';

    if (pricing.advanceAmount > 0) {
      if (hasLiveRazorpay) {
        paymentMode = 'razorpay';
      } else {
        if (
          !isDemoPaymentsAllowed()
        ) {
          return res.status(503).json({
            error: 'Live payment credentials are required in production or demo payments are disabled.',
          });
        }
        if (razorpayPaymentId && !String(razorpayPaymentId).startsWith('pay_demo_')) {
          return res.status(400).json({ error: 'Invalid demo payment identifier.' });
        }
        paymentMode = 'demo';
        verifiedPaymentId = razorpayPaymentId ? String(razorpayPaymentId) : `pay_demo_${Date.now()}`;
      }
    }

    const createdNow = new Date();
    const schedule = calculatePreparationSchedule(effectiveBookingTime, pricing.validatedItems, createdNow);

    if (tableIds !== undefined) {
      if (!Array.isArray(tableIds) || tableIds.length === 0) {
        return res.status(400).json({ error: 'Please select at least one table.' });
      }
      try {
        lockedTableIds = await lockRequestedTablesForSlot(
          restaurantId,
          tableIds,
          parsedPeople,
          schedule.reservationStart,
          schedule.reservationEnd
        );
      } catch (err) {
        return res.status(err.statusCode || 409).json({ error: err.message });
      }
    } else {
      try {
        lockedTableIds = await autoAssignAndLockTablesForSlot(
          restaurantId,
          parsedPeople,
          schedule.reservationStart,
          schedule.reservationEnd
        );
      } catch (err) {
        return res.status(err.statusCode || 409).json({ error: err.message });
      }
    }

    if (paymentMode === 'razorpay') {
      try {
        verifiedPaymentId = await verifyRazorpayProof({
          userId: req.user.id,
          restaurantId,
          kind: 'advance',
          expectedAmountPaise: Math.round(pricing.advanceAmount * 100),
          razorpayOrderId,
          razorpayPaymentId,
          razorpaySignature,
        });
        verifiedRazorpayOrderId = razorpayOrderId;
      } catch (err) {
        await releaseTableLocks(lockedTableIds);
        lockedTableIds = [];
        return res.status(err.statusCode || 400).json({ error: err.message });
      }
    }

    const waitingTimeStatus = calculateWaitingTime(effectiveBookingTime, restaurant.currentWaitTime);
    const newBookingId = new mongoose.Types.ObjectId();
    const { nonce, tokenHash, payload } = createCheckInToken(newBookingId.toString());
    const checkInExpiresAt = computeCheckInExpiry(effectiveBookingTime, createdNow);
    const hasFood = pricing.validatedItems.length > 0;
    const effectiveCity = typeof city === 'string' && city.trim() ? city.trim() : (restaurant.city || '');

    const booking = await Booking.create({
      _id:                   newBookingId,
      userId:                req.user.id,
      restaurantId,
      tableIds:              lockedTableIds,
      bookingFor,
      recipient: {
        name:  recipientName,
        email: recipientEmail,
        phone: recipientPhone,
      },
      // Keep legacy customer contact empty for guest bookings so owner contact never leaks
      customerName:          recipientName,
      customerEmail:         bookingFor === 'self' ? recipientEmail : '',
      customerPhone:         bookingFor === 'self' ? recipientPhone : '',
      city:                  effectiveCity,
      bookingTime:           effectiveBookingTime,
      reservationStart:      schedule.reservationStart,
      reservationEnd:        schedule.reservationEnd,
      maxPrepTimeMinutes:    schedule.maxPrepTimeMinutes,
      recommendedPrepStartAt: schedule.recommendedPrepStartAt,
      specialInstructions,
      waitingTimeStatus,
      numberOfPeople:        parsedPeople,
      subtotal:              pricing.subtotal,
      taxAmount:             pricing.taxAmount,
      totalAmount:           pricing.totalAmount,
      advanceAmount:         pricing.advanceAmount,
      remainingAmount:       pricing.remainingAmount,
      paymentStatus:         pricing.totalAmount <= 0 ? 'paid' : 'partial',
      paymentMode,
      items:                 pricing.validatedItems,
      status:                'confirmed',
      confirmedAt:           createdNow,
      kitchenStatus:         hasFood ? 'scheduled' : 'not_applicable',
      kitchenReleased:       false,
      kitchenReleasedAt:     null,
      razorpayPaymentId:     verifiedPaymentId,
      checkInNonce:          nonce,
      checkInTokenHash:      tokenHash,
      checkInExpiresAt,
    });
    bookingCreated = true;

    if (paymentMode === 'razorpay' && verifiedRazorpayOrderId) {
      const paymentRecord = await RazorpayPaymentRecord.findOneAndUpdate(
        { orderId: razorpayOrderId, status: 'consumed' },
        { $set: { bookingId: booking._id, status: 'paid' } }
      );
      if (!paymentRecord) {
        console.error(`[Payment] Verified order ${verifiedRazorpayOrderId} was not finalized for booking ${booking._id}.`);
      }
    }

    // Update near-term table operational status from available -> reserved without clobbering occupied tables
    const isImminent = schedule.reservationStart.getTime() <= Date.now() + 2 * 60 * 60 * 1000;
    if (isImminent && lockedTableIds.length > 0) {
      await Table.updateMany(
        { _id: { $in: lockedTableIds }, operationalStatus: 'available' },
        { $set: { operationalStatus: 'reserved', statusUpdatedAt: createdNow } }
      );
    }

    await releaseTableLocks(lockedTableIds);
    const savedTableIds = lockedTableIds;
    lockedTableIds = [];

    restaurant.currentWaitTime = (restaurant.currentWaitTime || 0) + 10;
    await restaurant.save();

    const populatedForLabel = await Booking.findById(booking._id)
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    const tableLabel = formatTableLabel(populatedForLabel?.tableIds);
    const { qrDataUrl, qrBuffer } = await generateBookingQRCode(payload);

    // Dispatch optional confirmation notifications strictly to recipient
    const notifications = await dispatchNotifications({
      bookingId: booking._id,
      recipientName,
      recipientEmail,
      recipientPhone,
      city: effectiveCity,
      bookingTime: effectiveBookingTime,
      waitingTimeStatus,
      numberOfPeople: parsedPeople,
      restaurant,
      tableLabel,
      qrBuffer,
    });

    const latestBooking = await Booking.findById(booking._id)
      .select('+recipient.email +recipient.phone')
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    res.set('Cache-Control', 'no-store, private');
    return res.status(201).json({
      message:           'Booking confirmed successfully',
      booking:           sanitizeOwnerBooking(latestBooking),
      bookingId:         booking._id.toString(),
      waitingTimeStatus,
      tableIds:          savedTableIds,
      qr: {
        qrDataUrl,
        qrPayload: payload,
        expiresAt: checkInExpiresAt,
      },
      notifications,
    });
  } catch (error) {
    if (lockedTableIds.length > 0) {
      await releaseTableLocks(lockedTableIds).catch(() => {});
    }
    if (verifiedRazorpayOrderId && !bookingCreated) {
      await restoreConsumedRazorpayOrder(verifiedRazorpayOrderId, verifiedPaymentId);
    }
    console.error('[Booking] ❌ createBooking error:', error);
    return res.status(500).json({ error: 'Failed to create booking. Please try again.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Authenticated booking owner retrieves optional booking reference QR
// @route   GET /api/bookings/:bookingId/qr
// @access  Private (Booking Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const getBookingQR = async (req, res) => {
  try {
    const { bookingId } = req.params;
    if (!mongoose.isValidObjectId(bookingId)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const booking = await Booking.findById(bookingId)
      .select('+checkInNonce +checkInTokenHash +recipient.email +recipient.phone')
      .populate('restaurantId', 'name cuisineType address city')
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.userId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'You are not authorized to access this booking reference.' });
    }
    if (!booking.checkInTokenHash || !booking.checkInNonce) {
      return res.status(404).json({ error: 'This legacy booking does not have a confirmation reference QR.' });
    }

    const { payload } = createCheckInToken(booking._id.toString(), booking.checkInNonce);
    const { qrDataUrl } = await generateBookingQRCode(payload);

    res.set('Cache-Control', 'no-store, private');
    return res.json({
      bookingId: booking._id.toString(),
      qrDataUrl,
      qrPayload: payload,
      expiresAt: booking.checkInExpiresAt,
      ...sanitizeOwnerBooking(booking),
      restaurant: booking.restaurantId,
      tables: booking.tableIds || [],
    });
  } catch (error) {
    console.error('[Booking] getBookingQR error:', error);
    return res.status(500).json({ error: 'Failed to retrieve booking reference.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Rotate optional confirmation reference token
// @route   POST /api/bookings/:bookingId/regenerate-qr
// @access  Private (Booking Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const regenerateBookingQR = async (req, res) => {
  try {
    const { bookingId } = req.params;
    if (!mongoose.isValidObjectId(bookingId)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const booking = await Booking.findById(bookingId).select('+checkInNonce +checkInTokenHash');
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });

    if (booking.userId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'You are not authorized to regenerate this booking reference.' });
    }

    if (['cancelled', 'served', 'completed'].includes(booking.status)) {
      return res.status(409).json({ error: `Cannot regenerate reference for a ${booking.status} booking.` });
    }

    const { nonce, tokenHash, payload } = createCheckInToken(booking._id.toString());
    const newExpiry = computeCheckInExpiry(booking.bookingTime, new Date());

    booking.checkInNonce = nonce;
    booking.checkInTokenHash = tokenHash;
    booking.checkInExpiresAt = newExpiry;
    await booking.save();

    const { qrDataUrl } = await generateBookingQRCode(payload);
    res.set('Cache-Control', 'no-store, private');
    return res.json({
      message: 'Booking reference regenerated.',
      bookingId: booking._id.toString(),
      qrDataUrl,
      qrPayload: payload,
      expiresAt: newExpiry,
    });
  } catch (error) {
    console.error('[Booking] regenerateBookingQR error:', error);
    return res.status(500).json({ error: 'Failed to regenerate booking reference.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Controlled retry for Email / WhatsApp booking confirmation notification
// @route   POST /api/bookings/:bookingId/resend-qr
// @access  Private (Booking Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const resendBookingQR = async (req, res) => {
  try {
    const { bookingId } = req.params;
    if (!mongoose.isValidObjectId(bookingId)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const booking = await Booking.findById(bookingId)
      .select('+checkInNonce +checkInTokenHash +recipient.email +recipient.phone')
      .populate('tableIds', 'tableName seats');

    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.userId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'You are not authorized to resend this notification.' });
    }

    if (['cancelled', 'served', 'completed'].includes(booking.status)) {
      return res.status(409).json({ error: `This booking has been ${booking.status}.` });
    }
    if (!booking.checkInTokenHash || !booking.checkInNonce) {
      return res.status(404).json({ error: 'This booking does not have an active reference pass.' });
    }
    if ((booking.qrResendCount || 0) >= MAX_QR_RESENDS) {
      return res.status(429).json({ error: 'Maximum notification resend limit reached for this booking.' });
    }
    if (booking.lastQrResentAt && Date.now() - new Date(booking.lastQrResentAt).getTime() < RESEND_COOLDOWN_MS) {
      return res.status(429).json({ error: 'Please wait 30 seconds before requesting another resend.' });
    }

    const restaurant = await Restaurant.findById(booking.restaurantId);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const { payload } = createCheckInToken(booking._id.toString(), booking.checkInNonce);
    const { qrBuffer } = await generateBookingQRCode(payload);
    const tableLabel = formatTableLabel(booking.tableIds);

    await Booking.findByIdAndUpdate(booking._id, {
      $inc: { qrResendCount: 1 },
      $set: { lastQrResentAt: new Date() },
    });

    const targetName = booking.recipient?.name || booking.customerName;
    const targetEmail = booking.recipient?.email || booking.customerEmail;
    const targetPhone = booking.recipient?.phone || booking.customerPhone;

    const notifications = await dispatchNotifications({
      bookingId: booking._id,
      recipientName: targetName,
      recipientEmail: targetEmail,
      recipientPhone: targetPhone,
      city: booking.city,
      bookingTime: booking.bookingTime,
      waitingTimeStatus: booking.waitingTimeStatus,
      numberOfPeople: booking.numberOfPeople,
      restaurant,
      tableLabel,
      qrBuffer,
    });

    return res.json({
      message: 'Notification retry processed.',
      notifications,
      qrResendCount: (booking.qrResendCount || 0) + 1,
    });
  } catch (error) {
    console.error('[Booking] resendBookingQR error:', error);
    return res.status(500).json({ error: 'Failed to resend booking confirmation.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Booking owner retrieves live preparation status & scheduling info
// @route   GET /api/bookings/:bookingId/status  (and /:bookingId/check-in-status)
// @access  Private (Booking Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const getBookingStatusSummary = async (req, res) => {
  try {
    const { bookingId } = req.params;
    if (!mongoose.isValidObjectId(bookingId)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const booking = await Booking.findById(bookingId)
      .select('+recipient.email +recipient.phone')
      .populate('restaurantId', 'name imageUrl cuisineType address city')
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.userId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized to view this reservation status.' });
    }

    const clean = sanitizeOwnerBooking(booking);
    return res.json({
      bookingId: clean._id.toString(),
      status: clean.status,
      kitchenStatus: clean.kitchenStatus,
      kitchenCategory: clean.kitchenCategory,
      isDueForPreparation: clean.isDueForPreparation,
      recommendedPrepStartAt: clean.recommendedPrepStartAt,
      maxPrepTimeMinutes: clean.maxPrepTimeMinutes,
      minutesUntilReservation: clean.minutesUntilReservation,
      minutesUntilPrep: clean.minutesUntilPrep,
      specialInstructions: clean.specialInstructions || '',
      bookingFor: clean.bookingFor,
      recipient: clean.recipient,
      restaurant: booking.restaurantId,
      tables: booking.tableIds || [],
      items: booking.items || [],
      numberOfPeople: booking.numberOfPeople,
      bookingTime: booking.bookingTime,
      subtotal: clean.subtotal,
      taxAmount: clean.taxAmount,
      totalAmount: clean.totalAmount,
      advanceAmount: clean.advanceAmount,
      remainingAmount: clean.remainingAmount,
      paymentStatus: clean.paymentStatus,
      confirmedAt: clean.confirmedAt || clean.createdAt,
      preparationStartedAt: clean.preparationStartedAt || null,
      readyAt: clean.readyAt || null,
      servedAt: clean.servedAt || null,
      completedAt: clean.completedAt || null,
      emailNotificationStatus: clean.emailNotificationStatus || 'skipped',
      whatsappNotificationStatus: clean.whatsappNotificationStatus || 'skipped',
    });
  } catch (error) {
    console.error('[Booking] getBookingStatusSummary error:', error);
    return res.status(500).json({ error: 'Failed to retrieve booking preparation status.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Booking owner retrieves server-authoritative payment summary
// @route   GET /api/bookings/:bookingId/payment
// @access  Private (Booking Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const getBookingPaymentSummary = async (req, res) => {
  try {
    const { bookingId } = req.params;
    if (!mongoose.isValidObjectId(bookingId)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const booking = await Booking.findById(bookingId)
      .populate('restaurantId', 'name')
      .lean();

    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.userId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized to view this payment summary.' });
    }

    const view = computeLivePreparationView(booking);
    return res.json({
      bookingId: booking._id.toString(),
      restaurantName: booking.restaurantId?.name || 'Restaurant',
      status: booking.status,
      subtotal: roundCurrency(booking.subtotal || 0),
      taxAmount: roundCurrency(booking.taxAmount || 0),
      totalAmount: roundCurrency(booking.totalAmount || 0),
      advanceAmount: roundCurrency(booking.advanceAmount || 0),
      remainingAmount: view.remainingAmount,
      paymentStatus: view.paymentStatus,
      paymentMode: booking.paymentMode || 'demo',
      remainingPaymentMode: booking.remainingPaymentMode || 'none',
      remainingPaidAt: booking.remainingPaidAt || null,
    });
  } catch (error) {
    console.error('[Booking] getBookingPaymentSummary error:', error);
    return res.status(500).json({ error: 'Failed to retrieve payment summary.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Customer performs a secure, table-specific booking check-in
// @route   POST /api/bookings/:bookingId/check-in
// @access  Private (Booking Owner)
export const checkInBooking = async (req, res) => {
  try {
    const { bookingId } = req.params;
    const { bookingQrPayload, tableQrPayload } = req.body || {};

    if (!mongoose.isValidObjectId(bookingId)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const booking = await Booking.findById(bookingId)
      .select('+checkInNonce +checkInTokenHash')
      .lean();
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.userId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'You are not authorized to check in this booking.' });
    }
    if (booking.checkInStatus === 'checked_in') {
      return res.status(409).json({ error: 'This booking has already been checked in.' });
    }
    if (['cancelled', 'served', 'completed'].includes(booking.status)) {
      return res.status(409).json({ error: `This booking is ${booking.status} and cannot be checked in.` });
    }
    if (booking.status !== 'confirmed') {
      return res.status(409).json({ error: 'This booking is not in a confirmed state.' });
    }
    if (booking.paymentStatus === 'unpaid' || booking.status === 'pending') {
      return res.status(409).json({ error: 'Advance payment must be confirmed before check-in.' });
    }

    if (!booking.checkInNonce || !booking.checkInTokenHash) {
      return res.status(404).json({ error: 'This booking does not have an active check-in pass.' });
    }
    if (booking.checkInExpiresAt && isCheckInExpired(booking.checkInExpiresAt)) {
      return res.status(410).json({ error: 'The booking check-in pass has expired.' });
    }

    const reservationStart = new Date(booking.reservationStart || booking.bookingTime || booking.createdAt);
    const reservationEnd = new Date(booking.reservationEnd || (reservationStart.getTime() + 90 * 60 * 1000));
    const now = Date.now();
    if (now < reservationStart.getTime() - 60 * 60 * 1000) {
      return res.status(409).json({ error: 'Check-in is not available yet.' });
    }
    if (now > reservationEnd.getTime() + 30 * 60 * 1000) {
      return res.status(410).json({ error: 'The reservation check-in window has ended.' });
    }

    const bookingQr = parseQrPayload(bookingQrPayload);
    if (
      !bookingQr ||
      bookingQr.bookingId !== bookingId.toLowerCase() ||
      !verifyCheckInToken(bookingQr.rawToken, booking.checkInTokenHash)
    ) {
      return res.status(400).json({ error: 'Invalid booking QR token.' });
    }

    const tableQr = parseTableQrPayload(tableQrPayload);
    if (!tableQr) {
      return res.status(400).json({ error: 'Invalid table QR token.' });
    }
    if (tableQr.restaurantId !== booking.restaurantId.toString()) {
      return res.status(400).json({ error: 'This table belongs to a different restaurant.' });
    }
    if (!Array.isArray(booking.tableIds) || !booking.tableIds.some((id) => id.toString() === tableQr.tableId)) {
      return res.status(400).json({ error: 'This table is not assigned to the booking.' });
    }

    const table = await Table.findOne({
      _id: tableQr.tableId,
      restaurantId: booking.restaurantId,
    })
      .select('+checkInNonce +checkInTokenHash')
      .lean();
    if (!table) return res.status(404).json({ error: 'Assigned table not found.' });
    if (!table.checkInTokenHash || !table.checkInNonce) {
      return res.status(404).json({ error: 'This table does not have an active check-in QR.' });
    }
    if (!verifyCheckInToken(tableQr.rawToken, table.checkInTokenHash)) {
      return res.status(400).json({ error: 'Invalid table QR token.' });
    }

    const nowDate = new Date();
    const hasFood = Array.isArray(booking.items) && booking.items.length > 0;
    const updated = await Booking.findOneAndUpdate(
      {
        _id: booking._id,
        userId: req.user.id,
        restaurantId: booking.restaurantId,
        status: 'confirmed',
        checkInStatus: { $ne: 'checked_in' },
        tableIds: table._id,
      },
      {
        $set: {
          checkInStatus: 'checked_in',
          checkInAt: nowDate,
          checkInTableId: table._id,
          checkInVerifiedBy: req.user.id,
          kitchenReleased: hasFood,
          kitchenReleasedAt: hasFood ? nowDate : null,
        },
      },
      { new: true }
    )
      .populate('restaurantId', 'name')
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    if (!updated) {
      return res.status(409).json({ error: 'This booking has already been checked in or changed state.' });
    }

    await Table.updateOne(
      { _id: table._id, restaurantId: booking.restaurantId },
      {
        $set: {
          operationalStatus: 'occupied',
          currentBookingId: booking._id,
          statusUpdatedAt: nowDate,
        },
      }
    );

    return res.json({
      success: true,
      message: 'Check-in successful. The kitchen can now prepare this booking.',
      bookingId: updated._id.toString(),
      checkInStatus: updated.checkInStatus,
      checkInAt: updated.checkInAt,
      checkInTableId: table._id,
      kitchenReleased: updated.kitchenReleased,
      restaurant: updated.restaurantId,
      table: {
        _id: table._id,
        tableName: table.tableName,
        seats: table.seats,
        operationalStatus: 'occupied',
      },
    });
  } catch (error) {
    console.error('[Booking] checkInBooking error:', error);
    return res.status(500).json({ error: 'Failed to complete check-in.' });
  }
};

// @desc    Customer pays remaining balance after food is served
// @route   POST /api/bookings/:bookingId/pay-remaining
// @access  Private (Booking Owner / User)
// ─────────────────────────────────────────────────────────────────────────────
export const payRemainingBalance = async (req, res) => {
  let verifiedOrderId = '';
  let verifiedPaymentId = '';
  let paymentSettled = false;
  try {
    const { bookingId } = req.params;
    if (!mongoose.isValidObjectId(bookingId)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const existing = await Booking.findById(bookingId);
    if (!existing) return res.status(404).json({ error: 'Booking not found.' });

    if (existing.userId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'You are not authorized to pay for this booking.' });
    }

    if (existing.status === 'cancelled') {
      return res.status(409).json({ error: 'Cancelled bookings cannot be paid.' });
    }

    if (existing.status === 'pending' || existing.paymentStatus === 'unpaid') {
      return res.status(409).json({ error: 'Advance payment must be completed first.' });
    }

    if (existing.status !== 'served') {
      return res.status(409).json({ error: 'Remaining balance can be paid after your food has been served.' });
    }

    const view = computeLivePreparationView(existing.toObject());
    if (view.paymentStatus === 'paid' || view.remainingAmount <= 0) {
      return res.status(409).json({ error: 'Remaining balance has already been paid.' });
    }

    const { razorpayPaymentId, razorpayOrderId, razorpaySignature } = req.body || {};
    const hasLiveRazorpay = Boolean(
      process.env.RAZORPAY_KEY_ID &&
      process.env.RAZORPAY_KEY_SECRET &&
      process.env.RAZORPAY_KEY_ID !== 'rzp_test_XXXXXXXX'
    );

    let remainingPaymentMode = 'demo';
    let verifiedRemainingId = `pay_demo_rem_${Date.now()}`;

    if (hasLiveRazorpay) {
      if (existing.remainingPaymentOrderId && existing.remainingPaymentOrderId !== razorpayOrderId) {
        return res.status(409).json({ error: 'This is not the active remaining-payment order for this booking.' });
      }
      try {
        verifiedRemainingId = await verifyRazorpayProof({
          userId: req.user.id,
          restaurantId: existing.restaurantId,
          bookingId: existing._id,
          kind: 'remaining',
          expectedAmountPaise: Math.round(view.remainingAmount * 100),
          razorpayOrderId,
          razorpayPaymentId,
          razorpaySignature,
        });
        verifiedOrderId = razorpayOrderId;
        verifiedPaymentId = verifiedRemainingId;
        remainingPaymentMode = 'razorpay';
      } catch (err) {
        return res.status(err.statusCode || 400).json({ error: err.message });
      }
    } else if (
      !isDemoPaymentsAllowed()
    ) {
      return res.status(503).json({
        error: 'Live payment credentials are required in production or demo payments are disabled.',
      });
    }

    const now = new Date();
    const settlementFilter = {
      _id: existing._id,
      userId: req.user.id,
      status: 'served',
      paymentStatus: { $in: ['partial', null] },
    };
    if (remainingPaymentMode === 'razorpay' && existing.remainingPaymentOrderId) {
      settlementFilter.remainingPaymentOrderId = razorpayOrderId;
    }

    const updated = await Booking.findOneAndUpdate(
      settlementFilter,
      {
        $set: {
          paymentStatus: 'paid',
          remainingAmount: 0,
          remainingPaymentOrderId: '',
          remainingPaymentMode,
          remainingPaymentId: verifiedRemainingId,
          remainingPaidAt: now,
        },
      },
      { new: true }
    )
      .select('+recipient.email +recipient.phone')
      .populate('restaurantId', 'name imageUrl cuisineType')
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    if (!updated) {
      if (verifiedOrderId) {
        await restoreConsumedRazorpayOrder(verifiedOrderId, verifiedPaymentId, existing._id);
        verifiedOrderId = '';
      }
      return res.status(409).json({ error: 'Remaining balance has already been paid.' });
    }
    paymentSettled = true;

    if (remainingPaymentMode === 'razorpay' && razorpayOrderId) {
      await RazorpayPaymentRecord.findOneAndUpdate(
        { orderId: razorpayOrderId, status: 'consumed' },
        { $set: { bookingId: existing._id, status: 'paid' } }
      );
    }

    return res.json({
      success: true,
      message: remainingPaymentMode === 'demo'
        ? 'Remaining balance settled (Demo / Simulated Payment).'
        : 'Remaining balance paid successfully.',
      booking: sanitizeOwnerBooking(updated),
    });
  } catch (error) {
    if (verifiedOrderId && !paymentSettled) {
      await restoreConsumedRazorpayOrder(verifiedOrderId, verifiedPaymentId, req.params.bookingId);
    }
    console.error('[Payment] payRemainingBalance error:', error);
    return res.status(500).json({ error: 'Failed to process remaining payment.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Restaurant confirms manual/counter remaining balance settlement
// @route   PATCH /api/restaurant/orders/:bookingId/payment
// @access  Private (Restaurant Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const confirmRemainingPaymentByRestaurant = async (req, res) => {
  try {
    const { bookingId } = req.params;
    if (!mongoose.isValidObjectId(bookingId)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const existing = await Booking.findOne({ _id: bookingId, restaurantId: restaurant._id });
    if (!existing) return res.status(404).json({ error: 'Reservation not found.' });

    if (existing.status === 'cancelled') {
      return res.status(409).json({ error: 'Cannot settle a cancelled reservation.' });
    }
    if (existing.status === 'pending' || existing.paymentStatus === 'unpaid') {
      return res.status(409).json({ error: 'Cannot confirm remaining payment on an unpaid reservation.' });
    }
    if (existing.status !== 'served') {
      return res.status(409).json({ error: 'Please mark the food order as Served before confirming final balance.' });
    }

    const view = computeLivePreparationView(existing.toObject());
    if (view.paymentStatus === 'paid' || view.remainingAmount <= 0) {
      return res.status(409).json({ error: 'This reservation payment is already settled.' });
    }

    const shouldComplete = req.body?.completeReservation !== false;
    const now = new Date();
    const updateFields = {
      paymentStatus: 'paid',
      remainingAmount: 0,
      remainingPaymentMode: 'cash_counter',
      remainingPaymentId: `counter_${Date.now()}`,
      remainingPaidAt: now,
    };
    if (shouldComplete) {
      updateFields.status = 'completed';
      updateFields.completedAt = existing.completedAt || now;
    }

    const updated = await Booking.findOneAndUpdate(
      {
        _id: existing._id,
        restaurantId: restaurant._id,
        status: 'served',
        paymentStatus: { $in: ['partial', null] },
      },
      { $set: updateFields },
      { new: true }
    )
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    if (!updated) {
      return res.status(409).json({ error: 'This reservation payment is already settled.' });
    }

    // Release 'reserved' status on tables cleanly if not physically marked occupied/cleaning
    if (shouldComplete && updated.tableIds?.length) {
      for (const tbl of updated.tableIds) {
        const tblId = tbl._id || tbl;
        await Table.updateOne(
          { _id: tblId, operationalStatus: 'reserved' },
          { $set: { operationalStatus: 'available', currentBookingId: null, statusUpdatedAt: now } }
        );
      }
    }

    return res.json({
      success: true,
      message: shouldComplete
        ? 'Counter payment recorded (manual confirmation) and reservation completed.'
        : 'Counter payment recorded (manual confirmation).',
      booking: sanitizeStaffBooking(updated),
    });
  } catch (error) {
    console.error('[Payment] confirmRemainingPaymentByRestaurant error:', error);
    return res.status(500).json({ error: 'Failed to confirm payment.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Restaurant fetches scheduled/preparing/ready/served kitchen food orders
// @route   GET /api/restaurant/kitchen-queue  (and /api/restaurants/kitchen-orders)
// @access  Private (Restaurant Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const getKitchenQueue = async (req, res) => {
  try {
    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const bookings = await Booking.find({
      restaurantId: restaurant._id,
      status: { $in: ['confirmed', 'preparing', 'ready', 'served', 'completed'] },
      paymentStatus: { $ne: 'unpaid' },
      'items.0': { $exists: true },
      checkInStatus: 'checked_in',
      kitchenReleased: true,
    })
      .populate('tableIds', 'tableName seats operationalStatus')
      .sort({ recommendedPrepStartAt: 1, reservationStart: 1, createdAt: 1 })
      .lean();

    const sanitized = bookings
      .map(sanitizeStaffBooking)
      .filter((b) => !b.isStaleHistorical);

    return res.json(sanitized);
  } catch (error) {
    console.error('[Kitchen] getKitchenQueue error:', error);
    return res.status(500).json({ error: 'Failed to fetch kitchen orders.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Restaurant fetches all their reservations (sorted newest/upcoming)
// @route   GET /api/bookings/restaurant
// @access  Private (Restaurant Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const getRestaurantBookings = async (req, res) => {
  try {
    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const bookings = await Booking.find({ restaurantId: restaurant._id })
      .populate('tableIds', 'tableName seats operationalStatus')
      .sort({ createdAt: -1 })
      .lean();

    res.json(bookings.map(sanitizeStaffBooking));
  } catch (error) {
    console.error('[Booking] getRestaurantBookings error:', error);
    res.status(500).json({ error: 'Failed to fetch bookings.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Restaurant updates kitchen prep / reservation status atomically
// @route   PATCH /api/bookings/:id/status  (and /api/restaurant/orders/:bookingId/status)
// @access  Private (Restaurant Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const updateBookingStatus = async (req, res) => {
  try {
    const { status: rawStatus } = req.body;
    const status = typeof rawStatus === 'string' ? rawStatus.trim().toLowerCase() : '';
    const id = req.params.id || req.params.bookingId;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const allowed = ['preparing', 'ready', 'served', 'completed', 'cancelled'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: 'Invalid target status.' });
    }

    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const existing = await Booking.findOne({ _id: id, restaurantId: restaurant._id })
      .select('+recipient.email +recipient.phone')
      .lean();

    if (!existing) return res.status(404).json({ error: 'Reservation not found.' });

    const view = computeLivePreparationView(existing);

    if (existing.status === 'cancelled') {
      return res.status(409).json({ error: 'Reservation is cancelled and cannot be updated.' });
    }
    if (existing.status === 'completed') {
      return res.status(409).json({ error: 'Reservation is already completed.' });
    }
    if (existing.status === status) {
      return res.status(409).json({ error: `Order is already marked as ${status}.` });
    }
    if (existing.status === 'pending' || view.paymentStatus === 'unpaid') {
      if (status !== 'cancelled') {
        return res.status(409).json({
          error: 'Unpaid reservations cannot enter the kitchen workflow.',
        });
      }
    }

    const now = new Date();
    let filter = { _id: existing._id, restaurantId: restaurant._id };
    let updateSet = {};

    if (status === 'preparing') {
      if (!view.hasFood) {
        return res.status(400).json({ error: 'Table-only reservations without food items cannot enter kitchen preparation.' });
      }
      if (existing.checkInStatus !== 'checked_in' || existing.kitchenReleased !== true) {
        return res.status(409).json({
          error: 'Customer check-in is required before kitchen preparation can start.',
        });
      }
      if (existing.status !== 'confirmed') {
        return res.status(409).json({
          error: `Cannot start preparing from status "${existing.status}". Only scheduled confirmed orders can start preparation.`,
        });
      }
      filter = { ...filter, status: 'confirmed', paymentStatus: { $ne: 'unpaid' } };
      updateSet = {
        status: 'preparing',
        kitchenStatus: 'preparing',
        kitchenReleased: true,
        kitchenReleasedAt: existing.kitchenReleasedAt || now,
        preparationStartedAt: existing.preparationStartedAt || now,
      };
    } else if (status === 'ready') {
      if (!view.hasFood) {
        return res.status(400).json({ error: 'Table-only reservations cannot be marked Ready.' });
      }
      if (existing.checkInStatus !== 'checked_in' || existing.kitchenReleased !== true) {
        return res.status(409).json({
          error: 'Customer check-in is required before the kitchen can mark food Ready.',
        });
      }
      if (existing.status !== 'preparing') {
        return res.status(409).json({
          error: 'Order must be in Preparing stage before it can be marked Ready.',
        });
      }
      filter = { ...filter, status: 'preparing' };
      updateSet = {
        status: 'ready',
        kitchenStatus: 'ready',
        readyAt: existing.readyAt || now,
      };
    } else if (status === 'served') {
      if (view.hasFood && (existing.checkInStatus !== 'checked_in' || existing.kitchenReleased !== true)) {
        return res.status(409).json({
          error: 'Customer check-in is required before food can be marked Served.',
        });
      }
      if (view.hasFood && existing.status !== 'ready') {
        return res.status(409).json({
          error: 'Order must be marked Ready before it can be marked Served.',
        });
      }
      if (!view.hasFood && existing.status !== 'confirmed') {
        return res.status(409).json({
          error: `Cannot mark reservation Served from status "${existing.status}".`,
        });
      }
      filter = { ...filter, status: view.hasFood ? 'ready' : 'confirmed' };
      updateSet = {
        status: 'served',
        kitchenStatus: view.hasFood ? 'served' : 'not_applicable',
        servedAt: existing.servedAt || now,
      };
    } else if (status === 'completed') {
      if (existing.status !== 'served') {
        return res.status(409).json({
          error: 'Reservation must be Served before it can be marked Completed.',
        });
      }
      if (view.paymentStatus !== 'paid' && view.remainingAmount > 0) {
        return res.status(409).json({
          error: 'Please settle the remaining payment balance before completing the reservation.',
        });
      }
      filter = { ...filter, status: 'served' };
      updateSet = {
        status: 'completed',
        completedAt: existing.completedAt || now,
      };
    } else if (status === 'cancelled') {
      if (['served', 'completed', 'cancelled'].includes(existing.status)) {
        return res.status(409).json({
          error: `Reservation is already ${existing.status} and cannot be cancelled.`,
        });
      }
      filter = { ...filter, status: existing.status };
      updateSet = {
        status: 'cancelled',
        kitchenStatus: 'cancelled',
        cancelledAt: existing.cancelledAt || now,
      };
    }

    const updated = await Booking.findOneAndUpdate(
      filter,
      { $set: updateSet },
      { new: true }
    )
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    if (!updated) {
      return res.status(409).json({
        error: 'Reservation state changed concurrently. Please refresh and try again.',
      });
    }

    if (status === 'cancelled' || status === 'completed') {
      const tIds = existing.tableIds || [];
      for (const tId of tIds) {
        const heldByAnother = await Booking.exists({
          _id: { $ne: existing._id },
          tableIds: tId,
          status: { $in: ['confirmed', 'preparing', 'ready'] },
          reservationStart: { $lte: new Date(Date.now() + 2 * 60 * 60 * 1000) },
        });
        if (!heldByAnother) {
          await Table.updateOne(
            { _id: tId, operationalStatus: 'reserved' },
            { $set: { operationalStatus: 'available', currentBookingId: null, statusUpdatedAt: now } }
          );
        }
      }
      restaurant.currentWaitTime = Math.max(0, (restaurant.currentWaitTime || 0) - 10);
      await restaurant.save();
    }

    sendStatusUpdateNotifications({
      status,
      customerName:      existing.recipient?.name || existing.customerName,
      customerPhone:     existing.recipient?.phone || existing.customerPhone,
      customerEmail:     existing.recipient?.email || existing.customerEmail,
      restaurantName:    restaurant.name,
      bookingId:         existing._id.toString(),
      notifyViaWhatsApp: restaurant.notifyViaWhatsApp !== false,
      notifyViaEmail:    restaurant.notifyViaEmail !== false,
      ownerPhone:        restaurant.ownerPhone || '',
    });

    return res.json(sanitizeStaffBooking(updated));
  } catch (error) {
    console.error('[Booking] updateBookingStatus error:', error);
    return res.status(500).json({ error: 'Failed to update reservation status.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Get customer's own bookings (self + guest, with live kitchen status & balance)
// @route   GET /api/bookings/mine
// @access  Private (User)
// ─────────────────────────────────────────────────────────────────────────────
export const getUserBookings = async (req, res) => {
  try {
    const bookings = await Booking.find({ userId: req.user.id })
      .select('+recipient.email +recipient.phone')
      .populate('restaurantId', 'name imageUrl cuisineType address city')
      .populate('tableIds', 'tableName seats operationalStatus')
      .sort({ createdAt: -1 })
      .lean();

    const bookingsWithMeta = await Promise.all(
      bookings.map(async (b) => {
        const hasToken = await Booking.exists({ _id: b._id, checkInTokenHash: { $exists: true, $ne: null } });
        return {
          ...sanitizeOwnerBooking(b),
          hasQr: Boolean(hasToken),
        };
      })
    );

    res.json(bookingsWithMeta);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};
