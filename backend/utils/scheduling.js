export const RESERVATION_SLOT_MS = 90 * 60 * 1000; // 90 minutes dining window
export const DEFAULT_PREP_TIME_MINUTES = 15; // Backward-compatible default for legacy items
export const MIN_PREP_TIME_MINUTES = 1;
export const MAX_PREP_TIME_MINUTES = 180;
export const MAX_EXTENSION_MINUTES = 60;
export const MAX_SPECIAL_INSTRUCTIONS_LEN = 250;
export const MAX_EXTENSION_REASON_LEN = 200;
export const HISTORICAL_STALE_MS = 12 * 60 * 60 * 1000; // 12 hours past reservation end

/**
 * Resolves stored or legacy item preparation duration in minutes (default 15 mins).
 */
export function resolveItemPrepTimeMinutes(item) {
  const raw = item?.preparationTimeMinutes ?? item?.prepTime;
  const num = Number(raw);
  if (Number.isInteger(num) && num >= MIN_PREP_TIME_MINUTES && num <= MAX_PREP_TIME_MINUTES) {
    return num;
  }
  if (Number.isFinite(num) && num >= MIN_PREP_TIME_MINUTES && num <= MAX_PREP_TIME_MINUTES) {
    return Math.round(num);
  }
  return DEFAULT_PREP_TIME_MINUTES;
}

/**
 * Strictly validates restaurant-controlled item preparation time (1–180 integer minutes).
 */
export function validatePrepTimeMinutes(rawValue, { required = true } = {}) {
  if (rawValue === undefined || rawValue === null || rawValue === '' || typeof rawValue === 'boolean') {
    if (!required) return null;
    const err = new Error('Preparation time (in minutes) is required.');
    err.statusCode = 400;
    throw err;
  }
  const num = Number(rawValue);
  if (!Number.isInteger(num) || num < MIN_PREP_TIME_MINUTES || num > MAX_PREP_TIME_MINUTES) {
    const err = new Error(
      `Preparation time must be a whole number between ${MIN_PREP_TIME_MINUTES} and ${MAX_PREP_TIME_MINUTES} minutes.`
    );
    err.statusCode = 400;
    throw err;
  }
  return num;
}

/**
 * Validates positive integer minute extensions added by authorized kitchen staff (1–60 mins).
 */
export function validateExtensionMinutes(rawValue) {
  if (rawValue === undefined || rawValue === null || rawValue === '' || typeof rawValue === 'boolean') {
    const err = new Error('Additional preparation time (in minutes) is required.');
    err.statusCode = 400;
    throw err;
  }
  const num = Number(rawValue);
  if (!Number.isInteger(num) || num < 1 || num > MAX_EXTENSION_MINUTES) {
    const err = new Error(`Additional time must be a whole number between 1 and ${MAX_EXTENSION_MINUTES} minutes.`);
    err.statusCode = 400;
    throw err;
  }
  return num;
}

/**
 * Sanitizes optional internal kitchen extension note (never returned to public/customer views).
 */
export function sanitizeExtensionReason(raw) {
  if (raw === undefined || raw === null) return '';
  return String(raw)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, MAX_EXTENSION_REASON_LEN);
}

/**
 * Sanitizes optional special food instructions (max 250 chars).
 * Strips control chars and HTML angle brackets; throws 400 if oversized.
 */
export function sanitizeSpecialInstructions(raw) {
  if (raw === undefined || raw === null) return '';
  const cleaned = String(raw)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .trim();

  if (cleaned.length > MAX_SPECIAL_INSTRUCTIONS_LEN) {
    const err = new Error(`Special food instructions cannot exceed ${MAX_SPECIAL_INSTRUCTIONS_LEN} characters.`);
    err.statusCode = 400;
    throw err;
  }
  return cleaned;
}

/**
 * Computes reservation time window and recommended preparation start time
 * based on the longest preparation duration among pre-ordered items (parallel cooking).
 */
export function calculatePreparationSchedule(bookingTime, items = [], fallbackCreatedAt = new Date()) {
  const parsedMs = bookingTime ? new Date(bookingTime).getTime() : NaN;
  const createdMs = fallbackCreatedAt ? new Date(fallbackCreatedAt).getTime() : Date.now();
  const startMs = Number.isFinite(parsedMs) ? parsedMs : (Number.isFinite(createdMs) ? createdMs : Date.now());
  const reservationStart = new Date(startMs);
  const reservationEnd = new Date(startMs + RESERVATION_SLOT_MS);

  const hasFood = Array.isArray(items) && items.length > 0;
  const maxPrepTimeMinutes = hasFood
    ? Math.max(...items.map((item) => resolveItemPrepTimeMinutes(item)))
    : 0;

  const recommendedPrepStartAt = new Date(startMs - maxPrepTimeMinutes * 60 * 1000);

  return {
    reservationStart,
    reservationEnd,
    maxPrepTimeMinutes,
    recommendedPrepStartAt,
  };
}

/**
 * Resolves approval status safely for both new and legacy bookings.
 * Historical confirmed/preparing/ready/served/completed records without approvalStatus
 * are treated as 'accepted' so historical bookings remain functional and unaffected.
 */
export function resolveApprovalStatus(booking) {
  if (booking?.approvalStatus === 'pending' || booking?.approvalStatus === 'accepted' || booking?.approvalStatus === 'rejected') {
    return booking.approvalStatus;
  }
  if (booking?.status === 'cancelled') return 'rejected';
  if (booking?.status && booking.status !== 'pending') return 'accepted';
  return 'pending';
}

/**
 * Computes server-authoritative preparation countdown state for a booking,
 * preserving full backward compatibility with legacy records lacking `booking.preparation`.
 */
export function resolveAuthoritativePreparation(booking, now = new Date(), { includeInternalExtensions = true } = {}) {
  const items = Array.isArray(booking?.items) ? booking.items : [];
  const hasFood = items.length > 0;
  const approvalStatus = resolveApprovalStatus(booking);
  const prepDoc = booking?.preparation && typeof booking.preparation === 'object' ? booking.preparation : {};
  const maxItemPrep = hasFood
    ? (Number(booking?.maxPrepTimeMinutes) > 0
        ? Math.round(Number(booking.maxPrepTimeMinutes))
        : Math.max(...items.map((i) => resolveItemPrepTimeMinutes(i))))
    : 0;

  let status = 'pending';
  if (approvalStatus === 'rejected' || booking?.status === 'cancelled') status = 'cancelled';
  else if (!hasFood) status = 'not_applicable';
  else if (approvalStatus === 'pending') status = 'pending';
  else if (booking?.status === 'completed') status = 'completed';
  else if (booking?.status === 'served' || booking?.kitchenStatus === 'served') status = 'served';
  else if (booking?.status === 'ready' || booking?.kitchenStatus === 'ready') status = 'ready';
  else if (booking?.status === 'preparing' || booking?.kitchenStatus === 'preparing') status = 'preparing';
  else status = 'accepted';

  const rawStartedAt = prepDoc.startedAt || booking?.preparationStartedAt || null;
  const startedAtDate = rawStartedAt ? new Date(rawStartedAt) : null;
  const validStartedAt = startedAtDate && !Number.isNaN(startedAtDate.getTime()) ? startedAtDate : null;

  const initialEstimatedMinutes = Number(prepDoc.initialEstimatedMinutes) > 0
    ? Math.round(Number(prepDoc.initialEstimatedMinutes))
    : maxItemPrep;

  const totalAddedMinutes = Number(prepDoc.totalAddedMinutes) > 0
    ? Math.round(Number(prepDoc.totalAddedMinutes))
    : 0;

  let estimatedReadyAt = prepDoc.estimatedReadyAt ? new Date(prepDoc.estimatedReadyAt) : null;
  if ((!estimatedReadyAt || Number.isNaN(estimatedReadyAt.getTime())) && validStartedAt && initialEstimatedMinutes > 0) {
    estimatedReadyAt = new Date(
      validStartedAt.getTime() + (initialEstimatedMinutes + totalAddedMinutes) * 60 * 1000
    );
  } else if (estimatedReadyAt && Number.isNaN(estimatedReadyAt.getTime())) {
    estimatedReadyAt = null;
  }

  const readyAt = prepDoc.readyAt || booking?.readyAt ? new Date(prepDoc.readyAt || booking.readyAt) : null;
  const servedAt = prepDoc.servedAt || booking?.servedAt ? new Date(prepDoc.servedAt || booking.servedAt) : null;
  const lastExtendedAt = prepDoc.lastExtendedAt ? new Date(prepDoc.lastExtendedAt) : null;

  const nowMs = now.getTime();
  const isActivelyPreparing = status === 'preparing';
  const remainingSeconds = isActivelyPreparing && estimatedReadyAt
    ? Math.max(0, Math.ceil((estimatedReadyAt.getTime() - nowMs) / 1000))
    : 0;

  const extensionsList = Array.isArray(prepDoc.extensions) ? prepDoc.extensions : [];
  const base = {
    status,
    startedAt: validStartedAt ? validStartedAt.toISOString() : null,
    estimatedReadyAt: estimatedReadyAt ? estimatedReadyAt.toISOString() : null,
    initialEstimatedMinutes,
    totalAddedMinutes,
    effectiveEstimatedMinutes: initialEstimatedMinutes + totalAddedMinutes,
    remainingSeconds,
    isOverdueOrFinishing: isActivelyPreparing && Boolean(estimatedReadyAt) && remainingSeconds === 0,
    readyAt: readyAt && !Number.isNaN(readyAt.getTime()) ? readyAt.toISOString() : null,
    servedAt: servedAt && !Number.isNaN(servedAt.getTime()) ? servedAt.toISOString() : null,
    lastExtendedAt: lastExtendedAt && !Number.isNaN(lastExtendedAt.getTime()) ? lastExtendedAt.toISOString() : null,
    extensionCount: extensionsList.length,
    version: Number(prepDoc.version || 0),
  };

  if (includeInternalExtensions) {
    base.extensions = extensionsList.map((ext) => ({
      addedMinutes: Number(ext.addedMinutes || 0),
      previousEstimatedReadyAt: ext.previousEstimatedReadyAt || null,
      newEstimatedReadyAt: ext.newEstimatedReadyAt || null,
      reason: ext.reason || '',
      extendedBy: ext.extendedBy || null,
      extendedAt: ext.extendedAt || null,
    }));
  }

  return base;
}

/**
 * Computes live kitchen status, due-time highlighting, remaining minutes,
 * authoritative countdown state, and backward-compatible normalization for legacy reservations.
 */
export function computeLivePreparationView(booking, now = new Date()) {
  const nowMs = now.getTime();
  const items = Array.isArray(booking.items) ? booking.items : [];
  const hasFood = items.length > 0;
  const approvalStatus = resolveApprovalStatus(booking);

  const schedule = calculatePreparationSchedule(
    booking.reservationStart || booking.bookingTime,
    items,
    booking.createdAt
  );
  const resStartMs = (booking.reservationStart ? new Date(booking.reservationStart) : schedule.reservationStart).getTime();
  const resEndMs = (booking.reservationEnd ? new Date(booking.reservationEnd) : schedule.reservationEnd).getTime();
  const prepDuration = Number(booking.maxPrepTimeMinutes) > 0
    ? Number(booking.maxPrepTimeMinutes)
    : schedule.maxPrepTimeMinutes;
  const recStart = booking.recommendedPrepStartAt
    ? new Date(booking.recommendedPrepStartAt)
    : new Date(resStartMs - prepDuration * 60 * 1000);
  const recStartMs = recStart.getTime();

  const totalAmount = Number(booking.totalAmount || 0);
  const advanceAmount = Number(booking.advanceAmount || 0);
  const finalCollected = Number(booking.finalCollectedAmount || 0);
  const inferredPaymentStatus =
    booking.paymentStatus ||
    (booking.status === 'pending'
      ? 'unpaid'
      : totalAmount <= 0 || advanceAmount + finalCollected >= totalAmount
      ? 'paid'
      : 'partial');

  const remainingAmount =
    booking.remainingAmount !== undefined && booking.remainingAmount !== null
      ? Math.max(0, Number(booking.remainingAmount))
      : inferredPaymentStatus === 'paid' || inferredPaymentStatus === 'refunded'
      ? 0
      : Math.max(0, Math.round((totalAmount - advanceAmount - finalCollected + Number.EPSILON) * 100) / 100);

  let kitchenStatus = booking.kitchenStatus;
  if (approvalStatus === 'rejected' || booking.status === 'cancelled' || kitchenStatus === 'cancelled') {
    kitchenStatus = 'cancelled';
  } else if (approvalStatus === 'pending') {
    kitchenStatus = hasFood ? 'on_hold' : 'not_applicable';
  } else if (booking.status === 'pending' || inferredPaymentStatus === 'unpaid') {
    kitchenStatus = 'not_applicable';
  } else if (!hasFood) {
    kitchenStatus = 'not_applicable';
  } else if (booking.status === 'served' || booking.status === 'completed' || kitchenStatus === 'served') {
    kitchenStatus = 'served';
  } else if (booking.status === 'ready' || kitchenStatus === 'ready') {
    kitchenStatus = 'ready';
  } else if (booking.status === 'preparing' || kitchenStatus === 'preparing') {
    kitchenStatus = 'preparing';
  } else {
    kitchenStatus = 'scheduled';
  }

  // Historical un-started reservations older than 12h after reservationEnd are not active kitchen clutter
  const isStaleHistorical =
    kitchenStatus === 'scheduled' &&
    booking.status === 'confirmed' &&
    nowMs - resEndMs > HISTORICAL_STALE_MS;

  const isDueForPreparation =
    hasFood &&
    approvalStatus === 'accepted' &&
    kitchenStatus === 'scheduled' &&
    !isStaleHistorical &&
    nowMs >= recStartMs;

  const minutesUntilReservation = Math.round((resStartMs - nowMs) / 60000);
  const minutesUntilPrep = Math.round((recStartMs - nowMs) / 60000);
  const overdueMinutes = isDueForPreparation ? Math.max(0, Math.round((nowMs - recStartMs) / 60000)) : 0;

  let kitchenCategory = 'upcoming';
  if (approvalStatus === 'rejected' || kitchenStatus === 'cancelled') kitchenCategory = 'cancelled';
  else if (approvalStatus === 'pending') kitchenCategory = 'pending_approval';
  else if (booking.status === 'pending' || inferredPaymentStatus === 'unpaid') kitchenCategory = 'unpaid';
  else if (!hasFood) kitchenCategory = 'table_only';
  else if (kitchenStatus === 'served') kitchenCategory = 'served';
  else if (kitchenStatus === 'ready') kitchenCategory = 'ready';
  else if (kitchenStatus === 'preparing') kitchenCategory = 'preparing';
  else if (isStaleHistorical) kitchenCategory = 'historical';
  else if (isDueForPreparation) kitchenCategory = 'due_for_preparation';
  else kitchenCategory = 'upcoming';

  const preparation = resolveAuthoritativePreparation(booking, now, { includeInternalExtensions: true });

  return {
    hasFood,
    approvalStatus,
    reservationStart: new Date(resStartMs),
    reservationEnd: new Date(resEndMs),
    maxPrepTimeMinutes: prepDuration,
    recommendedPrepStartAt: recStart,
    kitchenStatus,
    kitchenCategory,
    isDueForPreparation,
    isStaleHistorical,
    minutesUntilReservation,
    minutesUntilPrep,
    overdueMinutes,
    paymentStatus: inferredPaymentStatus,
    remainingAmount,
    preparation,
    serverTime: now.toISOString(),
  };
}
