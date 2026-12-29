import { Check } from 'lucide-react';

const STEPS = [
  { key: 'pending', label: 'Order Received' },
  { key: 'accepted', label: 'Confirmed' },
  { key: 'preparing', label: 'Cooking' },
  { key: 'ready', label: 'Ready' },
  { key: 'served', label: 'Served' },
];

export default function KitchenStatusTimeline({ stageKey = 'pending' }) {
  const activeIdx =
    stageKey === 'served' ? 4
    : stageKey === 'ready' ? 3
    : stageKey === 'preparing' || stageKey === 'preparing_finishing' ? 2
    : stageKey === 'accepted' ? 1
    : 0;

  return (
    <div className="w-full" aria-label="Order preparation timeline">
      <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
        {STEPS.map((step, idx) => {
          const isCompleted = idx < activeIdx || (stageKey === 'served' && idx === 4);
          const isCurrent = idx === activeIdx && stageKey !== 'served';
          return (
            <div key={step.key} className="flex flex-col gap-1.5">
              <div
                className={`h-1.5 rounded-full transition-colors duration-500 ${
                  isCompleted
                    ? 'bg-emerald-500'
                    : isCurrent
                    ? 'bg-orange-500 shadow-[0_0_10px_rgba(249,115,22,0.6)]'
                    : 'bg-white/10'
                }`}
              />
              <div className="flex items-center gap-1 min-w-0">
                <span
                  className={`w-3.5 h-3.5 rounded-full flex items-center justify-center shrink-0 text-[9px] font-black ${
                    isCompleted
                      ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/50'
                      : isCurrent
                      ? 'bg-orange-500/20 text-orange-400 border border-orange-500/60'
                      : 'bg-white/5 text-zinc-500 border border-white/10'
                  }`}
                >
                  {isCompleted ? <Check size={9} strokeWidth={3} /> : idx + 1}
                </span>
                <span
                  className={`text-[10px] font-semibold truncate ${
                    isCompleted
                      ? 'text-emerald-300'
                      : isCurrent
                      ? 'text-white'
                      : 'text-zinc-500'
                  }`}
                >
                  {step.label}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

