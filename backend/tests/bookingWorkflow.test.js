import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Booking from '../models/Booking.js';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import { checkInBooking, getKitchenQueue, updateBookingStatus } from '../controllers/bookingController.js';
import { createCheckInToken, createTableCheckInToken } from '../utils/qr.js';

process.env.QR_TOKEN_SECRET = 'workflow-test-qr-secret-that-is-long-enough';

const ids = {
  user: new mongoose.Types.ObjectId('507f191e810c19729de860ea'),
  restaurant: new mongoose.Types.ObjectId('507f1f77bcf86cd799439011'),
  table: new mongoose.Types.ObjectId('507f1f77bcf86cd799439012'),
  otherTable: new mongoose.Types.ObjectId('507f1f77bcf86cd799439013'),
  booking: new mongoose.Types.ObjectId('507f1f77bcf86cd799439014'),
};
const originalMethods = {
  bookingFindById: Booking.findById,
  bookingFindOne: Booking.findOne,
  bookingFindOneAndUpdate: Booking.findOneAndUpdate,
  bookingFind: Booking.find,
  restaurantFindOne: Restaurant.findOne,
  tableFindOne: Table.findOne,
  tableUpdateOne: Table.updateOne,
};

after(() => {
  Booking.findById = originalMethods.bookingFindById;
  Booking.findOne = originalMethods.bookingFindOne;
  Booking.findOneAndUpdate = originalMethods.bookingFindOneAndUpdate;
  Booking.find = originalMethods.bookingFind;
  Restaurant.findOne = originalMethods.restaurantFindOne;
  Table.findOne = originalMethods.tableFindOne;
  Table.updateOne = originalMethods.tableUpdateOne;
});

function query(value) {
  return {
    select() { return this; },
    populate() { return this; },
    sort() { return this; },
    lean: async () => value,
  };
}

function makeBooking(overrides = {}) {
  const bookingQr = createCheckInToken(ids.booking.toString(), 'booking-nonce');
  return {
    _id: ids.booking,
    userId: ids.user,
    restaurantId: ids.restaurant,
    tableIds: [ids.table],
    status: 'confirmed',
    paymentStatus: 'partial',
    checkInStatus: 'not_checked_in',
    checkInNonce: bookingQr.nonce,
    checkInTokenHash: bookingQr.tokenHash,
    checkInExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    reservationStart: new Date(Date.now() - 60 * 1000),
    reservationEnd: new Date(Date.now() + 60 * 60 * 1000),
    bookingTime: new Date().toISOString(),
    createdAt: new Date(),
    items: [{ name: 'Test meal', quantity: 1, priceAtBooking: 100, prepTime: 10 }],
    totalAmount: 100,
    advanceAmount: 30,
    remainingAmount: 70,
    kitchenReleased: false,
    kitchenStatus: 'scheduled',
    notifyViaEmail: false,
    notifyViaWhatsApp: false,
    ...overrides,
  };
}

function makeTable(tableId = ids.table) {
  const qr = createTableCheckInToken(ids.restaurant.toString(), tableId.toString(), `table-${tableId}`);
  return {
    _id: tableId,
    restaurantId: ids.restaurant,
    tableName: 'Table 1',
    seats: 4,
    operationalStatus: 'available',
    checkInNonce: qr.nonce,
    checkInTokenHash: qr.tokenHash,
  };
}

function response() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function setupCheckIn({ booking = makeBooking(), table = makeTable() } = {}) {
  let bookingUpdates = 0;
  Booking.findById = () => query(booking);
  Table.findOne = () => query(table);
  Booking.findOneAndUpdate = (_filter, update) => {
    bookingUpdates += 1;
    Object.assign(booking, update.$set);
    return query({
      ...booking,
      restaurantId: { _id: ids.restaurant, name: 'Test Restaurant' },
      tableIds: [table],
    });
  };
  Table.updateOne = async () => ({ modifiedCount: 1 });

  const bookingQr = createCheckInToken(ids.booking.toString(), booking.checkInNonce);
  const tableQr = createTableCheckInToken(
    ids.restaurant.toString(),
    table._id.toString(),
    table.checkInNonce
  );
  const req = {
    params: { bookingId: ids.booking.toString() },
    user: { id: ids.user.toString(), role: 'user' },
    body: { bookingQrPayload: bookingQr.payload, tableQrPayload: tableQr.payload },
  };
  return { booking, table, req, bookingUpdates: () => bookingUpdates };
}

test('check-in rejects unauthorized, invalid, expired, and unassigned-table scans', async () => {
  const unauthorized = setupCheckIn();
  unauthorized.req.user.id = new mongoose.Types.ObjectId().toString();
  let res = response();
  await checkInBooking(unauthorized.req, res);
  assert.equal(res.statusCode, 403);

  const invalidToken = setupCheckIn();
  invalidToken.req.body.bookingQrPayload = 'ZEROWAIT:v1:invalid';
  res = response();
  await checkInBooking(invalidToken.req, res);
  assert.equal(res.statusCode, 400);

  const expired = setupCheckIn({ booking: makeBooking({ checkInExpiresAt: new Date(Date.now() - 1) }) });
  res = response();
  await checkInBooking(expired.req, res);
  assert.equal(res.statusCode, 410);

  const otherTable = setupCheckIn({ table: makeTable(ids.otherTable) });
  res = response();
  await checkInBooking(otherTable.req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(otherTable.bookingUpdates(), 0);

  const wrongRestaurant = setupCheckIn();
  wrongRestaurant.req.body.tableQrPayload = createTableCheckInToken(
    new mongoose.Types.ObjectId().toString(),
    ids.table.toString()
  ).payload;
  res = response();
  await checkInBooking(wrongRestaurant.req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(wrongRestaurant.bookingUpdates(), 0);
});

test('successful table check-in releases kitchen once and omits QR hashes from response', async () => {
  const state = setupCheckIn();
  let res = response();
  await checkInBooking(state.req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.checkInStatus, 'checked_in');
  assert.equal(res.body.kitchenReleased, true);
  assert.equal(state.bookingUpdates(), 1);
  assert.equal(res.body.table.checkInNonce, undefined);
  assert.equal(res.body.table.checkInTokenHash, undefined);

  res = response();
  await checkInBooking(state.req, res);
  assert.equal(res.statusCode, 409);
  assert.equal(state.bookingUpdates(), 1);
});

test('restaurant kitchen cannot prepare before check-in and can prepare after release', async () => {
  let booking = makeBooking();
  const restaurant = {
    _id: ids.restaurant,
    name: 'Test Restaurant',
    notifyViaEmail: false,
    notifyViaWhatsApp: false,
  };
  Restaurant.findOne = async () => restaurant;
  Booking.findOne = () => query(booking);
  let updateCount = 0;
  Booking.findOneAndUpdate = (_filter, update) => {
    updateCount += 1;
    booking = { ...booking, ...update.$set };
    return query(booking);
  };

  const req = {
    params: { id: ids.booking.toString() },
    user: { id: ids.user.toString(), role: 'restaurant' },
    body: { status: 'preparing' },
  };
  let res = response();
  await updateBookingStatus(req, res);
  assert.equal(res.statusCode, 409);
  assert.equal(updateCount, 0);

  booking = makeBooking({ checkInStatus: 'checked_in', kitchenReleased: true });
  res = response();
  await updateBookingStatus(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'preparing');
  assert.equal(updateCount, 1);
});

test('restaurant kitchen queue excludes every booking without verified release', async () => {
  const restaurant = { _id: ids.restaurant };
  Restaurant.findOne = async () => restaurant;
  let filter;
  Booking.find = (queryValue) => {
    filter = queryValue;
    return query([]);
  };
  const res = response();
  await getKitchenQueue({ user: { id: ids.user.toString() } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(filter.checkInStatus, 'checked_in');
  assert.equal(filter.kitchenReleased, true);
});

test('new booking model defaults keep food unreleased before check-in', () => {
  const booking = new Booking({
    userId: ids.user,
    restaurantId: ids.restaurant,
    customerName: 'Test Customer',
    numberOfPeople: 2,
    totalAmount: 100,
    advanceAmount: 30,
  });

  assert.equal(booking.kitchenReleased, false);
});
