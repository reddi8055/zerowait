import http from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import mongoose from 'mongoose';
import Booking from '../models/Booking.js';
import Restaurant from '../models/Restaurant.js';
import { verifyToken } from './auth.js';
import { resolveApprovalStatus, resolveAuthoritativePreparation } from './scheduling.js';

let ioInstance = null;
let testPublisher = null;

/**
 * Parses cookie header manually (avoids extra runtime dependency) and returns JWT token if present.
 */
export function extractSocketToken(handshake = {}) {
  const authToken = handshake?.auth?.token;
  if (typeof authToken === 'string' && authToken.trim()) {
    return authToken.replace(/^Bearer\s+/i, '').trim();
  }
  const authHeader = handshake?.headers?.authorization;
  if (typeof authHeader === 'string' && /^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, '').trim();
  }
  const cookieHeader = handshake?.headers?.cookie;
  if (typeof cookieHeader === 'string' && cookieHeader.trim()) {
    const parts = cookieHeader.split(';');
    for (const part of parts) {
      const eqIdx = part.indexOf('=');
      if (eqIdx === -1) continue;
      const key = part.slice(0, eqIdx).trim();
      if (key === 'token') {
        const val = part.slice(eqIdx + 1).trim();
        try {
          return decodeURIComponent(val);
        } catch {
          return val;
        }
      }
    }
  }
  return '';
}

/**
 * Verifies whether an authenticated socket user may subscribe to a specific booking room.
 * Customers can subscribe ONLY to their own bookings; restaurant staff ONLY to their restaurant's bookings.
 */
export async function authorizeSocketBookingSubscription(user, bookingId) {
  if (!user?.id) {
    return { allowed: false, statusCode: 401, error: 'Authentication required.' };
  }
  if (!bookingId || !mongoose.isValidObjectId(String(bookingId))) {
    return { allowed: false, statusCode: 400, error: 'Invalid booking ID.' };
  }

  const booking = await Booking.findById(bookingId)
    .select('userId restaurantId')
    .lean();
  if (!booking) {
    return { allowed: false, statusCode: 404, error: 'Booking not found.' };
  }

  if (user.role === 'user') {
    if (booking.userId?.toString() !== String(user.id)) {
      return { allowed: false, statusCode: 403, error: 'Not authorized for this reservation.' };
    }
    return {
      allowed: true,
      room: `booking:${booking._id.toString()}:customer`,
      audience: 'customer',
      restaurantId: booking.restaurantId?.toString() || '',
    };
  }

  if (user.role === 'restaurant') {
    const rest = await Restaurant.findOne({ _id: booking.restaurantId, ownerId: user.id })
      .select('_id')
      .lean();
    if (!rest) {
      return { allowed: false, statusCode: 403, error: 'Not authorized for this restaurant reservation.' };
    }
    return {
      allowed: true,
      room: `booking:${booking._id.toString()}:restaurant`,
      restaurantRoom: `restaurant:${rest._id.toString()}`,
      audience: 'restaurant',
      restaurantId: rest._id.toString(),
    };
  }

  return { allowed: false, statusCode: 403, error: 'Role is not authorized for order subscriptions.' };
}

/**
 * Verifies whether an authenticated restaurant user may subscribe to their kitchen/order stream.
 */
export async function authorizeSocketRestaurantSubscription(user) {
  if (!user?.id || user.role !== 'restaurant') {
    return { allowed: false, statusCode: 403, error: 'Restaurant authorization required.' };
  }
  const rest = await Restaurant.findOne({ ownerId: user.id }).select('_id').lean();
  if (!rest) {
    return { allowed: false, statusCode: 404, error: 'Restaurant not found.' };
  }
  return {
    allowed: true,
    room: `restaurant:${rest._id.toString()}`,
    restaurantId: rest._id.toString(),
  };
}

/**
 * Builds a strictly sanitized customer-facing preparation & live status payload.
 * Never exposes emails, phone numbers, internal kitchen extension reasons, or staff notes.
 */
export function buildCustomerPreparationPayload(booking, now = new Date(), { extra = {} } = {}) {
  if (!booking) return null;
  const prep = resolveAuthoritativePreparation(booking, now, { includeInternalExtensions: false });
  const assignedTables = Array.isArray(booking.assignedTables) && booking.assignedTables.length > 0
    ? booking.assignedTables.map((t) => t.tableName || 'Table')
    : Array.isArray(booking.tableIds) && booking.tableIds.length > 0
    ? booking.tableIds.map((t) => (typeof t === 'object' && t.tableName ? t.tableName : null)).filter(Boolean)
    : Array.isArray(booking.tableSnapshots)
    ? booking.tableSnapshots.map((s) => s.tableName).filter(Boolean)
    : [];

  return {
    bookingId: booking._id?.toString ? booking._id.toString() : String(booking._id || ''),
    restaurantId: booking.restaurantId?._id?.toString
      ? booking.restaurantId._id.toString()
      : String(booking.restaurantId || ''),
    status: booking.status || 'confirmed',
    approvalStatus: resolveApprovalStatus(booking),
    kitchenStatus: booking.kitchenStatus || prep.status,
    tableConfirmationStatus: booking.tableConfirmationStatus || (assignedTables.length > 0 ? 'confirmed' : 'awaiting_confirmation'),
    tableDisplayLabel: assignedTables.length > 0 ? assignedTables.join(' + ') : '',
    preparation: prep,
    serverTime: now.toISOString(),
    ...extra,
  };
}

export function setRealtimePublisherForTest(fn) {
  testPublisher = typeof fn === 'function' ? fn : null;
}

/**
 * Broadcasts authorized room-scoped lifecycle updates (and invokes optional test spy).
 */
export function emitOrderLifecycleEvent({
  event,
  booking,
  staffPayload = null,
  extraCustomerFields = {},
  now = new Date(),
}) {
  if (!booking) return;
  const bookingId = booking._id?.toString ? booking._id.toString() : String(booking._id || '');
  const restaurantId = booking.restaurantId?._id?.toString
    ? booking.restaurantId._id.toString()
    : String(booking.restaurantId || '');
  if (!bookingId) return;

  const customerPayload = buildCustomerPreparationPayload(booking, now, { extra: extraCustomerFields });
  const restaurantPayload = staffPayload
    ? { ...staffPayload, bookingId, serverTime: now.toISOString() }
    : customerPayload;

  const publish = (room, evtName, payload) => {
    if (testPublisher) {
      testPublisher({ room, event: evtName, payload });
    }
    if (ioInstance) {
      ioInstance.to(room).emit(evtName, payload);
    }
  };

  if (customerPayload) {
    publish(`booking:${bookingId}:customer`, event, customerPayload);
    if (event !== 'order:status-updated') {
      publish(`booking:${bookingId}:customer`, 'order:status-updated', customerPayload);
    }
  }

  if (restaurantPayload) {
    publish(`booking:${bookingId}:restaurant`, event, restaurantPayload);
    if (restaurantId) {
      publish(`restaurant:${restaurantId}`, event, restaurantPayload);
    }
    if (event !== 'order:status-updated') {
      publish(`booking:${bookingId}:restaurant`, 'order:status-updated', restaurantPayload);
      if (restaurantId) {
        publish(`restaurant:${restaurantId}`, 'order:status-updated', restaurantPayload);
      }
    }
  }
}

export function initRealtime(expressApp, allowedOrigins = []) {
  const httpServer = http.createServer(expressApp);
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin)) return callback(null, true);
        return callback(new Error(`Socket CORS rejected for origin ${origin}`));
      },
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  io.use((socket, next) => {
    const token = extractSocketToken(socket.handshake);
    if (!token) {
      return next(new Error('Unauthorized: missing session token.'));
    }
    try {
      const decoded = verifyToken(token);
      if (!decoded || !decoded.id) {
        return next(new Error('Unauthorized: invalid session token.'));
      }
      socket.data.user = decoded;
      return next();
    } catch {
      return next(new Error('Unauthorized: invalid session token.'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;

    socket.on('booking:subscribe', async ({ bookingId } = {}, ack) => {
      try {
        const check = await authorizeSocketBookingSubscription(user, bookingId);
        if (!check.allowed) {
          if (typeof ack === 'function') ack({ ok: false, error: check.error });
          return;
        }
        await socket.join(check.room);
        if (check.restaurantRoom) {
          await socket.join(check.restaurantRoom);
        }
        if (typeof ack === 'function') ack({ ok: true, room: check.room });
      } catch {
        if (typeof ack === 'function') ack({ ok: false, error: 'Failed to subscribe.' });
      }
    });

    socket.on('booking:unsubscribe', async ({ bookingId } = {}) => {
      if (!bookingId) return;
      await socket.leave(`booking:${String(bookingId)}:customer`);
      await socket.leave(`booking:${String(bookingId)}:restaurant`);
    });

    socket.on('restaurant:subscribe', async (_payload, ack) => {
      try {
        const check = await authorizeSocketRestaurantSubscription(user);
        if (!check.allowed) {
          if (typeof ack === 'function') ack({ ok: false, error: check.error });
          return;
        }
        await socket.join(check.room);
        if (typeof ack === 'function') ack({ ok: true, room: check.room });
      } catch {
        if (typeof ack === 'function') ack({ ok: false, error: 'Failed to subscribe.' });
      }
    });
  });

  ioInstance = io;
  return { httpServer, io };
}

export function getIO() {
  return ioInstance;
}

