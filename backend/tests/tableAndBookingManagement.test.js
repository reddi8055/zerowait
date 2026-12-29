import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Booking from '../models/Booking.js';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import User from '../models/User.js';
import { authorize } from '../middleware/authMiddleware.js';
import {
  createMyTable,
  deleteMyTable,
  getRestaurantDetails,
  updateMyTable,
} from '../controllers/restaurantController.js';
import {
  confirmBookingTable,
  createBooking,
  getBookingQR,
  getBookingStatusSummary,
  getRestaurantBookings,
  getUserBookings,
  scanBookingCheckIn,
  updateBookingStatus,
} from '../controllers/bookingController.js';

const origEnv = {
  NODE_ENV: process.env.NODE_ENV,
  ALLOW_DEMO_PAYMENTS: process.env.ALLOW_DEMO_PAYMENTS,
  QR_TOKEN_SECRET: process.env.QR_TOKEN_SECRET,
};

process.env.QR_TOKEN_SECRET = 'table-booking-test-qr-secret-at-least-32-chars';

const IDS = {
  owner: new mongoose.Types.ObjectId('607f191e810c19729de86001'),
  otherOwner: new mongoose.Types.ObjectId('607f191e810c19729de86002'),
  customer: new mongoose.Types.ObjectId('607f191e810c19729de86003'),
  restaurant: new mongoose.Types.ObjectId('607f1f77bcf86cd799439101'),
  otherRestaurant: new mongoose.Types.ObjectId('607f1f77bcf86cd799439102'),
  menuItem: new mongoose.Types.ObjectId('607f1f77bcf86cd799439201'),
};

const originalMethods = {
  userFindById: User.findById,
  restaurantFindById: Restaurant.findById,
  restaurantFindOne: Restaurant.findOne,
  restaurantUpdateOne: Restaurant.updateOne,
  menuItemFind: MenuItem.find,
  tableFind: Table.find,
  tableFindOne: Table.findOne,
  tableFindOneAndUpdate: Table.findOneAndUpdate,
  tableCreate: Table.create,
  tableDeleteOne: Table.deleteOne,
  tableUpdateOne: Table.updateOne,
  tableUpdateMany: Table.updateMany,
  tableCountDocuments: Table.countDocuments,
  bookingFind: Booking.find,
  bookingFindOne: Booking.findOne,
  bookingFindById: Booking.findById,
  bookingFindByIdAndUpdate: Booking.findByIdAndUpdate,
  bookingFindOneAndUpdate: Booking.findOneAndUpdate,
  bookingCreate: Booking.create,
  bookingExists: Booking.exists,
};

const state = {
  restaurants: [],
  users: [],
  tables: [],
  menuItems: [],
  bookings: [],
  createDelayMs: 0,
};

function makeIdString(val) {
  if (!val) return '';
  if (typeof val === 'object' && val._id) return val._id.toString();
  return val.toString();
}

function matchesCondition(doc, cond) {
  if (!cond || typeof cond !== 'object') return true;

  for (const [key, expected] of Object.entries(cond)) {
    if (key === '$or') {
      if (!expected.some((sub) => matchesCondition(doc, sub))) return false;
      continue;
    }

    const actual = doc[key];

    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !(expected instanceof mongoose.Types.ObjectId)) {
      if ('$ne' in expected) {
        if (makeIdString(actual) === makeIdString(expected.$ne)) return false;
      }
      if ('$in' in expected) {
        const list = expected.$in.map(makeIdString);
        if (Array.isArray(actual)) {
          if (!actual.some((entry) => list.includes(makeIdString(entry)))) return false;
        } else if (!list.includes(makeIdString(actual))) {
          return false;
        }
      }
      if ('$lte' in expected) {
        if (actual === null || actual === undefined) {
          // For bookingLockExpiresAt: { $lte: now }, null does not match $lte
          return false;
        }
        if (new Date(actual).getTime() > new Date(expected.$lte).getTime()) return false;
      }
      if ('$regex' in expected) {
        if (!expected.$regex.test(String(actual || ''))) return false;
      }
      if ('$exists' in expected) {
        const exists = actual !== undefined;
        if (Boolean(expected.$exists) !== exists) return false;
      }
      continue;
    }

    if (expected === null) {
      if (actual !== null && actual !== undefined) return false;
      continue;
    }

    if (Array.isArray(actual)) {
      if (!actual.some((entry) => makeIdString(entry) === makeIdString(expected))) return false;
    } else if (makeIdString(actual) !== makeIdString(expected)) {
      return false;
    }
  }
  return true;
}

function cloneDoc(val) {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (val instanceof mongoose.Types.ObjectId) return new mongoose.Types.ObjectId(val.toString());
  if (val instanceof Date) return new Date(val.getTime());
  if (Array.isArray(val)) return val.map(cloneDoc);
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    out[k] = cloneDoc(v);
  }
  return out;
}

function hydrateTableDoc(raw) {
  if (!raw) return null;
  const doc = {
    ...raw,
    toObject() {
      const { toObject: _t, save: _s, ...plain } = this;
      return cloneDoc(plain);
    },
    async save() {
      const idx = state.tables.findIndex((t) => makeIdString(t._id) === makeIdString(this._id));
      const { toObject: _t, save: _s, ...plain } = this;
      if (idx >= 0) state.tables[idx] = cloneDoc(plain);
      return this;
    },
  };
  return doc;
}

function hydrateRestaurantDoc(raw) {
  if (!raw) return null;
  return {
    ...raw,
    toObject() {
      const { toObject: _t, save: _s, ...plain } = this;
      return cloneDoc(plain);
    },
    async save() {
      const idx = state.restaurants.findIndex((r) => makeIdString(r._id) === makeIdString(this._id));
      const { toObject: _t, save: _s, ...plain } = this;
      if (idx >= 0) state.restaurants[idx] = cloneDoc(plain);
      return this;
    },
  };
}

function populateBooking(raw, populatePaths = []) {
  const copy = cloneDoc(raw);
  for (const path of populatePaths) {
    if (path === 'tableIds' && Array.isArray(copy.tableIds)) {
      copy.tableIds = copy.tableIds
        .map((tid) => state.tables.find((t) => makeIdString(t._id) === makeIdString(tid)))
        .filter(Boolean)
        .map(cloneDoc);
    }
    if (path === 'tableId' && copy.tableId) {
      const tbl = state.tables.find((t) => makeIdString(t._id) === makeIdString(copy.tableId));
      if (tbl) copy.tableId = cloneDoc(tbl);
    }
    if (path === 'restaurantId' && copy.restaurantId) {
      const rest = state.restaurants.find((r) => makeIdString(r._id) === makeIdString(copy.restaurantId));
      if (rest) copy.restaurantId = cloneDoc(rest);
    }
  }
  return copy;
}

function makeChain(resolver, populatePaths = []) {
  const chain = {
    _populatePaths: [...populatePaths],
    _sortSpec: null,
    select() { return this; },
    populate(path) {
      this._populatePaths.push(path);
      return this;
    },
    sort(spec) {
      this._sortSpec = spec;
      return this;
    },
    async lean() {
      return resolver(this._populatePaths, this._sortSpec, true);
    },
    then(onFulfilled, onRejected) {
      return Promise.resolve(resolver(this._populatePaths, this._sortSpec, false)).then(onFulfilled, onRejected);
    },
  };
  return chain;
}

function applySetAndUpdate(target, update) {
  const setObj = update?.$set || update || {};
  for (const [key, val] of Object.entries(setObj)) {
    if (key.includes('.')) {
      const parts = key.split('.');
      let cur = target;
      for (let i = 0; i < parts.length - 1; i++) {
        if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
        cur = cur[parts[i]];
      }
      cur[parts[parts.length - 1]] = val;
    } else {
      target[key] = val;
    }
  }
}

beforeEach(() => {
  process.env.NODE_ENV = 'development';
  process.env.ALLOW_DEMO_PAYMENTS = 'true';
  state.createDelayMs = 0;

  state.users = [
    {
      _id: IDS.customer,
      name: 'Adith Customer',
      email: 'customer@example.com',
      phone: '+919876543210',
      role: 'user',
    },
    {
      _id: IDS.owner,
      name: 'Owner One',
      email: 'owner@example.com',
      role: 'restaurant',
    },
  ];

  state.restaurants = [
    {
      _id: IDS.restaurant,
      name: 'Spice Garden',
      ownerId: IDS.owner,
      cuisineType: 'Indian',
      city: 'Hyderabad',
      capacity: 4,
      currentWaitTime: 0,
      notifyViaEmail: false,
      notifyViaWhatsApp: false,
    },
    {
      _id: IDS.otherRestaurant,
      name: 'Ocean Breeze',
      ownerId: IDS.otherOwner,
      cuisineType: 'Seafood',
      city: 'Hyderabad',
      capacity: 1,
      currentWaitTime: 0,
      notifyViaEmail: false,
      notifyViaWhatsApp: false,
    },
  ];

  const t1 = new mongoose.Types.ObjectId('607f1f77bcf86cd799439301');
  const t2 = new mongoose.Types.ObjectId('607f1f77bcf86cd799439302');
  const t3 = new mongoose.Types.ObjectId('607f1f77bcf86cd799439303');
  const t4 = new mongoose.Types.ObjectId('607f1f77bcf86cd799439304');
  const tOther = new mongoose.Types.ObjectId('607f1f77bcf86cd799439399');

  state.tables = [
    {
      _id: t1,
      restaurantId: IDS.restaurant,
      tableName: 'Table 1',
      seats: 4,
      isAvailable: true,
      operationalStatus: 'available',
      bookingLockExpiresAt: null,
      createdAt: new Date(Date.now() - 5000),
    },
    {
      _id: t2,
      restaurantId: IDS.restaurant,
      tableName: 'Table 2',
      seats: 2,
      isAvailable: true,
      operationalStatus: 'available',
      bookingLockExpiresAt: null,
      createdAt: new Date(Date.now() - 4000),
    },
    {
      _id: t3,
      restaurantId: IDS.restaurant,
      tableName: 'Table 3',
      seats: 2,
      isAvailable: true,
      operationalStatus: 'available',
      bookingLockExpiresAt: null,
      createdAt: new Date(Date.now() - 3000),
    },
    {
      _id: t4,
      restaurantId: IDS.restaurant,
      tableName: 'Table 4',
      seats: 2,
      isAvailable: true,
      operationalStatus: 'available',
      bookingLockExpiresAt: null,
      createdAt: new Date(Date.now() - 2000),
    },
    {
      _id: tOther,
      restaurantId: IDS.otherRestaurant,
      tableName: 'Patio 1',
      seats: 4,
      isAvailable: true,
      operationalStatus: 'available',
      bookingLockExpiresAt: null,
      createdAt: new Date(Date.now() - 1000),
    },
  ];

  state.menuItems = [
    {
      _id: IDS.menuItem,
      restaurantId: IDS.restaurant,
      name: 'Chicken Tikka',
      price: 250,
      isAvailable: true,
      prepTime: 20,
    },
  ];

  state.bookings = [];
});

User.findById = (id) => makeChain(() => {
  const found = state.users.find((u) => makeIdString(u._id) === makeIdString(id));
  return found ? cloneDoc(found) : null;
});

Restaurant.findById = async (id) => {
  const found = state.restaurants.find((r) => makeIdString(r._id) === makeIdString(id));
  return hydrateRestaurantDoc(found);
};

Restaurant.findOne = async (filter) => {
  const found = state.restaurants.find((r) => matchesCondition(r, filter));
  return hydrateRestaurantDoc(found);
};

Restaurant.updateOne = async (filter, update) => {
  const target = state.restaurants.find((r) => matchesCondition(r, filter));
  if (!target) return { matchedCount: 0, modifiedCount: 0 };
  applySetAndUpdate(target, update);
  return { matchedCount: 1, modifiedCount: 1 };
};

MenuItem.find = (filter) => makeChain(() => state.menuItems.filter((m) => matchesCondition(m, filter)).map(cloneDoc));

Table.find = (filter) => makeChain((_pops, sortSpec, isLean) => {
  let rows = state.tables.filter((t) => matchesCondition(t, filter));
  if (sortSpec?.createdAt) {
    rows = [...rows].sort((a, b) => (new Date(a.createdAt) - new Date(b.createdAt)) * sortSpec.createdAt);
  }
  return isLean ? rows.map(cloneDoc) : rows.map(hydrateTableDoc);
});

Table.findOne = (filter) => makeChain((_pops, _sort, isLean) => {
  const found = state.tables.find((t) => matchesCondition(t, filter));
  if (!found) return null;
  return isLean ? cloneDoc(found) : hydrateTableDoc(found);
});

Table.findOneAndUpdate = (filter, update) => makeChain(() => {
  const idx = state.tables.findIndex((t) => matchesCondition(t, filter));
  if (idx < 0) return null;
  applySetAndUpdate(state.tables[idx], update);
  return cloneDoc(state.tables[idx]);
});

Table.create = async (data) => {
  const created = {
    _id: data._id || new mongoose.Types.ObjectId(),
    bookingLockExpiresAt: null,
    createdAt: new Date(),
    ...cloneDoc(data),
  };
  state.tables.push(created);
  return hydrateTableDoc(created);
};

Table.deleteOne = async (filter) => {
  const idx = state.tables.findIndex((t) => matchesCondition(t, filter));
  if (idx < 0) return { deletedCount: 0 };
  state.tables.splice(idx, 1);
  return { deletedCount: 1 };
};

Table.updateOne = async (filter, update) => {
  const target = state.tables.find((t) => matchesCondition(t, filter));
  if (!target) return { matchedCount: 0, modifiedCount: 0 };
  applySetAndUpdate(target, update);
  return { matchedCount: 1, modifiedCount: 1 };
};

Table.updateMany = async (filter, update) => {
  let count = 0;
  for (const tbl of state.tables) {
    if (matchesCondition(tbl, filter)) {
      applySetAndUpdate(tbl, update);
      count += 1;
    }
  }
  return { matchedCount: count, modifiedCount: count };
};

Table.countDocuments = async (filter) => state.tables.filter((t) => matchesCondition(t, filter)).length;

Booking.find = (filter) => makeChain((pops, sortSpec) => {
  let rows = state.bookings.filter((b) => matchesCondition(b, filter));
  if (sortSpec?.createdAt) {
    rows = [...rows].sort((a, b) => (new Date(a.createdAt) - new Date(b.createdAt)) * sortSpec.createdAt);
  }
  return rows.map((row) => populateBooking(row, pops));
});

Booking.findOne = (filter) => makeChain((pops) => {
  const found = state.bookings.find((b) => matchesCondition(b, filter));
  return found ? populateBooking(found, pops) : null;
});

Booking.findById = (id) => makeChain((pops) => {
  const found = state.bookings.find((b) => makeIdString(b._id) === makeIdString(id));
  return found ? populateBooking(found, pops) : null;
});

Booking.findByIdAndUpdate = async (id, update) => {
  const target = state.bookings.find((b) => makeIdString(b._id) === makeIdString(id));
  if (!target) return null;
  applySetAndUpdate(target, update);
  return cloneDoc(target);
};

Booking.findOneAndUpdate = (filter, update) => makeChain((pops) => {
  const target = state.bookings.find((b) => matchesCondition(b, filter));
  if (!target) return null;
  applySetAndUpdate(target, update);
  return populateBooking(target, pops);
});

Booking.create = async (data) => {
  if (state.createDelayMs > 0) {
    await new Promise((r) => setTimeout(r, state.createDelayMs));
  }
  const created = {
    createdAt: new Date(),
    ...cloneDoc(data),
    _id: data._id || new mongoose.Types.ObjectId(),
  };
  state.bookings.push(created);
  return cloneDoc(created);
};

Booking.exists = async (filter) => {
  const found = state.bookings.find((b) => matchesCondition(b, filter));
  return found ? { _id: found._id } : null;
};

after(() => {
  User.findById = originalMethods.userFindById;
  Restaurant.findById = originalMethods.restaurantFindById;
  Restaurant.findOne = originalMethods.restaurantFindOne;
  Restaurant.updateOne = originalMethods.restaurantUpdateOne;
  MenuItem.find = originalMethods.menuItemFind;
  Table.find = originalMethods.tableFind;
  Table.findOne = originalMethods.tableFindOne;
  Table.findOneAndUpdate = originalMethods.tableFindOneAndUpdate;
  Table.create = originalMethods.tableCreate;
  Table.deleteOne = originalMethods.tableDeleteOne;
  Table.updateOne = originalMethods.tableUpdateOne;
  Table.updateMany = originalMethods.tableUpdateMany;
  Table.countDocuments = originalMethods.tableCountDocuments;
  Booking.find = originalMethods.bookingFind;
  Booking.findOne = originalMethods.bookingFindOne;
  Booking.findById = originalMethods.bookingFindById;
  Booking.findByIdAndUpdate = originalMethods.bookingFindByIdAndUpdate;
  Booking.findOneAndUpdate = originalMethods.bookingFindOneAndUpdate;
  Booking.create = originalMethods.bookingCreate;
  Booking.exists = originalMethods.bookingExists;
  process.env.NODE_ENV = origEnv.NODE_ENV;
  process.env.ALLOW_DEMO_PAYMENTS = origEnv.ALLOW_DEMO_PAYMENTS;
  process.env.QR_TOKEN_SECRET = origEnv.QR_TOKEN_SECRET;
});

function resMock() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    set(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
  };
}

// ============================================================================
// PART A: TABLE MANAGEMENT TESTS (8 SCENARIOS)
// ============================================================================

test('Table 1: restaurant owner can create a new table and update restaurant capacity', async () => {
  const req = { user: { id: IDS.owner.toString(), role: 'restaurant' }, body: { tableName: 'Window 9', seats: 6 } };
  const res = resMock();
  await createMyTable(req, res);
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.table.tableName, 'Window 9');
  assert.equal(res.body.table.seats, 6);
  assert.equal(res.body.capacity, 5);
});

test('Table 2: restaurant owner can increase/decrease seat capacity and customer listing reflects it', async () => {
  const tbl = state.tables[1]; // Table 2 (2 seats)
  const req = {
    user: { id: IDS.owner.toString(), role: 'restaurant' },
    params: { tableId: tbl._id.toString() },
    body: { seats: 5 },
  };
  const res = resMock();
  await updateMyTable(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.seats, 5);

  const detailRes = resMock();
  await getRestaurantDetails({ params: { id: IDS.restaurant.toString() }, query: {} }, detailRes);
  assert.equal(detailRes.statusCode, 200);
  const updated = detailRes.body.tables.find((t) => t._id.toString() === tbl._id.toString());
  assert.equal(updated.seats, 5);
});

test('Table 3: rejects invalid chair capacities (0, negative, decimal, non-numeric)', async () => {
  const tbl = state.tables[0];
  for (const invalidSeats of [0, -2, 2.5, 'abc', true]) {
    const createRes = resMock();
    await createMyTable(
      { user: { id: IDS.owner.toString(), role: 'restaurant' }, body: { tableName: 'Bad Seat Table', seats: invalidSeats } },
      createRes
    );
    assert.equal(createRes.statusCode, 400);

    const updRes = resMock();
    await updateMyTable(
      { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { tableId: tbl._id.toString() }, body: { seats: invalidSeats } },
      updRes
    );
    assert.equal(updRes.statusCode, 400);
  }
});

test('Table 4: rejects duplicate table names within the same restaurant (case-insensitive)', async () => {
  const res = resMock();
  await createMyTable(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, body: { tableName: 'table 1', seats: 4 } },
    res
  );
  assert.equal(res.statusCode, 409);

  const renameRes = resMock();
  await updateMyTable(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { tableId: state.tables[1]._id.toString() }, body: { tableName: 'TABLE 1' } },
    renameRes
  );
  assert.equal(renameRes.statusCode, 409);
});

test('Table 5: rejects unauthorized customer/role and cross-restaurant table edits', async () => {
  const guard = authorize('restaurant');
  let nextCalled = false;
  const authRes = resMock();
  guard({ user: { id: IDS.customer.toString(), role: 'user' } }, authRes, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(authRes.statusCode, 403);

  const foreignTable = state.tables.find((t) => makeIdString(t.restaurantId) === IDS.otherRestaurant.toString());
  const crossEditRes = resMock();
  await updateMyTable(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { tableId: foreignTable._id.toString() }, body: { seats: 8 } },
    crossEditRes
  );
  assert.equal(crossEditRes.statusCode, 404);
});

test('Table 6: safely deletes an unused table and preserves historical booking snapshots', async () => {
  const unusedTbl = state.tables[3]; // Table 4
  state.bookings.push({
    _id: new mongoose.Types.ObjectId(),
    userId: IDS.customer,
    restaurantId: IDS.restaurant,
    tableIds: [unusedTbl._id],
    tableSnapshots: [{ tableId: unusedTbl._id, tableName: unusedTbl.tableName, seats: unusedTbl.seats }],
    bookingFor: 'self',
    recipient: { name: 'Adith Customer', email: 'customer@example.com', phone: '+919876543210' },
    status: 'completed',
    paymentStatus: 'paid',
    numberOfPeople: 2,
    totalAmount: 0,
    advanceAmount: 0,
    remainingAmount: 0,
    items: [],
    createdAt: new Date(Date.now() - 86400000),
  });

  const delRes = resMock();
  await deleteMyTable(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { tableId: unusedTbl._id.toString() } },
    delRes
  );
  assert.equal(delRes.statusCode, 200);
  assert.equal(delRes.body.capacity, 3);

  const historyRes = resMock();
  await getUserBookings({ user: { id: IDS.customer.toString(), role: 'user' } }, historyRes);
  assert.equal(historyRes.statusCode, 200);
  assert.equal(historyRes.body[0].tableDisplayLabel, 'Table 4');
});

test('Table 7: prevents deletion when table is assigned to an active reservation or occupied', async () => {
  const tbl = state.tables[0];
  state.bookings.push({
    _id: new mongoose.Types.ObjectId(),
    userId: IDS.customer,
    restaurantId: IDS.restaurant,
    tableIds: [tbl._id],
    status: 'confirmed',
    numberOfPeople: 3,
    reservationStart: new Date(Date.now() + 3600 * 1000),
    reservationEnd: new Date(Date.now() + 9000 * 1000),
  });

  const delRes = resMock();
  await deleteMyTable(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { tableId: tbl._id.toString() } },
    delRes
  );
  assert.equal(delRes.statusCode, 409);

  // Clear booking, mark occupied, confirm still blocked
  state.bookings = [];
  tbl.operationalStatus = 'occupied';
  const occRes = resMock();
  await deleteMyTable(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { tableId: tbl._id.toString() } },
    occRes
  );
  assert.equal(occRes.statusCode, 409);
});

test('Table 8: prevents unsafe chair reduction below active reservation guest count', async () => {
  const t1 = state.tables[0]; // 4 seats
  state.bookings.push({
    _id: new mongoose.Types.ObjectId(),
    userId: IDS.customer,
    restaurantId: IDS.restaurant,
    tableIds: [t1._id],
    status: 'confirmed',
    numberOfPeople: 4,
    reservationStart: new Date(Date.now() + 3600 * 1000),
    reservationEnd: new Date(Date.now() + 9000 * 1000),
  });

  const failRes = resMock();
  await updateMyTable(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { tableId: t1._id.toString() }, body: { seats: 3 } },
    failRes
  );
  assert.equal(failRes.statusCode, 409);

  // Still passes when combined tables cover guests (4 + 2 = 6 >= 5, reducing t1 from 4 to 3 gives 3 + 2 = 5 >= 5)
  state.bookings[0].tableIds = [state.tables[0]._id, state.tables[1]._id];
  state.bookings[0].numberOfPeople = 5;
  const okRes = resMock();
  await updateMyTable(
    { user: { id: IDS.owner.toString(), role: 'restaurant' }, params: { tableId: t1._id.toString() }, body: { seats: 3 } },
    okRes
  );
  assert.equal(okRes.statusCode, 200);
});

// ============================================================================
// PART B: BOOKING & MULTI-TABLE SELECTION TESTS (16 SCENARIOS)
// ============================================================================

test('Booking 1: customer can book a single table cleanly', async () => {
  const futureTime = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const res = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [state.tables[0]._id.toString()],
        numberOfPeople: 4,
        bookingTime: futureTime,
        bookingFor: 'self',
        items: [],
      },
    },
    res
  );
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.booking.tableDisplayLabel, 'Table 1');
  assert.equal(res.body.booking.combinedTableSeats, 4);
});

test('Booking 2: customer can combine two tables for a larger party', async () => {
  const futureTime = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const res = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [state.tables[0]._id.toString(), state.tables[1]._id.toString()],
        numberOfPeople: 6,
        bookingTime: futureTime,
        bookingFor: 'self',
        items: [],
      },
    },
    res
  );
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.booking.tableIds.length, 2);
  assert.equal(res.body.booking.combinedTableSeats, 6);
  assert.match(res.body.booking.tableDisplayLabel, /Table 1/);
  assert.match(res.body.booking.tableDisplayLabel, /Table 2/);
});

test('Booking 3: customer can combine three tables for 6 guests (2 + 2 + 2)', async () => {
  const futureTime = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const res = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [
          state.tables[1]._id.toString(),
          state.tables[2]._id.toString(),
          state.tables[3]._id.toString(),
        ],
        numberOfPeople: 6,
        bookingTime: futureTime,
        bookingFor: 'self',
        items: [],
      },
    },
    res
  );
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.booking.assignedTables.length, 3);
  assert.equal(res.body.booking.combinedTableSeats, 6);
});

test('Booking 4: server computes combined capacity and food pricing from DB ignoring tampered client totals', async () => {
  const futureTime = new Date(Date.now() + 3 * 3600 * 1000).toISOString();
  // Client lies about totalSeats and totalAmount
  const badCapRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [state.tables[1]._id.toString()], // 2 seats in DB
        totalSeats: 12,
        numberOfPeople: 4,
        bookingTime: futureTime,
        items: [],
      },
    },
    badCapRes
  );
  assert.equal(badCapRes.statusCode, 400);

  const okRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [state.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: futureTime,
        items: [{ menuItemId: IDS.menuItem.toString(), quantity: 2 }],
        totalAmount: 1,
        advanceAmount: 1,
      },
    },
    okRes
  );
  assert.equal(okRes.statusCode, 201);
  assert.equal(okRes.body.booking.subtotal, 500);
  assert.equal(okRes.body.booking.taxAmount, 0);
  assert.equal(okRes.body.booking.totalAmount, 500);
  assert.equal(okRes.body.booking.advanceAmount, 150);

  // When restaurant enables 5% GST in billing settings, server applies configured GST accurately
  state.restaurants[0].billingSettings = { gst: { enabled: true, percentage: 5 } };
  const gstRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [state.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: new Date(Date.now() + 6 * 3600 * 1000).toISOString(),
        items: [{ menuItemId: IDS.menuItem.toString(), quantity: 2 }],
        totalAmount: 1,
        advanceAmount: 1,
      },
    },
    gstRes
  );
  assert.equal(gstRes.statusCode, 201);
  assert.equal(gstRes.body.booking.subtotal, 500);
  assert.equal(gstRes.body.booking.taxAmount, 25);
  assert.equal(gstRes.body.booking.totalAmount, 525);
  assert.equal(gstRes.body.booking.advanceAmount, 157.5);
});

test('Booking 5: rejects insufficient combined capacity clearly with 400', async () => {
  const res = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [state.tables[1]._id.toString(), state.tables[2]._id.toString()], // 2 + 2 = 4
        numberOfPeople: 5,
        bookingTime: new Date(Date.now() + 3600 * 1000).toISOString(),
        items: [],
      },
    },
    res
  );
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /seat 4 guest/);
});

test('Booking 6: deduplicates repeated tableId in array so same table cannot double-count chairs', async () => {
  const t1Id = state.tables[0]._id.toString(); // 4 seats
  const res = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [t1Id, t1Id],
        numberOfPeople: 6,
        bookingTime: new Date(Date.now() + 3600 * 1000).toISOString(),
        items: [],
      },
    },
    res
  );
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /seat 4 guest/);
});

test('Booking 7: rejects table belonging to another restaurant', async () => {
  const foreignTable = state.tables.find((t) => makeIdString(t.restaurantId) === IDS.otherRestaurant.toString());
  const res = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [foreignTable._id.toString()],
        numberOfPeople: 2,
        bookingTime: new Date(Date.now() + 3600 * 1000).toISOString(),
        items: [],
      },
    },
    res
  );
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /does not belong/);
});

test('Booking 8: rejects table marked unavailable or near-term occupied', async () => {
  state.tables[0].operationalStatus = 'unavailable';
  const unavailRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [state.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        items: [],
      },
    },
    unavailRes
  );
  assert.equal(unavailRes.statusCode, 409);

  state.tables[0].operationalStatus = 'occupied';
  const occRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [state.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        items: [],
      },
    },
    occRes
  );
  assert.equal(occRes.statusCode, 409);
});

test('Booking 9 & 10: rejects overlapping time-slot reservations and allows non-overlapping slots', async () => {
  const slotOne = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
  const overlappingSlot = new Date(Date.now() + 2.5 * 3600 * 1000).toISOString();
  const nonOverlappingSlot = new Date(Date.now() + 5 * 3600 * 1000).toISOString();

  const firstRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [state.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: slotOne,
        items: [],
      },
    },
    firstRes
  );
  assert.equal(firstRes.statusCode, 201);

  const overlapRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [state.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: overlappingSlot,
        items: [],
      },
    },
    overlapRes
  );
  assert.equal(overlapRes.statusCode, 409);

  const laterRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [state.tables[0]._id.toString()],
        numberOfPeople: 2,
        bookingTime: nonOverlappingSlot,
        items: [],
      },
    },
    laterRes
  );
  assert.equal(laterRes.statusCode, 201);
});

test('Booking 11: rejects entire multi-table booking cleanly and releases all locks if one table conflicts', async () => {
  const slot = new Date(Date.now() + 2 * 3600 * 1000);
  // Pre-book only Table 2 at that slot
  state.bookings.push({
    _id: new mongoose.Types.ObjectId(),
    userId: IDS.customer,
    restaurantId: IDS.restaurant,
    tableIds: [state.tables[1]._id],
    status: 'confirmed',
    reservationStart: slot,
    reservationEnd: new Date(slot.getTime() + 90 * 60 * 1000),
  });

  const res = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [state.tables[0]._id.toString(), state.tables[1]._id.toString()],
        numberOfPeople: 5,
        bookingTime: slot.toISOString(),
        items: [],
      },
    },
    res
  );
  assert.equal(res.statusCode, 409);
  assert.equal(state.bookings.length, 1);
  // Verify Table 1 was NOT left with a dangling lock or reserved status
  assert.equal(state.tables[0].bookingLockExpiresAt, null);
  assert.equal(state.tables[0].operationalStatus, 'available');
});

test('Booking 12: prevents concurrent race double-booking via atomic lock & overlap check', async () => {
  state.createDelayMs = 80;
  const slot = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
  const payload = {
    restaurantId: IDS.restaurant.toString(),
    tableIds: [state.tables[0]._id.toString(), state.tables[1]._id.toString()],
    numberOfPeople: 6,
    bookingTime: slot,
    items: [],
  };

  const resA = resMock();
  const resB = resMock();
  await Promise.all([
    createBooking({ user: { id: IDS.customer.toString(), role: 'user' }, body: { ...payload } }, resA),
    createBooking({ user: { id: IDS.customer.toString(), role: 'user' }, body: { ...payload } }, resB),
  ]);

  const statuses = [resA.statusCode, resB.statusCode].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409]);
  assert.equal(state.bookings.length, 1);
});

test('Booking 13 & 14: supports legacy single tableId payload and preserves readable historical table records', async () => {
  const futureTime = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
  const legacyRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableId: state.tables[0]._id.toString(),
        numberOfPeople: 3,
        bookingTime: futureTime,
        items: [],
      },
    },
    legacyRes
  );
  assert.equal(legacyRes.statusCode, 201);
  assert.equal(legacyRes.body.booking.tableDisplayLabel, 'Table 1');

  // Simulate legacy DB booking that only has singular tableId without tableIds
  const t2 = state.tables[1];
  state.bookings.push({
    _id: new mongoose.Types.ObjectId(),
    userId: IDS.customer,
    restaurantId: IDS.restaurant,
    tableId: t2._id,
    bookingFor: 'self',
    recipient: { name: 'Adith Customer', email: 'customer@example.com', phone: '+919876543210' },
    status: 'confirmed',
    paymentStatus: 'partial',
    numberOfPeople: 2,
    reservationStart: new Date(futureTime),
    reservationEnd: new Date(new Date(futureTime).getTime() + 90 * 60 * 1000),
    items: [],
    createdAt: new Date(),
  });

  const detailRes = resMock();
  await getRestaurantDetails({ params: { id: IDS.restaurant.toString() }, query: { bookingTime: futureTime } }, detailRes);
  assert.equal(detailRes.statusCode, 200);
  const tbl2View = detailRes.body.tables.find((t) => t._id.toString() === t2._id.toString());
  assert.equal(tbl2View.isAvailable, false);

  const staffListRes = resMock();
  await getRestaurantBookings({ user: { id: IDS.owner.toString(), role: 'restaurant' } }, staffListRes);
  assert.equal(staffListRes.statusCode, 200);
  assert.equal(staffListRes.body.length, 2);
});

test('Booking 15: cancelling a combined-table reservation releases all assigned reserved tables cleanly', async () => {
  const imminentTime = new Date(Date.now() + 20 * 60 * 1000).toISOString();
  const createRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        tableIds: [state.tables[0]._id.toString(), state.tables[1]._id.toString()],
        numberOfPeople: 6,
        bookingTime: imminentTime,
        items: [],
      },
    },
    createRes
  );
  assert.equal(createRes.statusCode, 201);
  assert.equal(state.tables[0].operationalStatus, 'reserved');
  assert.equal(state.tables[1].operationalStatus, 'reserved');

  const cancelRes = resMock();
  await updateBookingStatus(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      params: { id: createRes.body.bookingId },
      body: { status: 'cancelled' },
    },
    cancelRes
  );
  assert.equal(cancelRes.statusCode, 200);
  assert.equal(cancelRes.body.status, 'cancelled');
  assert.equal(state.tables[0].operationalStatus, 'available');
  assert.equal(state.tables[1].operationalStatus, 'available');
});

test('Booking 16: customer table availability endpoint accurately reflects slot overlaps per table', async () => {
  const occupiedSlot = new Date(Date.now() + 3 * 3600 * 1000);
  const openSlot = new Date(Date.now() + 6 * 3600 * 1000);

  state.bookings.push({
    _id: new mongoose.Types.ObjectId(),
    userId: IDS.customer,
    restaurantId: IDS.restaurant,
    tableIds: [state.tables[0]._id, state.tables[1]._id],
    status: 'confirmed',
    reservationStart: occupiedSlot,
    reservationEnd: new Date(occupiedSlot.getTime() + 90 * 60 * 1000),
  });

  const busyRes = resMock();
  await getRestaurantDetails(
    { params: { id: IDS.restaurant.toString() }, query: { bookingTime: occupiedSlot.toISOString() } },
    busyRes
  );
  assert.equal(busyRes.statusCode, 200);
  const byNameBusy = Object.fromEntries(busyRes.body.tables.map((t) => [t.tableName, t.isAvailable]));
  assert.equal(byNameBusy['Table 1'], false);
  assert.equal(byNameBusy['Table 2'], false);
  assert.equal(byNameBusy['Table 3'], true);

  const freeRes = resMock();
  await getRestaurantDetails(
    { params: { id: IDS.restaurant.toString() }, query: { bookingTime: openSlot.toISOString() } },
    freeRes
  );
  assert.equal(freeRes.statusCode, 200);
  const byNameFree = Object.fromEntries(freeRes.body.tables.map((t) => [t.tableName, t.isAvailable]));
  assert.equal(byNameFree['Table 1'], true);
  assert.equal(byNameFree['Table 2'], true);
});

// ============================================================================
// PART C: AWAITING RESTAURANT CONFIRMATION -> TABLE ASSIGN -> STAFF QR SCAN
// ============================================================================

test('Booking 17: customer booking without tableIds creates awaiting_confirmation booking and locks QR until restaurant confirms', async () => {
  const slot = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  // Reject when exceeding free seating capacity across operational tables (10 total chairs)
  const overCapRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        numberOfPeople: 15,
        bookingTime: slot,
        items: [{ menuItemId: IDS.menuItem.toString(), quantity: 1 }],
      },
    },
    overCapRes
  );
  assert.equal(overCapRes.statusCode, 409);

  // Create normal paid order without pre-selected tableIds
  const createRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        numberOfPeople: 6,
        bookingTime: slot,
        items: [{ menuItemId: IDS.menuItem.toString(), quantity: 2 }],
      },
    },
    createRes
  );
  assert.equal(createRes.statusCode, 201);
  assert.equal(createRes.body.tableConfirmationStatus, 'awaiting_confirmation');
  assert.equal(createRes.body.booking.tableConfirmationStatus, 'awaiting_confirmation');
  assert.equal(createRes.body.tableIds.length, 0);
  assert.equal(createRes.body.qr, null);
  assert.equal(state.tables[0].operationalStatus, 'available');

  // Status poll & QR endpoint respect awaiting state before confirmation
  const statusRes = resMock();
  await getBookingStatusSummary(
    { user: { id: IDS.customer.toString(), role: 'user' }, params: { bookingId: createRes.body.bookingId } },
    statusRes
  );
  assert.equal(statusRes.statusCode, 200);
  assert.equal(statusRes.body.tableConfirmationStatus, 'awaiting_confirmation');
  assert.equal(statusRes.body.hasQr, false);

  const qrLockedRes = resMock();
  await getBookingQR(
    { user: { id: IDS.customer.toString(), role: 'user' }, params: { bookingId: createRes.body.bookingId } },
    qrLockedRes
  );
  assert.equal(qrLockedRes.statusCode, 409);
});

test('Booking 18: restaurant confirms combined table assignment, reserves tables, and unlocks customer QR pass', async () => {
  const slot = new Date(Date.now() + 25 * 60 * 1000).toISOString();
  const createRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        numberOfPeople: 6,
        bookingTime: slot,
        items: [{ menuItemId: IDS.menuItem.toString(), quantity: 2 }],
      },
    },
    createRes
  );
  assert.equal(createRes.statusCode, 201);

  // Reject confirming table with too few chairs
  const underCapRes = resMock();
  await confirmBookingTable(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      params: { bookingId: createRes.body.bookingId },
      body: { tableIds: [state.tables[0]._id.toString()] }, // 4 seats < 6 guests
    },
    underCapRes
  );
  assert.equal(underCapRes.statusCode, 400);

  // Confirm combined tables (Table 1 + Table 2 = 6 seats)
  const confirmRes = resMock();
  await confirmBookingTable(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      params: { bookingId: createRes.body.bookingId },
      body: { tableIds: [state.tables[0]._id.toString(), state.tables[1]._id.toString()] },
    },
    confirmRes
  );
  assert.equal(confirmRes.statusCode, 200);
  assert.equal(confirmRes.body.booking.tableConfirmationStatus, 'confirmed');
  assert.equal(confirmRes.body.booking.assignedTables.length, 2);
  assert.match(confirmRes.body.tableDisplayLabel, /Table 1/);
  assert.match(confirmRes.body.tableDisplayLabel, /Table 2/);
  assert.equal(state.tables[0].operationalStatus, 'reserved');
  assert.equal(state.tables[1].operationalStatus, 'reserved');

  // Polling status & fetching QR now succeeds
  const statusRes = resMock();
  await getBookingStatusSummary(
    { user: { id: IDS.customer.toString(), role: 'user' }, params: { bookingId: createRes.body.bookingId } },
    statusRes
  );
  assert.equal(statusRes.statusCode, 200);
  assert.equal(statusRes.body.tableConfirmationStatus, 'confirmed');
  assert.equal(statusRes.body.hasQr, true);

  const qrRes = resMock();
  await getBookingQR(
    { user: { id: IDS.customer.toString(), role: 'user' }, params: { bookingId: createRes.body.bookingId } },
    qrRes
  );
  assert.equal(qrRes.statusCode, 200);
  assert.ok(qrRes.body.qrPayload.startsWith('ZEROWAIT:v1:'));
});

test('Booking 19 & 20: staff scans customer Booking QR at venue to occupy tables, release kitchen once, and reject invalid scans', async () => {
  const slot = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const createRes = resMock();
  await createBooking(
    {
      user: { id: IDS.customer.toString(), role: 'user' },
      body: {
        restaurantId: IDS.restaurant.toString(),
        numberOfPeople: 6,
        bookingTime: slot,
        items: [{ menuItemId: IDS.menuItem.toString(), quantity: 2 }],
      },
    },
    createRes
  );
  const bookingId = createRes.body.bookingId;

  // Before acceptance: kitchen cannot mark preparing
  const preAcceptPrepRes = resMock();
  await updateBookingStatus(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      params: { id: bookingId },
      body: { status: 'preparing' },
    },
    preAcceptPrepRes
  );
  assert.equal(preAcceptPrepRes.statusCode, 409);

  // Confirm/accept booking & retrieve customer's optional Booking QR pass
  const confirmRes = resMock();
  await confirmBookingTable(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      params: { bookingId },
      body: { tableIds: [state.tables[0]._id.toString(), state.tables[1]._id.toString()] },
    },
    confirmRes
  );
  assert.equal(confirmRes.statusCode, 200);
  assert.equal(confirmRes.body.booking.approvalStatus, 'accepted');
  assert.equal(confirmRes.body.booking.kitchenReleased, true);

  const qrRes = resMock();
  await getBookingQR(
    { user: { id: IDS.customer.toString(), role: 'user' }, params: { bookingId } },
    qrRes
  );
  const validPayload = qrRes.body.qrPayload;

  // Reject malformed or forged QR payload
  const badSigRes = resMock();
  await scanBookingCheckIn(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      body: { qrPayload: `ZEROWAIT:v1:${bookingId}:00000000000000000000000000000000` },
    },
    badSigRes
  );
  assert.equal(badSigRes.statusCode, 400);

  // Reject scan by wrong restaurant owner
  const wrongOwnerRes = resMock();
  await scanBookingCheckIn(
    {
      user: { id: IDS.otherOwner.toString(), role: 'restaurant' },
      body: { qrPayload: validPayload },
    },
    wrongOwnerRes
  );
  assert.equal(wrongOwnerRes.statusCode, 403);

  // Kitchen can immediately advance preparing WITHOUT blocking on QR scan
  const prepRes = resMock();
  await updateBookingStatus(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      params: { id: bookingId },
      body: { status: 'preparing' },
    },
    prepRes
  );
  assert.equal(prepRes.statusCode, 200);
  assert.equal(prepRes.body.status, 'preparing');

  // Optional arrival QR scan still occupies tables cleanly & rejects duplicate scans
  const scanRes = resMock();
  await scanBookingCheckIn(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      body: { qrPayload: validPayload },
    },
    scanRes
  );
  assert.equal(scanRes.statusCode, 200);
  assert.equal(scanRes.body.checkInStatus, 'checked_in');
  assert.equal(state.tables[0].operationalStatus, 'occupied');
  assert.equal(state.tables[1].operationalStatus, 'occupied');

  // Reject duplicate QR scan at venue
  const dupScanRes = resMock();
  await scanBookingCheckIn(
    {
      user: { id: IDS.owner.toString(), role: 'restaurant' },
      body: { qrPayload: validPayload },
    },
    dupScanRes
  );
  assert.equal(dupScanRes.statusCode, 409);
});
