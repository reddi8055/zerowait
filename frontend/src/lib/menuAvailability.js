export function formatTime12h(hhmm) {
  if (typeof hhmm !== 'string' || !/^\d{2}:\d{2}$/.test(hhmm)) return '';
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr} ${period}`;
}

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

  const sched = item?.availabilitySchedule;
  if (!sched?.enabled || !sched?.startTime || !sched?.endTime) {
    return {
      isOrderable: true,
      reasonCode: 'available',
      label: 'Available',
      windowLabel: '',
      errorMessage: '',
    };
  }

  const [sh, sm] = String(sched.startTime).split(':').map(Number);
  const [eh, em] = String(sched.endTime).split(':').map(Number);
  if (!Number.isFinite(sh) || !Number.isFinite(sm) || !Number.isFinite(eh) || !Number.isFinite(em)) {
    return {
      isOrderable: true,
      reasonCode: 'available',
      label: 'Available',
      windowLabel: '',
      errorMessage: '',
    };
  }

  const startTotal = sh * 60 + sm;
  const endTotal = eh * 60 + em;
  const windowLabel = `${formatTime12h(sched.startTime)} – ${formatTime12h(sched.endTime)}`;

  let refDate = referenceTime instanceof Date ? referenceTime : new Date(referenceTime || Date.now());
  if (Number.isNaN(refDate.getTime())) refDate = new Date();
  const refTotal = refDate.getHours() * 60 + refDate.getMinutes();

  const inside = startTotal <= endTotal
    ? (refTotal >= startTotal && refTotal <= endTotal)
    : (refTotal >= startTotal || refTotal <= endTotal);

  if (!inside) {
    return {
      isOrderable: false,
      reasonCode: 'outside_hours',
      label: `Available ${windowLabel}`,
      windowLabel,
      errorMessage: `"${itemName}" is only available from ${formatTime12h(sched.startTime)} to ${formatTime12h(sched.endTime)}.`,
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

