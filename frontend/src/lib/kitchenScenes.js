export const SCENE_NAMES = {
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  COOKING_EARLY: 'COOKING_EARLY',
  COOKING_MIDDLE: 'COOKING_MIDDLE',
  COOKING_FINISH: 'COOKING_FINISH',
  READY: 'READY',
  SERVED: 'SERVED',
};

/**
 * Modular scene media registry:
 * Set `videoSrc` on any entry (e.g. '/live-kitchen/cooking-early/scene.mp4')
 * to upgrade that stage to custom Gemini video without modifying business logic.
 */
export const KITCHEN_SCENE_ASSETS = {
  [SCENE_NAMES.PENDING]: { folder: 'live-kitchen/pending', videoSrc: null },
  [SCENE_NAMES.ACCEPTED]: { folder: 'live-kitchen/accepted', videoSrc: null },
  [SCENE_NAMES.COOKING_EARLY]: { folder: 'live-kitchen/cooking-early', videoSrc: null },
  [SCENE_NAMES.COOKING_MIDDLE]: { folder: 'live-kitchen/cooking-middle', videoSrc: null },
  [SCENE_NAMES.COOKING_FINISH]: { folder: 'live-kitchen/cooking-finish', videoSrc: null },
  [SCENE_NAMES.READY]: { folder: 'live-kitchen/ready', videoSrc: null },
  [SCENE_NAMES.SERVED]: { folder: 'live-kitchen/served', videoSrc: null },
};

export const STAGE_COPY = {
  [SCENE_NAMES.PENDING]: {
    badge: 'ORDER RECEIVED',
    headline: "We've received your order.",
    subtext: 'Waiting for restaurant confirmation.',
  },
  [SCENE_NAMES.ACCEPTED]: {
    badge: 'CONFIRMED',
    headline: 'The kitchen is getting ready.',
    subtext: "We're preparing everything for your dining experience.",
  },
  COOKING_ACTIVE: {
    badge: 'LIVE FROM THE KITCHEN',
    headline: 'Something delicious is cooking.',
    subtext: 'Freshly prepared for your table.',
  },
  COOKING_FINISHING: {
    badge: 'ALMOST THERE',
    headline: 'Almost there!',
    subtext: 'The kitchen is putting on the finishing touches.',
  },
  [SCENE_NAMES.READY]: {
    badge: 'READY TO SERVE',
    headline: 'Freshly prepared.',
    subtext: 'Ready to reach your table.',
  },
  [SCENE_NAMES.SERVED]: {
    badge: 'SERVED',
    headline: 'Enjoy your meal.',
    subtext: 'Good food. Good moments.',
  },
};

const COOKING_PHASE_RANK = {
  [SCENE_NAMES.COOKING_EARLY]: 1,
  [SCENE_NAMES.COOKING_MIDDLE]: 2,
  [SCENE_NAMES.COOKING_FINISH]: 3,
};

export function pickCookingPhase(progressFraction = 0, minSeenPhase = SCENE_NAMES.COOKING_EARLY) {
  let computed = SCENE_NAMES.COOKING_EARLY;
  if (progressFraction >= 0.72) {
    computed = SCENE_NAMES.COOKING_FINISH;
  } else if (progressFraction >= 0.33) {
    computed = SCENE_NAMES.COOKING_MIDDLE;
  }
  const minRank = COOKING_PHASE_RANK[minSeenPhase] || 1;
  const computedRank = COOKING_PHASE_RANK[computed] || 1;
  return computedRank >= minRank ? computed : minSeenPhase;
}

/**
 * Maps authoritative backend status/approval fields into deterministic customer stage + animation scene.
 */
export function resolveCustomerKitchenStage({
  status = 'confirmed',
  approvalStatus = 'accepted',
  kitchenStatus = 'scheduled',
  progressFraction = 0,
  isAtZero = false,
  minSeenCookingPhase = SCENE_NAMES.COOKING_EARLY,
}) {
  if (approvalStatus === 'pending' || status === 'pending') {
    return {
      sceneType: SCENE_NAMES.PENDING,
      copy: STAGE_COPY[SCENE_NAMES.PENDING],
      stageKey: 'pending',
    };
  }
  if (status === 'served' || status === 'completed' || kitchenStatus === 'served') {
    return {
      sceneType: SCENE_NAMES.SERVED,
      copy: STAGE_COPY[SCENE_NAMES.SERVED],
      stageKey: 'served',
    };
  }
  if (status === 'ready' || kitchenStatus === 'ready') {
    return {
      sceneType: SCENE_NAMES.READY,
      copy: STAGE_COPY[SCENE_NAMES.READY],
      stageKey: 'ready',
    };
  }
  if (status === 'preparing' || kitchenStatus === 'preparing') {
    if (isAtZero) {
      return {
        sceneType: SCENE_NAMES.COOKING_FINISH,
        copy: STAGE_COPY.COOKING_FINISHING,
        stageKey: 'preparing_finishing',
      };
    }
    const phase = pickCookingPhase(progressFraction, minSeenCookingPhase);
    return {
      sceneType: phase,
      copy: STAGE_COPY.COOKING_ACTIVE,
      stageKey: 'preparing',
    };
  }
  return {
    sceneType: SCENE_NAMES.ACCEPTED,
    copy: STAGE_COPY[SCENE_NAMES.ACCEPTED],
    stageKey: 'accepted',
  };
}

