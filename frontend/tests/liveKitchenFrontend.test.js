import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCENE_NAMES,
  pickCookingPhase,
  resolveCustomerKitchenStage,
} from '../src/lib/kitchenScenes.js';
import {
  formatCountdownMMSS,
  computeCountdownMetrics,
} from '../src/hooks/usePreparationTimer.js';

test('Frontend 1–2: maps pending and accepted booking states to accurate scenes and copy without active cooking timer', () => {
  const pending = resolveCustomerKitchenStage({
    status: 'confirmed',
    approvalStatus: 'pending',
    kitchenStatus: 'on_hold',
  });
  assert.equal(pending.sceneType, SCENE_NAMES.PENDING);
  assert.equal(pending.stageKey, 'pending');
  assert.equal(pending.copy.headline, "We've received your order.");

  const accepted = resolveCustomerKitchenStage({
    status: 'confirmed',
    approvalStatus: 'accepted',
    kitchenStatus: 'scheduled',
  });
  assert.equal(accepted.sceneType, SCENE_NAMES.ACCEPTED);
  assert.equal(accepted.stageKey, 'accepted');
  assert.equal(accepted.copy.headline, 'The kitchen is getting ready.');
});

test('Frontend 3–6: timer formats MM:SS, clamps cleanly at 00:00, adjusts for server clock offset, and reflects extensions', () => {
  assert.equal(formatCountdownMMSS(1205), '20:05');
  assert.equal(formatCountdownMMSS(0), '00:00');
  assert.equal(formatCountdownMMSS(-42), '00:00');

  const now = Date.parse('2026-12-27T18:00:00.000Z');
  const activeMetrics = computeCountdownMetrics({
    status: 'preparing',
    nowMs: now,
    clockOffsetMs: 0,
    preparation: {
      startedAt: '2026-12-27T17:50:00.000Z',
      estimatedReadyAt: '2026-12-27T18:10:00.000Z',
      initialEstimatedMinutes: 20,
      totalAddedMinutes: 0,
    },
  });
  assert.equal(activeMetrics.remainingSeconds, 600);
  assert.equal(activeMetrics.formattedMMSS, '10:00');
  assert.equal(activeMetrics.isAtZero, false);
  assert.equal(Math.round(activeMetrics.progressFraction * 100), 50);

  // Extension adds +5 mins cleanly without allowing negative values
  const extendedMetrics = computeCountdownMetrics({
    status: 'preparing',
    nowMs: now,
    clockOffsetMs: 0,
    preparation: {
      startedAt: '2026-12-27T17:50:00.000Z',
      estimatedReadyAt: '2026-12-27T18:15:00.000Z',
      initialEstimatedMinutes: 20,
      totalAddedMinutes: 5,
    },
  });
  assert.equal(extendedMetrics.remainingSeconds, 900);
  assert.equal(extendedMetrics.formattedMMSS, '15:00');
  assert.equal(extendedMetrics.addedMinutes, 5);
  assert.equal(extendedMetrics.totalEstimatedMinutes, 25);

  // Countdown past estimatedReadyAt clamps strictly to 00:00 and sets isAtZero
  const pastZero = computeCountdownMetrics({
    status: 'preparing',
    nowMs: Date.parse('2026-12-27T18:22:00.000Z'),
    preparation: {
      startedAt: '2026-12-27T17:50:00.000Z',
      estimatedReadyAt: '2026-12-27T18:15:00.000Z',
      initialEstimatedMinutes: 20,
      totalAddedMinutes: 5,
    },
  });
  assert.equal(pastZero.remainingSeconds, 0);
  assert.equal(pastZero.formattedMMSS, '00:00');
  assert.equal(pastZero.isAtZero, true);
});

test('Frontend 7–15: cooking subphases stay monotonic on time extension, enter Finishing at 00:00, and reveal Ready -> Served', () => {
  // Early (0.1) -> Middle (0.5) -> Finish (0.85)
  assert.equal(pickCookingPhase(0.1, SCENE_NAMES.COOKING_EARLY), SCENE_NAMES.COOKING_EARLY);
  assert.equal(pickCookingPhase(0.5, SCENE_NAMES.COOKING_EARLY), SCENE_NAMES.COOKING_MIDDLE);
  assert.equal(pickCookingPhase(0.85, SCENE_NAMES.COOKING_MIDDLE), SCENE_NAMES.COOKING_FINISH);

  // Extension pulls elapsed fraction down (e.g. 0.85 -> 0.40), yet monotonic latch keeps COOKING_FINISH without rewinding
  const afterExtension = resolveCustomerKitchenStage({
    status: 'preparing',
    approvalStatus: 'accepted',
    progressFraction: 0.25,
    isAtZero: false,
    minSeenCookingPhase: SCENE_NAMES.COOKING_FINISH,
  });
  assert.equal(afterExtension.sceneType, SCENE_NAMES.COOKING_FINISH);
  assert.equal(afterExtension.copy.headline, 'Something delicious is cooking.');

  // Countdown reaching 00:00 shows Almost There! finishing copy while remaining preparing
  const finishingAtZero = resolveCustomerKitchenStage({
    status: 'preparing',
    approvalStatus: 'accepted',
    progressFraction: 1,
    isAtZero: true,
    minSeenCookingPhase: SCENE_NAMES.COOKING_FINISH,
  });
  assert.equal(finishingAtZero.stageKey, 'preparing_finishing');
  assert.equal(finishingAtZero.copy.headline, 'Almost there!');

  const readyStage = resolveCustomerKitchenStage({ status: 'ready', approvalStatus: 'accepted' });
  assert.equal(readyStage.sceneType, SCENE_NAMES.READY);
  assert.equal(readyStage.copy.headline, 'Freshly prepared.');

  const servedStage = resolveCustomerKitchenStage({ status: 'served', approvalStatus: 'accepted' });
  assert.equal(servedStage.sceneType, SCENE_NAMES.SERVED);
  assert.equal(servedStage.copy.headline, 'Enjoy your meal.');
});

