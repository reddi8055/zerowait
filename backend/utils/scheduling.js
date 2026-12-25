export const RESERVATION_SLOT_MS = 90 * 60 * 1000; // 90 minutes dining window
export const DEFAULT_PREP_TIME_MINUTES = 20;
export const MAX_SPECIAL_INSTRUCTIONS_LEN = 250;
export const HISTORICAL_STALE_MS = 12 * 60 * 60 * 1000; // 12 hours past reservation end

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
 * based on the longest preparation duration among pre-ordered items.
 */
export function calculatePreparationSchedule(bookingTime, items = [], fallbackCreatedAt = new Date()) {
  const parsedMs = bookingTime ? new Date(bookingTime).getTime() : NaN;
  const createdMs = fallbackCreatedAt ? new Date(fallbackCreatedAt).getTime() : Date.now();
  const startMs = Number.isFinite(parsedMs) ? parsedMs : (Number.isFinite(createdMs) ? createdMs : Date.now());
  const reservationStart = new Date(startMs);
  const reservationEnd = new Date(startMs + RESERVATION_SLOT_MS);

  const hasFood = Array.isArray(items) && items.length > 0;
  const maxPrepTimeMinutes = hasFood
    ? Math.max(
        ...items.map((item) => {
          const val = Number(item?.prepTime ?? item?.preparationTimeMinutes ?? DEFAULT_PREP_TIME_MINUTES);
          return Number.isFinite(val) && val > 0 ? Math.round(val) : DEFAULT_PREP_TIME_MINUTES;
        })
      )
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
 * Computes live kitchen status, due-time highlighting, remaining minutes,
 * and backward-compatible normalization for legacy reservations (e.g. old QR-hold records).
 */
export function computeLivePreparationView(booking, now = new Date()) {
  const nowMs = now.getTime();
  const items = Array.isArray(booking.items) ? booking.items : [];
  const hasFood = items.length > 0;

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
  const inferredPaymentStatus =
    booking.paymentStatus ||
    (booking.status === 'pending'
      ? 'unpaid'
      : totalAmount <= 0 || advanceAmount >= totalAmount
      ? 'paid'
      : 'partial');

  const remainingAmount =
    booking.remainingAmount !== undefined && booking.remainingAmount !== null
      ? Math.max(0, Number(booking.remainingAmount))
      : inferredPaymentStatus === 'paid'
      ? 0
      : Math.max(0, Math.round((totalAmount - advanceAmount + Number.EPSILON) * 100) / 100);

  // Determine normalized kitchenStatus (seamlessly migrating legacy 'on_hold'/'pending' confirmed orders)
  let kitchenStatus = booking.kitchenStatus;
  if (booking.status === 'cancelled' || kitchenStatus === 'cancelled') {
    kitchenStatus = 'cancelled';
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
    // 'confirmed' with food (including old 'on_hold'/'pending' QR records) is now scheduled!
    kitchenStatus = 'scheduled';
  }

  // Historical un-started reservations older than 12h after reservationEnd are not active kitchen clutter
  const isStaleHistorical =
    kitchenStatus === 'scheduled' &&
    booking.status === 'confirmed' &&
    nowMs - resEndMs > HISTORICAL_STALE_MS;

  const isDueForPreparation =
    hasFood &&
    kitchenStatus === 'scheduled' &&
    !isStaleHistorical &&
    nowMs >= recStartMs;

  const minutesUntilReservation = Math.round((resStartMs - nowMs) / 60000);
  const minutesUntilPrep = Math.round((recStartMs - nowMs) / 60000);
  const overdueMinutes = isDueForPreparation ? Math.max(0, Math.round((nowMs - recStartMs) / 60000)) : 0;

  let kitchenCategory = 'upcoming';
  if (kitchenStatus === 'cancelled') kitchenCategory = 'cancelled';
  else if (booking.status === 'pending' || inferredPaymentStatus === 'unpaid') kitchenCategory = 'unpaid';
  else if (!hasFood) kitchenCategory = 'table_only';
  else if (kitchenStatus === 'served') kitchenCategory = 'served';
  else if (kitchenStatus === 'ready') kitchenCategory = 'ready';
  else if (kitchenStatus === 'preparing') kitchenCategory = 'preparing';
  else if (isStaleHistorical) kitchenCategory = 'historical';
  else if (isDueForPreparation) kitchenCategory = 'due_for_preparation';
  else kitchenCategory = 'upcoming';

  return {
    hasFood,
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
  };
}

