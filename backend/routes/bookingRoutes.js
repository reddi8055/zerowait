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
  checkInBooking,
} from '../controllers/bookingController.js';
import { protect, authorize } from '../middleware/authMiddleware.js';
import { rateLimit } from 'express-rate-limit';

const router = express.Router();

const qrCheckInLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many check-in attempts. Please try again later.' },
});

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
router.post('/:bookingId/check-in', qrCheckInLimiter, protect, authorize('user'), checkInBooking);
router.get('/:bookingId/qr', protect, getBookingQR);
router.post('/:bookingId/regenerate-qr', protect, regenerateBookingQR);
router.post('/:bookingId/resend-qr', protect, resendBookingQR);

// Restaurant updates reservation / kitchen status
router.patch('/:id/status', protect, authorize('restaurant'), updateBookingStatus);

export default router;
