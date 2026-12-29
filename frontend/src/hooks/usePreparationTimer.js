import { useEffect, useState } from 'react';

export function formatCountdownMMSS(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Pure server-authoritative countdown calculation.
 * Never allows negative remaining seconds; computes monotonic elapsed fraction for scene pacing.
 */
export function computeCountdownMetrics({ preparation, status, clockOffsetMs = 0, nowMs = Date.now() }) {
  const prep = preparation && typeof preparation === 'object' ? preparation : {};
  const effectiveStatus = status || prep.status || 'pending';
  const isPreparing = effectiveStatus === 'preparing';

  const startedMs = prep.startedAt ? Date.parse(prep.startedAt) : NaN;
  const estReadyMs = prep.estimatedReadyAt ? Date.parse(prep.estimatedReadyAt) : NaN;
  const initialMinutes = Math.max(0, Number(prep.initialEstimatedMinutes || 0));
  const addedMinutes = Math.max(0, Number(prep.totalAddedMinutes || 0));
  const totalEstimatedMinutes = Math.max(0, Number(prep.effectiveEstimatedMinutes || (initialMinutes + addedMinutes)));

  const authoritativeNowMs = nowMs + clockOffsetMs;

  if (!isPreparing || !Number.isFinite(estReadyMs)) {
    const fallbackSecs = isPreparing && Number.isFinite(Number(prep.remainingSeconds))
      ? Math.max(0, Math.round(Number(prep.remainingSeconds)))
      : 0;
    return {
      isPreparing,
      remainingSeconds: fallbackSecs,
      formattedMMSS: formatCountdownMMSS(fallbackSecs),
      progressFraction: effectiveStatus === 'ready' || effectiveStatus === 'served' || effectiveStatus === 'completed' ? 1 : 0,
      isAtZero: isPreparing && fallbackSecs === 0,
      initialMinutes,
      addedMinutes,
      totalEstimatedMinutes,
    };
  }

  const diffMs = Math.max(0, estReadyMs - authoritativeNowMs);
  const remainingSeconds = Math.ceil(diffMs / 1000);
  const windowDurationMs = Number.isFinite(startedMs) && estReadyMs > startedMs
    ? estReadyMs - startedMs
    : Math.max(1, totalEstimatedMinutes) * 60 * 1000;
  const elapsedMs = Number.isFinite(startedMs)
    ? Math.max(0, authoritativeNowMs - startedMs)
    : Math.max(0, windowDurationMs - diffMs);
  const progressFraction = Math.min(1, Math.max(0, elapsedMs / windowDurationMs));

  return {
    isPreparing: true,
    remainingSeconds,
    formattedMMSS: formatCountdownMMSS(remainingSeconds),
    progressFraction,
    isAtZero: remainingSeconds === 0,
    initialMinutes,
    addedMinutes,
    totalEstimatedMinutes,
  };
}

/**
 * React hook keeping UI synced smoothly to server timestamps without drifting or resetting across refreshes/tabs.
 */
export function usePreparationTimer({ preparation, status, serverTime }) {
  const [clockState, setClockState] = useState(() => ({
    nowMs: Date.now(),
    clockOffsetMs: 0,
  }));

  useEffect(() => {
    if (!serverTime) return undefined;
    const srvMs = Date.parse(serverTime);
    if (!Number.isFinite(srvMs)) return undefined;
    const id = setTimeout(() => {
      const now = Date.now();
      setClockState({ nowMs: now, clockOffsetMs: srvMs - now });
    }, 0);
    return () => clearTimeout(id);
  }, [serverTime]);

  const effectiveStatus = status || preparation?.status || 'pending';
  const estReadyAt = preparation?.estimatedReadyAt || null;

  useEffect(() => {
    if (effectiveStatus !== 'preparing') return undefined;

    const immediateId = setTimeout(() => {
      setClockState((prev) => ({ ...prev, nowMs: Date.now() }));
    }, 0);

    const timerId = setInterval(() => {
      setClockState((prev) => ({ ...prev, nowMs: Date.now() }));
    }, 1000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setClockState((prev) => ({ ...prev, nowMs: Date.now() }));
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      clearTimeout(immediateId);
      clearInterval(timerId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [effectiveStatus, estReadyAt]);

  return computeCountdownMetrics({
    preparation,
    status: effectiveStatus,
    clockOffsetMs: clockState.clockOffsetMs,
    nowMs: clockState.nowMs,
  });
}
