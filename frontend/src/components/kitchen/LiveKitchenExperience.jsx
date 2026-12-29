import { motion } from 'framer-motion';
import { Sparkles, CheckCircle2, Flame, Clock, Utensils } from 'lucide-react';
import { useLiveOrderStatus } from '@/hooks/useLiveOrderStatus';
import { usePreparationTimer } from '@/hooks/usePreparationTimer';
import { useKitchenScene } from '@/hooks/useKitchenScene';
import KitchenScene from './KitchenScene';
import KitchenCountdown from './KitchenCountdown';
import KitchenStatusTimeline from './KitchenStatusTimeline';
import PreparationExtensionNotice from './PreparationExtensionNotice';

export default function LiveKitchenExperience({ order, compact = false }) {
  const bookingId = order?._id || order?.bookingId || '';
  const hasFood = Boolean(Array.isArray(order?.items) && order.items.length > 0);

  const live = useLiveOrderStatus(order, {
    enabled: Boolean(bookingId && hasFood),
    pollIntervalMs: 12000,
  });

  const timer = usePreparationTimer({
    preparation: live.preparation,
    status: live.status,
    serverTime: live.serverTime,
  });

  const scene = useKitchenScene({
    bookingId,
    status: live.status,
    approvalStatus: live.approvalStatus,
    kitchenStatus: live.kitchenStatus,
    progressFraction: timer.progressFraction,
    isAtZero: timer.isAtZero,
  });

  if (!order || !hasFood) return null;
  if (live.approvalStatus === 'rejected' || live.status === 'cancelled') return null;

  const isAwaitingTable = live.tableConfirmationStatus === 'awaiting_confirmation';
  const tableLabel =
    live.tableDisplayLabel ||
    order.tableDisplayLabel ||
    order.assignedTables?.map((t) => t.tableName).join(' + ') ||
    order.tableIds?.map((t) => t.tableName).filter(Boolean).join(' + ') ||
    (isAwaitingTable ? 'Table Pending Assignment' : 'Assigned Table');

  const restaurantName =
    order.restaurantId?.name || order.restaurant?.name || 'ZeroWait Kitchen';

  const isPreparingStage = scene.stageKey === 'preparing' || scene.stageKey === 'preparing_finishing';

  return (
    <section
      aria-label="Live Kitchen Experience"
      className={`relative overflow-hidden rounded-3xl bg-[#111216] text-white border border-zinc-800/90 shadow-2xl ${
        compact ? 'p-4 sm:p-5 space-y-4' : 'p-5 sm:p-7 space-y-5'
      }`}
    >
      {/* Subtle warm radial corner aura */}
      <div
        className="absolute -top-24 -right-24 w-64 h-64 rounded-full bg-orange-500/10 blur-3xl pointer-events-none"
        aria-hidden="true"
      />

      {/* Top Meta Bar */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black tracking-[0.16em] uppercase bg-orange-500/15 text-orange-300 border border-orange-500/30">
            <Flame size={12} className="text-orange-400" />
            {scene.copy.badge}
          </span>
          {tableLabel && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/5 text-zinc-200 border border-white/10">
              <Utensils size={11} className="text-orange-400" /> {tableLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-zinc-400">
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                live.connected ? 'bg-emerald-400' : 'bg-amber-400/80'
              }`}
            />
            {live.connected ? 'Live Synced' : 'Auto-Updating'}
          </span>
          <span className="text-zinc-600">•</span>
          <span className="truncate max-w-[160px] font-medium text-zinc-300">{restaurantName}</span>
        </div>
      </div>

      {/* Main Responsive Stage: Cinematic Animation + Authoritative Timer / Status */}
      <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
        {/* Left: Cinematic Kitchen Scene */}
        <div className="lg:col-span-7 space-y-3">
          <KitchenScene
            sceneType={scene.sceneType}
            reducedMotion={scene.reducedMotion}
            paused={scene.paused}
          />

          <PreparationExtensionNotice
            notice={live.extensionNotice}
            onDismiss={live.dismissExtensionNotice}
            reducedMotion={scene.reducedMotion}
          />
        </div>

        {/* Right: Editorial Copy, Decoupled Countdown, & Ordered Dishes */}
        <div className="lg:col-span-5 flex flex-col justify-between gap-4">
          {/* Status change announced once per stage transition (non-blocking even in background tabs) */}
          <div aria-live="polite" className="space-y-1.5">
            <motion.div
              key={scene.stageKey}
              initial={scene.reducedMotion || scene.paused ? false : { opacity: 0.4, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: scene.reducedMotion || scene.paused ? 0 : 0.3, ease: 'easeOut' }}
            >
              <h3 className="text-xl sm:text-2xl font-black tracking-tight text-white">
                {scene.copy.headline}
              </h3>
              <p className="text-xs sm:text-sm text-zinc-400 mt-1 leading-relaxed">
                {scene.copy.subtext}
              </p>
            </motion.div>
          </div>

          {/* Decoupled Countdown OR Status Highlight */}
          {isPreparingStage ? (
            <div className="rounded-2xl bg-white/[0.03] border border-white/10 py-3 px-4 flex flex-col items-center">
              <KitchenCountdown
                formattedMMSS={timer.formattedMMSS}
                progressFraction={timer.progressFraction}
                isAtZero={timer.isAtZero}
                addedMinutes={timer.addedMinutes}
                extensionPulseKey={live.extensionNotice?.id || ''}
                reducedMotion={scene.reducedMotion}
              />
              {timer.isAtZero && (
                <p className="text-[11px] font-semibold text-orange-300 text-center mt-1">
                  Putting final touches — waiting for kitchen to mark ready.
                </p>
              )}
            </div>
          ) : (
            <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 flex items-center gap-3">
              <div
                className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border ${
                  scene.stageKey === 'ready'
                    ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                    : scene.stageKey === 'served'
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                    : 'bg-orange-500/15 border-orange-400/30 text-orange-300'
                }`}
              >
                {scene.stageKey === 'ready' ? (
                  <Sparkles size={20} />
                ) : scene.stageKey === 'served' ? (
                  <CheckCircle2 size={20} />
                ) : (
                  <Clock size={20} />
                )}
              </div>
              <div className="text-xs">
                <p className="font-bold text-white">
                  {scene.stageKey === 'pending' && 'Awaiting Kitchen Acceptance'}
                  {scene.stageKey === 'accepted' && 'Queued in Kitchen Schedule'}
                  {scene.stageKey === 'ready' && 'Plated & Ready to Serve'}
                  {scene.stageKey === 'served' && 'Delivered to Your Table'}
                </p>
                <p className="text-zinc-400 mt-0.5">
                  {scene.stageKey === 'pending' && 'Live countdown begins once chef starts cooking.'}
                  {scene.stageKey === 'accepted' && 'Timer starts automatically when kitchen begins.'}
                  {scene.stageKey === 'ready' && 'Your freshly cooked dishes are ready now.'}
                  {scene.stageKey === 'served' && 'Thank you for dining with ZeroWait.'}
                </p>
              </div>
            </div>
          )}

          {/* Ordered Items Summary (NEVER displays internal per-item prep duration) */}
          <div className="space-y-1.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">
              Your Dishes ({order.items.reduce((s, it) => s + Number(it.quantity || 1), 0)})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {order.items.map((item, idx) => (
                <span
                  key={`${item.menuItemId || item.name}-${idx}`}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-xs text-zinc-200 font-medium"
                >
                  <span className="text-orange-400 font-bold">{item.quantity}x</span>
                  <span>{item.name}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom 5-step Timeline */}
      <div className="relative z-10 pt-2 border-t border-white/10">
        <KitchenStatusTimeline stageKey={scene.stageKey} />
      </div>
    </section>
  );
}

