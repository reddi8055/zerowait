import { io } from 'socket.io-client';
import { API } from './api';

let sharedSocket = null;

export function getRealtimeSocket() {
  if (typeof window === 'undefined') return null;
  if (!sharedSocket) {
    const baseUrl = API || window.location.origin;
    sharedSocket = io(baseUrl, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1500,
      reconnectionDelayMax: 10000,
      autoConnect: true,
    });
  }
  return sharedSocket;
}

export function disconnectRealtimeSocket() {
  if (sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
  }
}

