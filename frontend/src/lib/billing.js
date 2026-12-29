const DEFAULT_ADVANCE_PCT = 30;

export function roundCurrency(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

export function formatInr(value) {
  return `₹${roundCurrency(value).toFixed(2)}`;
}

/**
 * Mirrors server paise calculation cleanly for UI display while
 * POST /api/bookings/billing-preview remains authoritative on submission.
 */
export function computeBillingPreview(subtotalInr, billingSettings = null, tipAmountInr = 0) {
  const settings = billingSettings && typeof billingSettings === 'object' ? billingSettings : {};
  const gstCfg = settings.gst || {};
  const scCfg = settings.serviceCharge || {};
  const tipCfg = settings.tipping || {};
  const advCfg = settings.advancePayment || {};
  const additionalList = Array.isArray(settings.additionalCharges) ? settings.additionalCharges : [];

  const subtotalPaise = Math.max(0, Math.round((Number(subtotalInr || 0) + Number.EPSILON) * 100));
  const gstPct = gstCfg.enabled ? Number(gstCfg.percentage || 0) : 0;
  const gstPaise = gstCfg.enabled && gstPct > 0 && subtotalPaise > 0
    ? Math.round(subtotalPaise * (gstPct / 100))
    : 0;

  let servicePaise = 0;
  if (scCfg.enabled && Number(scCfg.value || 0) > 0 && subtotalPaise > 0) {
    servicePaise = scCfg.type === 'fixed'
      ? Math.round((Number(scCfg.value) + Number.EPSILON) * 100)
      : Math.round(subtotalPaise * (Number(scCfg.value) / 100));
  }

  const appliedAdditional = [];
  let addTotalPaise = 0;
  for (const ch of additionalList) {
    if (!ch || ch.enabled === false) continue;
    const chVal = Number(ch.value || 0);
    const chPaise = subtotalPaise > 0 && chVal > 0
      ? (ch.type === 'percentage'
          ? Math.round(subtotalPaise * (chVal / 100))
          : Math.round((chVal + Number.EPSILON) * 100))
      : 0;
    addTotalPaise += chPaise;
    appliedAdditional.push({
      name: ch.name,
      type: ch.type === 'percentage' ? 'percentage' : 'fixed',
      value: chVal,
      amount: Math.round(chPaise) / 100,
    });
  }

  const tipEnabled = Boolean(tipCfg.enabled);
  const safeTip = tipEnabled && Number(tipAmountInr) > 0 ? roundCurrency(tipAmountInr) : 0;
  const tipPaise = Math.round((safeTip + Number.EPSILON) * 100);

  const advType = advCfg.type === 'fixed' ? 'fixed' : 'percentage';
  const rawAdvVal = Number(advCfg.value);
  const advValue = Number.isFinite(rawAdvVal) && rawAdvVal >= 0
    ? (advType === 'percentage' ? Math.min(100, roundCurrency(rawAdvVal)) : roundCurrency(rawAdvVal))
    : DEFAULT_ADVANCE_PCT;

  const chargesSubtotalPaise = subtotalPaise + gstPaise + servicePaise + addTotalPaise;
  const totalPaise = chargesSubtotalPaise + tipPaise;
  let advancePaise = 0;
  if (chargesSubtotalPaise > 0) {
    advancePaise = advType === 'fixed'
      ? Math.min(chargesSubtotalPaise, Math.round((advValue + Number.EPSILON) * 100))
      : Math.round(chargesSubtotalPaise * (advValue / 100));
  }
  const remainingPaise = Math.max(0, totalPaise - advancePaise);
  const advanceLabel = advType === 'fixed'
    ? `₹${advValue.toFixed(0)} fixed advance`
    : advValue === 0
    ? '0% advance (pay at venue)'
    : advValue === 100
    ? '100% full advance'
    : `${advValue}% advance`;

  return {
    subtotal: subtotalPaise / 100,
    gstEnabled: Boolean(gstCfg.enabled),
    gstPercentage: gstPct,
    taxAmount: gstPaise / 100,
    serviceChargeEnabled: Boolean(scCfg.enabled),
    serviceChargeType: scCfg.type === 'fixed' ? 'fixed' : 'percentage',
    serviceChargeValue: Number(scCfg.value || 0),
    serviceChargeAmount: servicePaise / 100,
    additionalCharges: appliedAdditional,
    additionalChargesAmount: addTotalPaise / 100,
    tippingEnabled: tipEnabled,
    suggestedTipPercentages: Array.isArray(tipCfg.suggestedPercentages) && tipCfg.suggestedPercentages.length > 0
      ? tipCfg.suggestedPercentages
      : [5, 10, 15],
    tipAmount: tipPaise / 100,
    advanceType: advType,
    advanceValue: advValue,
    advanceLabel,
    totalAmount: totalPaise / 100,
    advanceAmount: advancePaise / 100,
    remainingAmount: remainingPaise / 100,
  };
}

export function formatRefundBadge(status) {
  const map = {
    not_required: { label: 'No Refund Required', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
    refund_initiated: { label: 'Online Refund Initiated', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
    refunded: { label: 'Refund Completed', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    manual_refund_required: { label: 'Manual Refund Required', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
    refund_failed: { label: 'Manual Refund Needed', cls: 'bg-red-50 text-red-700 border-red-200' },
  };
  return map[status] || map.not_required;
}

