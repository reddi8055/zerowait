import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Booking from '../models/Booking.js';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import User from '../models/User.js';
import RazorpayPaymentRecord from '../models/RazorpayPaymentRecord.js';
import { authorize } from '../middleware/authMiddleware.js';
import {
  getMyBillingSettings,
  updateMyBillingSettings,
} from '../controllers/restaurantController.js';
import {
  acceptBooking,
  confirmRemainingPaymentByRestaurant,
  createBooking,
  downloadBookingReceiptPdf,
  getBookingBillingPreview,
  getBookingReceipt,
  getKitchenQueue,
  markManualRefundCompleted,
  rejectBooking,
  updateBookingStatus,
  updateBookingTip,
} from '../controllers/bookingController.js';
import {
  buildLegacyBillingSnapshot,
  calculateBillingBreakdown,
  resolveBookingBillingSnapshot,
  validateBillingSettingsInput,
} from '../utils/pricing.js';
import {
  evaluateMenuItemAvailability,
  formatTime12h,
  validateAvailabilitySchedule,
} from '../utils/menuAvailability.js';
import { resolveApprovalStatus } from '../utils/scheduling.js';

const origEnv = {
  NODE_ENV: process.env.NODE_ENV,
  ALLOW_DEMO_PAYMENTS: process.env.ALLOW_DEMO_PAYMENTS,
  QR_TOKEN_SECRET: process.env.QR_TOKEN_SECRET,
  RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID,
  RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
};

process.env.NODE_ENV = 'development';
process.env.ALLOW_DEMO_PAYMENTS = 'true';
process.env.QR_TOKEN_SECRET = 'billing-approval-test-qr-secret-min-32-chars';
delete process.env.RAZORPAY_KEY_ID;
delete process.env.RAZORPAY_KEY_SECRET;

const IDS = {
  owner: new mongoose.Types.ObjectId('617f191e810c19729de86001'),
  otherOwner: new mongoose.Types.ObjectId('617f191e810c19729de86002'),
  customer: new mongoose.Types.ObjectId('617f191e810c19729de86003'),
  otherCustomer: new mongoose.Types.ObjectId('617f191e810c19729de86004'),
  restaurant: new mongoose.Types.ObjectId('617f1f77bcf86cd799439101'),
  otherRestaurant: new mongoose.Types.ObjectId('617f1f77bcf86cd799439102'),
  dish: new mongoose.Types.ObjectId('617f1f77bcf86cd799439201'),
};

const originals = {
  userFindById: User.findById,
  restaurantFindById: Restaurant.findById,
  restaurantFindOne: Restaurant.findOne,
  menuItemFind: MenuItem.find,
  tableFind: Table.find,
  tableFindOne: Table.findOne,
  tableFindOneAndUpdate: Table.findOneAndUpdate,
  tableUpdateOne: Table.updateOne,
  tableUpdateMany: Table.updateMany,
  bookingFind: Booking.find,
  bookingFindOne: Booking.findOne,
  bookingFindById: Booking.findById,
  bookingFindByIdAndUpdate: Booking.findByIdAndUpdate,
  bookingFindOneAndUpdate: Booking.findOneAndUpdate,
  bookingCreate: Booking.create,
  bookingExists: Booking.exists,
  razorpayUpdateOne: RazorpayPaymentRecord.updateOne,
};

const db = {
  users: [],
  restaurants: [],
  tables: [],
  menuItems: [],
  bookings: [],
};

function idStr(v) {
  if (!v) return '';
  if (typeof v === 'object' && v._id) return v._id.toString();
  return v.toString();
}

function clone(val) {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (val instanceof mongoose.Types.ObjectId) return new mongoose.Types.ObjectId(val.toString());
  if (val instanceof Date) return new Date(val.getTime());
  if (Array.isArray(val)) return val.map(clone);
  const copy = {};
  for (const [k, v] of Object.entries(val)) copy[k] = clone(v);
  return copy;
}

function getNestedValue(obj, path) {
  if (!obj || typeof obj !== 'object') return undefined;
  if (!path.includes('.')) return obj[path];
  return path.split('.').reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

function matchCond(doc, cond) {
  if (!cond || typeof cond !== 'object') return true;
  for (const [k, expected] of Object.entries(cond)) {
    if (k === '$or') {
      if (!expected.some((sub) => matchCond(doc, sub))) return false;
      continue;
    }
    const actual = getNestedValue(doc, k);
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !(expected instanceof mongoose.Types.ObjectId)) {
      if ('$ne' in expected && idStr(actual) === idStr(expected.$ne)) return false;
      if ('$in' in expected) {
        const list = expected.$in.map(idStr);
        if (Array.isArray(actual)) {
          if (!actual.some((entry) => list.includes(idStr(entry)))) return false;
        } else if (!list.includes(idStr(actual))) {
          return false;
        }
      }
      if ('$lte' in expected) {
        if (actual === null || actual === undefined) return false;
        if (new Date(actual).getTime() > new Date(expected.$lte).getTime()) return false;
      }
      if ('$exists' in expected) {
        const ex = actual !== undefined;
        if (Boolean(expected.$exists) !== ex) return false;
      }
      continue;
    }
    if (expected === null) {
      if (actual !== null && actual !== undefined) return false;
      continue;
    }
    if (Array.isArray(actual)) {
      if (!actual.some((e) => idStr(e) === idStr(expected))) return false;
    } else if (idStr(actual) !== idStr(expected)) {
      return false;
    }
  }
  return true;
}

function applySet(target, update) {
  if (update?.$set) {
    for (const [k, v] of Object.entries(update.$set)) {
      if (k.includes('.')) {
        const parts = k.split('.');
        let ptr = target;
        while (parts.length > 1) {
          const p = parts.shift();
          ptr[p] = ptr[p] || {};
          ptr = ptr[p];
        }
        ptr[parts[0]] = clone(v);
      } else {
        target[k] = clone(v);
      }
    }
  }
}

function makeChain(runFn) {
  const pops = [];
  const q = {
    select() { return q; },
    sort() { return q; },
    populate(path) { pops.push(path); return q; },
    lean() { return Promise.resolve(runFn(pops)); },
    catch(onReject) {
      return Promise.resolve(runFn(pops)).catch(onReject);
    },
    then(resolve, reject) {
      return Promise.resolve(runFn(pops)).then(resolve, reject);
    },
  };
  return q;
}

function hydrateDoc(raw, store) {
  if (!raw) return null;
  const d = clone(raw);
  return {
    ...d,
    toObject() {
      const { toObject: _t, save: _s, ...plain } = this;
      return clone(plain);
    },
    async save() {
      const { toObject: _t, save: _s, ...plain } = this;
      const idx = store.findIndex((item) => idStr(item._id) === idStr(this._id));
      if (idx >= 0) store[idx] = clone(plain);
      return this;
    },
  };
}

function populateBookingDoc(raw, pops = []) {
  const copy = clone(raw);
  for (const path of pops) {
    if (path === 'tableIds' && Array.isArray(copy.tableIds)) {
      copy.tableIds = copy.tableIds
        .map((id) => db.tables.find((t) => idStr(t._id) === idStr(id)))
        .filter(Boolean)
        .map(clone);
    }
    if (path === 'restaurantId' && copy.restaurantId) {
      const rest = db.restaurants.find((r) => idStr(r._id) === idStr(copy.restaurantId));
      if (rest) copy.restaurantId = clone(rest);
    }
  }
  return copy;
}

beforeEach(() => {
  db.users = [
    { _id: IDS.customer, name: 'Aarav', email: 'aarav@test.com', phone: '+919876543210', role: 'user' },
    { _id: IDS.otherCustomer, name: 'Neha', email: 'neha@test.com', phone: '+919111122222', role: 'user' },
    { _id: IDS.owner, name: 'Chef Owner', email: 'owner@test.com', role: 'restaurant' },
    { _id: IDS.otherOwner, name: 'Other Owner', email: 'other@test.com', role: 'restaurant' },
  ];
  db.restaurants = [
    {
      _id: IDS.restaurant,
      ownerId: IDS.owner,
      name: 'Saffron House',
      address: '42 MG Road',
      city: 'Bengaluru',
      cuisineType: 'Indian',
      currentWaitTime: 10,
      notifyViaEmail: false,
      notifyViaWhatsApp: false,
    },
    {
      _id: IDS.otherRestaurant,
      ownerId: IDS.otherOwner,
      name: 'Other Bistro',
      address: '99 Park St',
      city: 'Pune',
      notifyViaEmail: false,
      notifyViaWhatsApp: false,
    },
  ];
  db.tables = [
    {
      _id: new mongoose.Types.ObjectId('617f1f77bcf86cd799439301'),
      restaurantId: IDS.restaurant,
      tableName: 'Table 1',
      seats: 4,
      operationalStatus: 'available',
      bookingLockExpiresAt: null,
    },
    {
      _id: new mongoose.Types.ObjectId('617f1f77bcf86cd799439302'),
      restaurantId: IDS.restaurant,
      tableName: 'Table 2',
      seats: 4,
      operationalStatus: 'available',
      bookingLockExpiresAt: null,
    },
  ];
  db.menuItems = [
    {
      _id: IDS.dish,
      restaurantId: IDS.restaurant,
      name: 'Paneer Tikka',
      price: 250,
      prepTime: 15,
      isAvailable: true,
    },
  ];
  db.bookings = [];
});

User.findById = (id) => makeChain(() => hydrateDoc(db.users.find((u) => idStr(u._id) === idStr(id)), db.users));
Restaurant.findById = (id) => makeChain(() => hydrateDoc(db.restaurants.find((r) => idStr(r._id) === idStr(id)), db.restaurants));
Restaurant.findOne = (filter) => makeChain(() => hydrateDoc(db.restaurants.find((r) => matchCond(r, filter)), db.restaurants));
MenuItem.find = (filter) => makeChain(() => db.menuItems.filter((m) => matchCond(m, filter)).map(clone));
Table.find = (filter) => makeChain(() => db.tables.filter((t) => matchCond(t, filter)).map(clone));
Table.findOne = (filter) => makeChain(() => clone(db.tables.find((t) => matchCond(t, filter)) || null));
Table.findOneAndUpdate = (filter, update) => makeChain(() => {
  const target = db.tables.find((t) => matchCond(t, filter));
  if (!target) return null;
  applySet(target, update);
  return clone(target);
});
Table.updateOne = async (filter, update) => {
  const target = db.tables.find((t) => matchCond(t, filter));
  if (target) applySet(target, update);
  return { modifiedCount: target ? 1 : 0 };
};
Table.updateMany = async (filter, update) => {
  let count = 0;
  for (const t of db.tables) {
    if (matchCond(t, filter)) {
      applySet(t, update);
      count += 1;
    }
  }
  return { modifiedCount: count };
};
Booking.find = (filter) => makeChain((pops) => db.bookings.filter((b) => matchCond(b, filter)).map((b) => populateBookingDoc(b, pops)));
Booking.findOne = (filter) => makeChain((pops) => {
  const target = db.bookings.find((b) => matchCond(b, filter));
  return target ? populateBookingDoc(target, pops) : null;
});
Booking.findById = (id) => makeChain((pops) => {
  const target = db.bookings.find((b) => idStr(b._id) === idStr(id));
  return target ? hydrateDoc(populateBookingDoc(target, pops), db.bookings) : null;
});
Booking.findByIdAndUpdate = (id, update) => makeChain((pops) => {
  const target = db.bookings.find((b) => idStr(b._id) === idStr(id));
  if (!target) return null;
  applySet(target, update);
  return populateBookingDoc(target, pops);
});
Booking.findOneAndUpdate = (filter, update) => makeChain((pops) => {
  const target = db.bookings.find((b) => matchCond(b, filter));
  if (!target) return null;
  applySet(target, update);
  return populateBookingDoc(target, pops);
});
Booking.create = async (data) => {
  const created = { createdAt: new Date(), ...clone(data), _id: data._id || new mongoose.Types.ObjectId() };
  db.bookings.push(created);
  return clone(created);
};
Booking.exists = async (filter) => {
  const found = db.bookings.find((b) => matchCond(b, filter));
  return found ? { _id: found._id } : null;
};
RazorpayPaymentRecord.updateOne = async () => ({ modifiedCount: 0 });

after(() => {
  User.findById = originals.userFindById;
  Restaurant.findById = originals.restaurantFindById;
  Restaurant.findOne = originals.restaurantFindOne;
  MenuItem.find = originals.menuItemFind;
  Table.find = originals.tableFind;
  Table.findOne = originals.tableFindOne;
  Table.findOneAndUpdate = originals.tableFindOneAndUpdate;
  Table.updateOne = originals.tableUpdateOne;
  Table.updateMany = originals.tableUpdateMany;
  Booking.find = originals.bookingFind;
  Booking.findOne = originals.bookingFindOne;
  Booking.findById = originals.bookingFindById;
  Booking.findByIdAndUpdate = originals.bookingFindByIdAndUpdate;
  Booking.findOneAndUpdate = originals.bookingFindOneAndUpdate;
  Booking.create = originals.bookingCreate;
  Booking.exists = originals.bookingExists;
  RazorpayPaymentRecord.updateOne = originals.razorpayUpdateOne;
  process.env.NODE_ENV = origEnv.NODE_ENV;
  process.env.ALLOW_DEMO_PAYMENTS = origEnv.ALLOW_DEMO_PAYMENTS;
  process.env.QR_TOKEN_SECRET = origEnv.QR_TOKEN_SECRET;
  if (origEnv.RAZORPAY_KEY_ID) process.env.RAZORPAY_KEY_ID = origEnv.RAZORPAY_KEY_ID;
  if (origEnv.RAZORPAY_KEY_SECRET) process.env.RAZORPAY_KEY_SECRET = origEnv.RAZORPAY_KEY_SECRET;
});

function resMock() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    set(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
    send(d) { this.body = d; return this; },
  };
}

// ============================================================================
// SECTION 1: BILLING SETTINGS, SERVER CALCULATIONS, SNAPSHOTS, TIPS & RECEIPTS
// ============================================================================

test('Billing 1: unauthorized users blocked from billing settings; owner can save & read settings', async () => {
  const authMiddleware = authorize('restaurant');
  const blockedRes = resMock();
  let passedNext = false;
  authMiddleware({ user: { id: IDS.customer.toString(), role: 'user' } }, blockedRes, () => { passedNext = true; });
  assert.equal(passedNext, false);
  assert.equal(blockedRes.statusCode, 403);

  const patchRes = resMock();
  await updateMyBillingSettings(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      body: {
        gst: { enabled: true, percentage: 5, registrationNumber: '29ABCDE1234F1Z5' },
        serviceCharge: { enabled: true, type: 'percentage', value: 10 },
        additionalCharges: [{ name: 'Packaging Fee', type: 'fixed', value: 25, enabled: true }],
        tipping: { enabled: true, suggestedPercentages: [5, 10, 15] },
      },
    },
    patchRes
  );
  assert.equal(patchRes.statusCode, 200);
  assert.equal(patchRes.body.billingSettings.gst.percentage, 5);
  assert.equal(patchRes.body.billingSettings.serviceCharge.value, 10);
  assert.equal(patchRes.body.billingSettings.additionalCharges[0].name, 'Packaging Fee');

  const getRes = resMock();
  await getMyBillingSettings({ user: { id: IDS.owner.toString(), role: 'restaurant' } }, getRes);
  assert.equal(getRes.statusCode, 200);
  assert.equal(getRes.body.billingSettings.gst.registrationNumber, '29ABCDE1234F1Z5');
});

test('Billing 2: billing settings validation rejects negative, duplicate, NaN, and over-limit inputs', () => {
  assert.throws(() => validateBillingSettingsInput({ gst: { enabled: true, percentage: -5 } }), { statusCode: 400 });
  assert.throws(() => validateBillingSettingsInput({ gst: { enabled: true, percentage: 51 } }), { statusCode: 400 });
  assert.throws(() => validateBillingSettingsInput({ serviceCharge: { enabled: true, type: 'percentage', value: 120 } }), { statusCode: 400 });
  assert.throws(() => validateBillingSettingsInput({ serviceCharge: { enabled: true, type: 'fixed', value: -10 } }), { statusCode: 400 });
  assert.throws(() => validateBillingSettingsInput({ additionalCharges: [{ name: '', type: 'fixed', value: 10, enabled: true }] }), { statusCode: 400 });
  assert.throws(
    () =>
      validateBillingSettingsInput({
        additionalCharges: [
          { name: 'Cutlery', type: 'fixed', value: 10, enabled: true },
          { name: 'cutlery', type: 'fixed', value: 20, enabled: true },
        ],
      }),
    { statusCode: 409 }
  );
  assert.throws(() => validateBillingSettingsInput({ tipping: { enabled: true, suggestedPercentages: ['abc'] } }), { statusCode: 400 });
});

test('Billing 3: calculation engine keeps optional charges off by default, leaves tips untaxed, and tracks overpayments safely', () => {
  const zeroDefaults = calculateBillingBreakdown({ subtotal: 500, billingSettings: null });
  assert.equal(zeroDefaults.taxAmount, 0);
  assert.equal(zeroDefaults.serviceChargeAmount, 0);
  assert.equal(zeroDefaults.additionalChargesAmount, 0);
  assert.equal(zeroDefaults.tipAmount, 0);
  assert.equal(zeroDefaults.totalAmount, 500);
  assert.equal(zeroDefaults.advanceAmount, 150);

  const configured = calculateBillingBreakdown({
    subtotal: 500,
    billingSettings: {
      gst: { enabled: true, percentage: 5, registrationNumber: '29TEST1234F1Z2' },
      serviceCharge: { enabled: true, type: 'percentage', value: 10 },
      additionalCharges: [{ name: 'Cover Charge', type: 'fixed', value: 50, enabled: true }],
      tipping: { enabled: true, suggestedPercentages: [5, 10] },
    },
    tipAmount: 100,
  });
  // GST = 5% of 500 = 25 (NOT taxed on 100 tip!)
  // Service = 10% of 500 = 50
  // Additional = 50
  // ChargesTotal = 625; Total w/ tip = 725; Advance = 30% of 625 = 187.50
  assert.equal(configured.taxAmount, 25);
  assert.equal(configured.serviceChargeAmount, 50);
  assert.equal(configured.additionalChargesAmount, 50);
  assert.equal(configured.tipAmount, 100);
  assert.equal(configured.totalAmount, 725);
  assert.equal(configured.advanceAmount, 187.5);
  assert.equal(configured.remainingAmount, 537.5);

  const overpaid = calculateBillingBreakdown({
    subtotal: 200,
    billingSettings: null,
    advancePaid: 150,
    finalCollected: 100,
  });
  assert.equal(overpaid.remainingAmount, 0);
  assert.equal(overpaid.overpaidAmount, 50);
});

test('Billing 4: booking ignores tampered client totals, snapshots billing, and isolates from later settings edits', async () => {
  db.restaurants[0].billingSettings = {
    gst: { enabled: true, percentage: 5, registrationNumber: '29GSTTEST0001' },
    serviceCharge: { enabled: true, type: 'fixed', value: 40 },
    additionalCharges: [{ name: 'Eco Packing', type: 'percentage', value: 4, enabled: true }],
    tipping: { enabled: true, suggestedPercentages: [5, 10] },
  };

  const previewRes = resMock();
  await getBookingBillingPreview(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        items: [{ menuItemId: IDS.dish.toString(), quantity: 2 }], // 500
        tipAmount: 50,
      },
    },
    previewRes
  );
  assert.equal(previewRes.statusCode, 200);
  assert.equal(previewRes.body.subtotal, 500);
  assert.equal(previewRes.body.taxAmount, 25);
  assert.equal(previewRes.body.serviceChargeAmount, 40);
  assert.equal(previewRes.body.additionalChargesAmount, 20);
  assert.equal(previewRes.body.tipAmount, 50);
  assert.equal(previewRes.body.totalAmount, 635);

  const createRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [db.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
        items: [{ menuItemId: IDS.dish.toString(), quantity: 2 }],
        tipAmount: 50,
        subtotal: 1,
        taxAmount: 0,
        totalAmount: 1,
        advanceAmount: 1,
      },
    },
    createRes
  );
  assert.equal(createRes.statusCode, 201);
  const bookingId = createRes.body.bookingId;
  assert.equal(createRes.body.booking.totalAmount, 635);

  // Restaurant changes billing settings completely afterward
  db.restaurants[0].billingSettings = {
    gst: { enabled: true, percentage: 18, registrationNumber: '29NEW999' },
    serviceCharge: { enabled: true, type: 'fixed', value: 500 },
    additionalCharges: [],
    tipping: { enabled: false, suggestedPercentages: [] },
  };

  // Historical receipt STILL uses frozen snapshot
  const receiptRes = resMock();
  await getBookingReceipt(
    { user: { id: IDS.customer.toString(), role: 'user' }, params: { bookingId } },
    receiptRes
  );
  assert.equal(receiptRes.statusCode, 200);
  assert.equal(receiptRes.body.gst.amount, 25);
  assert.equal(receiptRes.body.serviceCharge.amount, 40);
  assert.equal(receiptRes.body.totalAmount, 635);
  assert.equal(receiptRes.body.isEstimated, true);
  assert.equal(receiptRes.body.receiptState, 'ESTIMATED / PARTIALLY PAID BILL');
});

test('Billing 5: tip update respects tipping enabled toggle, blocks post-payment tip edits, and validates manual settlement', async () => {
  db.restaurants[0].billingSettings = {
    gst: { enabled: true, percentage: 5 },
    serviceCharge: { enabled: false, type: 'percentage', value: 0 },
    additionalCharges: [],
    tipping: { enabled: true, suggestedPercentages: [5, 10] },
  };

  const futureSlot = new Date(Date.now() + 90 * 60 * 1000).toISOString();
  const createRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [db.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: futureSlot,
        items: [{ menuItemId: IDS.dish.toString(), quantity: 2 }], // 500 + 25 GST = 525 (advance 157.5)
      },
    },
    createRes
  );
  assert.equal(createRes.statusCode, 201);
  const bookingId = createRes.body.bookingId;

  // Negative tip rejected
  const negTipRes = resMock();
  await updateBookingTip(
    { user: { id: IDS.customer.toString(), role: 'user' }, params: { bookingId }, body: { tipAmount: -10 } },
    negTipRes
  );
  assert.equal(negTipRes.statusCode, 400);

  // Customer adds optional tip Rs 50
  const okTipRes = resMock();
  await updateBookingTip(
    { user: { id: IDS.customer.toString(), role: 'user' }, params: { bookingId }, body: { tipAmount: 50 } },
    okTipRes
  );
  assert.equal(okTipRes.statusCode, 200);
  assert.equal(okTipRes.body.booking.tipAmount, 50);
  assert.equal(okTipRes.body.booking.totalAmount, 575);
  assert.equal(okTipRes.body.booking.remainingAmount, 417.5);

  // Accept -> Preparing -> Ready -> Served
  await acceptBooking({ user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: {} }, resMock());
  await updateBookingStatus({ user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: { status: 'preparing' } }, resMock());
  await updateBookingStatus({ user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: { status: 'ready' } }, resMock());
  await updateBookingStatus({ user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: { status: 'served' } }, resMock());

  // Invalid manual method rejected
  const badMethodRes = resMock();
  await confirmRemainingPaymentByRestaurant(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { bookingId }, body: { paymentMethod: 'crypto' } },
    badMethodRes
  );
  assert.equal(badMethodRes.statusCode, 400);

  // Over-collection rejected
  const overCollectRes = resMock();
  await confirmRemainingPaymentByRestaurant(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      params: { bookingId },
      body: { paymentMethod: 'upi_collected', collectedAmount: 1000 },
    },
    overCollectRes
  );
  assert.equal(overCollectRes.statusCode, 400);

  // Valid manual UPI settlement completes booking cleanly
  const settleRes = resMock();
  await confirmRemainingPaymentByRestaurant(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      params: { bookingId },
      body: { paymentMethod: 'upi_collected' },
    },
    settleRes
  );
  assert.equal(settleRes.statusCode, 200);
  assert.equal(settleRes.body.booking.paymentStatus, 'paid');
  assert.equal(settleRes.body.booking.status, 'completed');
  assert.equal(settleRes.body.booking.finalCollectedAmount, 417.5);
  assert.equal(settleRes.body.booking.remainingAmount, 0);

  // Duplicate settlement & post-payment tip edits blocked
  const dupSettle = resMock();
  await confirmRemainingPaymentByRestaurant(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { bookingId }, body: { paymentMethod: 'cash_collected' } },
    dupSettle
  );
  assert.equal(dupSettle.statusCode, 409);

  const postPayTip = resMock();
  await updateBookingTip(
    { user: { id: IDS.customer.toString(), role: 'user' }, params: { bookingId }, body: { tipAmount: 80 } },
    postPayTip
  );
  assert.equal(postPayTip.statusCode, 409);

  // Receipt now reflects FINAL PAID RECEIPT and real PDF download succeeds
  const finalReceipt = resMock();
  await getBookingReceipt({ user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { bookingId } }, finalReceipt);
  assert.equal(finalReceipt.statusCode, 200);
  assert.equal(finalReceipt.body.receiptState, 'FINAL PAID RECEIPT');
  assert.equal(finalReceipt.body.isEstimated, false);

  const pdfRes = resMock();
  await downloadBookingReceiptPdf({ user: { id: IDS.customer.toString(), role: 'user' }, params: { bookingId } }, pdfRes);
  assert.equal(pdfRes.statusCode, 200);
  assert.equal(pdfRes.headers['content-type'], 'application/pdf');
  assert.ok(Buffer.isBuffer(pdfRes.body));
  assert.equal(pdfRes.body.slice(0, 5).toString(), '%PDF-');

  // Unauthorized third party blocked from viewing or downloading receipt
  const unauthReceipt = resMock();
  await getBookingReceipt({ user: { id: IDS.otherCustomer.toString(), role: 'user' }, params: { bookingId } }, unauthReceipt);
  assert.equal(unauthReceipt.statusCode, 403);
});

test('Billing 6: legacy booking without billingSnapshot resolves safely for receipts and totals', () => {
  const legacyBooking = {
    _id: new mongoose.Types.ObjectId(),
    userId: IDS.customer,
    restaurantId: IDS.restaurant,
    customerName: 'Legacy User',
    bookingTime: new Date().toISOString(),
    numberOfPeople: 2,
    items: [{ name: 'Old Dish', quantity: 1, priceAtBooking: 300 }],
    subtotal: 300,
    taxAmount: 15,
    totalAmount: 315,
    advanceAmount: 94.5,
    remainingAmount: 220.5,
    paymentStatus: 'partial',
    status: 'confirmed',
  };
  const resolved = resolveBookingBillingSnapshot(legacyBooking);
  assert.equal(resolved.isLegacyFallback, true);
  assert.equal(resolved.subtotal, 300);
  assert.equal(resolved.taxAmount, 15);
  assert.equal(resolved.totalAmount, 315);
  assert.equal(buildLegacyBillingSnapshot(legacyBooking).gst.amount, 15);
  assert.equal(resolveApprovalStatus(legacyBooking), 'accepted');
});

// ============================================================================
// SECTION 2: RESTAURANT APPROVAL, REJECTION/REFUND, & KITCHEN WORKFLOW
// ============================================================================

test('Approval 1: new booking starts pending approval, holds selected table, and stays locked out of kitchen', async () => {
  const futureSlot = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const res = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [db.tables[0]._id.toString()],
        numberOfPeople: 4,
        bookingTime: futureSlot,
        items: [{ menuItemId: IDS.dish.toString(), quantity: 2 }],
        specialInstructions: 'Less spicy please',
      },
    },
    res
  );
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.approvalStatus, 'pending');
  assert.equal(res.body.booking.approvalStatus, 'pending');
  assert.equal(res.body.booking.kitchenReleased, false);
  assert.equal(res.body.booking.kitchenStatus, 'on_hold');
  assert.equal(db.tables[0].operationalStatus, 'reserved');

  const kitchenRes = resMock();
  await getKitchenQueue({ user: { id: IDS.owner.toString(), role: 'restaurant' } }, kitchenRes);
  assert.equal(kitchenRes.statusCode, 200);
  assert.equal(kitchenRes.body.length, 0);

  const prepBlocked = resMock();
  await updateBookingStatus(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: res.body.bookingId }, body: { status: 'preparing' } },
    prepBlocked
  );
  assert.equal(prepBlocked.statusCode, 409);
});

test('Approval 2: accept transitions pending -> accepted, unlocks kitchen without QR check-in, and blocks double accept', async () => {
  const futureSlot = new Date(Date.now() + 40 * 60 * 1000).toISOString();
  const createRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [db.tables[0]._id.toString(), db.tables[1]._id.toString()],
        numberOfPeople: 6,
        bookingTime: futureSlot,
        items: [{ menuItemId: IDS.dish.toString(), quantity: 1 }],
      },
    },
    createRes
  );
  const bookingId = createRes.body.bookingId;

  // Cross-restaurant owner cannot accept
  const wrongOwner = resMock();
  await acceptBooking({ user: { id: IDS.otherOwner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: {} }, wrongOwner);
  assert.equal(wrongOwner.statusCode, 404);

  const acceptRes = resMock();
  await acceptBooking({ user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: {} }, acceptRes);
  assert.equal(acceptRes.statusCode, 200);
  assert.equal(acceptRes.body.booking.approvalStatus, 'accepted');
  assert.equal(acceptRes.body.booking.kitchenReleased, true);
  assert.equal(acceptRes.body.booking.kitchenStatus, 'scheduled');

  // Double accept rejected cleanly
  const dupAccept = resMock();
  await acceptBooking({ user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: {} }, dupAccept);
  assert.equal(dupAccept.statusCode, 409);

  // Immediately visible in Kitchen Queue and can advance preparing -> ready -> served WITHOUT QR scan
  const kitchenRes = resMock();
  await getKitchenQueue({ user: { id: IDS.owner.toString(), role: 'restaurant' } }, kitchenRes);
  assert.equal(kitchenRes.statusCode, 200);
  assert.equal(kitchenRes.body.length, 1);

  const prepRes = resMock();
  await updateBookingStatus({ user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: { status: 'preparing' } }, prepRes);
  assert.equal(prepRes.statusCode, 200);
  assert.equal(prepRes.body.status, 'preparing');
});

test('Approval 3: reject requires reason, releases table slot, flags manual refund honestly, and allows clean rebooking', async () => {
  const futureSlot = new Date(Date.now() + 50 * 60 * 1000).toISOString();
  const createRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [db.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: futureSlot,
        items: [{ menuItemId: IDS.dish.toString(), quantity: 2 }], // advance paid in demo mode = 150
      },
    },
    createRes
  );
  const bookingId = createRes.body.bookingId;

  // Reject without reason fails 400
  const noReason = resMock();
  await rejectBooking({ user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: { reason: '   ' } }, noReason);
  assert.equal(noReason.statusCode, 400);

  // Reject with valid reason sets accurate refundStatus = manual_refund_required (never faking refunded!)
  const rejectRes = resMock();
  await rejectBooking(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      params: { id: bookingId },
      body: { reason: 'Full kitchen capacity for private event' },
    },
    rejectRes
  );
  assert.equal(rejectRes.statusCode, 200);
  assert.equal(rejectRes.body.booking.approvalStatus, 'rejected');
  assert.equal(rejectRes.body.booking.status, 'cancelled');
  assert.equal(rejectRes.body.booking.rejectionReason, 'Full kitchen capacity for private event');
  assert.equal(rejectRes.body.booking.refundStatus, 'manual_refund_required');
  assert.equal(rejectRes.body.booking.refundAmount, 150);
  assert.equal(db.tables[0].operationalStatus, 'available');

  // Cannot accept after rejection or reject twice
  const acceptRejected = resMock();
  await acceptBooking({ user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: {} }, acceptRejected);
  assert.equal(acceptRejected.statusCode, 409);

  const dupReject = resMock();
  await rejectBooking({ user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: { reason: 'Again' } }, dupReject);
  assert.equal(dupReject.statusCode, 409);

  // Another customer can immediately re-book the released table slot cleanly
  const rebookRes = resMock();
  await createBooking(
    {
      user: { id: IDS.otherCustomer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [db.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: futureSlot,
        items: [],
      },
    },
    rebookRes
  );
  assert.equal(rebookRes.statusCode, 201);

  // Restaurant marks manual refund completed; duplicate manual refund rejected
  const manualRefundRes = resMock();
  await markManualRefundCompleted(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      params: { bookingId },
      body: { refundId: 'UPI-REF-8891', refundNote: 'Refunded via UPI' },
    },
    manualRefundRes
  );
  assert.equal(manualRefundRes.statusCode, 200);
  assert.equal(manualRefundRes.body.booking.refundStatus, 'refunded');
  assert.equal(manualRefundRes.body.booking.refundId, 'UPI-REF-8891');

  const dupRefundRes = resMock();
  await markManualRefundCompleted(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { bookingId }, body: {} },
    dupRefundRes
  );
  assert.equal(dupRefundRes.statusCode, 409);

  // Table-only rejection sets refundStatus = not_required
  const rejectZeroRes = resMock();
  await rejectBooking(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: rebookRes.body.bookingId }, body: { reason: 'Table maintenance' } },
    rejectZeroRes
  );
  assert.equal(rejectZeroRes.statusCode, 200);
  assert.equal(rejectZeroRes.body.booking.refundStatus, 'not_required');
  assert.equal(rejectZeroRes.body.booking.refundAmount, 0);
});

// ============================================================================
// SECTION 4: RESTAURANT ADVANCE POLICY & MENU SOLD-OUT / SCHEDULE AVAILABILITY
// ============================================================================

test('Billing 8: configurable advance payment policy validation, calculation & booking checkout', async () => {
  assert.throws(() => validateBillingSettingsInput({ advancePayment: { type: 'percentage', value: -5 } }), { statusCode: 400 });
  assert.throws(() => validateBillingSettingsInput({ advancePayment: { type: 'percentage', value: 120 } }), { statusCode: 400 });
  assert.throws(() => validateBillingSettingsInput({ advancePayment: { type: 'fixed', value: -10 } }), { statusCode: 400 });
  assert.throws(() => validateBillingSettingsInput({ advancePayment: { type: 'unknown', value: 20 } }), { statusCode: 400 });
  assert.throws(() => validateBillingSettingsInput({ advancePayment: { type: 'percentage', value: 'abc' } }), { statusCode: 400 });

  const fixedCap = calculateBillingBreakdown({
    subtotal: 250,
    billingSettings: { advancePayment: { type: 'fixed', value: 600 } },
    tipAmount: 0,
  });
  assert.equal(fixedCap.advanceAmount, 250);
  assert.equal(fixedCap.remainingAmount, 0);
  assert.equal(fixedCap.snapshot.advancePayment.type, 'fixed');
  assert.equal(fixedCap.snapshot.advancePayment.value, 600);

  const patchRes = resMock();
  await updateMyBillingSettings(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      body: { advancePayment: { type: 'percentage', value: 50 } },
    },
    patchRes
  );
  assert.equal(patchRes.statusCode, 200);
  assert.equal(patchRes.body.billingSettings.advancePayment.type, 'percentage');
  assert.equal(patchRes.body.billingSettings.advancePayment.value, 50);

  const createRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [db.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
        items: [{ menuItemId: IDS.dish.toString(), quantity: 2 }],
        tipAmount: 0,
      },
    },
    createRes
  );
  assert.equal(createRes.statusCode, 201);
  assert.equal(createRes.body.booking.totalAmount, 500);
  assert.equal(createRes.body.booking.advanceAmount, 250);
  assert.equal(createRes.body.booking.remainingAmount, 250);
  assert.equal(createRes.body.booking.paymentStatus, 'partial');
  assert.equal(createRes.body.booking.billingSnapshot.advancePayment.value, 50);
});

test('Billing 9: 0% Pay at Venue and 100% Full Advance work cleanly across booking, approval & receipt', async () => {
  await updateMyBillingSettings(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, body: { advancePayment: { type: 'percentage', value: 0 } } },
    resMock()
  );

  const zeroAdvRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [db.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
        items: [{ menuItemId: IDS.dish.toString(), quantity: 1 }],
        tipAmount: 0,
      },
    },
    zeroAdvRes
  );
  assert.equal(zeroAdvRes.statusCode, 201);
  assert.equal(zeroAdvRes.body.booking.advanceAmount, 0);
  assert.equal(zeroAdvRes.body.booking.remainingAmount, 250);
  assert.equal(zeroAdvRes.body.booking.paymentMode, 'none');
  assert.equal(zeroAdvRes.body.booking.paymentStatus, 'partial');

  const acceptZeroRes = resMock();
  await acceptBooking(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: zeroAdvRes.body.bookingId }, body: {} },
    acceptZeroRes
  );
  assert.equal(acceptZeroRes.statusCode, 200);
  assert.equal(acceptZeroRes.body.booking.approvalStatus, 'accepted');
  assert.equal(acceptZeroRes.body.booking.kitchenReleased, true);

  await updateMyBillingSettings(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, body: { advancePayment: { type: 'percentage', value: 100 } } },
    resMock()
  );

  const fullAdvRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [db.tables[1]._id.toString()],
        numberOfPeople: 2,
        bookingTime: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
        items: [{ menuItemId: IDS.dish.toString(), quantity: 1 }],
        tipAmount: 0,
      },
    },
    fullAdvRes
  );
  assert.equal(fullAdvRes.statusCode, 201);
  assert.equal(fullAdvRes.body.booking.advanceAmount, 250);
  assert.equal(fullAdvRes.body.booking.remainingAmount, 0);
  assert.equal(fullAdvRes.body.booking.paymentStatus, 'paid');

  const fullReceiptRes = resMock();
  await getBookingReceipt(
    { user: { id: IDS.customer.toString(), role: 'user' }, params: { bookingId: fullAdvRes.body.bookingId } },
    fullReceiptRes
  );
  assert.equal(fullReceiptRes.statusCode, 200);
  assert.equal(fullReceiptRes.body.isEstimated, false);
  assert.equal(fullReceiptRes.body.receiptState, 'FINAL PAID RECEIPT');
});

test('Menu 1: fixed daily time-window schedule validation and daytime/overnight availability evaluation', () => {
  assert.deepEqual(
    validateAvailabilitySchedule({ enabled: true, startTime: '8:00', endTime: '11:30' }),
    { enabled: true, startTime: '08:00', endTime: '11:30' }
  );
  assert.deepEqual(
    validateAvailabilitySchedule({ enabled: true, startTime: '21:00', endTime: '02:00' }),
    { enabled: true, startTime: '21:00', endTime: '02:00' }
  );
  assert.deepEqual(
    validateAvailabilitySchedule({ enabled: false }),
    { enabled: false, startTime: '', endTime: '' }
  );
  assert.throws(() => validateAvailabilitySchedule({ enabled: true, startTime: '10:00', endTime: '10:00' }), { statusCode: 400 });
  assert.throws(() => validateAvailabilitySchedule({ enabled: true, startTime: '25:00', endTime: '12:00' }), { statusCode: 400 });
  assert.equal(formatTime12h('08:00'), '8:00 AM');
  assert.equal(formatTime12h('21:30'), '9:30 PM');

  const atLocal = (h, m) => {
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d;
  };

  const soldOutEvenDuringWindow = evaluateMenuItemAvailability(
    {
      name: 'Masala Dosa',
      isAvailable: false,
      availabilitySchedule: { enabled: true, startTime: '08:00', endTime: '11:30' },
    },
    atLocal(9, 30)
  );
  assert.equal(soldOutEvenDuringWindow.isOrderable, false);
  assert.equal(soldOutEvenDuringWindow.reasonCode, 'sold_out');

  const breakfastDish = {
    name: 'Masala Dosa',
    isAvailable: true,
    availabilitySchedule: { enabled: true, startTime: '08:00', endTime: '11:30' },
  };
  assert.equal(evaluateMenuItemAvailability(breakfastDish, atLocal(9, 30)).isOrderable, true);
  assert.equal(evaluateMenuItemAvailability(breakfastDish, atLocal(19, 0)).isOrderable, false);
  assert.equal(evaluateMenuItemAvailability(breakfastDish, atLocal(19, 0)).reasonCode, 'outside_hours');

  const lateNightDish = {
    name: 'Midnight Biryani',
    isAvailable: true,
    availabilitySchedule: { enabled: true, startTime: '21:00', endTime: '02:00' },
  };
  assert.equal(evaluateMenuItemAvailability(lateNightDish, atLocal(23, 15)).isOrderable, true);
  assert.equal(evaluateMenuItemAvailability(lateNightDish, atLocal(1, 30)).isOrderable, true);
  assert.equal(evaluateMenuItemAvailability(lateNightDish, atLocal(14, 0)).isOrderable, false);
});

test('Menu 2: createBooking blocks Sold Out items (409) and outside-hours items (400), allows inside window (201)', async () => {
  const tomorrowAt = (h, m) => {
    const d = new Date(Date.now() + 24 * 3600 * 1000);
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };

  db.menuItems[0].isAvailable = false;
  const soldOutRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [db.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: tomorrowAt(9, 30),
        items: [{ menuItemId: IDS.dish.toString(), quantity: 1 }],
      },
    },
    soldOutRes
  );
  assert.equal(soldOutRes.statusCode, 409);
  assert.match(soldOutRes.body.error, /Sold Out/i);

  db.menuItems[0].isAvailable = true;
  db.menuItems[0].availabilitySchedule = { enabled: true, startTime: '08:00', endTime: '11:00' };

  const outsideHoursRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [db.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: tomorrowAt(19, 30),
        items: [{ menuItemId: IDS.dish.toString(), quantity: 1 }],
      },
    },
    outsideHoursRes
  );
  assert.equal(outsideHoursRes.statusCode, 400);
  assert.match(outsideHoursRes.body.error, /8:00 AM.*11:00 AM/i);

  const insideWindowRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [db.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: tomorrowAt(9, 30),
        items: [{ menuItemId: IDS.dish.toString(), quantity: 1 }],
      },
    },
    insideWindowRes
  );
  assert.equal(insideWindowRes.statusCode, 201);
});
