import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '@/lib/api';
import { getRealtimeSocket } from '@/lib/realtime';

function buildExtensionKey(bookingId, prep) {
  if (!prep || (!prep.lastExtendedAt && !prep.totalAddedMinutes)) return '';
  return `${bookingId}:${prep.lastExtendedAt || ''}:${Number(prep.totalAddedMinutes || 0)}`;
}

const STATUS_RANK = {
  pending: 0,
  confirmed: 1,
  preparing: 2,
  ready: 3,
  served: 4,
  completed: 5,
  cancelled: 6,
};

function pickFresherState(parentOrder, remoteSnapshot) {
  const base = {
    status: parentOrder?.status || 'confirmed',
    approvalStatus: parentOrder?.approvalStatus || 'pending',
    kitchenStatus: parentOrder?.kitchenStatus || 'scheduled',
    tableDisplayLabel: parentOrder?.tableDisplayLabel || '',
    tableConfirmationStatus: parentOrder?.tableConfirmationStatus || 'confirmed',
    preparation: parentOrder?.preparation || null,
    serverTime: parentOrder?.serverTime || null,
  };
  if (!remoteSnapshot) return base;

  const baseRank = STATUS_RANK[base.status] ?? 0;
  const remoteRank = STATUS_RANK[remoteSnapshot.status] ?? 0;
  const baseVer = Number(base.preparation?.version || 0);
  const remoteVer = Number(remoteSnapshot.preparation?.version || 0);
  const baseServerTs = base.serverTime ? Date.parse(base.serverTime) : 0;
  const remoteServerTs = remoteSnapshot.serverTime ? Date.parse(remoteSnapshot.serverTime) : 0;

  if (
    remoteRank > baseRank ||
    remoteVer > baseVer ||
    remoteSnapshot.approvalStatus === 'accepted' && base.approvalStatus === 'pending' ||
    (remoteRank === baseRank && remoteVer === baseVer && remoteServerTs >= baseServerTs)
  ) {
    return {
      status: remoteSnapshot.status ?? base.status,
      approvalStatus: remoteSnapshot.approvalStatus ?? base.approvalStatus,
      kitchenStatus: remoteSnapshot.kitchenStatus ?? base.kitchenStatus,
      tableDisplayLabel: remoteSnapshot.tableDisplayLabel || base.tableDisplayLabel,
      tableConfirmationStatus: remoteSnapshot.tableConfirmationStatus ?? base.tableConfirmationStatus,
      preparation: remoteSnapshot.preparation || base.preparation,
      serverTime: remoteSnapshot.serverTime || base.serverTime,
    };
  }
  return base;
}

/**
 * Keeps an individual customer order synchronized in real time via Socket.IO room subscription,
 * with automatic reconnect refetch, clock-drift `serverTime`, polling fallback, and once-per-event extension alerts.
 */
export function useLiveOrderStatus(initialOrder, { enabled = true, pollIntervalMs = 15000 } = {}) {
  const bookingId = initialOrder?._id || initialOrder?.bookingId || '';
  const [remotePatch, setRemotePatch] = useState(null);
  const [connected, setConnected] = useState(false);
  const [extensionNotice, setExtensionNotice] = useState(null);

  const initialKey = buildExtensionKey(bookingId, initialOrder?.preparation);
  const seenExtKeyRef = useRef(initialKey);

  useEffect(() => {
    if (initialKey && !seenExtKeyRef.current) {
      seenExtKeyRef.current = initialKey;
    }
  }, [initialKey]);

  const activePatch = remotePatch && remotePatch.bookingId === bookingId ? remotePatch.data : null;
  const mergedState = pickFresherState(initialOrder, activePatch);

  const applyServerSnapshot = useCallback(
    (payload, { isLiveEvent = false } = {}) => {
      if (!payload || (payload.bookingId && bookingId && payload.bookingId !== bookingId)) return;

      const nextPrep = payload.preparation || null;
      const nextKey = buildExtensionKey(bookingId, nextPrep);
      const storageKey = bookingId ? `zw_ext_seen_${bookingId}` : '';

      if (isLiveEvent && nextKey && nextKey !== seenExtKeyRef.current) {
        let persisted;
        try {
          persisted = storageKey ? window.sessionStorage?.getItem(storageKey) : null;
        } catch {
          persisted = null;
        }
        if (persisted !== nextKey) {
          seenExtKeyRef.current = nextKey;
          if (storageKey) {
            try {
              window.sessionStorage?.setItem(storageKey, nextKey);
            } catch {
              // ignore storage quota errors
            }
          }
          setExtensionNotice({
            id: nextKey,
            addedMinutes: Number(payload.addedMinutes || 0),
            receivedAt: Date.now(),
          });
        } else {
          seenExtKeyRef.current = nextKey;
        }
      } else if (nextKey && !seenExtKeyRef.current) {
        seenExtKeyRef.current = nextKey;
        if (storageKey) {
          try {
            window.sessionStorage?.setItem(storageKey, nextKey);
          } catch {
            // ignore
          }
        }
      }

      setRemotePatch({
        bookingId,
        data: {
          status: payload.status,
          approvalStatus: payload.approvalStatus,
          kitchenStatus: payload.kitchenStatus,
          tableDisplayLabel: payload.tableDisplayLabel,
          tableConfirmationStatus: payload.tableConfirmationStatus,
          preparation: nextPrep,
          serverTime: payload.serverTime,
        },
      });
    },
    [bookingId]
  );

  const refetchPreparation = useCallback(
    async ({ signalLiveIfChanged = true } = {}) => {
      if (!bookingId || !enabled) return;
      try {
        const res = await fetch(`${API}/api/bookings/${bookingId}/preparation`, {
          credentials: 'include',
        });
        if (!res.ok) return;
        const data = await res.json();
        applyServerSnapshot(data, { isLiveEvent: signalLiveIfChanged });
      } catch {
        // silent fallback; keeps last known authoritative timestamps
      }
    },
    [bookingId, enabled, applyServerSnapshot]
  );

  // Auto-dismiss transient extension notification badge after 8 seconds
  useEffect(() => {
    if (!extensionNotice) return undefined;
    const t = setTimeout(() => setExtensionNotice(null), 8000);
    return () => clearTimeout(t);
  }, [extensionNotice]);

  // Authorized Socket.IO room subscription with clean listener cleanup
  useEffect(() => {
    if (!enabled || !bookingId) return undefined;
    const socket = getRealtimeSocket();
    if (!socket) return undefined;

    const subscribe = () => {
      socket.emit('booking:subscribe', { bookingId }, (ack) => {
        if (ack?.ok) setConnected(true);
      });
    };

    const handleConnect = () => {
      setConnected(true);
      subscribe();
      refetchPreparation({ signalLiveIfChanged: true });
    };
    const handleDisconnect = () => setConnected(false);

    const onStarted = (p) => applyServerSnapshot(p, { isLiveEvent: false });
    const onExtended = (p) => applyServerSnapshot(p, { isLiveEvent: true });
    const onReady = (p) => applyServerSnapshot(p, { isLiveEvent: false });
    const onServed = (p) => applyServerSnapshot(p, { isLiveEvent: false });
    const onStatus = (p) => applyServerSnapshot(p, { isLiveEvent: false });

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('order:preparation-started', onStarted);
    socket.on('order:preparation-time-extended', onExtended);
    socket.on('order:ready', onReady);
    socket.on('order:served', onServed);
    socket.on('order:status-updated', onStatus);

    if (socket.connected) {
      subscribe();
    }

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('order:preparation-started', onStarted);
      socket.off('order:preparation-time-extended', onExtended);
      socket.off('order:ready', onReady);
      socket.off('order:served', onServed);
      socket.off('order:status-updated', onStatus);
      socket.emit('booking:unsubscribe', { bookingId });
    };
  }, [bookingId, enabled, applyServerSnapshot, refetchPreparation]);

  // Fallback polling while active (survives blocked WebSockets or sleeps)
  const isTerminal = ['completed', 'cancelled'].includes(mergedState.status) || mergedState.approvalStatus === 'rejected';
  useEffect(() => {
    if (!enabled || !bookingId || isTerminal || pollIntervalMs <= 0) return undefined;
    const id = setInterval(() => {
      refetchPreparation({ signalLiveIfChanged: true });
    }, pollIntervalMs);
    return () => clearInterval(id);
  }, [enabled, bookingId, isTerminal, pollIntervalMs, refetchPreparation]);

  return {
    ...mergedState,
    connected,
    extensionNotice,
    dismissExtensionNotice: () => setExtensionNotice(null),
    refetchPreparation,
  };
}
