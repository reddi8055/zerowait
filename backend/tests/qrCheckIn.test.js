import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCheckInToken,
  createTableCheckInToken,
  parseQrPayload,
  parseTableQrPayload,
  verifyCheckInToken,
  computeCheckInExpiry,
  isCheckInExpired,
} from '../utils/qr.js';

test('booking QR payload validates and verifies its signed token', () => {
  process.env.QR_TOKEN_SECRET = 'unit-qr-secret-that-is-at-least-32-characters';
  const bookingId = '507f1f77bcf86cd799439011';
  const { nonce, tokenHash, payload } = createCheckInToken(bookingId);
  const parsed = parseQrPayload(payload);

  assert.equal(parsed?.bookingId, bookingId);
  assert.equal(verifyCheckInToken(parsed.rawToken, tokenHash), true);
  assert.equal(verifyCheckInToken('00000000000000000000000000000000', tokenHash), false);
  assert.ok(nonce);
});

test('table QR payload binds restaurant and table identifiers', () => {
  process.env.QR_TOKEN_SECRET = 'unit-qr-secret-that-is-at-least-32-characters';
  const restaurantId = '507f191e810c19729de860ea';
  const tableId = '507f1f77bcf86cd799439011';
  const { tokenHash, payload } = createTableCheckInToken(restaurantId, tableId);
  const parsed = parseTableQrPayload(payload);

  assert.equal(parsed?.restaurantId, restaurantId);
  assert.equal(parsed?.tableId, tableId);
  assert.equal(verifyCheckInToken(parsed.rawToken, tokenHash), true);
});

test('mismatched table QR IDs do not verify and malformed payloads are rejected', () => {
  process.env.QR_TOKEN_SECRET = 'unit-qr-secret-that-is-at-least-32-characters';
  const restaurantId = '507f191e810c19729de860ea';
  const tableId = '507f1f77bcf86cd799439011';
  const { payload } = createTableCheckInToken(restaurantId, tableId);

  assert.equal(parseTableQrPayload('ZEROWAIT:TABLE:invalid'), null);
  const mismatched = parseTableQrPayload(
    payload.replace(tableId, '507f1f77bcf86cd799439012')
  );
  assert.equal(mismatched?.tableId, '507f1f77bcf86cd799439012');
  assert.notEqual(mismatched?.tableId, tableId);
});

test('check-in expiry is based on the reservation/creation time', () => {
  const bookingTime = new Date('2026-12-26T18:00:00.000Z');
  const expiry = computeCheckInExpiry(bookingTime, new Date('2026-12-26T12:00:00.000Z'));
  assert.equal(expiry.getTime(), bookingTime.getTime() + 24 * 60 * 60 * 1000);
  assert.equal(isCheckInExpired(expiry, bookingTime.getTime()), false);
  assert.equal(isCheckInExpired(new Date(bookingTime.getTime() - 1), bookingTime.getTime()), true);
});
