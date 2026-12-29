import mongoose from 'mongoose';
import Booking from '../models/Booking.js';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import User from '../models/User.js';
import RazorpayPaymentRecord from '../models/RazorpayPaymentRecord.js';
import {
  validateAndCalculateBookingPricing,
  resolveBookingBillingSnapshot,
  recalculateSnapshotWithTipOrPayment,
  parseValidatedTip,
  roundCurrency,
} from '../utils/pricing.js';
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
  resolveApprovalStatus,
  resolveAuthoritativePreparation,
  validatePrepTimeMinutes,
  validateExtensionMinutes,
  sanitizeExtensionReason,
  DEFAULT_PREP_TIME_MINUTES,
} from '../utils/scheduling.js';
import {
  emitOrderLifecycleEvent,
  buildCustomerPreparationPayload,
} from '../utils/realtime.js';
import {
  buildDigitalReceiptData,
  generateReceiptPdfBuffer,
} from '../utils/receipt.js';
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
  const ids = tableIds.map((t) => (t && typeof t === 'object' && t._id ? t._id : t));
  await Table.updateMany(
    { _id: { $in: ids } },
    { $set: { bookingLockExpiresAt: null } }
  );
}

function extractBookingTableIds(bookingDoc) {
  if (Array.isArray(bookingDoc?.tableIds) && bookingDoc.tableIds.length > 0) {
    return bookingDoc.tableIds.map((t) => t?._id || t).filter(Boolean);
  }
  if (bookingDoc?.tableId) {
    return [bookingDoc.tableId._id || bookingDoc.tableId].filter(Boolean);
  }
  return [];
}

async function releaseBookingTablesIfIdle(bookingDoc, now = new Date()) {
  const tIds = extractBookingTableIds(bookingDoc);
  for (const tId of tIds) {
    const heldByAnother = await Booking.exists({
      _id: { $ne: bookingDoc._id },
      $or: [{ tableIds: tId }, { tableId: tId }],
      approvalStatus: { $ne: 'rejected' },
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

async function hasSlotOverlapOnTable(restaurantId, table, reservationStart, reservationEnd, excludeBookingId = null) {
  const reqStartMs = reservationStart.getTime();
  const reqEndMs = reservationEnd.getTime();
  const isNearTerm = reqStartMs <= Date.now() + 45 * 60 * 1000;
  const opStatus = table.operationalStatus || (table.isAvailable === false ? 'reserved' : 'available');

  if (opStatus === 'unavailable') return true;
  if (isNearTerm && (opStatus === 'occupied' || opStatus === 'cleaning')) {
    return true;
  }

  const bookingFilter = {
    restaurantId,
    $or: [{ tableIds: table._id }, { tableId: table._id }],
    approvalStatus: { $ne: 'rejected' },
    status: { $in: ['confirmed', 'preparing', 'ready'] },
  };
  if (excludeBookingId) {
    bookingFilter._id = { $ne: excludeBookingId };
  }

  const activeBookings = await Booking.find(bookingFilter)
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

async function lockRequestedTablesForSlot(restaurantId, rawTableIds, numberOfPeople, reservationStart, reservationEnd, excludeBookingId = null) {
  if (!Array.isArray(rawTableIds) || rawTableIds.length === 0) {
    const err = new Error('Please select at least one table.');
    err.statusCode = 400;
    throw err;
  }

  const normalizedIds = [];
  for (const rawId of rawTableIds) {
    if (typeof rawId !== 'string' || !mongoose.isValidObjectId(rawId.trim())) {
      const err = new Error('Invalid table ID.');
      err.statusCode = 400;
      throw err;
    }
    normalizedIds.push(rawId.trim());
  }

  const uniqueIds = [...new Set(normalizedIds)];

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
    const conflict = await hasSlotOverlapOnTable(restaurantId, tbl, reservationStart, reservationEnd, excludeBookingId);
    if (conflict) {
      await releaseTableLocks(lockedIds);
      const err = new Error(`${tbl.tableName} is no longer available for this reservation time. Please select another table or time.`);
      err.statusCode = 409;
      throw err;
    }
  }

  return {
    tableIds: lockedIds,
    tableSnapshots: lockedTables.map((t) => ({
      tableId: t._id,
      tableName: t.tableName,
      seats: Number(t.seats || 0),
    })),
  };
}

async function assertSlotCapacityAvailable(restaurantId, numberOfPeople, reservationStart, reservationEnd) {
  const allTables = await Table.find({ restaurantId }).sort({ seats: 1, createdAt: 1 }).lean();
  if (allTables.length === 0) {
    const err = new Error('This restaurant has no tables configured for booking.');
    err.statusCode = 409;
    throw err;
  }

  const operationalCandidates = allTables.filter((t) => t.operationalStatus !== 'unavailable');
  if (operationalCandidates.length === 0) {
    const err = new Error('No tables are currently open for reservation at this restaurant.');
    err.statusCode = 409;
    throw err;
  }

  let freeSeats = 0;
  for (const tbl of operationalCandidates) {
    const conflict = await hasSlotOverlapOnTable(restaurantId, tbl, reservationStart, reservationEnd);
    if (!conflict) {
      freeSeats += Number(tbl.seats || 0);
    }
  }

  const pendingBookings = await Booking.find({
    restaurantId,
    tableConfirmationStatus: 'awaiting_confirmation',
    approvalStatus: { $ne: 'rejected' },
    status: { $in: ['confirmed', 'preparing', 'ready'] },
  })
    .select('numberOfPeople reservationStart reservationEnd bookingTime createdAt')
    .lean();

  const reqStartMs = reservationStart.getTime();
  const reqEndMs = reservationEnd.getTime();
  const pendingGuestsInSlot = pendingBookings.reduce((sum, bk) => {
    const bkStart = bk.reservationStart
      ? new Date(bk.reservationStart).getTime()
      : new Date(bk.bookingTime || bk.createdAt).getTime();
    const bkEnd = bk.reservationEnd
      ? new Date(bk.reservationEnd).getTime()
      : bkStart + 90 * 60 * 1000;
    return reqStartMs < bkEnd && reqEndMs > bkStart
      ? sum + Number(bk.numberOfPeople || 0)
      : sum;
  }, 0);

  if (freeSeats - pendingGuestsInSlot < numberOfPeople) {
    const err = new Error('Not enough available seating capacity for your party at this reservation time.');
    err.statusCode = 409;
    throw err;
  }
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
    return {
      tableIds: [singleFit._id],
      tableSnapshots: [{ tableId: singleFit._id, tableName: singleFit.tableName, seats: Number(singleFit.seats || 0) }],
    };
  }

  // Combine tables if party requires multiple tables
  const largestFirst = [...freeForSlot].sort((a, b) => Number(b.seats || 0) - Number(a.seats || 0));
  const chosenTables = [];
  let seatsSum = 0;
  for (const t of largestFirst) {
    if (seatsSum >= numberOfPeople) break;
    chosenTables.push(t);
    seatsSum += Number(t.seats || 0);
  }

  if (seatsSum < numberOfPeople) {
    await releaseTableLocks(allLockedIds);
    const err = new Error('Not enough available tables for the selected reservation time.');
    err.statusCode = 409;
    throw err;
  }

  const chosenIds = chosenTables.map((t) => t._id);
  const unused = allLockedIds.filter((id) => !chosenIds.some((c) => c.toString() === id.toString()));
  await releaseTableLocks(unused);
  return {
    tableIds: chosenIds,
    tableSnapshots: chosenTables.map((t) => ({
      tableId: t._id,
      tableName: t.tableName,
      seats: Number(t.seats || 0),
    })),
  };
}

function resolveAssignedTables(bookingDoc) {
  const populated = Array.isArray(bookingDoc?.tableIds)
    ? bookingDoc.tableIds.filter((t) => t && typeof t === 'object' && t.tableName)
    : [];
  const snapshots = Array.isArray(bookingDoc?.tableSnapshots) ? bookingDoc.tableSnapshots : [];

  if (populated.length > 0) {
    return populated.map((t) => ({
      _id: t._id?.toString ? t._id.toString() : String(t._id || ''),
      tableName: t.tableName,
      seats: Number(t.seats || 0),
      operationalStatus: t.operationalStatus || 'available',
    }));
  }
  if (snapshots.length > 0) {
    return snapshots.map((s) => ({
      _id: s.tableId?.toString ? s.tableId.toString() : String(s.tableId || ''),
      tableName: s.tableName || 'Table',
      seats: Number(s.seats || 0),
    }));
  }
  if (bookingDoc?.tableId && typeof bookingDoc.tableId === 'object' && bookingDoc.tableId.tableName) {
    return [{
      _id: bookingDoc.tableId._id?.toString ? bookingDoc.tableId._id.toString() : '',
      tableName: bookingDoc.tableId.tableName,
      seats: Number(bookingDoc.tableId.seats || 0),
    }];
  }
  return [];
}

function formatTableLabel(tables = []) {
  if (!Array.isArray(tables) || tables.length === 0) return 'Assigned Table';
  return tables.map((t) => t.tableName || 'Table').join(' + ');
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
  const snapshot = resolveBookingBillingSnapshot(cleanDoc);
  const approvalStatus = resolveApprovalStatus(cleanDoc);
  const receiptNumber =
    cleanDoc.receiptNumber || `ZW-${String(cleanDoc._id || '').slice(-8).toUpperCase()}`;

  return {
    ...cleanDoc,
    approvalStatus,
    approvedAt: cleanDoc.approvedAt || null,
    rejectedAt: cleanDoc.rejectedAt || null,
    rejectionReason: cleanDoc.rejectionReason || '',
    refundStatus: cleanDoc.refundStatus || 'not_required',
    refundAmount: roundCurrency(cleanDoc.refundAmount || 0),
    refundId: cleanDoc.refundId || '',
    refundNote: cleanDoc.refundNote || '',
    refundUpdatedAt: cleanDoc.refundUpdatedAt || null,
    receiptNumber,
    subtotal: snapshot.subtotal,
    taxAmount: snapshot.taxAmount,
    serviceChargeAmount: snapshot.serviceChargeAmount,
    additionalChargesAmount: snapshot.additionalChargesAmount,
    tipAmount: snapshot.tipAmount,
    totalAmount: snapshot.totalAmount,
    advanceAmount: snapshot.advanceAmount,
    finalCollectedAmount: snapshot.finalCollectedAmount,
    overpaidAmount: snapshot.overpaidAmount,
    billingSnapshot: snapshot,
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
    preparation: view.preparation,
    serverTime: view.serverTime,
  };
}

async function processRejectionRefund(existingBooking, restaurantName = '') {
  const advancePaid = roundCurrency(existingBooking.advanceAmount || 0);
  if (advancePaid <= 0 || existingBooking.paymentStatus === 'unpaid') {
    return {
      refundStatus: 'not_required',
      refundAmount: 0,
      refundId: '',
      refundNote: 'No advance payment was collected for this reservation.',
    };
  }

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const hasLiveKeys = Boolean(keyId && keySecret && keyId !== 'rzp_test_XXXXXXXX');
  const payId = String(existingBooking.razorpayPaymentId || '');
  const isRealRazorpayPayment =
    existingBooking.paymentMode === 'razorpay' &&
    Boolean(payId) &&
    !payId.startsWith('pay_demo_');

  if (hasLiveKeys && isRealRazorpayPayment) {
    try {
      const Razorpay = (await import('razorpay')).default;
      const instance = new Razorpay({ key_id: keyId, key_secret: keySecret });
      const refund = await instance.payments.refund(payId, {
        amount: Math.round(advancePaid * 100),
        notes: {
          bookingId: existingBooking._id.toString(),
          restaurant: restaurantName || 'ZeroWait Restaurant',
        },
      });
      if (refund?.status === 'processed') {
        return {
          refundStatus: 'refunded',
          refundAmount: advancePaid,
          refundId: refund.id || '',
          refundNote: 'Online refund processed via Razorpay.',
        };
      }
      return {
        refundStatus: 'refund_initiated',
        refundAmount: advancePaid,
        refundId: refund?.id || '',
        refundNote: 'Online refund initiated via Razorpay.',
      };
    } catch (error) {
      console.error('[Refund] Razorpay refund failed:', error?.message || error);
      return {
        refundStatus: 'refund_failed',
        refundAmount: advancePaid,
        refundId: '',
        refundNote: 'Automatic online refund failed. Manual refund settlement is required.',
      };
    }
  }

  return {
    refundStatus: 'manual_refund_required',
    refundAmount: advancePaid,
    refundId: '',
    refundNote: 'Advance payment requires manual refund settlement (demo or offline-compatible payment mode).',
  };
}

function sanitizeOwnerBooking(bookingDoc) {
  const clean = { ...bookingDoc };
  clean.bookingFor = clean.bookingFor || 'self';
  clean.recipient = formatRecipientForOwner(clean);
  const assignedTables = resolveAssignedTables(clean);
  clean.assignedTables = assignedTables;
  clean.tableDisplayLabel = assignedTables.length > 0 ? formatTableLabel(assignedTables) : '';
  clean.combinedTableSeats = assignedTables.reduce((sum, t) => sum + Number(t.seats || 0), 0);
  clean.tableConfirmationStatus =
    clean.tableConfirmationStatus ||
    (assignedTables.length > 0 ? 'confirmed' : 'awaiting_confirmation');
  delete clean.checkInNonce;
  delete clean.checkInTokenHash;
  const enriched = enrichScheduleFields(clean);
  // Strictly strip internal kitchen notes & staff IDs from customer preparation state
  enriched.preparation = resolveAuthoritativePreparation(clean, new Date(), {
    includeInternalExtensions: false,
  });
  return enriched;
}

function sanitizeStaffBooking(bookingDoc) {
  const clean = { ...bookingDoc };
  clean.bookingFor = clean.bookingFor || 'self';
  clean.recipient = {
    name: clean.recipient?.name || clean.customerName || '',
  };
  const assignedTables = resolveAssignedTables(clean);
  clean.assignedTables = assignedTables;
  clean.tableDisplayLabel = assignedTables.length > 0 ? formatTableLabel(assignedTables) : '';
  clean.combinedTableSeats = assignedTables.reduce((sum, t) => sum + Number(t.seats || 0), 0);
  clean.tableConfirmationStatus =
    clean.tableConfirmationStatus ||
    (assignedTables.length > 0 ? 'confirmed' : 'awaiting_confirmation');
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

  try {
    await Booking.findByIdAndUpdate(bookingId, {
      $set: {
        emailNotificationStatus,
        emailNotificationError,
        whatsappNotificationStatus,
        whatsappNotificationError,
      },
    });
  } catch {
    // non-fatal notification tracking write failure
  }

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
      tipAmount,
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
      pricing = await validateAndCalculateBookingPricing(
        restaurantId,
        items,
        restaurant.billingSettings || {},
        tipAmount ?? 0,
        effectiveBookingTime
      );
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
    const effectiveTableIds = tableIds !== undefined
      ? tableIds
      : (req.body.tableId !== undefined ? [req.body.tableId] : undefined);

    let lockedTableSnapshots = [];
    let isPreAssigned = false;
    if (effectiveTableIds !== undefined) {
      if (!Array.isArray(effectiveTableIds) || effectiveTableIds.length === 0) {
        return res.status(400).json({ error: 'Please select at least one table.' });
      }
      try {
        const allocation = await lockRequestedTablesForSlot(
          restaurantId,
          effectiveTableIds,
          parsedPeople,
          schedule.reservationStart,
          schedule.reservationEnd
        );
        lockedTableIds = allocation.tableIds;
        lockedTableSnapshots = allocation.tableSnapshots;
        isPreAssigned = true;
      } catch (err) {
        return res.status(err.statusCode || 409).json({ error: err.message });
      }
    } else {
      try {
        await assertSlotCapacityAvailable(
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
      tableSnapshots:        lockedTableSnapshots,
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
      serviceChargeAmount:   pricing.serviceChargeAmount,
      additionalChargesAmount: pricing.additionalChargesAmount,
      tipAmount:             pricing.tipAmount,
      totalAmount:           pricing.totalAmount,
      advanceAmount:         pricing.advanceAmount,
      finalCollectedAmount:  0,
      overpaidAmount:        0,
      remainingAmount:       pricing.remainingAmount,
      paymentStatus:         pricing.remainingAmount <= 0 ? 'paid' : 'partial',
      ...(pricing.remainingAmount <= 0 && pricing.totalAmount > 0
        ? {
            remainingPaidAt: createdNow,
            remainingPaymentMode: paymentMode,
          }
        : {}),
      paymentMode,
      receiptNumber:         `ZW-${newBookingId.toString().slice(-8).toUpperCase()}`,
      billingSnapshot:       pricing.remainingAmount <= 0
        ? { ...pricing.snapshot, paymentStatus: 'paid', isEstimated: false, finalizedAt: createdNow }
        : pricing.snapshot,
      items:                   pricing.validatedItems,
      approvalStatus:          'pending',
      refundStatus:            'not_required',
      tableConfirmationStatus: isPreAssigned ? 'confirmed' : 'awaiting_confirmation',
      tableConfirmedAt:        isPreAssigned ? createdNow : null,
      status:                  'confirmed',
      confirmedAt:             createdNow,
      kitchenStatus:           hasFood ? 'on_hold' : 'not_applicable',
      kitchenReleased:         false,
      kitchenReleasedAt:       null,
      preparation: {
        status:                  hasFood ? 'pending' : 'not_applicable',
        startedAt:               null,
        estimatedReadyAt:        null,
        initialEstimatedMinutes: hasFood ? schedule.maxPrepTimeMinutes : 0,
        totalAddedMinutes:       0,
        readyAt:                 null,
        servedAt:                null,
        lastExtendedAt:          null,
        lastExtendedBy:          null,
        version:                 0,
        extensions:              [],
      },
      razorpayPaymentId:       verifiedPaymentId,
      checkInNonce:            nonce,
      checkInTokenHash:        tokenHash,
      checkInExpiresAt,
      emailNotificationStatus:    'pending',
      whatsappNotificationStatus: 'pending',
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

    // Reserve selected tables temporarily for the requested slot while awaiting restaurant approval.
    // Acceptance notifications & kitchen release occur ONLY when the restaurant accepts the booking.
    const notifications = {
      email: { status: 'pending', ok: false, error: 'Awaiting restaurant approval.' },
      whatsapp: { status: 'pending', ok: false, error: 'Awaiting restaurant approval.' },
    };
    let qrPayloadResponse = null;

    if (isPreAssigned && lockedTableIds.length > 0) {
      const isImminent = schedule.reservationStart.getTime() <= Date.now() + 2 * 60 * 60 * 1000;
      if (isImminent) {
        await Table.updateMany(
          { _id: { $in: lockedTableIds }, operationalStatus: 'available' },
          { $set: { operationalStatus: 'reserved', statusUpdatedAt: createdNow } }
        );
      }

      await releaseTableLocks(lockedTableIds);
      const { qrDataUrl } = await generateBookingQRCode(payload);
      qrPayloadResponse = {
        qrDataUrl,
        qrPayload: payload,
        expiresAt: checkInExpiresAt,
      };
    }

    const savedTableIds = lockedTableIds;
    lockedTableIds = [];

    restaurant.currentWaitTime = (restaurant.currentWaitTime || 0) + 10;
    await restaurant.save();

    const latestBooking = await Booking.findById(booking._id)
      .select('+recipient.email +recipient.phone')
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    res.set('Cache-Control', 'no-store, private');
    return res.status(201).json({
      message: 'Reservation request submitted! Waiting for restaurant approval before food preparation begins.',
      booking: sanitizeOwnerBooking(latestBooking),
      bookingId: booking._id.toString(),
      approvalStatus: 'pending',
      waitingTimeStatus,
      tableConfirmationStatus: isPreAssigned ? 'confirmed' : 'awaiting_confirmation',
      tableIds: savedTableIds,
      qr: qrPayloadResponse,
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
    const cleanBooking = sanitizeOwnerBooking(booking);
    if (cleanBooking.tableConfirmationStatus === 'awaiting_confirmation') {
      return res.status(409).json({ error: 'Waiting for restaurant to confirm your table before issuing your arrival QR.' });
    }

    const { payload } = createCheckInToken(booking._id.toString(), booking.checkInNonce);
    const { qrDataUrl } = await generateBookingQRCode(payload);

    res.set('Cache-Control', 'no-store, private');
    return res.json({
      bookingId: booking._id.toString(),
      qrDataUrl,
      qrPayload: payload,
      expiresAt: booking.checkInExpiresAt,
      ...cleanBooking,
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
      .select('+recipient.email +recipient.phone +checkInTokenHash')
      .populate('restaurantId', 'name imageUrl cuisineType address city')
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.userId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized to view this reservation status.' });
    }

    const hasToken = Boolean(booking.checkInTokenHash);
    const clean = sanitizeOwnerBooking(booking);
    return res.json({
      bookingId: clean._id.toString(),
      status: clean.status,
      approvalStatus: clean.approvalStatus,
      approvedAt: clean.approvedAt,
      rejectedAt: clean.rejectedAt,
      rejectionReason: clean.rejectionReason,
      refundStatus: clean.refundStatus,
      refundAmount: clean.refundAmount,
      refundNote: clean.refundNote,
      receiptNumber: clean.receiptNumber,
      tableConfirmationStatus: clean.tableConfirmationStatus,
      tableConfirmedAt: booking.tableConfirmedAt || null,
      tableDisplayLabel: clean.tableDisplayLabel,
      assignedTables: clean.assignedTables,
      combinedTableSeats: clean.combinedTableSeats,
      checkInStatus: booking.checkInStatus || 'not_checked_in',
      checkInAt: booking.checkInAt || null,
      kitchenReleased: Boolean(booking.kitchenReleased),
      kitchenReleasedAt: booking.kitchenReleasedAt || null,
      hasQr: Boolean(hasToken && clean.tableConfirmationStatus === 'confirmed'),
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
      serviceChargeAmount: clean.serviceChargeAmount,
      additionalChargesAmount: clean.additionalChargesAmount,
      tipAmount: clean.tipAmount,
      totalAmount: clean.totalAmount,
      advanceAmount: clean.advanceAmount,
      finalCollectedAmount: clean.finalCollectedAmount,
      overpaidAmount: clean.overpaidAmount,
      remainingAmount: clean.remainingAmount,
      billingSnapshot: clean.billingSnapshot,
      paymentStatus: clean.paymentStatus,
      confirmedAt: clean.confirmedAt || clean.createdAt,
      preparationStartedAt: clean.preparationStartedAt || null,
      readyAt: clean.readyAt || null,
      servedAt: clean.servedAt || null,
      completedAt: clean.completedAt || null,
      preparation: clean.preparation,
      serverTime: clean.serverTime || new Date().toISOString(),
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
    const snapshot = resolveBookingBillingSnapshot(booking);
    return res.json({
      bookingId: booking._id.toString(),
      restaurantName: booking.restaurantId?.name || 'Restaurant',
      status: booking.status,
      approvalStatus: resolveApprovalStatus(booking),
      receiptNumber: booking.receiptNumber || `ZW-${booking._id.toString().slice(-8).toUpperCase()}`,
      subtotal: snapshot.subtotal,
      taxAmount: snapshot.taxAmount,
      serviceChargeAmount: snapshot.serviceChargeAmount,
      additionalChargesAmount: snapshot.additionalChargesAmount,
      tipAmount: snapshot.tipAmount,
      totalAmount: snapshot.totalAmount,
      advanceAmount: snapshot.advanceAmount,
      finalCollectedAmount: snapshot.finalCollectedAmount,
      overpaidAmount: snapshot.overpaidAmount,
      remainingAmount: view.remainingAmount,
      billingSnapshot: snapshot,
      paymentStatus: view.paymentStatus,
      paymentMode: booking.paymentMode || 'demo',
      remainingPaymentMode: booking.remainingPaymentMode || 'none',
      remainingPaidAt: booking.remainingPaidAt || null,
      refundStatus: booking.refundStatus || 'not_required',
      refundAmount: roundCurrency(booking.refundAmount || 0),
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

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Restaurant confirms & assigns table(s) for a paid booking and notifies customer
// @route   PATCH /api/bookings/:id/confirm-table  (and /api/restaurants/orders/:bookingId/confirm-table)
// @access  Private (Restaurant Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const confirmBookingTable = async (req, res) => {
  let lockedIds = [];
  try {
    const id = req.params.id || req.params.bookingId;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const existing = await Booking.findOne({ _id: id, restaurantId: restaurant._id })
      .select('+checkInNonce +checkInTokenHash +recipient.email +recipient.phone')
      .lean();
    if (!existing) return res.status(404).json({ error: 'Reservation not found.' });

    const view = computeLivePreparationView(existing);
    if (existing.approvalStatus === 'rejected' || ['cancelled', 'completed', 'served'].includes(existing.status)) {
      return res.status(409).json({
        error: `Reservation is ${existing.approvalStatus === 'rejected' ? 'rejected' : existing.status} and cannot have tables assigned.`,
      });
    }
    if (existing.status === 'pending' || view.paymentStatus === 'unpaid') {
      return res.status(409).json({
        error: 'Advance payment must be received before confirming a table.',
      });
    }

    const rawInputIds = req.body?.tableIds !== undefined
      ? req.body.tableIds
      : (req.body?.tableId !== undefined ? [req.body.tableId] : []);

    if (!Array.isArray(rawInputIds) || rawInputIds.length === 0) {
      return res.status(400).json({ error: 'Please select at least one table to confirm.' });
    }

    let allocation;
    try {
      allocation = await lockRequestedTablesForSlot(
        restaurant._id,
        rawInputIds,
        Number(existing.numberOfPeople || 1),
        view.reservationStart,
        view.reservationEnd,
        existing._id
      );
      lockedIds = allocation.tableIds;
    } catch (err) {
      return res.status(err.statusCode || 409).json({ error: err.message });
    }

    const now = new Date();
    const { nonce, tokenHash, payload } = createCheckInToken(
      existing._id.toString(),
      existing.checkInNonce || null
    );
    const checkInExpiresAt = existing.checkInExpiresAt || computeCheckInExpiry(existing.bookingTime, existing.createdAt || now);
    const hasFood = Array.isArray(existing.items) && existing.items.length > 0;

    const updated = await Booking.findOneAndUpdate(
      { _id: existing._id, restaurantId: restaurant._id },
      {
        $set: {
          tableIds: allocation.tableIds,
          tableSnapshots: allocation.tableSnapshots,
          tableConfirmationStatus: 'confirmed',
          tableConfirmedAt: now,
          tableConfirmedBy: req.user.id,
          approvalStatus: 'accepted',
          approvedAt: existing.approvedAt || now,
          approvedBy: existing.approvedBy || req.user.id,
          kitchenReleased: hasFood,
          kitchenReleasedAt: hasFood ? (existing.kitchenReleasedAt || now) : null,
          kitchenStatus: hasFood
            ? (['preparing', 'ready', 'served'].includes(existing.status) ? existing.status : 'scheduled')
            : 'not_applicable',
          'preparation.status': hasFood
            ? (['preparing', 'ready', 'served'].includes(existing.status) ? existing.status : 'scheduled')
            : 'not_applicable',
          checkInNonce: existing.checkInNonce || nonce,
          checkInTokenHash: existing.checkInTokenHash || tokenHash,
          checkInExpiresAt,
        },
      },
      { new: true }
    )
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    const oldTableIds = extractBookingTableIds(existing);
    const removedTableIds = oldTableIds.filter(
      (oldId) => !lockedIds.some((newId) => newId.toString() === oldId.toString())
    );
    if (removedTableIds.length > 0) {
      await releaseBookingTablesIfIdle({ _id: existing._id, tableIds: removedTableIds }, now);
    }

    const isImminent = view.reservationStart.getTime() <= Date.now() + 2 * 60 * 60 * 1000;
    if (isImminent && lockedIds.length > 0) {
      await Table.updateMany(
        { _id: { $in: lockedIds }, operationalStatus: 'available' },
        { $set: { operationalStatus: 'reserved', statusUpdatedAt: now } }
      );
    }

    await releaseTableLocks(lockedIds);
    lockedIds = [];

    const tableLabel = formatTableLabel(updated?.tableIds || allocation.tableSnapshots);
    const { qrBuffer } = await generateBookingQRCode(payload);
    const recipientName = existing.recipient?.name || existing.customerName || 'Guest';
    const recipientEmail = existing.recipient?.email || existing.customerEmail || '';
    const recipientPhone = existing.recipient?.phone || existing.customerPhone || '';

    const notifications = await dispatchNotifications({
      bookingId: existing._id,
      recipientName,
      recipientEmail,
      recipientPhone,
      city: existing.city || restaurant.city || '',
      bookingTime: existing.bookingTime,
      waitingTimeStatus: existing.waitingTimeStatus || calculateWaitingTime(existing.bookingTime, restaurant.currentWaitTime),
      numberOfPeople: existing.numberOfPeople,
      restaurant,
      tableLabel,
      qrBuffer,
    });

    const refreshed = await Booking.findById(existing._id)
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    const staffConfirm = sanitizeStaffBooking(refreshed || updated);
    emitOrderLifecycleEvent({
      event: 'order:status-updated',
      booking: refreshed || updated,
      staffPayload: staffConfirm,
      now,
    });

    return res.json({
      success: true,
      message: `Confirmed ${tableLabel} and sent details to the customer.`,
      booking: staffConfirm,
      tableDisplayLabel: tableLabel,
      notifications,
    });
  } catch (error) {
    if (lockedIds.length > 0) {
      await releaseTableLocks(lockedIds).catch(() => {});
    }
    console.error('[Booking] confirmBookingTable error:', error);
    return res.status(500).json({ error: 'Failed to confirm table assignment.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Restaurant staff scans customer's Booking QR at venue to check in & release kitchen
// @route   POST /api/bookings/scan-checkin
// @access  Private (Restaurant Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const scanBookingCheckIn = async (req, res) => {
  try {
    const { qrPayload } = req.body || {};
    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const bookingQr = parseQrPayload(qrPayload);
    if (!bookingQr) {
      return res.status(400).json({ error: 'Invalid customer booking QR code format.' });
    }

    const booking = await Booking.findById(bookingQr.bookingId)
      .select('+checkInNonce +checkInTokenHash +recipient.email +recipient.phone')
      .lean();

    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.restaurantId.toString() !== restaurant._id.toString()) {
      return res.status(403).json({ error: 'This customer QR belongs to a different restaurant.' });
    }
    if (!booking.checkInTokenHash || !booking.checkInNonce) {
      return res.status(404).json({ error: 'This booking does not have an active check-in QR token.' });
    }
    if (!verifyCheckInToken(bookingQr.rawToken, booking.checkInTokenHash)) {
      return res.status(400).json({ error: 'Invalid customer booking QR signature.' });
    }

    if (resolveApprovalStatus(booking) !== 'accepted') {
      return res.status(409).json({ error: 'Reservation must be accepted by the restaurant before arrival check-in.' });
    }
    if (['cancelled', 'served', 'completed'].includes(booking.status)) {
      return res.status(409).json({ error: `Booking is ${booking.status} and cannot be checked in.` });
    }
    if (!['confirmed', 'preparing', 'ready'].includes(booking.status) || booking.paymentStatus === 'unpaid') {
      return res.status(409).json({ error: 'Booking advance payment is not confirmed.' });
    }

    const assignedIds = extractBookingTableIds(booking);
    if (booking.tableConfirmationStatus === 'awaiting_confirmation' || assignedIds.length === 0) {
      return res.status(409).json({ error: 'Please assign and confirm a table for this booking before checking in.' });
    }
    if (booking.checkInStatus === 'checked_in') {
      return res.status(409).json({ error: 'Customer is already checked in.' });
    }
    if (booking.checkInExpiresAt && isCheckInExpired(booking.checkInExpiresAt)) {
      return res.status(410).json({ error: 'This customer booking QR pass has expired.' });
    }

    const reservationStart = new Date(booking.reservationStart || booking.bookingTime || booking.createdAt);
    const reservationEnd = new Date(booking.reservationEnd || (reservationStart.getTime() + 90 * 60 * 1000));
    const nowMs = Date.now();
    if (nowMs < reservationStart.getTime() - 60 * 60 * 1000) {
      return res.status(409).json({ error: 'Check-in opens 60 minutes before the reservation time.' });
    }
    if (nowMs > reservationEnd.getTime() + 30 * 60 * 1000) {
      return res.status(410).json({ error: 'The reservation check-in window has ended.' });
    }

    const nowDate = new Date();
    const hasFood = Array.isArray(booking.items) && booking.items.length > 0;
    const updated = await Booking.findOneAndUpdate(
      {
        _id: booking._id,
        restaurantId: restaurant._id,
        status: { $in: ['confirmed', 'preparing', 'ready'] },
        checkInStatus: { $ne: 'checked_in' },
      },
      {
        $set: {
          checkInStatus: 'checked_in',
          checkInAt: nowDate,
          checkInTableId: assignedIds[0] || null,
          checkInVerifiedBy: req.user.id,
          kitchenReleased: hasFood,
          kitchenReleasedAt: hasFood ? nowDate : null,
        },
      },
      { new: true }
    )
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    if (!updated) {
      return res.status(409).json({ error: 'Booking check-in state changed concurrently.' });
    }

    await Table.updateMany(
      { _id: { $in: assignedIds }, restaurantId: restaurant._id },
      {
        $set: {
          operationalStatus: 'occupied',
          currentBookingId: booking._id,
          statusUpdatedAt: nowDate,
        },
      }
    );

    const tableLabel = formatTableLabel(updated.tableIds || booking.tableSnapshots);
    return res.json({
      success: true,
      message: hasFood
        ? `Customer checked in at ${tableLabel}! Pre-ordered food sent to kitchen queue.`
        : `Customer checked in at ${tableLabel}!`,
      bookingId: updated._id.toString(),
      checkInStatus: updated.checkInStatus,
      checkInAt: updated.checkInAt,
      kitchenReleased: updated.kitchenReleased,
      tableDisplayLabel: tableLabel,
      booking: sanitizeStaffBooking(updated),
    });
  } catch (error) {
    console.error('[Booking] scanBookingCheckIn error:', error);
    return res.status(500).json({ error: 'Failed to scan customer check-in QR.' });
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

    if (existing.approvalStatus === 'rejected' || existing.status === 'cancelled') {
      return res.status(409).json({ error: 'Rejected or cancelled bookings cannot be paid.' });
    }
    if (resolveApprovalStatus(existing) !== 'accepted') {
      return res.status(409).json({ error: 'Reservation must be accepted by the restaurant before final payment.' });
    }

    if (existing.status === 'pending' || existing.paymentStatus === 'unpaid') {
      return res.status(409).json({ error: 'Advance payment must be completed first.' });
    }

    if (existing.status !== 'served') {
      return res.status(409).json({ error: 'Remaining balance can be paid after your food has been served.' });
    }

    const existingObj = typeof existing.toObject === 'function' ? existing.toObject() : existing;
    const {
      razorpayPaymentId,
      razorpayOrderId,
      razorpaySignature,
      tipAmount: rawTipAmount,
    } = req.body || {};

    let updatedTip = roundCurrency(existing.tipAmount ?? 0);
    if (rawTipAmount !== undefined) {
      const currentSnapshot = resolveBookingBillingSnapshot(existingObj);
      const restDoc = await Restaurant.findById(existing.restaurantId).lean();
      const tippingEnabled = Boolean(
        currentSnapshot.tippingEnabled ?? currentSnapshot.billingSettingsSnapshot?.tipping?.enabled ?? restDoc?.billingSettings?.tipping?.enabled
      );
      try {
        updatedTip = parseValidatedTip(rawTipAmount, tippingEnabled);
      } catch (err) {
        return res.status(err.statusCode || 400).json({ error: err.message });
      }
    }

    const currentRemaining = recalculateSnapshotWithTipOrPayment({
      bookingDoc: existingObj,
      tipAmount: updatedTip,
      additionalFinalPaid: 0,
    });
    if (existing.paymentStatus === 'paid' || currentRemaining.remainingAmount <= 0) {
      return res.status(409).json({ error: 'Remaining balance has already been paid.' });
    }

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
          expectedAmountPaise: Math.round(currentRemaining.remainingAmount * 100),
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
    } else if (!isDemoPaymentsAllowed()) {
      return res.status(503).json({
        error: 'Live payment credentials are required in production or demo payments are disabled.',
      });
    }

    const now = new Date();
    const finalizedSettlement = recalculateSnapshotWithTipOrPayment({
      bookingDoc: existingObj,
      tipAmount: updatedTip,
      additionalFinalPaid: currentRemaining.remainingAmount,
      paymentStatus: 'paid',
      paymentMethod: remainingPaymentMode,
      finalPaymentId: verifiedRemainingId,
      finalizedAt: now,
    });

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
          tipAmount: finalizedSettlement.tipAmount,
          ...(rawTipAmount !== undefined ? { tipUpdatedAt: now } : {}),
          totalAmount: finalizedSettlement.totalAmount,
          finalCollectedAmount: finalizedSettlement.finalCollectedAmount,
          overpaidAmount: finalizedSettlement.overpaidAmount,
          remainingAmount: 0,
          billingSnapshot: finalizedSettlement.snapshot,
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

    if (existing.approvalStatus === 'rejected' || existing.status === 'cancelled') {
      return res.status(409).json({ error: 'Cannot settle a rejected or cancelled reservation.' });
    }
    if (resolveApprovalStatus(existing) !== 'accepted') {
      return res.status(409).json({ error: 'Reservation must be accepted before collecting remaining payment.' });
    }
    if (existing.status === 'pending' || existing.paymentStatus === 'unpaid') {
      return res.status(409).json({ error: 'Cannot confirm remaining payment on an unpaid reservation.' });
    }
    if (existing.status !== 'served') {
      return res.status(409).json({ error: 'Please mark the food order as Served before confirming final balance.' });
    }

    const allowedMethods = ['cash_collected', 'upi_collected', 'card_collected', 'other_manual', 'cash_counter'];
    const rawMethod = req.body?.paymentMethod ? String(req.body.paymentMethod).trim().toLowerCase() : 'cash_collected';
    if (!allowedMethods.includes(rawMethod)) {
      return res.status(400).json({
        error: `Invalid manual payment method. Allowed: ${allowedMethods.join(', ')}.`,
      });
    }

    const existingObj = typeof existing.toObject === 'function' ? existing.toObject() : existing;
    const view = computeLivePreparationView(existingObj);
    if (view.paymentStatus === 'paid' || view.remainingAmount <= 0) {
      return res.status(409).json({ error: 'This reservation payment is already settled.' });
    }

    let finalTip = roundCurrency(existing.tipAmount ?? 0);
    if (req.body?.tipAmount !== undefined) {
      const snap = resolveBookingBillingSnapshot(existingObj);
      const tippingEnabled = Boolean(
        snap.tippingEnabled ?? snap.billingSettingsSnapshot?.tipping?.enabled ?? restaurant.billingSettings?.tipping?.enabled
      );
      try {
        finalTip = parseValidatedTip(req.body.tipAmount, tippingEnabled);
      } catch (err) {
        return res.status(err.statusCode || 400).json({ error: err.message });
      }
    }

    const preSettlement = recalculateSnapshotWithTipOrPayment({
      bookingDoc: existingObj,
      tipAmount: finalTip,
      additionalFinalPaid: 0,
    });

    const amountToCollect = req.body?.collectedAmount !== undefined && req.body?.collectedAmount !== null
      ? Number(req.body.collectedAmount)
      : preSettlement.remainingAmount;

    if (!Number.isFinite(amountToCollect) || amountToCollect <= 0) {
      return res.status(400).json({ error: 'Collected amount must be greater than zero.' });
    }
    if (roundCurrency(amountToCollect) > preSettlement.remainingAmount + 0.01) {
      return res.status(400).json({
        error: `Collected amount (Rs. ${roundCurrency(amountToCollect).toFixed(2)}) exceeds remaining balance (Rs. ${preSettlement.remainingAmount.toFixed(2)}).`,
      });
    }

    const now = new Date();
    const finalCalculation = recalculateSnapshotWithTipOrPayment({
      bookingDoc: existingObj,
      tipAmount: finalTip,
      additionalFinalPaid: amountToCollect,
      paymentMethod: rawMethod,
      finalPaymentId: `manual_${Date.now()}`,
      finalizedAt: now,
    });
    const isNowFullyPaid = finalCalculation.remainingAmount <= 0;
    const shouldComplete = req.body?.completeReservation !== false && isNowFullyPaid;

    const updateFields = {
      paymentStatus: isNowFullyPaid ? 'paid' : 'partial',
      tipAmount: finalCalculation.tipAmount,
      ...(req.body?.tipAmount !== undefined ? { tipUpdatedAt: now } : {}),
      totalAmount: finalCalculation.totalAmount,
      finalCollectedAmount: finalCalculation.finalCollectedAmount,
      overpaidAmount: finalCalculation.overpaidAmount,
      remainingAmount: finalCalculation.remainingAmount,
      billingSnapshot: finalCalculation.snapshot,
      remainingPaymentMode: rawMethod,
      remainingPaymentId: `manual_${Date.now()}`,
      remainingPaidAt: isNowFullyPaid ? now : existing.remainingPaidAt,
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
      return res.status(409).json({ error: 'This reservation payment state changed. Please refresh.' });
    }

    // Release 'reserved' status on assigned tables cleanly if no other near-term active booking holds them
    if (shouldComplete) {
      await releaseBookingTablesIfIdle(updated, now);
    }

    const methodLabels = {
      cash_collected: 'Cash Collected',
      upi_collected: 'UPI Collected',
      card_collected: 'Card Collected',
      other_manual: 'Other Manual Payment',
      cash_counter: 'Cash Counter',
    };

    return res.json({
      success: true,
      message: shouldComplete
        ? `${methodLabels[rawMethod]} recorded manually and reservation completed.`
        : `${methodLabels[rawMethod]} recorded manually.`,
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
      approvalStatus: { $ne: 'rejected' },
      status: { $in: ['confirmed', 'preparing', 'ready', 'served', 'completed'] },
      paymentStatus: { $ne: 'unpaid' },
      'items.0': { $exists: true },
    })
      .populate('tableIds', 'tableName seats operationalStatus')
      .sort({ recommendedPrepStartAt: 1, reservationStart: 1, createdAt: 1 })
      .lean();

    const sanitized = bookings
      .map(sanitizeStaffBooking)
      .filter((b) => b.approvalStatus === 'accepted' && !b.isStaleHistorical);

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
// Shared authoritative lifecycle state machine transition handler
async function executeBookingStatusTransition(req, res, { targetStatus, overrideMinutes = null, respondWithWrapper = false } = {}) {
  try {
    const status = typeof targetStatus === 'string' ? targetStatus.trim().toLowerCase() : '';
    const id = req.params.id || req.params.bookingId;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const allowed = ['preparing', 'ready', 'served', 'completed', 'cancelled'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: 'Invalid target status.' });
    }

    let validatedOverrideMinutes = null;
    if (status === 'preparing' && overrideMinutes !== undefined && overrideMinutes !== null && overrideMinutes !== '') {
      validatedOverrideMinutes = validatePrepTimeMinutes(overrideMinutes, { required: true });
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
      if (resolveApprovalStatus(existing) !== 'accepted') {
        return res.status(409).json({
          error: 'Reservation must be accepted by the restaurant before kitchen preparation can start.',
        });
      }
      if (existing.kitchenReleased === false && existing.checkInStatus !== 'checked_in') {
        return res.status(409).json({
          error: 'Reservation kitchen preparation has not been released or checked in yet.',
        });
      }
      if (existing.status !== 'confirmed') {
        return res.status(409).json({
          error: `Cannot start preparing from status "${existing.status}". Only accepted scheduled orders can start preparation.`,
        });
      }
      if (existing.preparation?.startedAt || existing.preparationStartedAt) {
        return res.status(409).json({
          error: 'Preparation has already been started for this order.',
        });
      }

      const initialEstimatedMinutes = validatedOverrideMinutes
        ?? (view.maxPrepTimeMinutes > 0 ? view.maxPrepTimeMinutes : DEFAULT_PREP_TIME_MINUTES);
      const estimatedReadyAt = new Date(now.getTime() + initialEstimatedMinutes * 60 * 1000);

      filter = {
        ...filter,
        status: 'confirmed',
        paymentStatus: { $ne: 'unpaid' },
        preparationStartedAt: null,
      };
      updateSet = {
        status: 'preparing',
        kitchenStatus: 'preparing',
        kitchenReleased: true,
        kitchenReleasedAt: existing.kitchenReleasedAt || now,
        preparationStartedAt: now,
        'preparation.status': 'preparing',
        'preparation.startedAt': now,
        'preparation.estimatedReadyAt': estimatedReadyAt,
        'preparation.initialEstimatedMinutes': initialEstimatedMinutes,
        'preparation.totalAddedMinutes': 0,
        'preparation.readyAt': null,
        'preparation.servedAt': null,
        'preparation.lastExtendedAt': null,
        'preparation.lastExtendedBy': null,
        'preparation.version': Number(existing.preparation?.version || 0),
        'preparation.extensions': Array.isArray(existing.preparation?.extensions) ? existing.preparation.extensions : [],
      };
    } else if (status === 'ready') {
      if (!view.hasFood) {
        return res.status(400).json({ error: 'Table-only reservations cannot be marked Ready.' });
      }
      if (resolveApprovalStatus(existing) !== 'accepted') {
        return res.status(409).json({
          error: 'Reservation must be accepted by the restaurant before kitchen preparation can proceed.',
        });
      }
      if (existing.status !== 'preparing') {
        return res.status(409).json({
          error: 'Order must be in Preparing stage before it can be marked Ready.',
        });
      }
      const readyNow = existing.readyAt || now;
      filter = { ...filter, status: 'preparing' };
      updateSet = {
        status: 'ready',
        kitchenStatus: 'ready',
        readyAt: readyNow,
        'preparation.status': 'ready',
        'preparation.readyAt': readyNow,
      };
    } else if (status === 'served') {
      if (resolveApprovalStatus(existing) !== 'accepted') {
        return res.status(409).json({
          error: 'Reservation must be accepted by the restaurant before it can be marked Served.',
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
      const servedNow = existing.servedAt || now;
      filter = { ...filter, status: view.hasFood ? 'ready' : 'confirmed' };
      updateSet = {
        status: 'served',
        kitchenStatus: view.hasFood ? 'served' : 'not_applicable',
        servedAt: servedNow,
        'preparation.status': view.hasFood ? 'served' : 'not_applicable',
        'preparation.servedAt': view.hasFood ? servedNow : null,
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
        'preparation.status': 'completed',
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
        'preparation.status': 'cancelled',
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
      await releaseBookingTablesIfIdle(existing, now);
      restaurant.currentWaitTime = Math.max(0, (restaurant.currentWaitTime || 0) - 10);
      await restaurant.save();
    }

    const staffSanitized = sanitizeStaffBooking(updated);
    const realtimeEvent =
      status === 'preparing' ? 'order:preparation-started'
      : status === 'ready' ? 'order:ready'
      : status === 'served' ? 'order:served'
      : 'order:status-updated';

    emitOrderLifecycleEvent({
      event: realtimeEvent,
      booking: updated,
      staffPayload: staffSanitized,
      now,
    });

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

    if (respondWithWrapper) {
      return res.json({
        success: true,
        message: status === 'preparing'
          ? 'Kitchen preparation timer started.'
          : `Order updated to ${status}.`,
        booking: staffSanitized,
        preparation: staffSanitized.preparation,
        serverTime: now.toISOString(),
      });
    }

    return res.json(staffSanitized);
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('[Booking] updateBookingStatus error:', error);
    return res.status(500).json({ error: 'Failed to update reservation status.' });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Restaurant updates kitchen prep / reservation status atomically
// @route   PATCH /api/bookings/:id/status  (and /api/restaurants/orders/:bookingId/status)
// @access  Private (Restaurant Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const updateBookingStatus = async (req, res) => {
  return executeBookingStatusTransition(req, res, {
    targetStatus: req.body?.status,
    overrideMinutes: req.body?.estimatedMinutes,
    respondWithWrapper: false,
  });
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Authorized user or restaurant staff fetches live preparation state & serverTime
// @route   GET /api/bookings/:bookingId/preparation
// @access  Private (Booking Owner or Restaurant Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const getBookingPreparationState = async (req, res) => {
  try {
    const id = req.params.bookingId || req.params.id;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const booking = await Booking.findById(id)
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });

    const now = new Date();
    if (req.user?.role === 'user') {
      if (booking.userId?.toString() !== req.user.id) {
        return res.status(403).json({ error: 'Not authorized to view this preparation state.' });
      }
      return res.json(buildCustomerPreparationPayload(booking, now));
    }

    if (req.user?.role === 'restaurant') {
      const restaurant = await Restaurant.findOne({ ownerId: req.user.id }).select('_id').lean();
      if (!restaurant || restaurant._id.toString() !== booking.restaurantId?.toString()) {
        return res.status(403).json({ error: 'Not authorized to view another restaurant\'s order.' });
      }
      const staff = sanitizeStaffBooking(booking);
      return res.json({
        bookingId: staff._id.toString(),
        restaurantId: restaurant._id.toString(),
        status: staff.status,
        approvalStatus: staff.approvalStatus,
        kitchenStatus: staff.kitchenStatus,
        tableDisplayLabel: staff.tableDisplayLabel,
        preparation: staff.preparation,
        serverTime: now.toISOString(),
      });
    }

    return res.status(403).json({ error: 'Not authorized to access live preparation state.' });
  } catch (error) {
    console.error('[Preparation] getBookingPreparationState error:', error);
    return res.status(500).json({ error: 'Failed to retrieve live preparation state.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Kitchen explicitly starts preparation & authoritative countdown timer
// @route   POST /api/bookings/:id/preparation/start  (and /api/restaurants/orders/:bookingId/preparation/start)
// @access  Private (Restaurant Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const startBookingPreparation = async (req, res) => {
  return executeBookingStatusTransition(req, res, {
    targetStatus: 'preparing',
    overrideMinutes: req.body?.estimatedMinutes,
    respondWithWrapper: true,
  });
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Authorized kitchen staff atomically extend active preparation time (1–60 mins)
// @route   PATCH /api/bookings/:id/preparation/extend  (and /api/restaurants/orders/:bookingId/preparation/extend)
// @access  Private (Restaurant Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const extendBookingPreparation = async (req, res) => {
  try {
    const id = req.params.bookingId || req.params.id;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const additionalMinutes = validateExtensionMinutes(req.body?.additionalMinutes ?? req.body?.minutes);
    const reason = sanitizeExtensionReason(req.body?.reason);

    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const MAX_CAS_ATTEMPTS = 5;
    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
      const existing = await Booking.findOne({ _id: id, restaurantId: restaurant._id })
        .select('+recipient.email +recipient.phone')
        .lean();
      if (!existing) return res.status(404).json({ error: 'Reservation not found.' });

      if (resolveApprovalStatus(existing) !== 'accepted') {
        return res.status(409).json({ error: 'Reservation must be accepted before extending preparation time.' });
      }
      if (['ready', 'served', 'completed', 'cancelled'].includes(existing.status)) {
        return res.status(409).json({
          error: `Cannot extend preparation time because the order is already ${existing.status}.`,
        });
      }
      if (existing.status !== 'preparing') {
        return res.status(409).json({
          error: 'Preparation timer has not started yet. Start preparing before adding extra time.',
        });
      }

      const now = new Date();
      const nowMs = now.getTime();
      const resolvedPrep = resolveAuthoritativePreparation(existing, now, { includeInternalExtensions: true });
      const currentVersion = Number(resolvedPrep.version || 0);
      const currentTotalAdded = Number(resolvedPrep.totalAddedMinutes || 0);
      const previousEstimatedReadyAt = resolvedPrep.estimatedReadyAt
        ? new Date(resolvedPrep.estimatedReadyAt)
        : new Date(nowMs + resolvedPrep.initialEstimatedMinutes * 60 * 1000);

      // Extending after countdown reached zero adds minutes from `now` so timer never gets stuck below 0
      const baseMs = Math.max(nowMs, previousEstimatedReadyAt.getTime());
      const newEstimatedReadyAt = new Date(baseMs + additionalMinutes * 60 * 1000);
      const newTotalAdded = currentTotalAdded + additionalMinutes;

      const existingExtensions = Array.isArray(existing.preparation?.extensions)
        ? existing.preparation.extensions
        : [];
      const extensionEntry = {
        addedMinutes: additionalMinutes,
        previousEstimatedReadyAt,
        newEstimatedReadyAt,
        reason,
        extendedBy: req.user.id,
        extendedAt: now,
      };

      const versionFilter = currentVersion === 0
        ? { $or: [{ 'preparation.version': 0 }, { 'preparation.version': null }, { 'preparation.version': { $exists: false } }] }
        : { 'preparation.version': currentVersion };

      const updated = await Booking.findOneAndUpdate(
        {
          _id: existing._id,
          restaurantId: restaurant._id,
          status: 'preparing',
          ...versionFilter,
        },
        {
          $set: {
            'preparation.status': 'preparing',
            'preparation.startedAt': existing.preparation?.startedAt || existing.preparationStartedAt || now,
            'preparation.initialEstimatedMinutes': resolvedPrep.initialEstimatedMinutes,
            'preparation.estimatedReadyAt': newEstimatedReadyAt,
            'preparation.totalAddedMinutes': newTotalAdded,
            'preparation.lastExtendedAt': now,
            'preparation.lastExtendedBy': req.user.id,
            'preparation.version': currentVersion + 1,
            'preparation.extensions': [...existingExtensions, extensionEntry],
          },
        },
        { new: true }
      )
        .populate('tableIds', 'tableName seats operationalStatus')
        .lean();

      if (!updated) {
        continue;
      }

      const staffSanitized = sanitizeStaffBooking(updated);
      emitOrderLifecycleEvent({
        event: 'order:preparation-time-extended',
        booking: updated,
        staffPayload: staffSanitized,
        extraCustomerFields: { addedMinutes: additionalMinutes },
        now,
      });

      return res.json({
        success: true,
        message: `Added +${additionalMinutes} minutes to kitchen preparation estimate.`,
        addedMinutes: additionalMinutes,
        booking: staffSanitized,
        preparation: staffSanitized.preparation,
        serverTime: now.toISOString(),
      });
    }

    return res.status(409).json({
      error: 'Concurrent timer update detected. Please retry.',
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('[Preparation] extendBookingPreparation error:', error);
    return res.status(500).json({ error: 'Failed to extend preparation time.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Kitchen explicitly marks prepared order Ready to Serve & stops timer
// @route   PATCH /api/bookings/:id/preparation/ready  (and /api/restaurants/orders/:bookingId/preparation/ready)
// @access  Private (Restaurant Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const markBookingPreparationReady = async (req, res) => {
  return executeBookingStatusTransition(req, res, {
    targetStatus: 'ready',
    respondWithWrapper: true,
  });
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
        const sanitized = sanitizeOwnerBooking(b);
        return {
          ...sanitized,
          hasQr: Boolean(hasToken && sanitized.tableConfirmationStatus === 'confirmed'),
        };
      })
    );

    res.json(bookingsWithMeta);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Server-side itemized billing preview before payment / booking
// @route   POST /api/bookings/billing-preview
// @access  Private (Authenticated User)
// ─────────────────────────────────────────────────────────────────────────────
export const getBookingBillingPreview = async (req, res) => {
  try {
    const { restaurantId, items = [], tipAmount = 0, bookingTime = null } = req.body || {};
    if (!restaurantId || !mongoose.isValidObjectId(restaurantId)) {
      return res.status(400).json({ error: 'Valid restaurantId is required.' });
    }
    const restaurant = await Restaurant.findById(restaurantId).lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found.' });
    }

    const pricing = await validateAndCalculateBookingPricing(
      restaurantId,
      items,
      restaurant.billingSettings || {},
      tipAmount,
      bookingTime
    );

    return res.json({
      subtotal: pricing.subtotal,
      taxAmount: pricing.taxAmount,
      serviceChargeAmount: pricing.serviceChargeAmount,
      additionalChargesAmount: pricing.additionalChargesAmount,
      tipAmount: pricing.tipAmount,
      totalAmount: pricing.totalAmount,
      advanceAmount: pricing.advanceAmount,
      remainingAmount: pricing.remainingAmount,
      billingSnapshot: pricing.snapshot,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('[Billing] getBookingBillingPreview error:', error);
    return res.status(500).json({ error: 'Failed to calculate billing breakdown.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Customer adds or updates optional tip before final payment settlement
// @route   PATCH /api/bookings/:bookingId/tip
// @access  Private (Booking Owner / User)
// ─────────────────────────────────────────────────────────────────────────────
export const updateBookingTip = async (req, res) => {
  try {
    const { bookingId } = req.params;
    if (!mongoose.isValidObjectId(bookingId)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const existing = await Booking.findById(bookingId);
    if (!existing) return res.status(404).json({ error: 'Booking not found.' });
    if (existing.userId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'You are not authorized to update tip on this booking.' });
    }
    if (existing.approvalStatus === 'rejected' || ['cancelled', 'completed'].includes(existing.status)) {
      return res.status(409).json({ error: 'Tip cannot be modified on a rejected, cancelled, or completed reservation.' });
    }
    if (existing.paymentStatus === 'paid') {
      return res.status(409).json({ error: 'Tip cannot be updated after final payment is already completed.' });
    }

    const existingObj = typeof existing.toObject === 'function' ? existing.toObject() : existing;
    const baseSnapshot = resolveBookingBillingSnapshot(existingObj);
    const restaurant = await Restaurant.findById(existing.restaurantId).lean();
    const tippingEnabled = Boolean(
      baseSnapshot.tippingEnabled ?? baseSnapshot.billingSettingsSnapshot?.tipping?.enabled ?? restaurant?.billingSettings?.tipping?.enabled
    );

    let parsedTip;
    try {
      parsedTip = parseValidatedTip(req.body?.tipAmount ?? 0, tippingEnabled);
    } catch (err) {
      return res.status(err.statusCode || 400).json({ error: err.message });
    }

    const updatedCalc = recalculateSnapshotWithTipOrPayment({
      bookingDoc: existingObj,
      tipAmount: parsedTip,
      additionalFinalPaid: 0,
    });

    if (existing.remainingPaymentOrderId) {
      await RazorpayPaymentRecord.updateOne(
        { orderId: existing.remainingPaymentOrderId, status: 'created' },
        { $set: { status: 'failed' } }
      ).catch(() => {});
    }

    const now = new Date();
    const updated = await Booking.findByIdAndUpdate(
      existing._id,
      {
        $set: {
          tipAmount: updatedCalc.tipAmount,
          tipUpdatedAt: now,
          totalAmount: updatedCalc.totalAmount,
          remainingAmount: updatedCalc.remainingAmount,
          overpaidAmount: updatedCalc.overpaidAmount,
          billingSnapshot: updatedCalc.snapshot,
          remainingPaymentOrderId: '',
        },
      },
      { new: true }
    )
      .select('+recipient.email +recipient.phone')
      .populate('restaurantId', 'name imageUrl cuisineType address city')
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    return res.json({
      message: parsedTip > 0 ? `Optional tip updated to Rs. ${parsedTip.toFixed(2)}.` : 'Tip removed (set to Rs. 0.00).',
      booking: sanitizeOwnerBooking(updated),
    });
  } catch (error) {
    console.error('[Billing] updateBookingTip error:', error);
    return res.status(500).json({ error: 'Failed to update tip.' });
  }
};

async function findAuthorizedReceiptContext(req, res) {
  const { bookingId } = req.params;
  if (!mongoose.isValidObjectId(bookingId)) {
    res.status(400).json({ error: 'Invalid booking ID.' });
    return null;
  }

  const booking = await Booking.findById(bookingId)
    .select('+recipient.email +recipient.phone')
    .populate('tableIds', 'tableName seats operationalStatus')
    .lean();
  if (!booking) {
    res.status(404).json({ error: 'Booking not found.' });
    return null;
  }

  const restaurant = await Restaurant.findById(booking.restaurantId).lean();
  const isCustomerOwner = booking.userId?.toString() === req.user.id;
  const isRestaurantOwner = Boolean(restaurant && restaurant.ownerId?.toString() === req.user.id);
  const isAdmin = req.user.role === 'admin';

  if (!isCustomerOwner && !isRestaurantOwner && !isAdmin) {
    res.status(403).json({ error: 'You are not authorized to access this receipt.' });
    return null;
  }

  return { booking, restaurant };
}

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Digital receipt JSON (Customer Owner / Restaurant Owner / Admin)
// @route   GET /api/bookings/:bookingId/receipt
// @access  Private
// ─────────────────────────────────────────────────────────────────────────────
export const getBookingReceipt = async (req, res) => {
  try {
    const ctx = await findAuthorizedReceiptContext(req, res);
    if (!ctx) return;
    const receipt = buildDigitalReceiptData(ctx.booking, ctx.restaurant);
    res.set('Cache-Control', 'no-store, private');
    return res.json(receipt);
  } catch (error) {
    console.error('[Receipt] getBookingReceipt error:', error);
    return res.status(500).json({ error: 'Failed to generate receipt data.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Downloadable PDF receipt (Customer Owner / Restaurant Owner / Admin)
// @route   GET /api/bookings/:bookingId/receipt/pdf
// @access  Private
// ─────────────────────────────────────────────────────────────────────────────
export const downloadBookingReceiptPdf = async (req, res) => {
  try {
    const ctx = await findAuthorizedReceiptContext(req, res);
    if (!ctx) return;
    const receipt = buildDigitalReceiptData(ctx.booking, ctx.restaurant);
    const pdfBuffer = await generateReceiptPdfBuffer(receipt);

    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `attachment; filename="ZeroWait-Receipt-${receipt.receiptNumber}.pdf"`);
    res.set('Cache-Control', 'no-store, private');
    return res.send(pdfBuffer);
  } catch (error) {
    console.error('[Receipt] downloadBookingReceiptPdf error:', error);
    return res.status(500).json({ error: 'Failed to generate PDF receipt.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Restaurant accepts a pending reservation & unlocks kitchen prep
// @route   PATCH /api/bookings/:id/accept (and /api/restaurants/orders/:bookingId/accept)
// @access  Private (Restaurant Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const acceptBooking = async (req, res) => {
  let lockedIds = [];
  try {
    const id = req.params.id || req.params.bookingId;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const existing = await Booking.findOne({ _id: id, restaurantId: restaurant._id })
      .select('+checkInNonce +checkInTokenHash +recipient.email +recipient.phone')
      .lean();
    if (!existing) return res.status(404).json({ error: 'Reservation not found.' });

    const currentApproval = resolveApprovalStatus(existing);
    if (currentApproval === 'rejected' || existing.status === 'cancelled') {
      return res.status(409).json({ error: 'Rejected or cancelled reservations cannot be accepted.' });
    }
    if (currentApproval === 'accepted') {
      return res.status(409).json({ error: 'Reservation has already been accepted.' });
    }

    const view = computeLivePreparationView(existing);
    if (existing.status === 'pending' || view.paymentStatus === 'unpaid') {
      return res.status(409).json({ error: 'Advance payment must be received before accepting.' });
    }

    const existingTableIds = extractBookingTableIds(existing).map(String);
    const requestedTableIds = req.body?.tableIds !== undefined
      ? req.body.tableIds
      : (req.body?.tableId !== undefined ? [req.body.tableId] : existingTableIds);

    if (!Array.isArray(requestedTableIds) || requestedTableIds.length === 0) {
      return res.status(400).json({ error: 'Please select or assign at least one table to accept this reservation.' });
    }

    let allocation;
    try {
      allocation = await lockRequestedTablesForSlot(
        restaurant._id,
        requestedTableIds,
        Number(existing.numberOfPeople || 1),
        view.reservationStart,
        view.reservationEnd,
        existing._id
      );
      lockedIds = allocation.tableIds;
    } catch (err) {
      return res.status(err.statusCode || 409).json({ error: err.message });
    }

    const now = new Date();
    const hasFood = Array.isArray(existing.items) && existing.items.length > 0;
    const { nonce, tokenHash, payload } = createCheckInToken(
      existing._id.toString(),
      existing.checkInNonce || null
    );
    const checkInExpiresAt = existing.checkInExpiresAt || computeCheckInExpiry(existing.bookingTime, existing.createdAt || now);

    const updated = await Booking.findOneAndUpdate(
      {
        _id: existing._id,
        restaurantId: restaurant._id,
        approvalStatus: { $in: ['pending', null] },
        status: { $ne: 'cancelled' },
      },
      {
        $set: {
          approvalStatus: 'accepted',
          approvedAt: now,
          approvedBy: req.user.id,
          tableIds: allocation.tableIds,
          tableSnapshots: allocation.tableSnapshots,
          tableConfirmationStatus: 'confirmed',
          tableConfirmedAt: existing.tableConfirmedAt || now,
          tableConfirmedBy: existing.tableConfirmedBy || req.user.id,
          kitchenReleased: hasFood,
          kitchenReleasedAt: hasFood ? now : null,
          kitchenStatus: hasFood ? 'scheduled' : 'not_applicable',
          'preparation.status': hasFood ? 'scheduled' : 'not_applicable',
          checkInNonce: existing.checkInNonce || nonce,
          checkInTokenHash: existing.checkInTokenHash || tokenHash,
          checkInExpiresAt,
        },
      },
      { new: true }
    )
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    if (!updated) {
      await releaseTableLocks(lockedIds);
      lockedIds = [];
      return res.status(409).json({ error: 'Reservation approval state changed concurrently. Please refresh.' });
    }

    const removedOld = existingTableIds.filter(
      (oldId) => !lockedIds.some((newId) => newId.toString() === oldId)
    );
    if (removedOld.length > 0) {
      await releaseBookingTablesIfIdle({ _id: existing._id, tableIds: removedOld }, now);
    }

    const isImminent = view.reservationStart.getTime() <= Date.now() + 2 * 60 * 60 * 1000;
    if (isImminent && lockedIds.length > 0) {
      await Table.updateMany(
        { _id: { $in: lockedIds }, operationalStatus: 'available' },
        { $set: { operationalStatus: 'reserved', statusUpdatedAt: now } }
      );
    }

    await releaseTableLocks(lockedIds);
    lockedIds = [];

    const tableLabel = formatTableLabel(updated.tableIds || allocation.tableSnapshots);
    const { qrBuffer } = await generateBookingQRCode(payload);
    const recipientName = existing.recipient?.name || existing.customerName || 'Guest';
    const recipientEmail = existing.recipient?.email || existing.customerEmail || '';
    const recipientPhone = existing.recipient?.phone || existing.customerPhone || '';

    const notifications = await dispatchNotifications({
      bookingId: existing._id,
      recipientName,
      recipientEmail,
      recipientPhone,
      city: existing.city || restaurant.city || '',
      bookingTime: existing.bookingTime,
      waitingTimeStatus: existing.waitingTimeStatus || calculateWaitingTime(existing.bookingTime, restaurant.currentWaitTime),
      numberOfPeople: existing.numberOfPeople,
      restaurant,
      tableLabel,
      qrBuffer,
    });

    sendStatusUpdateNotifications({
      status: 'accepted',
      customerName: recipientName,
      customerPhone: recipientPhone,
      customerEmail: recipientEmail,
      restaurantName: restaurant.name,
      bookingId: existing._id.toString(),
      notifyViaWhatsApp: restaurant.notifyViaWhatsApp !== false,
      notifyViaEmail: restaurant.notifyViaEmail !== false,
      ownerPhone: restaurant.ownerPhone || '',
    });

    const refreshed = await Booking.findById(existing._id)
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    const staffAccepted = sanitizeStaffBooking(refreshed || updated);
    emitOrderLifecycleEvent({
      event: 'order:status-updated',
      booking: refreshed || updated,
      staffPayload: staffAccepted,
      now,
    });

    return res.json({
      success: true,
      message: hasFood
        ? `Reservation accepted (${tableLabel}). Kitchen preparation is now scheduled.`
        : `Reservation accepted (${tableLabel}).`,
      booking: staffAccepted,
      notifications,
    });
  } catch (error) {
    if (lockedIds.length > 0) {
      await releaseTableLocks(lockedIds).catch(() => {});
    }
    console.error('[Approval] acceptBooking error:', error);
    return res.status(500).json({ error: 'Failed to accept reservation.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Restaurant rejects a pending reservation with reason & accurate refund tracking
// @route   PATCH /api/bookings/:id/reject (and /api/restaurants/orders/:bookingId/reject)
// @access  Private (Restaurant Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const rejectBooking = async (req, res) => {
  try {
    const id = req.params.id || req.params.bookingId;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const rawReason = req.body?.reason;
    const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
    if (!reason) {
      return res.status(400).json({ error: 'Please provide a reason before rejecting this reservation.' });
    }
    if (reason.length > 300) {
      return res.status(400).json({ error: 'Rejection reason must be 300 characters or fewer.' });
    }

    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const existing = await Booking.findOne({ _id: id, restaurantId: restaurant._id })
      .select('+recipient.email +recipient.phone')
      .lean();
    if (!existing) return res.status(404).json({ error: 'Reservation not found.' });

    const currentApproval = resolveApprovalStatus(existing);
    if (currentApproval === 'rejected' || existing.status === 'cancelled') {
      return res.status(409).json({ error: 'This reservation has already been rejected or cancelled.' });
    }
    if (currentApproval === 'accepted') {
      return res.status(409).json({ error: 'Accepted reservations cannot be rejected through pending approval.' });
    }

    const now = new Date();
    const refundOutcome = await processRejectionRefund(existing, restaurant.name);

    const updated = await Booking.findOneAndUpdate(
      {
        _id: existing._id,
        restaurantId: restaurant._id,
        approvalStatus: { $in: ['pending', null] },
        status: { $ne: 'cancelled' },
      },
      {
        $set: {
          approvalStatus: 'rejected',
          rejectedAt: now,
          rejectedBy: req.user.id,
          rejectionReason: reason,
          status: 'cancelled',
          cancelledAt: now,
          kitchenStatus: 'cancelled',
          'preparation.status': 'cancelled',
          kitchenReleased: false,
          kitchenReleasedAt: null,
          refundStatus: refundOutcome.refundStatus,
          refundAmount: refundOutcome.refundAmount,
          refundId: refundOutcome.refundId,
          refundNote: refundOutcome.refundNote,
          refundUpdatedAt: now,
        },
      },
      { new: true }
    )
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    if (!updated) {
      return res.status(409).json({ error: 'Reservation approval state changed concurrently. Please refresh.' });
    }

    await releaseBookingTablesIfIdle(existing, now);
    restaurant.currentWaitTime = Math.max(0, (restaurant.currentWaitTime || 0) - 10);
    await restaurant.save();

    sendStatusUpdateNotifications({
      status: 'rejected',
      customerName: existing.recipient?.name || existing.customerName,
      customerPhone: existing.recipient?.phone || existing.customerPhone,
      customerEmail: existing.recipient?.email || existing.customerEmail,
      restaurantName: restaurant.name,
      bookingId: existing._id.toString(),
      notifyViaWhatsApp: restaurant.notifyViaWhatsApp !== false,
      notifyViaEmail: restaurant.notifyViaEmail !== false,
      ownerPhone: restaurant.ownerPhone || '',
      reason,
      refundNote: refundOutcome.refundNote,
    });

    const staffRejected = sanitizeStaffBooking(updated);
    emitOrderLifecycleEvent({
      event: 'order:status-updated',
      booking: updated,
      staffPayload: staffRejected,
      now,
    });

    return res.json({
      success: true,
      message: 'Reservation rejected, tables released, and refund status updated.',
      booking: staffRejected,
    });
  } catch (error) {
    console.error('[Approval] rejectBooking error:', error);
    return res.status(500).json({ error: 'Failed to reject reservation.' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// @desc    Restaurant records completion of a required manual refund
// @route   PATCH /api/restaurants/orders/:bookingId/refund (and /api/bookings/:bookingId/refund)
// @access  Private (Restaurant Owner)
// ─────────────────────────────────────────────────────────────────────────────
export const markManualRefundCompleted = async (req, res) => {
  try {
    const id = req.params.bookingId || req.params.id;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: 'Invalid booking ID.' });
    }

    const restaurant = await Restaurant.findOne({ ownerId: req.user.id });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

    const existing = await Booking.findOne({ _id: id, restaurantId: restaurant._id }).lean();
    if (!existing) return res.status(404).json({ error: 'Reservation not found.' });

    if (existing.approvalStatus !== 'rejected' && existing.status !== 'cancelled') {
      return res.status(409).json({ error: 'Refund settlement only applies to rejected or cancelled reservations.' });
    }
    if (!existing.refundStatus || existing.refundStatus === 'not_required' || roundCurrency(existing.refundAmount || 0) <= 0) {
      return res.status(409).json({ error: 'No refund is required for this reservation.' });
    }
    if (existing.refundStatus === 'refunded') {
      return res.status(409).json({ error: 'Refund has already been marked completed.' });
    }
    if (!['manual_refund_required', 'refund_failed'].includes(existing.refundStatus)) {
      return res.status(409).json({ error: `Cannot manually complete refund from state "${existing.refundStatus}".` });
    }

    const now = new Date();
    const refInput = typeof req.body?.refundId === 'string' ? req.body.refundId.trim().slice(0, 80) : '';
    const noteInput = typeof req.body?.refundNote === 'string' && req.body.refundNote.trim()
      ? req.body.refundNote.trim().slice(0, 240)
      : 'Manual refund settled by restaurant.';

    const updated = await Booking.findOneAndUpdate(
      {
        _id: existing._id,
        restaurantId: restaurant._id,
        refundStatus: { $in: ['manual_refund_required', 'refund_failed'] },
      },
      {
        $set: {
          refundStatus: 'refunded',
          refundId: refInput || existing.refundId || `manual_refund_${Date.now()}`,
          refundNote: noteInput,
          refundUpdatedAt: now,
        },
      },
      { new: true }
    )
      .populate('tableIds', 'tableName seats operationalStatus')
      .lean();

    if (!updated) {
      return res.status(409).json({ error: 'Refund state changed concurrently.' });
    }

    return res.json({
      success: true,
      message: 'Manual refund settlement recorded.',
      booking: sanitizeStaffBooking(updated),
    });
  } catch (error) {
    console.error('[Refund] markManualRefundCompleted error:', error);
    return res.status(500).json({ error: 'Failed to record manual refund.' });
  }
};
