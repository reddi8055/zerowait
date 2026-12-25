import express from 'express';
import {
  createBooking,
  getRestaurantBookings,
  updateBookingStatus,
  getUserBookings,
  getBookingQR,
  regenerateBookingQR,
  resendBookingQR,
  getBookingStatusSummary,
  getBookingPaymentSummary,
  payRemainingBalance,
} from '../controllers/bookingController.js';
import { protect, authorize } from '../middleware/authMiddleware.js';

const router = express.Router();

// Customer creates a booking
router.post('/', protect, createBooking);

// Customer fetches their own bookings
router.get('/mine', protect, getUserBookings);

// Restaurant fetches their bookings
router.get('/restaurant', protect, authorize('restaurant'), getRestaurantBookings);

// Customer live preparation status, payment summary, remaining balance & optional reference pass QR
router.get('/:bookingId/status', protect, getBookingStatusSummary);
router.get('/:bookingId/check-in-status', protect, getBookingStatusSummary);
router.get('/:bookingId/payment', protect, getBookingPaymentSummary);
router.post('/:bookingId/pay-remaining', protect, authorize('user'), payRemainingBalance);
router.get('/:bookingId/qr', protect, getBookingQR);
router.post('/:bookingId/regenerate-qr', protect, regenerateBookingQR);
router.post('/:bookingId/resend-qr', protect, resendBookingQR);

// Restaurant updates reservation / kitchen status
router.patch('/:id/status', protect, authorize('restaurant'), updateBookingStatus);

export default router;
