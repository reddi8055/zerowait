import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import { evaluateMenuItemAvailability } from './menuAvailability.js';
import { resolveItemPrepTimeMinutes } from './scheduling.js';

export const GST_RATE = 0; // Configurable per-restaurant; default disabled
export const ADVANCE_RATE = 0.30;
export const MAX_PERCENTAGE_RATE = 50;
export const MAX_ADVANCE_PERCENTAGE = 100;
export const MAX_FIXED_CHARGE = 100000;
export const MAX_ADDITIONAL_CHARGES = 10;

export function roundCurrency(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

export function toPaise(inr) {
  return Math.round((Number(inr || 0) + Number.EPSILON) * 100);
}

export function fromPaise(paise) {
  return Math.round(Number(paise || 0)) / 100;
}

export function getDefaultBillingSettings() {
  return {
    gst: { enabled: false, percentage: 0, registrationNumber: '' },
    serviceCharge: { enabled: false, type: 'percentage', value: 0 },
    additionalCharges: [],
    tipping: { enabled: false, suggestedPercentages: [5, 10, 15] },
    advancePayment: { type: 'percentage', value: 30 },
  };
}

export function normalizeBillingSettings(raw) {
  const def = getDefaultBillingSettings();
  if (!raw || typeof raw !== 'object') return def;

  const gstRaw = raw.gst && typeof raw.gst === 'object' ? raw.gst : {};
  const scRaw = raw.serviceCharge && typeof raw.serviceCharge === 'object' ? raw.serviceCharge : {};
  const tipRaw = raw.tipping && typeof raw.tipping === 'object' ? raw.tipping : {};
  const advRaw = raw.advancePayment && typeof raw.advancePayment === 'object' ? raw.advancePayment : {};
  const addRaw = Array.isArray(raw.additionalCharges) ? raw.additionalCharges : [];

  const suggested = Array.isArray(tipRaw.suggestedPercentages)
    ? [...new Set(
        tipRaw.suggestedPercentages
          .map((n) => Number(n))
          .filter((n) => Number.isFinite(n) && n > 0 && n <= MAX_PERCENTAGE_RATE)
          .map((n) => Math.round(n * 100) / 100)
      )].sort((a, b) => a - b)
    : [];

  return {
    gst: {
      enabled: Boolean(gstRaw.enabled),
      percentage: Number.isFinite(Number(gstRaw.percentage)) && Number(gstRaw.percentage) >= 0
        ? Math.min(MAX_PERCENTAGE_RATE, roundCurrency(gstRaw.percentage))
        : 0,
      registrationNumber: typeof gstRaw.registrationNumber === 'string'
        ? gstRaw.registrationNumber.replace(/[<>]/g, '').trim().slice(0, 30)
        : '',
    },
    serviceCharge: {
      enabled: Boolean(scRaw.enabled),
      type: scRaw.type === 'fixed' ? 'fixed' : 'percentage',
      value: Number.isFinite(Number(scRaw.value)) && Number(scRaw.value) >= 0
        ? roundCurrency(scRaw.value)
        : 0,
    },
    additionalCharges: addRaw
      .filter((c) => c && typeof c === 'object' && typeof c.name === 'string' && c.name.trim())
      .slice(0, MAX_ADDITIONAL_CHARGES)
      .map((c) => ({
        name: c.name.replace(/[<>]/g, '').trim().slice(0, 60),
        type: c.type === 'percentage' ? 'percentage' : 'fixed',
        value: Number.isFinite(Number(c.value)) && Number(c.value) >= 0 ? roundCurrency(c.value) : 0,
        enabled: c.enabled !== false,
      })),
    tipping: {
      enabled: Boolean(tipRaw.enabled),
      suggestedPercentages: suggested.length > 0 ? suggested : [5, 10, 15],
    },
    advancePayment: (() => {
      const advType = advRaw.type === 'fixed' ? 'fixed' : 'percentage';
      const rawVal = advRaw.value;
      const num = Number(rawVal);
      if (rawVal === undefined || rawVal === null || rawVal === '' || !Number.isFinite(num) || num < 0) {
        return { type: 'percentage', value: 30 };
      }
      return {
        type: advType,
        value: advType === 'percentage'
          ? Math.min(MAX_ADVANCE_PERCENTAGE, roundCurrency(num))
          : Math.min(MAX_FIXED_CHARGE, roundCurrency(num)),
      };
    })(),
  };
}

function assertValidRateOrFixed(value, type, label) {
  if (typeof value === 'boolean' || value === null || value === undefined || value === '') {
    const err = new Error(`${label} must be a valid number.`);
    err.statusCode = 400;
    throw err;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    const err = new Error(`${label} cannot be negative or invalid.`);
    err.statusCode = 400;
    throw err;
  }
  if (type === 'percentage' && num > MAX_PERCENTAGE_RATE) {
    const err = new Error(`${label} cannot exceed ${MAX_PERCENTAGE_RATE}%.`);
    err.statusCode = 400;
    throw err;
  }
  if (type === 'fixed' && num > MAX_FIXED_CHARGE) {
    const err = new Error(`${label} cannot exceed INR ${MAX_FIXED_CHARGE}.`);
    err.statusCode = 400;
    throw err;
  }
  return roundCurrency(num);
}

/**
 * Strictly validates restaurant billing configuration input before persisting.
 */
export function validateBillingSettingsInput(rawInput) {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    const err = new Error('billingSettings must be an object.');
    err.statusCode = 400;
    throw err;
  }

  const gstIn = rawInput.gst && typeof rawInput.gst === 'object' ? rawInput.gst : {};
  const scIn = rawInput.serviceCharge && typeof rawInput.serviceCharge === 'object' ? rawInput.serviceCharge : {};
  const tipIn = rawInput.tipping && typeof rawInput.tipping === 'object' ? rawInput.tipping : {};
  const advIn = rawInput.advancePayment && typeof rawInput.advancePayment === 'object' ? rawInput.advancePayment : null;
  const chargesIn = rawInput.additionalCharges === undefined ? [] : rawInput.additionalCharges;

  if (!Array.isArray(chargesIn)) {
    const err = new Error('additionalCharges must be an array.');
    err.statusCode = 400;
    throw err;
  }
  if (chargesIn.length > MAX_ADDITIONAL_CHARGES) {
    const err = new Error(`You can configure at most ${MAX_ADDITIONAL_CHARGES} additional charges.`);
    err.statusCode = 400;
    throw err;
  }

  const gstEnabled = Boolean(gstIn.enabled);
  const gstPctRaw = gstIn.percentage !== undefined ? gstIn.percentage : 0;
  const gstPct = assertValidRateOrFixed(gstPctRaw, 'percentage', 'GST percentage');
  const regNo = typeof gstIn.registrationNumber === 'string'
    ? gstIn.registrationNumber.replace(/[\u0000-\u001F\u007F<>]/g, '').trim()
    : '';
  if (regNo.length > 30) {
    const err = new Error('GST registration number cannot exceed 30 characters.');
    err.statusCode = 400;
    throw err;
  }

  const scEnabled = Boolean(scIn.enabled);
  const scType = scIn.type === undefined ? 'percentage' : String(scIn.type).trim();
  if (!['percentage', 'fixed'].includes(scType)) {
    const err = new Error('Service charge type must be "percentage" or "fixed".');
    err.statusCode = 400;
    throw err;
  }
  const scValRaw = scIn.value !== undefined ? scIn.value : 0;
  const scVal = assertValidRateOrFixed(scValRaw, scType, 'Service charge');

  const seenNames = new Set();
  const validatedCharges = [];
  for (const ch of chargesIn) {
    if (!ch || typeof ch !== 'object') {
      const err = new Error('Invalid additional charge entry.');
      err.statusCode = 400;
      throw err;
    }
    const name = typeof ch.name === 'string'
      ? ch.name.replace(/[\u0000-\u001F\u007F<>]/g, '').trim()
      : '';
    if (!name) {
      const err = new Error('Every additional charge requires a name.');
      err.statusCode = 400;
      throw err;
    }
    if (name.length > 60) {
      const err = new Error('Additional charge name cannot exceed 60 characters.');
      err.statusCode = 400;
      throw err;
    }
    const key = name.toLowerCase();
    if (seenNames.has(key)) {
      const err = new Error(`Duplicate additional charge name "${name}".`);
      err.statusCode = 409;
      throw err;
    }
    seenNames.add(key);

    const chType = ch.type === undefined ? 'fixed' : String(ch.type).trim();
    if (!['fixed', 'percentage'].includes(chType)) {
      const err = new Error(`Charge "${name}" type must be "fixed" or "percentage".`);
      err.statusCode = 400;
      throw err;
    }
    const chValue = assertValidRateOrFixed(ch.value ?? 0, chType, `Charge "${name}" value`);
    validatedCharges.push({
      name,
      type: chType,
      value: chValue,
      enabled: ch.enabled !== false,
    });
  }

  let suggestedPercentages = [5, 10, 15];
  if (tipIn.suggestedPercentages !== undefined) {
    if (!Array.isArray(tipIn.suggestedPercentages)) {
      const err = new Error('suggestedPercentages must be an array.');
      err.statusCode = 400;
      throw err;
    }
    const cleaned = [];
    for (const entry of tipIn.suggestedPercentages) {
      const pct = assertValidRateOrFixed(entry, 'percentage', 'Suggested tip percentage');
      if (pct <= 0) {
        const err = new Error('Suggested tip percentages must be greater than 0.');
        err.statusCode = 400;
        throw err;
      }
      cleaned.push(pct);
    }
    suggestedPercentages = [...new Set(cleaned)].sort((a, b) => a - b).slice(0, 5);
    if (suggestedPercentages.length === 0) suggestedPercentages = [5, 10, 15];
  }

  let advancePayment = { type: 'percentage', value: 30 };
  if (advIn) {
    const advType = advIn.type === undefined ? 'percentage' : String(advIn.type).trim();
    if (!['percentage', 'fixed'].includes(advType)) {
      const err = new Error('Advance payment type must be "percentage" or "fixed".');
      err.statusCode = 400;
      throw err;
    }
    const rawAdv = advIn.value !== undefined ? advIn.value : (advType === 'percentage' ? 30 : 0);
    if (typeof rawAdv === 'boolean' || rawAdv === null || rawAdv === '') {
      const err = new Error('Advance payment value must be a valid number.');
      err.statusCode = 400;
      throw err;
    }
    const advNum = Number(rawAdv);
    if (!Number.isFinite(advNum) || advNum < 0) {
      const err = new Error('Advance payment cannot be negative or invalid.');
      err.statusCode = 400;
      throw err;
    }
    if (advType === 'percentage' && advNum > MAX_ADVANCE_PERCENTAGE) {
      const err = new Error(`Advance payment percentage cannot exceed ${MAX_ADVANCE_PERCENTAGE}%.`);
      err.statusCode = 400;
      throw err;
    }
    if (advType === 'fixed' && advNum > MAX_FIXED_CHARGE) {
      const err = new Error(`Fixed advance payment cannot exceed INR ${MAX_FIXED_CHARGE}.`);
      err.statusCode = 400;
      throw err;
    }
    advancePayment = { type: advType, value: roundCurrency(advNum) };
  }

  return {
    gst: {
      enabled: gstEnabled,
      percentage: gstPct,
      registrationNumber: regNo,
    },
    serviceCharge: {
      enabled: scEnabled,
      type: scType,
      value: scVal,
    },
    additionalCharges: validatedCharges,
    tipping: {
      enabled: Boolean(tipIn.enabled),
      suggestedPercentages,
    },
    advancePayment,
  };
}

export function parseValidatedTip(rawTip, tippingEnabled = false) {
  if (rawTip === undefined || rawTip === null || rawTip === '') return 0;
  if (typeof rawTip === 'boolean') {
    const err = new Error('Tip amount must be a valid number.');
    err.statusCode = 400;
    throw err;
  }
  const num = Number(rawTip);
  if (!Number.isFinite(num) || num < 0) {
    const err = new Error('Tip amount cannot be negative or invalid.');
    err.statusCode = 400;
    throw err;
  }
  const rounded = roundCurrency(num);
  if (rounded > 0 && !tippingEnabled) {
    const err = new Error('Tipping is not enabled for this restaurant.');
    err.statusCode = 400;
    throw err;
  }
  if (rounded > MAX_FIXED_CHARGE) {
    const err = new Error(`Tip amount cannot exceed INR ${MAX_FIXED_CHARGE}.`);
    err.statusCode = 400;
    throw err;
  }
  return rounded;
}

/**
 * Reusable single source of truth for calculating restaurant bills in integer paise.
 * - Taxes (GST) are calculated strictly on food subtotal (never applied to optional tips).
 * - Preserves advance payment deducted and safely tracks overpayments without negative remaining balances.
 */
export function calculateBillingBreakdown({
  subtotal = 0,
  billingSettings = null,
  tipAmount = 0,
  advancePaid = null,
  finalCollected = 0,
  items = [],
}) {
  const settings = normalizeBillingSettings(billingSettings);
  const safeTip = parseValidatedTip(tipAmount, tipAmount > 0 ? settings.tipping.enabled : true);
  if (safeTip > 0 && !settings.tipping.enabled) {
    const err = new Error('Tipping is not enabled for this restaurant.');
    err.statusCode = 400;
    throw err;
  }

  const subtotalPaise = Math.max(0, toPaise(subtotal));
  const tipPaise = toPaise(safeTip);

  let gstPaise = 0;
  if (settings.gst.enabled && settings.gst.percentage > 0 && subtotalPaise > 0) {
    gstPaise = Math.round(subtotalPaise * (settings.gst.percentage / 100));
  }

  let serviceChargePaise = 0;
  if (settings.serviceCharge.enabled && settings.serviceCharge.value > 0 && subtotalPaise > 0) {
    serviceChargePaise = settings.serviceCharge.type === 'percentage'
      ? Math.round(subtotalPaise * (settings.serviceCharge.value / 100))
      : toPaise(settings.serviceCharge.value);
  }

  const appliedAdditional = [];
  let additionalTotalPaise = 0;
  for (const ch of settings.additionalCharges) {
    if (!ch.enabled) continue;
    const chPaise = subtotalPaise > 0 && ch.value > 0
      ? (ch.type === 'percentage'
          ? Math.round(subtotalPaise * (ch.value / 100))
          : toPaise(ch.value))
      : 0;
    additionalTotalPaise += chPaise;
    appliedAdditional.push({
      name: ch.name,
      type: ch.type,
      value: ch.value,
      amount: fromPaise(chPaise),
    });
  }

  const chargesSubtotalPaise = subtotalPaise + gstPaise + serviceChargePaise + additionalTotalPaise;
  const totalPaise = chargesSubtotalPaise + tipPaise;

  let advancePaise;
  if (advancePaid !== null && advancePaid !== undefined) {
    advancePaise = Math.max(0, toPaise(advancePaid));
  } else if (chargesSubtotalPaise <= 0) {
    advancePaise = 0;
  } else if (settings.advancePayment.type === 'fixed') {
    advancePaise = Math.min(chargesSubtotalPaise, Math.max(0, toPaise(settings.advancePayment.value)));
  } else {
    advancePaise = Math.round(chargesSubtotalPaise * (settings.advancePayment.value / 100));
  }

  const finalCollectedPaise = Math.max(0, toPaise(finalCollected));
  const totalPaidPaise = advancePaise + finalCollectedPaise;

  const remainingPaise = totalPaidPaise > totalPaise ? 0 : totalPaise - totalPaidPaise;
  const overpaidPaise = totalPaidPaise > totalPaise ? totalPaidPaise - totalPaise : 0;

  const snapshotItems = Array.isArray(items)
    ? items.map((it) => {
        const qty = Number(it.quantity || 1);
        const unitPrice = Number(it.priceAtBooking ?? it.unitPrice ?? 0);
        return {
          menuItemId: it.menuItemId || null,
          name: it.name || 'Item',
          quantity: qty,
          unitPrice: roundCurrency(unitPrice),
          lineTotal: roundCurrency(unitPrice * qty),
        };
      })
    : [];

  return {
    subtotal: fromPaise(subtotalPaise),
    taxAmount: fromPaise(gstPaise),
    serviceChargeAmount: fromPaise(serviceChargePaise),
    additionalChargesAmount: fromPaise(additionalTotalPaise),
    tipAmount: fromPaise(tipPaise),
    totalAmount: fromPaise(totalPaise),
    advanceAmount: fromPaise(advancePaise),
    finalCollectedAmount: fromPaise(finalCollectedPaise),
    remainingAmount: fromPaise(remainingPaise),
    overpaidAmount: fromPaise(overpaidPaise),
    snapshot: {
      version: 1,
      currency: 'INR',
      items: snapshotItems,
      subtotal: fromPaise(subtotalPaise),
      gst: {
        enabled: settings.gst.enabled,
        percentage: settings.gst.enabled ? settings.gst.percentage : 0,
        registrationNumber: settings.gst.enabled ? settings.gst.registrationNumber : '',
        amount: fromPaise(gstPaise),
      },
      serviceCharge: {
        enabled: settings.serviceCharge.enabled,
        type: settings.serviceCharge.type,
        value: settings.serviceCharge.enabled ? settings.serviceCharge.value : 0,
        amount: fromPaise(serviceChargePaise),
      },
      additionalCharges: appliedAdditional,
      additionalChargesTotal: fromPaise(additionalTotalPaise),
      tipAmount: fromPaise(tipPaise),
      tippingEnabled: settings.tipping.enabled,
      advancePayment: {
        type: settings.advancePayment.type,
        value: settings.advancePayment.value,
        amount: fromPaise(advancePaise),
      },
      totalAmount: fromPaise(totalPaise),
      advanceAmount: fromPaise(advancePaise),
      finalCollectedAmount: fromPaise(finalCollectedPaise),
      overpaidAmount: fromPaise(overpaidPaise),
      remainingAmount: fromPaise(remainingPaise),
      isEstimated: remainingPaise > 0,
      finalizedAt: null,
    },
  };
}

/**
 * Re-computes remaining / total cleanly on an existing booking's FROZEN snapshot
 * when the customer updates optional tip or when final settlement occurs — never
 * reading the restaurant's newer GST/service settings.
 */
export function recalculateSnapshotWithTipOrPayment({
  bookingDoc,
  tipAmount = undefined,
  additionalFinalPaid = 0,
  paymentStatus = undefined,
  paymentMethod = undefined,
  finalPaymentId = undefined,
  finalizedAt = undefined,
}) {
  const existingSnap = bookingDoc.billingSnapshot && typeof bookingDoc.billingSnapshot === 'object'
    ? structuredCloneFallback(bookingDoc.billingSnapshot)
    : buildLegacyBillingSnapshot(bookingDoc);

  const subtotalPaise = toPaise(existingSnap.subtotal);
  const gstPaise = toPaise(existingSnap.gst?.amount ?? bookingDoc.taxAmount ?? 0);
  const servicePaise = toPaise(existingSnap.serviceCharge?.amount ?? bookingDoc.serviceChargeAmount ?? 0);
  const addPaise = toPaise(existingSnap.additionalChargesTotal ?? bookingDoc.additionalChargesAmount ?? 0);

  const nextTip = tipAmount !== undefined
    ? parseValidatedTip(tipAmount, tipAmount > 0 ? existingSnap.tippingEnabled !== false : true)
    : roundCurrency(existingSnap.tipAmount ?? bookingDoc.tipAmount ?? 0);

  const tipPaise = toPaise(nextTip);
  const totalPaise = subtotalPaise + gstPaise + servicePaise + addPaise + tipPaise;

  const advancePaise = toPaise(existingSnap.advanceAmount ?? bookingDoc.advanceAmount ?? 0);
  const existingFinalPaise = toPaise(existingSnap.finalCollectedAmount ?? bookingDoc.finalCollectedAmount ?? 0);
  const nextFinalPaise = existingFinalPaise + Math.max(0, toPaise(additionalFinalPaid));

  const paidTotalPaise = advancePaise + nextFinalPaise;
  const remainingPaise = paidTotalPaise > totalPaise ? 0 : totalPaise - paidTotalPaise;
  const overpaidPaise = paidTotalPaise > totalPaise ? paidTotalPaise - totalPaise : 0;

  const nextPaymentStatus = paymentStatus || (
    totalPaise <= 0 || remainingPaise <= 0
      ? (bookingDoc.paymentStatus === 'refunded' ? 'refunded' : 'paid')
      : (advancePaise > 0 ? 'partial' : (bookingDoc.paymentStatus || 'unpaid'))
  );

  const updatedSnapshot = {
    ...existingSnap,
    tipAmount: fromPaise(tipPaise),
    totalAmount: fromPaise(totalPaise),
    advanceAmount: fromPaise(advancePaise),
    finalCollectedAmount: fromPaise(nextFinalPaise),
    overpaidAmount: fromPaise(overpaidPaise),
    remainingAmount: fromPaise(remainingPaise),
    paymentStatus: nextPaymentStatus,
    ...(paymentMethod ? { paymentMethod } : {}),
    ...(finalPaymentId ? { finalPaymentId } : {}),
    isEstimated: nextPaymentStatus !== 'paid',
    ...(finalizedAt ? { finalizedAt } : {}),
  };

  return {
    tipAmount: updatedSnapshot.tipAmount,
    totalAmount: updatedSnapshot.totalAmount,
    advanceAmount: updatedSnapshot.advanceAmount,
    finalCollectedAmount: updatedSnapshot.finalCollectedAmount,
    overpaidAmount: updatedSnapshot.overpaidAmount,
    remainingAmount: updatedSnapshot.remainingAmount,
    paymentStatus: nextPaymentStatus,
    snapshot: updatedSnapshot,
  };
}

export function buildLegacyBillingSnapshot(bookingDoc) {
  const subtotal = roundCurrency(bookingDoc?.subtotal || 0);
  const gstAmount = roundCurrency(bookingDoc?.taxAmount || 0);
  const serviceAmount = roundCurrency(bookingDoc?.serviceChargeAmount || 0);
  const addAmount = roundCurrency(bookingDoc?.additionalChargesAmount || 0);
  const tipAmount = roundCurrency(bookingDoc?.tipAmount || 0);
  const totalAmount = roundCurrency(bookingDoc?.totalAmount ?? (subtotal + gstAmount + serviceAmount + addAmount + tipAmount));
  const advanceAmount = roundCurrency(bookingDoc?.advanceAmount || 0);
  const finalCollected = roundCurrency(bookingDoc?.finalCollectedAmount || 0);
  const rawPaid = advanceAmount + finalCollected;
  const remainingAmount = bookingDoc?.remainingAmount !== undefined && bookingDoc?.remainingAmount !== null
    ? Math.max(0, roundCurrency(bookingDoc.remainingAmount))
    : Math.max(0, roundCurrency(totalAmount - rawPaid));
  const overpaidAmount = Math.max(0, roundCurrency(rawPaid - totalAmount));
  const inferredStatus = bookingDoc?.paymentStatus || (totalAmount <= 0 || remainingAmount <= 0 ? 'paid' : 'partial');

  const items = Array.isArray(bookingDoc?.items)
    ? bookingDoc.items.map((it) => {
        const qty = Number(it.quantity || 1);
        const unit = roundCurrency(it.priceAtBooking || 0);
        return {
          menuItemId: it.menuItemId || null,
          name: it.name || 'Item',
          quantity: qty,
          unitPrice: unit,
          lineTotal: roundCurrency(unit * qty),
        };
      })
    : [];

  return {
    version: 1,
    currency: 'INR',
    isLegacyFallback: true,
    items,
    subtotal,
    gst: {
      enabled: gstAmount > 0,
      percentage: null,
      registrationNumber: '',
      amount: gstAmount,
    },
    serviceCharge: {
      enabled: serviceAmount > 0,
      type: 'fixed',
      value: serviceAmount,
      amount: serviceAmount,
    },
    additionalCharges: [],
    additionalChargesTotal: addAmount,
    tipAmount,
    tippingEnabled: tipAmount > 0,
    totalAmount,
    advanceAmount,
    finalCollectedAmount: inferredStatus === 'paid' && finalCollected === 0 && totalAmount > advanceAmount
      ? roundCurrency(totalAmount - advanceAmount)
      : finalCollected,
    overpaidAmount,
    remainingAmount,
    paymentStatus: inferredStatus,
    paymentMethod: bookingDoc?.remainingPaymentMode || bookingDoc?.paymentMode || 'demo',
    advancePaymentId: bookingDoc?.razorpayPaymentId || '',
    finalPaymentId: bookingDoc?.remainingPaymentId || '',
    isEstimated: inferredStatus !== 'paid',
    finalizedAt: bookingDoc?.remainingPaidAt || null,
  };
}

export function resolveBookingBillingSnapshot(bookingDoc) {
  if (bookingDoc?.billingSnapshot && typeof bookingDoc.billingSnapshot === 'object') {
    const snap = structuredCloneFallback(bookingDoc.billingSnapshot);
    const liveStatus = bookingDoc.paymentStatus || snap.paymentStatus || 'partial';
    const liveRem = bookingDoc.remainingAmount !== undefined && bookingDoc.remainingAmount !== null
      ? Math.max(0, roundCurrency(bookingDoc.remainingAmount))
      : roundCurrency(snap.remainingAmount || 0);
    return {
      ...snap,
      subtotal: roundCurrency(snap.subtotal ?? bookingDoc.subtotal ?? 0),
      taxAmount: roundCurrency(snap.taxAmount ?? snap.gst?.amount ?? bookingDoc.taxAmount ?? 0),
      serviceChargeAmount: roundCurrency(
        snap.serviceChargeAmount ?? snap.serviceCharge?.amount ?? bookingDoc.serviceChargeAmount ?? 0
      ),
      additionalChargesAmount: roundCurrency(
        snap.additionalChargesAmount ?? snap.additionalChargesTotal ?? bookingDoc.additionalChargesAmount ?? 0
      ),
      tipAmount: roundCurrency(snap.tipAmount ?? bookingDoc.tipAmount ?? 0),
      totalAmount: roundCurrency(snap.totalAmount ?? bookingDoc.totalAmount ?? 0),
      advanceAmount: roundCurrency(snap.advanceAmount ?? bookingDoc.advanceAmount ?? 0),
      finalCollectedAmount: roundCurrency(
        snap.finalCollectedAmount ?? bookingDoc.finalCollectedAmount ?? 0
      ),
      overpaidAmount: roundCurrency(snap.overpaidAmount ?? bookingDoc.overpaidAmount ?? 0),
      paymentStatus: liveStatus,
      remainingAmount: liveRem,
      isEstimated: liveStatus !== 'paid',
    };
  }
  const legacy = buildLegacyBillingSnapshot(bookingDoc);
  return {
    ...legacy,
    taxAmount: legacy.gst.amount,
    serviceChargeAmount: legacy.serviceCharge.amount,
    additionalChargesAmount: legacy.additionalChargesTotal,
  };
}

function structuredCloneFallback(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * Validates selected menu items against MongoDB and computes authoritative
 * subtotal, restaurant-configured GST/service/additional charges, optional tip,
 * totalAmount, advanceAmount (30%), and immutable billingSnapshot.
 */
export async function validateAndCalculateBookingPricing(
  restaurantId,
  rawItems = [],
  billingSettingsOverride = null,
  tipAmount = 0,
  bookingTime = null
) {
  if (rawItems !== undefined && !Array.isArray(rawItems)) {
    const err = new Error('Items must be an array.');
    err.statusCode = 400;
    throw err;
  }

  let billingSettings = billingSettingsOverride;
  if ((billingSettings === null || billingSettings === undefined) && restaurantId) {
    const queryOrDoc = Restaurant.findById(restaurantId);
    const rest = typeof queryOrDoc?.select === 'function'
      ? await queryOrDoc.select('billingSettings').lean()
      : await queryOrDoc;
    billingSettings = rest?.billingSettings || {};
  }

  const itemsList = rawItems || [];
  if (itemsList.length === 0) {
    const breakdown = calculateBillingBreakdown({
      subtotal: 0,
      billingSettings,
      tipAmount,
      items: [],
    });
    return {
      validatedItems: [],
      ...breakdown,
      maxPrepTimeMinutes: 0,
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
  let subtotalPaise = 0;

  for (const [idStr, qty] of qtyById.entries()) {
    const dbItem = dbItemMap.get(idStr);
    if (dbItem.restaurantId.toString() !== restaurantId.toString()) {
      const err = new Error(`Menu item "${dbItem.name}" does not belong to this restaurant.`);
      err.statusCode = 400;
      throw err;
    }
    const itemAvailability = evaluateMenuItemAvailability(dbItem, bookingTime || new Date());
    if (!itemAvailability.isOrderable) {
      const err = new Error(itemAvailability.errorMessage);
      err.statusCode = itemAvailability.reasonCode === 'sold_out' ? 409 : 400;
      throw err;
    }

    subtotalPaise += toPaise(dbItem.price) * qty;
    const itemPrepTime = resolveItemPrepTimeMinutes(dbItem);
    validatedItems.push({
      menuItemId: dbItem._id,
      name: dbItem.name,
      quantity: qty,
      priceAtBooking: roundCurrency(dbItem.price),
      prepTime: itemPrepTime,
      preparationTimeMinutes: itemPrepTime,
    });
  }

  const maxPrepTimeMinutes = validatedItems.length
    ? Math.max(...validatedItems.map((i) => resolveItemPrepTimeMinutes(i)))
    : 0;

  const breakdown = calculateBillingBreakdown({
    subtotal: fromPaise(subtotalPaise),
    billingSettings,
    tipAmount,
    items: validatedItems,
  });

  return {
    validatedItems,
    ...breakdown,
    maxPrepTimeMinutes,
  };
}
