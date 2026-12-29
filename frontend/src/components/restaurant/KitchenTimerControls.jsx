import { useState } from 'react';
import { Clock, Plus, CheckCircle, Play, AlertCircle, X } from 'lucide-react';
import { usePreparationTimer } from '@/hooks/usePreparationTimer';

const QUICK_EXTENSIONS = [2, 5, 10];

export default function KitchenTimerControls({
  booking,
  busy = false,
  mode = 'scheduled', // 'scheduled' | 'preparing'
  startButtonLabel = 'Start Preparing',
  onStartPreparation,
  onExtendPreparation,
  onMarkReady,
  onCancel,
}) {
  const [customStartOpen, setCustomStartOpen] = useState(false);
  const [customStartMins, setCustomStartMins] = useState(
    String(booking?.preparation?.initialEstimatedMinutes || booking?.maxPrepTimeMinutes || 15)
  );
  const [customExtOpen, setCustomExtOpen] = useState(false);
  const [customExtMins, setCustomExtMins] = useState('15');
  const [customExtReason, setCustomExtReason] = useState('');
  const [localError, setLocalError] = useState('');
  const [localSuccess, setLocalSuccess] = useState('');
  const [submittingAction, setSubmittingAction] = useState('');

  const timer = usePreparationTimer({
    preparation: booking?.preparation,
    status: booking?.status,
    serverTime: booking?.serverTime,
  });

  const handleStart = async (useCustomOverride = false) => {
    if (busy || submittingAction) return;
    setLocalError('');
    setLocalSuccess('');
    let overrideMinutes;
    if (useCustomOverride) {
      const parsed = Number(customStartMins);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 180) {
        setLocalError('Estimated preparation minutes must be a whole number from 1 to 180.');
        return;
      }
      overrideMinutes = parsed;
    }
    setSubmittingAction('start');
    try {
      const res = await onStartPreparation?.(booking._id, overrideMinutes);
      if (res && !res.ok && res.error) {
        setLocalError(res.error);
      } else {
        setCustomStartOpen(false);
      }
    } finally {
      setSubmittingAction('');
    }
  };

  const handleExtend = async (mins, reason = '') => {
    if (busy || submittingAction) return;
    setLocalError('');
    setLocalSuccess('');
    const num = Number(mins);
    if (!Number.isInteger(num) || num < 1 || num > 60) {
      setLocalError('Extension must be a whole number between 1 and 60 minutes.');
      return;
    }
    setSubmittingAction(`ext-${num}`);
    try {
      const res = await onExtendPreparation?.(booking._id, num, reason);
      if (res?.ok) {
        setLocalSuccess(`Added +${num} min`);
        setCustomExtOpen(false);
        setCustomExtReason('');
        setTimeout(() => setLocalSuccess(''), 3000);
      } else if (res?.error) {
        setLocalError(res.error);
      }
    } finally {
      setSubmittingAction('');
    }
  };

  const handleReady = async () => {
    if (busy || submittingAction) return;
    setLocalError('');
    setSubmittingAction('ready');
    try {
      await onMarkReady?.(booking._id);
    } finally {
      setSubmittingAction('');
    }
  };

  const isLocked = busy || Boolean(submittingAction);

  if (mode === 'scheduled') {
    const defaultMins = booking?.preparation?.initialEstimatedMinutes || booking?.maxPrepTimeMinutes || 15;
    return (
      <div className="space-y-2.5 pt-1">
        <div className="flex items-center justify-between text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
          <span className="text-slate-600 font-semibold flex items-center gap-1.5">
            <Clock size={13} className="text-orange-600" /> Auto Est. Prep Time
          </span>
          <span className="font-black text-slate-900">{defaultMins} mins</span>
        </div>

        {customStartOpen && (
          <div className="bg-orange-50/70 border border-orange-200 rounded-xl p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor={`start-est-${booking._id}`} className="text-[11px] font-bold text-orange-900">
                Override Estimate (1–180 min)
              </label>
              <button
                type="button"
                onClick={() => setCustomStartOpen(false)}
                className="text-gray-400 hover:text-gray-700"
                aria-label="Close custom start time"
              >
                <X size={13} />
              </button>
            </div>
            <div className="flex gap-2">
              <input
                id={`start-est-${booking._id}`}
                type="number"
                min="1"
                max="180"
                step="1"
                value={customStartMins}
                onChange={(e) => setCustomStartMins(e.target.value)}
                className="w-24 px-2.5 py-1.5 text-xs border border-orange-300 rounded-lg bg-white font-bold"
              />
              <button
                type="button"
                disabled={isLocked}
                onClick={() => handleStart(true)}
                className="flex-1 text-xs font-bold px-3 py-1.5 rounded-lg bg-orange-600 text-white hover:bg-orange-700 disabled:opacity-50"
              >
                Start ({customStartMins || defaultMins}m)
              </button>
            </div>
          </div>
        )}

        {localError && (
          <p className="text-[11px] font-semibold text-red-600 flex items-center gap-1">
            <AlertCircle size={12} /> {localError}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={isLocked}
            onClick={() => handleStart(false)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 text-xs font-bold px-3 py-2 bg-orange-600 text-white rounded-lg hover:bg-orange-700 transition-colors disabled:opacity-50"
          >
            <Play size={13} /> {submittingAction === 'start' ? 'Starting...' : startButtonLabel}
          </button>
          <button
            type="button"
            disabled={isLocked}
            onClick={() => setCustomStartOpen((p) => !p)}
            className="text-xs font-bold px-2.5 py-2 bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 transition-colors disabled:opacity-50"
            title="Set custom preparation minutes before starting"
          >
            {customStartOpen ? 'Close' : 'Set Mins'}
          </button>
          {onCancel && (
            <button
              type="button"
              disabled={isLocked}
              onClick={() => onCancel(booking._id)}
              className="text-xs font-bold px-3 py-2 bg-red-50 text-red-600 rounded-lg hover:bg-red-100 transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
          )}
        </div>
      </div>
    );
  }

  // Active 'preparing' kitchen timer controls
  return (
    <div className="space-y-2.5 pt-1">
      {/* Authoritative Server Timer Readout */}
      <div
        className={`rounded-xl p-3 border flex items-center justify-between gap-3 ${
          timer.isAtZero
            ? 'bg-amber-50 border-amber-300'
            : 'bg-zinc-900 border-zinc-800 text-white'
        }`}
      >
        <div>
          <p className={`text-[10px] font-bold uppercase tracking-wider ${timer.isAtZero ? 'text-amber-800' : 'text-zinc-400'}`}>
            {timer.isAtZero ? 'Timer Reached 00:00 · Still Preparing' : 'Est. Remaining Time'}
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px]">
            <span className={timer.isAtZero ? 'text-amber-900 font-semibold' : 'text-zinc-300'}>
              Initial: {timer.initialMinutes}m
            </span>
            {timer.addedMinutes > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-orange-500/20 text-orange-400 font-bold border border-orange-500/30">
                +{timer.addedMinutes}m added
              </span>
            )}
          </div>
        </div>
        <div
          className={`font-mono text-2xl font-black tracking-tight tabular-nums ${
            timer.isAtZero ? 'text-amber-700' : 'text-orange-400'
          }`}
        >
          {timer.formattedMMSS}
        </div>
      </div>

      {/* Quick Time Extensions + Custom */}
      <div className="flex flex-wrap items-center gap-1.5">
        {QUICK_EXTENSIONS.map((m) => (
          <button
            key={m}
            type="button"
            disabled={isLocked}
            onClick={() => handleExtend(m)}
            className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1.5 rounded-lg bg-orange-50 text-orange-800 border border-orange-200 hover:bg-orange-100 transition-colors disabled:opacity-50"
          >
            <Plus size={12} /> {m} min
          </button>
        ))}
        <button
          type="button"
          disabled={isLocked}
          onClick={() => {
            setCustomExtOpen((p) => !p);
            setLocalError('');
          }}
          className="text-xs font-bold px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200 transition-colors disabled:opacity-50 ml-auto"
        >
          {customExtOpen ? 'Close' : 'Custom time'}
        </button>
      </div>

      {customExtOpen && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label htmlFor={`ext-mins-${booking._id}`} className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                Minutes (1–60)
              </label>
              <input
                id={`ext-mins-${booking._id}`}
                type="number"
                min="1"
                max="60"
                step="1"
                value={customExtMins}
                onChange={(e) => setCustomExtMins(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-bold"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor={`ext-reason-${booking._id}`} className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                Internal Note (not shown to guest)
              </label>
              <input
                id={`ext-reason-${booking._id}`}
                type="text"
                maxLength={200}
                placeholder="e.g., Searing extra batch"
                value={customExtReason}
                onChange={(e) => setCustomExtReason(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={isLocked}
              onClick={() => handleExtend(customExtMins, customExtReason)}
              className="text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-900 text-white hover:bg-primary transition-colors disabled:opacity-50"
            >
              {submittingAction.startsWith('ext-') ? 'Adding...' : 'Add Time'}
            </button>
          </div>
        </div>
      )}

      {localError && (
        <p className="text-[11px] font-semibold text-red-600 flex items-center gap-1">
          <AlertCircle size={12} /> {localError}
        </p>
      )}
      {localSuccess && (
        <p className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
          <CheckCircle size={12} /> {localSuccess}
        </p>
      )}

      <button
        type="button"
        disabled={isLocked}
        onClick={handleReady}
        className="w-full inline-flex items-center justify-center gap-1.5 text-xs font-bold px-3 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition-colors disabled:opacity-50"
      >
        <CheckCircle size={14} /> {submittingAction === 'ready' ? 'Marking Ready...' : 'Mark Ready to Serve'}
      </button>
    </div>
  );
}

