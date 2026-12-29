import { motion } from 'framer-motion';

const RADIUS = 74;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export default function KitchenCountdown({
  formattedMMSS,
  progressFraction = 0,
  isAtZero = false,
  addedMinutes = 0,
  extensionPulseKey = '',
  reducedMotion = false,
}) {
  const clamped = Math.min(1, Math.max(0, Number(progressFraction) || 0));
  const strokeDashoffset = CIRCUMFERENCE * (1 - clamped);

  return (
    <div
      className="relative flex flex-col items-center justify-center p-2 select-none"
      role="timer"
      aria-label={isAtZero ? 'Kitchen putting finishing touches' : `Estimated remaining time ${formattedMMSS}`}
    >
      {/* Subtle extension orange ripple when kitchen adds extra minutes */}
      {extensionPulseKey && !reducedMotion && (
        <motion.div
          key={extensionPulseKey}
          initial={{ opacity: 0.75, scale: 0.88 }}
          animate={{ opacity: 0, scale: 1.32 }}
          transition={{ duration: 1.35, ease: 'easeOut' }}
          className="absolute inset-0 rounded-full border-2 border-orange-400/70 pointer-events-none"
        />
      )}

      {/* Soft ambient breathing halo */}
      {!reducedMotion && (
        <motion.div
          animate={{ opacity: [0.22, 0.42, 0.22], scale: [0.96, 1.03, 0.96] }}
          transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute w-40 h-40 rounded-full bg-orange-500/20 blur-2xl pointer-events-none"
        />
      )}

      <div className="relative w-44 h-44 flex items-center justify-center">
        <svg className="w-full h-full -rotate-90" viewBox="0 0 180 180" aria-hidden="true">
          <defs>
            <linearGradient id="zwTimerGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#FB923C" />
              <stop offset="100%" stopColor="#F97316" />
            </linearGradient>
          </defs>
          {/* Dark subtle track */}
          <circle
            cx="90"
            cy="90"
            r={RADIUS}
            fill="none"
            stroke="rgba(255,255,255,0.1)"
            strokeWidth="10"
          />
          {/* Smooth progress arc */}
          <motion.circle
            cx="90"
            cy="90"
            r={RADIUS}
            fill="none"
            stroke="url(#zwTimerGrad)"
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            animate={{ strokeDashoffset }}
            transition={{ duration: reducedMotion ? 0 : 0.75, ease: 'easeOut' }}
          />
        </svg>

        {/* Centered MM:SS readout */}
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-[10px] font-bold tracking-[0.2em] uppercase text-zinc-400">
            {isAtZero ? 'FINISHING' : 'EST. TIME REMAINING'}
          </span>
          <span className="font-mono text-4xl font-black tracking-tight text-white tabular-nums mt-0.5">
            {formattedMMSS}
          </span>
          {addedMinutes > 0 && (
            <span className="mt-1 px-2 py-0.5 rounded-full bg-orange-500/15 border border-orange-500/35 text-[10px] font-semibold text-orange-300">
              +{addedMinutes} min updated
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

