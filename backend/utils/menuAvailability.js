function buildValidationError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * Parses strictly 24-hour "HH:MM" (or "H:MM") strings into normalized zero-padded "HH:MM" and total minutes.
 */
export function parseTimeHHMM(rawValue, label = 'Time') {
  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    throw buildValidationError(`${label} is required in HH:MM format.`);
  }
  const match = rawValue.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) {
    throw buildValidationError(`${label} must be in valid 24-hour HH:MM format.`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || hours < 0 || hours > 23 || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) {
    throw buildValidationError(`${label} must be a valid time between 00:00 and 23:59.`);
  }
  const normalized = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  return { normalized, totalMinutes: hours * 60 + minutes };
}

export function formatTime12h(hhmm) {
  if (typeof hhmm !== 'string' || !/^\d{2}:\d{2}$/.test(hhmm)) return '';
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr} ${period}`;
}

export function normalizeAvailabilitySchedule(rawSchedule) {
  let src = rawSchedule;
  if (typeof src === 'string') {
    try {
      src = JSON.parse(src);
    } catch {
      src = {};
    }
  }
  if (!src || typeof src !== 'object') {
    return { enabled: false, startTime: '', endTime: '' };
  }
  const enabled = src.enabled === true || src.enabled === 'true' || src.enabled === '1';
  const startRaw = typeof src.startTime === 'string' ? src.startTime.trim() : '';
  const endRaw = typeof src.endTime === 'string' ? src.endTime.trim() : '';
  let startTime = '';
  let endTime = '';
  try {
    if (startRaw) startTime = parseTimeHHMM(startRaw).normalized;
  } catch {
    startTime = '';
  }
  try {
    if (endRaw) endTime = parseTimeHHMM(endRaw).normalized;
  } catch {
    endTime = '';
  }
  return {
    enabled: Boolean(enabled && startTime && endTime),
    startTime,
    endTime,
  };
}

export function validateAvailabilitySchedule(rawInput) {
  let src = rawInput;
  if (typeof src === 'string') {
    if (!src.trim()) return { enabled: false, startTime: '', endTime: '' };
    try {
      src = JSON.parse(src);
    } catch {
      throw buildValidationError('availabilitySchedule must be valid JSON.');
    }
  }
  if (!src || typeof src !== 'object' || Array.isArray(src)) {
    throw buildValidationError('availabilitySchedule must be an object.');
  }

  const enabled = src.enabled === true || src.enabled === 'true' || src.enabled === '1';
  if (!enabled) {
    const startOpt = typeof src.startTime === 'string' && src.startTime.trim()
      ? parseTimeHHMM(src.startTime, 'Available From time').normalized
      : '';
    const endOpt = typeof src.endTime === 'string' && src.endTime.trim()
      ? parseTimeHHMM(src.endTime, 'Available To time').normalized
      : '';
    return { enabled: false, startTime: startOpt, endTime: endOpt };
  }

  const start = parseTimeHHMM(src.startTime, 'Available From time');
  const end = parseTimeHHMM(src.endTime, 'Available To time');
  if (start.totalMinutes === end.totalMinutes) {
    throw buildValidationError('Available From and Available To times cannot be the same.');
  }

  return {
    enabled: true,
    startTime: start.normalized,
    endTime: end.normalized,
  };
}

/**
 * Evaluates whether a menu item can be pre-ordered for `referenceTime` (reservation time or now):
 * 1) Manual `isAvailable === false` ("Sold Out") always blocks ordering immediately.
 * 2) If time-window schedule is enabled, enforces startTime..endTime (including overnight windows).
 */
export function evaluateMenuItemAvailability(item, referenceTime = new Date()) {
  const itemName = item?.name || 'Menu item';
  if (item?.isAvailable === false) {
    return {
      isOrderable: false,
      reasonCode: 'sold_out',
      label: 'Sold Out',
      windowLabel: '',
      errorMessage: `"${itemName}" is currently marked as Sold Out.`,
    };
  }

  const sched = normalizeAvailabilitySchedule(item?.availabilitySchedule);
  if (!sched.enabled) {
    return {
      isOrderable: true,
      reasonCode: 'available',
      label: 'Available',
      windowLabel: '',
      errorMessage: '',
    };
  }

  const start = parseTimeHHMM(sched.startTime, 'Available From time');
  const end = parseTimeHHMM(sched.endTime, 'Available To time');
  const windowLabel = `${formatTime12h(start.normalized)} – ${formatTime12h(end.normalized)}`;

  let refDate = referenceTime instanceof Date ? referenceTime : new Date(referenceTime || Date.now());
  if (Number.isNaN(refDate.getTime())) {
    refDate = new Date();
  }
  const refMinutes = refDate.getHours() * 60 + refDate.getMinutes();

  const insideWindow = start.totalMinutes <= end.totalMinutes
    ? (refMinutes >= start.totalMinutes && refMinutes <= end.totalMinutes)
    : (refMinutes >= start.totalMinutes || refMinutes <= end.totalMinutes);

  if (!insideWindow) {
    return {
      isOrderable: false,
      reasonCode: 'outside_hours',
      label: `Available ${windowLabel}`,
      windowLabel,
      errorMessage: `"${itemName}" is only available from ${formatTime12h(start.normalized)} to ${formatTime12h(end.normalized)}.`,
    };
  }

  return {
    isOrderable: true,
    reasonCode: 'scheduled_available',
    label: `Available ${windowLabel}`,
    windowLabel,
    errorMessage: '',
  };
}

