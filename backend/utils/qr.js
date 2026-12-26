import crypto from 'crypto';
import QRCode from 'qrcode';
import { requireConfiguredSecret } from './securityConfig.js';

const QR_PREFIX = 'ZEROWAIT';
const QR_VERSION = 'v1';
const QR_PAYLOAD_REGEX = /^ZEROWAIT:v1:([a-f0-9]{24}):([a-f0-9]{32})$/i;
const TABLE_QR_PAYLOAD_REGEX = /^ZEROWAIT:TABLE:v1:([a-f0-9]{24}):([a-f0-9]{24}):([a-f0-9]{32})$/i;
const DEFAULT_EXPIRY_MS = 24 * 60 * 60 * 1000; // 24 hours past scheduled time

/**
 * Hashes a raw check-in token using SHA-256 before persistence or comparison.
 */
export function hashCheckInToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

/**
 * Generates or deterministically derives (for an existing booking + nonce)
 * a cryptographically strong check-in token and versioned QR payload.
 */
export function createCheckInToken(bookingId, existingNonce = null) {
  const nonce = existingNonce || crypto.randomBytes(16).toString('hex');
  const rawToken = crypto
    .createHmac('sha256', requireConfiguredSecret('QR_TOKEN_SECRET'))
    .update(`${bookingId}:${nonce}`)
    .digest('hex')
    .slice(0, 32);
  const tokenHash = hashCheckInToken(rawToken);
  const payload = `${QR_PREFIX}:${QR_VERSION}:${bookingId}:${rawToken}`;
  return { nonce, rawToken, tokenHash, payload };
}

/**
 * Parses and validates an optional booking confirmation reference QR payload string.
 * Expected format: ZEROWAIT:v1:<24-hex-bookingId>:<32-hex-token>
 */
export function parseQrPayload(rawPayload) {
  if (typeof rawPayload !== 'string') return null;
  const trimmed = rawPayload.trim();
  if (!trimmed || trimmed.length > 200) return null;

  const match = trimmed.match(QR_PAYLOAD_REGEX);
  if (!match) return null;

  return {
    version: QR_VERSION,
    bookingId: match[1].toLowerCase(),
    rawToken: match[2].toLowerCase(),
  };
}

/**
 * Constant-time comparison between a token and the stored SHA-256 hash.
 */
export function verifyCheckInToken(rawToken, storedHash) {
  if (!rawToken || !storedHash) return false;
  try {
    const candidateBuf = Buffer.from(hashCheckInToken(String(rawToken).toLowerCase()), 'hex');
    const storedBuf = Buffer.from(String(storedHash), 'hex');
    if (candidateBuf.length === 0 || candidateBuf.length !== storedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(candidateBuf, storedBuf);
  } catch {
    return false;
  }
}

export function createTableCheckInToken(restaurantId, tableId, existingNonce = null) {
  const nonce = existingNonce || crypto.randomBytes(16).toString('hex');
  const rawToken = crypto
    .createHmac('sha256', requireConfiguredSecret('QR_TOKEN_SECRET'))
    .update(`TABLE:${restaurantId}:${tableId}:${nonce}`)
    .digest('hex')
    .slice(0, 32);
  const tokenHash = hashCheckInToken(rawToken);
  const payload = `ZEROWAIT:TABLE:v1:${String(restaurantId).toLowerCase()}:${String(tableId).toLowerCase()}:${rawToken}`;
  return { nonce, rawToken, tokenHash, payload };
}

export function parseTableQrPayload(rawPayload) {
  if (typeof rawPayload !== 'string') return null;
  const trimmed = rawPayload.trim();
  if (!trimmed || trimmed.length > 200) return null;
  const match = trimmed.match(TABLE_QR_PAYLOAD_REGEX);
  if (!match) return null;
  return {
    version: QR_VERSION,
    restaurantId: match[1].toLowerCase(),
    tableId: match[2].toLowerCase(),
    rawToken: match[3].toLowerCase(),
  };
}

/**
 * Computes optional booking reference expiration: 24 hours after reservation/creation time.
 */
export function computeCheckInExpiry(bookingTime, createdAt = new Date()) {
  const bookingMs = bookingTime ? new Date(bookingTime).getTime() : NaN;
  const createdMs = new Date(createdAt).getTime() || Date.now();
  const baseMs = Number.isFinite(bookingMs) ? Math.max(bookingMs, createdMs) : createdMs;
  return new Date(baseMs + DEFAULT_EXPIRY_MS);
}

export function isCheckInExpired(expiresAt, now = Date.now()) {
  const expiryMs = new Date(expiresAt).getTime();
  return !Number.isFinite(expiryMs) || expiryMs <= now;
}

/**
 * Generates both a PNG Buffer (for email attachments / WhatsApp media)
 * and a base64 Data URL (for browser display) from the QR payload.
 */
export async function generateBookingQRCode(payload) {
  const encodedPayload = String(payload || '').toUpperCase().startsWith('ZEROWAIT:')
    ? String(payload).toUpperCase()
    : payload;

  const options = {
    errorCorrectionLevel: 'M',
    margin: 4,
    width: 260,
    color: {
      dark: '#000000',
      light: '#FFFFFF',
    },
  };

  const [qrDataUrl, qrBuffer] = await Promise.all([
    QRCode.toDataURL(encodedPayload, options),
    QRCode.toBuffer(encodedPayload, { ...options, type: 'png' }),
  ]);

  return { qrDataUrl, qrBuffer };
}

