import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle,
  CreditCard,
  Plus,
  Receipt,
  Save,
  Trash2,
} from 'lucide-react';
import { API } from '@/lib/api';

function buildInitialBilling(src) {
  const raw = src && typeof src === 'object' ? src : {};
  const gst = raw.gst && typeof raw.gst === 'object' ? raw.gst : {};
  const sc = raw.serviceCharge && typeof raw.serviceCharge === 'object' ? raw.serviceCharge : {};
  const tip = raw.tipping && typeof raw.tipping === 'object' ? raw.tipping : {};
  const adv = raw.advancePayment && typeof raw.advancePayment === 'object' ? raw.advancePayment : {};
  const additional = Array.isArray(raw.additionalCharges) ? raw.additionalCharges : [];

  return {
    gst: {
      enabled: Boolean(gst.enabled),
      percentage: gst.enabled ? (gst.percentage ?? 0) : (gst.percentage > 0 ? gst.percentage : 5),
      registrationNumber: gst.registrationNumber || '',
    },
    serviceCharge: {
      enabled: Boolean(sc.enabled),
      type: sc.type === 'fixed' ? 'fixed' : 'percentage',
      value: sc.enabled ? (sc.value ?? 0) : (sc.value > 0 ? sc.value : 5),
    },
    additionalCharges: additional.map((c) => ({
      name: c.name || '',
      type: c.type === 'percentage' ? 'percentage' : 'fixed',
      value: Number(c.value || 0),
      enabled: c.enabled !== false,
    })),
    tipping: {
      enabled: Boolean(tip.enabled),
      suggestedPercentagesText: Array.isArray(tip.suggestedPercentages) && tip.suggestedPercentages.length > 0
        ? tip.suggestedPercentages.join(', ')
        : '5, 10, 15',
    },
    advancePayment: {
      type: adv.type === 'fixed' ? 'fixed' : 'percentage',
      value: adv.value !== undefined && adv.value !== null ? adv.value : 30,
    },
  };
}

export default function RestaurantBillingSettingsSection({ restaurant, onUpdated }) {
  const [form, setForm] = useState(() => buildInitialBilling(restaurant?.billingSettings));
  const [newCharge, setNewCharge] = useState({ name: '', type: 'fixed', value: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    let active = true;
    fetch(`${API}/api/restaurants/mine/billing-settings`, { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.billingSettings) {
          setForm(buildInitialBilling(data.billingSettings));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const parseSuggestedPercentages = () => {
    const tokens = String(form.tipping.suggestedPercentagesText || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (tokens.length === 0) return [5, 10, 15];
    const nums = [];
    for (const tok of tokens) {
      const n = Number(tok);
      if (!Number.isFinite(n) || n <= 0 || n > 50) {
        throw new Error('Each suggested tip percentage must be a number between 1 and 50.');
      }
      nums.push(Math.round(n * 100) / 100);
    }
    return [...new Set(nums)].sort((a, b) => a - b).slice(0, 5);
  };

  const handleAddCharge = () => {
    setError('');
    setSuccessMsg('');
    const name = newCharge.name.trim();
    if (!name) {
      setError('Enter a name for the additional charge (e.g., Packaging Fee).');
      return;
    }
    const exists = form.additionalCharges.some((c) => c.name.trim().toLowerCase() === name.toLowerCase());
    if (exists) {
      setError(`A charge named "${name}" already exists.`);
      return;
    }
    const val = Number(newCharge.value);
    if (newCharge.value === '' || !Number.isFinite(val) || val < 0) {
      setError('Additional charge value must be zero or a positive number.');
      return;
    }
    if (newCharge.type === 'percentage' && val > 50) {
      setError('Percentage additional charge cannot exceed 50%.');
      return;
    }
    if (form.additionalCharges.length >= 10) {
      setError('Maximum 10 additional charges allowed.');
      return;
    }

    setForm((prev) => ({
      ...prev,
      additionalCharges: [
        ...prev.additionalCharges,
        { name, type: newCharge.type, value: val, enabled: true },
      ],
    }));
    setNewCharge({ name: '', type: 'fixed', value: '' });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    const gstPct = Number(form.gst.percentage);
    if (form.gst.enabled && (!Number.isFinite(gstPct) || gstPct < 0 || gstPct > 50)) {
      setError('GST percentage must be between 0% and 50%.');
      return;
    }
    const scVal = Number(form.serviceCharge.value);
    if (
      form.serviceCharge.enabled &&
      (!Number.isFinite(scVal) || scVal < 0 || (form.serviceCharge.type === 'percentage' && scVal > 50))
    ) {
      setError(
        form.serviceCharge.type === 'percentage'
          ? 'Service charge percentage must be between 0% and 50%.'
          : 'Fixed service charge must be zero or a positive amount.'
      );
      return;
    }

    let suggestedPercentages;
    try {
      suggestedPercentages = parseSuggestedPercentages();
    } catch (err) {
      setError(err.message);
      return;
    }

    const advVal = Number(form.advancePayment.value);
    if (
      form.advancePayment.value === '' ||
      !Number.isFinite(advVal) ||
      advVal < 0 ||
      (form.advancePayment.type === 'percentage' && advVal > 100)
    ) {
      setError(
        form.advancePayment.type === 'percentage'
          ? 'Advance payment percentage must be between 0% and 100%.'
          : 'Fixed advance deposit must be zero or a positive amount.'
      );
      return;
    }

    setSaving(true);
    try {
      const payload = {
        gst: {
          enabled: Boolean(form.gst.enabled),
          percentage: form.gst.enabled ? gstPct : 0,
          registrationNumber: form.gst.registrationNumber.trim(),
        },
        serviceCharge: {
          enabled: Boolean(form.serviceCharge.enabled),
          type: form.serviceCharge.type,
          value: form.serviceCharge.enabled ? scVal : 0,
        },
        additionalCharges: form.additionalCharges.map((c) => ({
          name: c.name.trim(),
          type: c.type,
          value: Number(c.value || 0),
          enabled: Boolean(c.enabled),
        })),
        tipping: {
          enabled: Boolean(form.tipping.enabled),
          suggestedPercentages,
        },
        advancePayment: {
          type: form.advancePayment.type,
          value: advVal,
        },
      };

      const res = await fetch(`${API}/api/restaurants/mine/billing-settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || 'Failed to save billing settings.');
        return;
      }
      if (data.billingSettings) {
        setForm(buildInitialBilling(data.billingSettings));
        onUpdated?.(data.billingSettings);
      }
      setSuccessMsg(data?.message || 'Billing settings saved successfully.');
    } catch {
      setError('Network error while saving billing settings.');
    } finally {
      setSaving(false);
    }
  };

  // Sample calculation preview for ₹1,000 order
  const sampleSubtotal = 1000;
  const sampleGst = form.gst.enabled ? Math.round(sampleSubtotal * (Number(form.gst.percentage || 0) / 100) * 100) / 100 : 0;
  const sampleService = form.serviceCharge.enabled
    ? form.serviceCharge.type === 'percentage'
      ? Math.round(sampleSubtotal * (Number(form.serviceCharge.value || 0) / 100) * 100) / 100
      : Number(form.serviceCharge.value || 0)
    : 0;
  const sampleAdditional = form.additionalCharges.reduce((sum, c) => {
    if (!c.enabled) return sum;
    return sum + (c.type === 'percentage' ? Math.round(sampleSubtotal * (Number(c.value || 0) / 100) * 100) / 100 : Number(c.value || 0));
  }, 0);
  const sampleTotal = sampleSubtotal + sampleGst + sampleService + sampleAdditional;
  const advValNum = Math.max(0, Number(form.advancePayment.value || 0));
  const sampleAdvance = form.advancePayment.type === 'fixed'
    ? Math.min(sampleTotal, advValNum)
    : Math.round(sampleTotal * (Math.min(100, advValNum) / 100) * 100) / 100;
  const sampleAdvanceLabel = form.advancePayment.type === 'fixed'
    ? `Fixed Advance (₹${advValNum.toFixed(0)})`
    : `${Math.min(100, advValNum)}% Advance`;

  return (
    <form onSubmit={handleSave} className="space-y-5">
      {error && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold border bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]">
          <AlertCircle size={17} className="shrink-0" /> <span>{error}</span>
        </div>
      )}
      {successMsg && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold border bg-[#F0FDF4] border-[#BBF7D0] text-[#16A34A]">
          <CheckCircle size={17} className="shrink-0" /> <span>{successMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 space-y-5">
          {/* A. GST */}
          <section className="rp-card p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[var(--rp-text)] flex items-center gap-2">
                  <Receipt size={18} className="text-[#F97316]" /> GST Configuration
                </h2>
                <p className="text-xs text-[var(--rp-text-secondary)] mt-0.5">
                  Optional — enable only if your restaurant charges GST on food orders. Tips are never taxed.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-bold text-[var(--rp-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.gst.enabled}
                  onChange={(e) => setForm((p) => ({ ...p, gst: { ...p.gst, enabled: e.target.checked } }))}
                  className="w-4 h-4 accent-[#F97316]"
                />
                Enable GST
              </label>
            </div>

            {form.gst.enabled && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--rp-border)]">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-[var(--rp-text-secondary)] mb-1">
                    GST Percentage (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="50"
                    step="0.1"
                    value={form.gst.percentage}
                    onChange={(e) => setForm((p) => ({ ...p, gst: { ...p.gst, percentage: e.target.value } }))}
                    className="w-full px-3 py-2 border border-[var(--rp-border)] rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-[var(--rp-text-secondary)] mb-1">
                    GST Registration Number / GSTIN (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={30}
                    placeholder="e.g. 29ABCDE1234F1Z5"
                    value={form.gst.registrationNumber}
                    onChange={(e) => setForm((p) => ({ ...p, gst: { ...p.gst, registrationNumber: e.target.value } }))}
                    className="w-full px-3 py-2 border border-[var(--rp-border)] rounded-xl text-sm"
                  />
                </div>
              </div>
            )}
          </section>

          {/* B. Service Charge */}
          <section className="rp-card p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[var(--rp-text)]">Service Charge</h2>
                <p className="text-xs text-[var(--rp-text-secondary)] mt-0.5">
                  Configure a percentage or flat service fee if your restaurant applies one.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-bold text-[var(--rp-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.serviceCharge.enabled}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, serviceCharge: { ...p.serviceCharge, enabled: e.target.checked } }))
                  }
                  className="w-4 h-4 accent-[#F97316]"
                />
                Enable Service Charge
              </label>
            </div>

            {form.serviceCharge.enabled && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--rp-border)]">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-[var(--rp-text-secondary)] mb-1">
                    Charge Type
                  </label>
                  <select
                    value={form.serviceCharge.type}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, serviceCharge: { ...p.serviceCharge, type: e.target.value } }))
                    }
                    className="w-full px-3 py-2 border border-[var(--rp-border)] rounded-xl text-sm bg-white"
                  >
                    <option value="percentage">Percentage (%)</option>
                    <option value="fixed">Fixed Amount (₹)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-[var(--rp-text-secondary)] mb-1">
                    {form.serviceCharge.type === 'percentage' ? 'Percentage (%)' : 'Flat Amount (₹)'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    max={form.serviceCharge.type === 'percentage' ? '50' : '100000'}
                    step="0.5"
                    value={form.serviceCharge.value}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, serviceCharge: { ...p.serviceCharge, value: e.target.value } }))
                    }
                    className="w-full px-3 py-2 border border-[var(--rp-border)] rounded-xl text-sm"
                  />
                </div>
              </div>
            )}
          </section>

          {/* C. Other Named Additional Charges */}
          <section className="rp-card p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-[var(--rp-text)]">Other Named Charges</h2>
              <p className="text-xs text-[var(--rp-text-secondary)] mt-0.5">
                Optional custom charges (e.g., Packaging Fee, Kitchen Convenience Fee). Shown clearly to customers.
              </p>
            </div>

            {form.additionalCharges.length > 0 && (
              <div className="divide-y divide-[var(--rp-border)] border border-[var(--rp-border)] rounded-xl">
                {form.additionalCharges.map((ch, idx) => (
                  <div key={`${ch.name}-${idx}`} className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={ch.enabled}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            additionalCharges: p.additionalCharges.map((item, i) =>
                              i === idx ? { ...item, enabled: e.target.checked } : item
                            ),
                          }))
                        }
                        className="w-4 h-4 accent-[#F97316]"
                        aria-label={`Toggle ${ch.name}`}
                      />
                      <span className="font-bold text-[var(--rp-text)]">{ch.name}</span>
                      <span className="px-2 py-0.5 rounded-full bg-[var(--rp-muted-surface)] text-[var(--rp-text-secondary)] font-semibold">
                        {ch.type === 'percentage' ? `${ch.value}%` : `₹${Number(ch.value).toFixed(2)}`}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((p) => ({
                          ...p,
                          additionalCharges: p.additionalCharges.filter((_, i) => i !== idx),
                        }))
                      }
                      aria-label={`Remove ${ch.name}`}
                      className="p-1.5 rounded-lg text-[#DC2626] hover:bg-[#FEF2F2]"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-[var(--rp-border)]">
              <input
                type="text"
                placeholder="Charge name (e.g. Packaging)"
                value={newCharge.name}
                onChange={(e) => setNewCharge((p) => ({ ...p, name: e.target.value }))}
                className="sm:col-span-2 px-3 py-2 border border-[var(--rp-border)] rounded-xl text-xs"
              />
              <select
                value={newCharge.type}
                onChange={(e) => setNewCharge((p) => ({ ...p, type: e.target.value }))}
                className="px-2.5 py-2 border border-[var(--rp-border)] rounded-xl text-xs bg-white"
              >
                <option value="fixed">Fixed (₹)</option>
                <option value="percentage">Percent (%)</option>
              </select>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  placeholder="Value"
                  value={newCharge.value}
                  onChange={(e) => setNewCharge((p) => ({ ...p, value: e.target.value }))}
                  className="w-full px-2.5 py-2 border border-[var(--rp-border)] rounded-xl text-xs"
                />
                <button
                  type="button"
                  onClick={handleAddCharge}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-[#F97316] shrink-0"
                >
                  <Plus size={14} /> Add
                </button>
              </div>
            </div>
          </section>

          {/* D. Optional Customer Tip */}
          <section className="rp-card p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[var(--rp-text)] flex items-center gap-2">
                  <CreditCard size={18} className="text-[#F97316]" /> Optional Customer Tipping
                </h2>
                <p className="text-xs text-[var(--rp-text-secondary)] mt-0.5">
                  Customers can leave an optional tip (default ₹0). Tips are never auto-added or taxed.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-bold text-[var(--rp-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.tipping.enabled}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, tipping: { ...p.tipping, enabled: e.target.checked } }))
                  }
                  className="w-4 h-4 accent-[#F97316]"
                />
                Allow Tips
              </label>
            </div>

            {form.tipping.enabled && (
              <div className="pt-2 border-t border-[var(--rp-border)]">
                <label className="block text-[11px] font-bold uppercase text-[var(--rp-text-secondary)] mb-1">
                  Suggested Tip Percentages (comma-separated, max 5)
                </label>
                <input
                  type="text"
                  placeholder="5, 10, 15"
                  value={form.tipping.suggestedPercentagesText}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      tipping: { ...p.tipping, suggestedPercentagesText: e.target.value },
                    }))
                  }
                  className="w-full px-3 py-2 border border-[var(--rp-border)] rounded-xl text-sm"
                />
              </div>
            )}
          </section>

          {/* E. Advance Payment Policy Decided by Restaurant */}
          <section className="rp-card p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-[var(--rp-text)] flex items-center gap-2">
                <CreditCard size={18} className="text-[#F97316]" /> Customer Advance Payment Policy
              </h2>
              <p className="text-xs text-[var(--rp-text-secondary)] mt-0.5">
                Decide how much advance customers pay online at booking time (0% = pay full bill at restaurant, up to 100% = full advance).
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[0, 20, 30, 50, 100].map((pct) => {
                const isSelected = form.advancePayment.type === 'percentage' && Number(form.advancePayment.value) === pct;
                return (
                  <button
                    key={pct}
                    type="button"
                    onClick={() =>
                      setForm((p) => ({ ...p, advancePayment: { type: 'percentage', value: pct } }))
                    }
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      isSelected
                        ? 'bg-[#FFF7ED] border-[#F97316] text-[#EA580C]'
                        : 'bg-white border-[var(--rp-border)] text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)]'
                    }`}
                  >
                    {pct === 0 ? '0% (Pay at Venue)' : pct === 100 ? '100% (Full Pay)' : `${pct}% Advance`}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--rp-border)]">
              <div>
                <label className="block text-[11px] font-bold uppercase text-[var(--rp-text-secondary)] mb-1">
                  Advance Type
                </label>
                <select
                  value={form.advancePayment.type}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      advancePayment: {
                        type: e.target.value,
                        value: e.target.value === 'fixed' ? 200 : 30,
                      },
                    }))
                  }
                  className="w-full px-3 py-2 border border-[var(--rp-border)] rounded-xl text-sm bg-white"
                >
                  <option value="percentage">Percentage of Bill (%)</option>
                  <option value="fixed">Fixed Deposit (₹)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-[var(--rp-text-secondary)] mb-1">
                  {form.advancePayment.type === 'percentage' ? 'Advance Percentage (0–100%)' : 'Fixed Advance Amount (₹)'}
                </label>
                <input
                  type="number"
                  min="0"
                  max={form.advancePayment.type === 'percentage' ? '100' : '100000'}
                  step="1"
                  value={form.advancePayment.value}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      advancePayment: { ...p.advancePayment, value: e.target.value },
                    }))
                  }
                  className="w-full px-3 py-2 border border-[var(--rp-border)] rounded-xl text-sm"
                />
              </div>
            </div>
          </section>
        </div>

        {/* Live Example Breakdown Sidebar */}
        <div className="space-y-4">
          <div className="rp-card p-5 space-y-3 sticky top-24">
            <h3 className="text-sm font-bold text-[var(--rp-text)]">Sample Bill Preview (₹1,000 order)</h3>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between text-[var(--rp-text-secondary)]">
                <span>Food Subtotal</span>
                <span>₹{sampleSubtotal.toFixed(2)}</span>
              </div>
              {form.gst.enabled && (
                <div className="flex justify-between text-[var(--rp-text-secondary)]">
                  <span>GST ({Number(form.gst.percentage || 0)}%)</span>
                  <span>₹{sampleGst.toFixed(2)}</span>
                </div>
              )}
              {form.serviceCharge.enabled && (
                <div className="flex justify-between text-[var(--rp-text-secondary)]">
                  <span>Service Charge</span>
                  <span>₹{sampleService.toFixed(2)}</span>
                </div>
              )}
              {sampleAdditional > 0 && (
                <div className="flex justify-between text-[var(--rp-text-secondary)]">
                  <span>Additional Charges</span>
                  <span>₹{sampleAdditional.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-sm text-[var(--rp-text)] pt-2 border-t border-[var(--rp-border)]">
                <span>Estimated Total (excl. tip)</span>
                <span>₹{sampleTotal.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-[#EA580C] font-semibold">
                <span>{sampleAdvanceLabel}</span>
                <span>₹{sampleAdvance.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-[var(--rp-text-secondary)]">
                <span>Balance Due Later</span>
                <span>₹{Math.max(0, sampleTotal - sampleAdvance).toFixed(2)}</span>
              </div>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl rp-btn-primary text-sm font-bold disabled:opacity-50"
            >
              <Save size={16} /> {saving ? 'Saving Billing Settings...' : 'Save Billing Settings'}
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}

