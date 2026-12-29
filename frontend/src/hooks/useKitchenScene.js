import { useEffect, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { resolveCustomerKitchenStage, SCENE_NAMES } from '@/lib/kitchenScenes';

const PHASE_ORDER = {
  [SCENE_NAMES.COOKING_EARLY]: 1,
  [SCENE_NAMES.COOKING_MIDDLE]: 2,
  [SCENE_NAMES.COOKING_FINISH]: 3,
};

/**
 * Coordinates current scene selection monotonically across timer extensions,
 * respects `prefers-reduced-motion`, and pauses non-essential loops on background tabs.
 */
export function useKitchenScene({
  bookingId,
  status,
  approvalStatus,
  kitchenStatus,
  progressFraction,
  isAtZero,
}) {
  const prefersReducedMotion = useReducedMotion();
  const [tabVisible, setTabVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible'
  );
  const [phaseLatch, setPhaseLatch] = useState(() => ({
    bookingId,
    phase: SCENE_NAMES.COOKING_EARLY,
  }));

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onVis = () => setTabVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const activeLatchPhase =
    phaseLatch.bookingId === bookingId && (status === 'preparing' || kitchenStatus === 'preparing')
      ? phaseLatch.phase
      : SCENE_NAMES.COOKING_EARLY;

  const resolved = resolveCustomerKitchenStage({
    status,
    approvalStatus,
    kitchenStatus,
    progressFraction,
    isAtZero,
    minSeenCookingPhase: activeLatchPhase,
  });

  useEffect(() => {
    const isCooking = status === 'preparing' || kitchenStatus === 'preparing';
    const nextTargetPhase = isCooking && PHASE_ORDER[resolved.sceneType]
      ? resolved.sceneType
      : SCENE_NAMES.COOKING_EARLY;

    const id = setTimeout(() => {
      setPhaseLatch((prev) => {
        if (prev.bookingId !== bookingId) {
          return { bookingId, phase: nextTargetPhase };
        }
        if (!isCooking) {
          return prev.phase === SCENE_NAMES.COOKING_EARLY
            ? prev
            : { bookingId, phase: SCENE_NAMES.COOKING_EARLY };
        }
        if ((PHASE_ORDER[nextTargetPhase] || 1) > (PHASE_ORDER[prev.phase] || 1)) {
          return { bookingId, phase: nextTargetPhase };
        }
        return prev;
      });
    }, 0);
    return () => clearTimeout(id);
  }, [bookingId, status, kitchenStatus, resolved.sceneType]);

  return {
    ...resolved,
    reducedMotion: Boolean(prefersReducedMotion),
    paused: !tabVisible,
  };
}
