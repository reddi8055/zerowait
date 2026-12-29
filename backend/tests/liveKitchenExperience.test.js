import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import MenuItem from '../models/MenuItem.js';
import Booking from '../models/Booking.js';
import {
  addMenuItem,
  updateMenuItem,
  getPublicMenu,
  getMenu,
} from '../controllers/menuController.js';
import { getRestaurantDetails } from '../controllers/restaurantController.js';
import {
  createBooking,
  acceptBooking,
  getBookingPreparationState,
  getBookingStatusSummary,
  startBookingPreparation,
  extendBookingPreparation,
  markBookingPreparationReady,
  updateBookingStatus,
} from '../controllers/bookingController.js';
import {
  authorizeSocketBookingSubscription,
  authorizeSocketRestaurantSubscription,
  setRealtimePublisherForTest,
} from '../utils/realtime.js';
import { resolveAuthoritativePreparation } from '../utils/scheduling.js';

const origNodeEnv = process.env.NODE_ENV;
const origAllowDemo = process.env.ALLOW_DEMO_PAYMENTS;
process.env.QR_TOKEN_SECRET = 'live-kitchen-test-qr-secret-min-32-chars';
process.env.NODE_ENV = 'development';
process.env.ALLOW_DEMO_PAYMENTS = 'true';
delete process.env.RAZORPAY_KEY_ID;
delete process.env.RAZORPAY_KEY_SECRET;

const IDS = {
  owner: new mongoose.Types.ObjectId('717f191e810c19729de86001'),
  otherOwner: new mongoose.Types.ObjectId('717f191e810c19729de86002'),
  customer: new mongoose.Types.ObjectId('717f191e810c19729de86003'),
  otherCustomer: new mongoose.Types.ObjectId('717f191e810c19729de86004'),
  restaurant: new mongoose.Types.ObjectId('717f1f77bcf86cd799439101'),
  otherRestaurant: new mongoose.Types.ObjectId('717f1f77bcf86cd799439102'),
  table: new mongoose.Types.ObjectId('717f1f77bcf86cd799439301'),
  dishA: new mongoose.Types.ObjectId('717f1f77bcf86cd799439201'),
  dishB: new mongoose.Types.ObjectId('717f1f77bcf86cd799439202'),
  dishC: new mongoose.Types.ObjectId('717f1f77bcf86cd799439203'),
  legacyDish: new mongoose.Types.ObjectId('717f1f77bcf86cd799439204'),
};

const originals = {
  userFindById: User.findById,
  restaurantFindById: Restaurant.findById,
  restaurantFindOne: Restaurant.findOne,
  restaurantExists: Restaurant.exists,
  menuItemFind: MenuItem.find,
  menuItemFindById: MenuItem.findById,
  menuItemFindByIdAndUpdate: MenuItem.findByIdAndUpdate,
  menuItemCreate: MenuItem.create,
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
};

const db = {
  users: [],
  restaurants: [],
  tables: [],
  menuItems: [],
  bookings: [],
};
let emittedEvents = [];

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
        const list = expected.$in.map((e) => (e === null || e === undefined ? null : idStr(e)));
        if (actual === null || actual === undefined) {
          if (!list.includes(null)) return false;
        } else if (Array.isArray(actual)) {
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
    catch(onReject) { return Promise.resolve(runFn(pops)).catch(onReject); },
    then(resolve, reject) { return Promise.resolve(runFn(pops)).then(resolve, reject); },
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

beforeEach(() => {
  emittedEvents = [];
  setRealtimePublisherForTest((evt) => emittedEvents.push(evt));

  db.users = [
    { _id: IDS.customer, name: 'Aarav', email: 'aarav@private.com', phone: '+919876543210', role: 'user' },
    { _id: IDS.otherCustomer, name: 'Neha', email: 'neha@private.com', phone: '+919111122222', role: 'user' },
    { _id: IDS.owner, name: 'Chef Owner', email: 'owner@test.com', role: 'restaurant' },
    { _id: IDS.otherOwner, name: 'Other Owner', email: 'other@test.com', role: 'restaurant' },
  ];
  db.restaurants = [
    {
      _id: IDS.restaurant,
      ownerId: IDS.owner,
      name: 'Ember Bistro',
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
      name: 'Other Place',
      address: '99 Park St',
      city: 'Pune',
      notifyViaEmail: false,
      notifyViaWhatsApp: false,
    },
  ];
  db.tables = [
    {
      _id: IDS.table,
      restaurantId: IDS.restaurant,
      tableName: 'Table 1',
      seats: 4,
      operationalStatus: 'available',
      bookingLockExpiresAt: null,
    },
  ];
  db.menuItems = [
    {
      _id: IDS.dishA,
      restaurantId: IDS.restaurant,
      name: 'Dal Tadka',
      category: 'main',
      price: 220,
      prepTime: 15,
      preparationTimeMinutes: 15,
      isAvailable: true,
    },
    {
      _id: IDS.dishB,
      restaurantId: IDS.restaurant,
      name: 'Slow Roasted Lamb',
      category: 'main',
      price: 450,
      prepTime: 20,
      preparationTimeMinutes: 20,
      isAvailable: true,
    },
    {
      _id: IDS.dishC,
      restaurantId: IDS.restaurant,
      name: 'Mint Cooler',
      category: 'drink',
      price: 90,
      prepTime: 8,
      preparationTimeMinutes: 8,
      isAvailable: true,
    },
    {
      _id: IDS.legacyDish,
      restaurantId: IDS.restaurant,
      name: 'Legacy Pulao',
      category: 'main',
      price: 180,
      // Explicitly omit prepTime & preparationTimeMinutes to verify backward-compatible 15-min default
      isAvailable: true,
    },
  ];
  db.bookings = [];
});

User.findById = (id) => makeChain(() => hydrateDoc(db.users.find((u) => idStr(u._id) === idStr(id)), db.users));
Restaurant.findById = (id) => makeChain(() => hydrateDoc(db.restaurants.find((r) => idStr(r._id) === idStr(id)), db.restaurants));
Restaurant.findOne = (filter) => makeChain(() => hydrateDoc(db.restaurants.find((r) => matchCond(r, filter)), db.restaurants));
Restaurant.exists = async (filter) => {
  const found = db.restaurants.find((r) => matchCond(r, filter));
  return found ? { _id: found._id } : null;
};
MenuItem.find = (filter) => makeChain(() => db.menuItems.filter((m) => matchCond(m, filter)).map(clone));
MenuItem.findById = (id) => makeChain(() => clone(db.menuItems.find((m) => idStr(m._id) === idStr(id)) || null));
MenuItem.findByIdAndUpdate = (id, update) => makeChain(() => {
  const target = db.menuItems.find((m) => idStr(m._id) === idStr(id));
  if (!target) return null;
  applySet(target, update);
  return clone(target);
});
MenuItem.create = async (data) => {
  const created = { ...clone(data), _id: data._id || new mongoose.Types.ObjectId(), createdAt: new Date() };
  db.menuItems.push(created);
  return clone(created);
};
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
  return target ? populateBookingDoc(target, pops) : null;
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

after(() => {
  process.env.NODE_ENV = origNodeEnv;
  process.env.ALLOW_DEMO_PAYMENTS = origAllowDemo;
  setRealtimePublisherForTest(null);
  User.findById = originals.userFindById;
  Restaurant.findById = originals.restaurantFindById;
  Restaurant.findOne = originals.restaurantFindOne;
  Restaurant.exists = originals.restaurantExists;
  MenuItem.find = originals.menuItemFind;
  MenuItem.findById = originals.menuItemFindById;
  MenuItem.findByIdAndUpdate = originals.menuItemFindByIdAndUpdate;
  MenuItem.create = originals.menuItemCreate;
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
});

async function createAcceptedFoodBooking({ itemIds = [IDS.dishA, IDS.dishB, IDS.dishC], skipAccept = false } = {}) {
  const createRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [IDS.table.toString()],
        numberOfPeople: 2,
        bookingTime: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
        items: itemIds.map((id, idx) => ({ menuItemId: id.toString(), quantity: idx === 0 ? 3 : 1 })),
      },
    },
    createRes
  );
  assert.equal(createRes.statusCode, 201);
  if (!skipAccept) {
    const acceptRes = resMock();
    await acceptBooking(
      { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: createRes.body.bookingId }, body: {} },
      acceptRes
    );
    assert.equal(acceptRes.statusCode, 200);
  }
  return createRes.body.bookingId;
}

// ============================================================================
// PART 1: MENU PREPARATION TIME, OWNERSHIP & PUBLIC SANITIZATION (Tests 1–4)
// ============================================================================

test('LiveKitchen 1–4: menu prepTime validation, cross-restaurant auth, legacy default 15, and public sanitization', async () => {
  // 1. Validation rejects missing, 0, negative, decimal, >180; accepts valid 1..180 integer
  for (const invalidBody of [
    { name: 'Soup', category: 'starter', price: 100 }, // missing prepTime
    { name: 'Soup', category: 'starter', price: 100, preparationTimeMinutes: 0 },
    { name: 'Soup', category: 'starter', price: 100, preparationTimeMinutes: -5 },
    { name: 'Soup', category: 'starter', price: 100, preparationTimeMinutes: 12.5 },
    { name: 'Soup', category: 'starter', price: 100, preparationTimeMinutes: 181 },
  ]) {
    const badRes = resMock();
    await addMenuItem({ user: { id: IDS.owner.toString(), role: 'restaurant' }, body: invalidBody }, badRes);
    assert.equal(badRes.statusCode, 400);
  }

  const okCreateRes = resMock();
  await addMenuItem(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      body: { name: 'Tandoori Platter', category: 'starter', price: 320, preparationTimeMinutes: 25 },
    },
    okCreateRes
  );
  assert.equal(okCreateRes.statusCode, 201);
  assert.equal(okCreateRes.body.preparationTimeMinutes, 25);
  assert.equal(okCreateRes.body.prepTime, 25);

  // 2. Unauthorized restaurant cannot edit another restaurant's menu item
  const crossEditRes = resMock();
  await updateMenuItem(
    {
      user: { id: IDS.otherOwner.toString(), role: 'restaurant' },
      params: { id: IDS.dishA.toString() },
      body: { preparationTimeMinutes: 40 },
    },
    crossEditRes
  );
  assert.equal(crossEditRes.statusCode, 403);

  // Invalid update prep time rejected cleanly
  const badUpdateRes = resMock();
  await updateMenuItem(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      params: { id: IDS.dishA.toString() },
      body: { preparationTimeMinutes: 220 },
    },
    badUpdateRes
  );
  assert.equal(badUpdateRes.statusCode, 400);

  // 3. Public customer menu endpoints do NOT expose internal preparation time
  const pubMenuRes = resMock();
  await getPublicMenu({ params: { restaurantId: IDS.restaurant.toString() }, query: {} }, pubMenuRes);
  assert.equal(pubMenuRes.statusCode, 200);
  assert.ok(pubMenuRes.body.length >= 4);
  for (const item of pubMenuRes.body) {
    assert.equal(item.prepTime, undefined);
    assert.equal(item.preparationTimeMinutes, undefined);
  }

  const pubDetailsRes = resMock();
  await getRestaurantDetails({ params: { id: IDS.restaurant.toString() }, query: {} }, pubDetailsRes);
  assert.equal(pubDetailsRes.statusCode, 200);
  for (const item of pubDetailsRes.body.menuItems) {
    assert.equal(item.prepTime, undefined);
    assert.equal(item.preparationTimeMinutes, undefined);
  }

  // 4. Legacy menu item without prep fields resolves to internal 15-min default in restaurant GET
  const staffMenuRes = resMock();
  await getMenu({ user: { id: IDS.owner.toString(), role: 'restaurant' } }, staffMenuRes);
  assert.equal(staffMenuRes.statusCode, 200);
  const legacyInStaff = staffMenuRes.body.menuItems.find((m) => m._id.toString() === IDS.legacyDish.toString());
  assert.equal(legacyInStaff.prepTime, 15);
  assert.equal(legacyInStaff.preparationTimeMinutes, 15);
});

// ============================================================================
// PART 2 & 3: PARALLEL MAX SNAPSHOT, LIFECYCLE GATING & IDEMPOTENT START (Tests 5–9)
// ============================================================================

test('LiveKitchen 5–6: initial estimate uses MAX item prep time (15, 20, 8 -> 20) & stays snapshotted', async () => {
  const bookingId = await createAcceptedFoodBooking();
  const bookingDoc = db.bookings.find((b) => b._id.toString() === bookingId);
  assert.equal(bookingDoc.maxPrepTimeMinutes, 20);
  assert.equal(bookingDoc.preparation.initialEstimatedMinutes, 20);

  // Edit Dish B in menu to 65 minutes afterward — active order snapshot stays 20 minutes!
  await updateMenuItem(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      params: { id: IDS.dishB.toString() },
      body: { preparationTimeMinutes: 65 },
    },
    resMock()
  );

  const startRes = resMock();
  await startBookingPreparation(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: {} },
    startRes
  );
  assert.equal(startRes.statusCode, 200);
  assert.equal(startRes.body.preparation.initialEstimatedMinutes, 20);
});

test('LiveKitchen 7–9: preparation gated by approval/payment/release, starts once, and duplicate start does not reset timer', async () => {
  const pendingBookingId = await createAcceptedFoodBooking({ itemIds: [IDS.legacyDish], skipAccept: true });

  // Pending approval cannot start preparation
  const pendingStartRes = resMock();
  await startBookingPreparation(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: pendingBookingId }, body: {} },
    pendingStartRes
  );
  assert.equal(pendingStartRes.statusCode, 409);

  // Unreleased booking even with approvalStatus=accepted & checkInStatus=not_checked_in cannot start
  const bk = db.bookings.find((b) => b._id.toString() === pendingBookingId);
  bk.approvalStatus = 'accepted';
  bk.kitchenReleased = false;
  bk.checkInStatus = 'not_checked_in';
  const unreleasedRes = resMock();
  await startBookingPreparation(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: pendingBookingId }, body: {} },
    unreleasedRes
  );
  assert.equal(unreleasedRes.statusCode, 409);

  // Unpaid booking cannot start
  bk.kitchenReleased = true;
  bk.paymentStatus = 'unpaid';
  const unpaidRes = resMock();
  await startBookingPreparation(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: pendingBookingId }, body: {} },
    unpaidRes
  );
  assert.equal(unpaidRes.statusCode, 409);

  // Restore paid & start cleanly (legacy dish defaults to 15 mins)
  bk.paymentStatus = 'partial';
  const startRes = resMock();
  await startBookingPreparation(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: pendingBookingId }, body: {} },
    startRes
  );
  assert.equal(startRes.statusCode, 200);
  const firstStartedAt = startRes.body.preparation.startedAt;
  const firstEstimatedReadyAt = startRes.body.preparation.estimatedReadyAt;
  assert.equal(startRes.body.preparation.initialEstimatedMinutes, 15);
  assert.ok(emittedEvents.some((e) => e.event === 'order:preparation-started'));

  // 9. Duplicate start rejected with 409 and timestamps are NOT reset
  await new Promise((r) => setTimeout(r, 15));
  const dupStartRes = resMock();
  await startBookingPreparation(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: pendingBookingId }, body: { estimatedMinutes: 5 } },
    dupStartRes
  );
  assert.equal(dupStartRes.statusCode, 409);
  assert.equal(db.bookings[0].preparation.startedAt.toISOString(), firstStartedAt);
  assert.equal(db.bookings[0].preparation.estimatedReadyAt.toISOString(), firstEstimatedReadyAt);
});

// ============================================================================
// PART 4: EXTENSIONS, CONCURRENCY, TERMINAL STATES & ZERO HOLD (Tests 10–18)
// ============================================================================

test('LiveKitchen 10–18: extend timer, auth checks, concurrent CAS extensions, overdue hold at 00:00, ready/served locks & refetch', async () => {
  const bookingId = await createAcceptedFoodBooking({ itemIds: [IDS.dishA] }); // 15 min
  await startBookingPreparation(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: {} },
    resMock()
  );

  // 11. Unauthorized customer & other restaurant cannot extend
  const custExtRes = resMock();
  await extendBookingPreparation(
    { user: { id: IDS.customer.toString(), role: 'user' }, params: { id: bookingId }, body: { additionalMinutes: 5 } },
    custExtRes
  );
  assert.equal(custExtRes.statusCode, 404); // Not owned by customer user id as restaurant owner

  const wrongRestExt = resMock();
  await extendBookingPreparation(
    { user: { id: IDS.otherOwner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: { additionalMinutes: 5 } },
    wrongRestExt
  );
  assert.equal(wrongRestExt.statusCode, 404);

  // 12. Invalid extension minutes rejected (0, -5, 1.5, 61)
  for (const badMin of [0, -5, 1.5, 61, 'abc']) {
    const badRes = resMock();
    await extendBookingPreparation(
      { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: { additionalMinutes: badMin } },
      badRes
    );
    assert.equal(badRes.statusCode, 400);
  }

  // 13. Concurrent extensions (+5 and +10 at same instant) both survive via optimistic CAS -> total +15 mins!
  emittedEvents = [];
  const extRes1 = resMock();
  const extRes2 = resMock();
  await Promise.all([
    extendBookingPreparation(
      {
        user: { id: IDS.owner.toString(), role: 'restaurant' },
        params: { id: bookingId },
        body: { additionalMinutes: 5, reason: 'Grill queue backup' },
      },
      extRes1
    ),
    extendBookingPreparation(
      {
        user: { id: IDS.owner.toString(), role: 'restaurant' },
        params: { id: bookingId },
        body: { additionalMinutes: 10, reason: 'Fresh batch sauce' },
      },
      extRes2
    ),
  ]);
  assert.equal(extRes1.statusCode, 200);
  assert.equal(extRes2.statusCode, 200);

  const liveDoc = db.bookings.find((b) => b._id.toString() === bookingId);
  assert.equal(liveDoc.preparation.totalAddedMinutes, 15);
  assert.equal(liveDoc.preparation.extensions.length, 2);
  assert.ok(emittedEvents.some((e) => e.event === 'order:preparation-time-extended'));

  // 18. Timer survives re-fetch with serverTime & full extension math
  const custPrepRes = resMock();
  await getBookingPreparationState(
    { user: { id: IDS.customer.toString(), role: 'user' }, params: { bookingId } },
    custPrepRes
  );
  assert.equal(custPrepRes.statusCode, 200);
  assert.equal(custPrepRes.body.preparation.totalAddedMinutes, 15);
  assert.equal(custPrepRes.body.preparation.effectiveEstimatedMinutes, 30);
  assert.ok(custPrepRes.body.serverTime);

  const custSummaryRes = resMock();
  await getBookingStatusSummary(
    { user: { id: IDS.customer.toString(), role: 'user' }, params: { bookingId } },
    custSummaryRes
  );
  assert.equal(custSummaryRes.statusCode, 200);
  assert.equal(custSummaryRes.body.preparation.totalAddedMinutes, 15);
  assert.ok(custSummaryRes.body.serverTime);

  // 15. Countdown reaching zero stays 'preparing' cleanly without negative seconds
  liveDoc.preparation.estimatedReadyAt = new Date(Date.now() - 120 * 1000);
  const atZero = resolveAuthoritativePreparation(liveDoc, new Date(), { includeInternalExtensions: false });
  assert.equal(atZero.status, 'preparing');
  assert.equal(atZero.remainingSeconds, 0);
  assert.equal(atZero.isOverdueOrFinishing, true);

  // Extending after countdown reached zero gives +5 min from NOW (never stuck in the past!)
  const zeroExtRes = resMock();
  await extendBookingPreparation(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: { additionalMinutes: 5 } },
    zeroExtRes
  );
  assert.equal(zeroExtRes.statusCode, 200);
  assert.ok(new Date(zeroExtRes.body.preparation.estimatedReadyAt).getTime() > Date.now() + 4 * 60 * 1000);

  // 16. Ready stops active countdown timer
  const readyRes = resMock();
  await markBookingPreparationReady(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId } },
    readyRes
  );
  assert.equal(readyRes.statusCode, 200);
  assert.equal(readyRes.body.booking.status, 'ready');
  assert.equal(readyRes.body.preparation.remainingSeconds, 0);
  assert.ok(readyRes.body.preparation.readyAt);

  // 14. Extension after ready is rejected (409)
  const afterReadyExt = resMock();
  await extendBookingPreparation(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: { additionalMinutes: 2 } },
    afterReadyExt
  );
  assert.equal(afterReadyExt.statusCode, 409);

  // 17. Served order also rejects extension (409)
  const servedRes = resMock();
  await updateBookingStatus(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: { status: 'served' } },
    servedRes
  );
  assert.equal(servedRes.statusCode, 200);

  const afterServedExt = resMock();
  await extendBookingPreparation(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: { additionalMinutes: 2 } },
    afterServedExt
  );
  assert.equal(afterServedExt.statusCode, 409);

  // Cancelled booking rejects extension too
  const cancelledId = await createAcceptedFoodBooking({ itemIds: [IDS.dishA] });
  await updateBookingStatus(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: cancelledId }, body: { status: 'cancelled' } },
    resMock()
  );
  const cancelledExt = resMock();
  await extendBookingPreparation(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: cancelledId }, body: { additionalMinutes: 5 } },
    cancelledExt
  );
  assert.equal(cancelledExt.statusCode, 409);
});

// ============================================================================
// PART 7: REALTIME ROOM AUTHORIZATION & PRIVATE DATA SANITIZATION (Tests 19–20)
// ============================================================================

test('LiveKitchen 19–20: socket room authorization blocks intruders & emitted customer events never leak private/internal fields', async () => {
  const bookingId = await createAcceptedFoodBooking({ itemIds: [IDS.dishA] });

  // 19. Room subscription checks
  const unauthSub = await authorizeSocketBookingSubscription(null, bookingId);
  assert.equal(unauthSub.allowed, false);
  assert.equal(unauthSub.statusCode, 401);

  const wrongCustSub = await authorizeSocketBookingSubscription({ id: IDS.otherCustomer.toString(), role: 'user' }, bookingId);
  assert.equal(wrongCustSub.allowed, false);
  assert.equal(wrongCustSub.statusCode, 403);

  const wrongOwnerSub = await authorizeSocketBookingSubscription({ id: IDS.otherOwner.toString(), role: 'restaurant' }, bookingId);
  assert.equal(wrongOwnerSub.allowed, false);
  assert.equal(wrongOwnerSub.statusCode, 403);

  const rightCustSub = await authorizeSocketBookingSubscription({ id: IDS.customer.toString(), role: 'user' }, bookingId);
  assert.equal(rightCustSub.allowed, true);
  assert.equal(rightCustSub.room, `booking:${bookingId}:customer`);

  const rightRestSub = await authorizeSocketBookingSubscription({ id: IDS.owner.toString(), role: 'restaurant' }, bookingId);
  assert.equal(rightRestSub.allowed, true);
  assert.equal(rightRestSub.room, `booking:${bookingId}:restaurant`);
  assert.equal(rightRestSub.restaurantRoom, `restaurant:${IDS.restaurant.toString()}`);

  const custStreamDenied = await authorizeSocketRestaurantSubscription({ id: IDS.customer.toString(), role: 'user' });
  assert.equal(custStreamDenied.allowed, false);
  assert.equal(custStreamDenied.statusCode, 403);

  const ownerStreamOk = await authorizeSocketRestaurantSubscription({ id: IDS.owner.toString(), role: 'restaurant' });
  assert.equal(ownerStreamOk.allowed, true);
  assert.equal(ownerStreamOk.room, `restaurant:${IDS.restaurant.toString()}`);

  // 20. Trigger start + internal-reason extension and verify zero PII/internal notes leaked to customer room or API
  emittedEvents = [];
  await startBookingPreparation(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { id: bookingId }, body: {} },
    resMock()
  );
  await extendBookingPreparation(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      params: { id: bookingId },
      body: { additionalMinutes: 5, reason: 'SECRET_OVEN_FAILURE_INTERNAL' },
    },
    resMock()
  );

  const customerExtEvt = emittedEvents.find(
    (e) => e.room === `booking:${bookingId}:customer` && e.event === 'order:preparation-time-extended'
  );
  assert.ok(customerExtEvt, 'Customer room must receive order:preparation-time-extended');
  const serializedEvt = JSON.stringify(customerExtEvt.payload);
  assert.ok(!serializedEvt.includes('SECRET_OVEN_FAILURE_INTERNAL'), 'Internal extension reason must NEVER leak to customer');
  assert.ok(!serializedEvt.includes('aarav@private.com'), 'Customer email must NOT leak into socket events');
  assert.ok(!serializedEvt.includes('9876543210'), 'Customer phone must NOT leak into socket events');
  assert.equal(customerExtEvt.payload.preparation.extensions, undefined);

  const custPrepGet = resMock();
  await getBookingPreparationState(
    { user: { id: IDS.customer.toString(), role: 'user' }, params: { bookingId } },
    custPrepGet
  );
  assert.equal(custPrepGet.statusCode, 200);
  const serializedApi = JSON.stringify(custPrepGet.body);
  assert.ok(!serializedApi.includes('SECRET_OVEN_FAILURE_INTERNAL'));
  assert.equal(custPrepGet.body.preparation.extensions, undefined);
});
