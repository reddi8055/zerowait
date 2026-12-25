import Restaurant from '../models/Restaurant.js';
import User from '../models/User.js';
import Booking from '../models/Booking.js';
import Table from '../models/Table.js';
import { serializeRestaurant } from './restaurantController.js';

export const getStats = async (req, res) => {
  try {
    const totalRestaurants = await Restaurant.countDocuments();
    const activeUsers = await User.countDocuments();
    
    // Count bookings for today
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    
    const bookingsToday = await Booking.countDocuments({
      createdAt: { $gte: startOfToday }
    });

    res.json({
      totalRestaurants,
      activeUsers,
      bookingsToday
    });
  } catch (error) {
    console.error('Failed to fetch admin stats:', error);
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
};

export const getAdminRestaurants = async (req, res) => {
  try {
    const restaurants = await Restaurant.find({})
      .populate('ownerId', 'name email role')
      .sort({ createdAt: -1 })
      .lean();

    const restaurantIds = restaurants.map((r) => r._id);

    const [tableCounts, activeBookingCounts, totalBookingCounts] = await Promise.all([
      Table.aggregate([
        { $match: { restaurantId: { $in: restaurantIds } } },
        { $group: { _id: '$restaurantId', count: { $sum: 1 } } },
      ]),
      Booking.aggregate([
        { $match: { restaurantId: { $in: restaurantIds }, status: { $in: ['confirmed', 'preparing', 'ready'] } } },
        { $group: { _id: '$restaurantId', count: { $sum: 1 } } },
      ]),
      Booking.aggregate([
        { $match: { restaurantId: { $in: restaurantIds } } },
        { $group: { _id: '$restaurantId', count: { $sum: 1 } } },
      ]),
    ]);

    const toMap = (arr) => new Map(arr.map((entry) => [entry._id.toString(), entry.count]));
    const tableMap = toMap(tableCounts);
    const activeBookingMap = toMap(activeBookingCounts);
    const totalBookingMap = toMap(totalBookingCounts);

    const enriched = restaurants.map((r) => {
      const idStr = r._id.toString();
      return {
        ...serializeRestaurant(r),
        tableCount: tableMap.get(idStr) || 0,
        activeBookingsCount: activeBookingMap.get(idStr) || 0,
        totalBookingsCount: totalBookingMap.get(idStr) || 0,
      };
    });

    res.json(enriched);
  } catch (error) {
    console.error('Failed to fetch admin restaurants:', error);
    res.status(500).json({ error: 'Failed to fetch restaurants' });
  }
};
