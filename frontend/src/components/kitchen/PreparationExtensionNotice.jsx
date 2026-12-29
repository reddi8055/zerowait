import { motion, AnimatePresence } from 'framer-motion';
import { Clock, X } from 'lucide-react';

export default function PreparationExtensionNotice({ notice, onDismiss, reducedMotion = false }) {
  return (
    <AnimatePresence>
      {notice && (
        <motion.div
          key={notice.id}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.97 }}
          transition={{ duration: 0.35, ease: 'easeOut' }}
          role="status"
          aria-live="polite"
          className="relative flex items-start gap-3 px-4 py-3 rounded-2xl bg-orange-500/15 border border-orange-400/35 text-orange-100 backdrop-blur-md shadow-lg"
        >
          <span className="mt-0.5 w-7 h-7 rounded-full bg-orange-500/25 border border-orange-400/40 flex items-center justify-center shrink-0 text-orange-300">
            <Clock size={14} />
          </span>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-bold text-white">
              The kitchen needs a few more minutes.
            </p>
            <p className="text-[11px] text-orange-200/90 mt-0.5">
              We&apos;re taking extra care to prepare your meal.
            </p>
          </div>
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss update notice"
              className="text-orange-200/70 hover:text-white p-0.5 rounded transition-colors"
            >
              <X size={14} />
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

