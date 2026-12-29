import express from 'express';
import {
  createBooking,
  getBookingBillingPreview,
  updateBookingTip,
  getBookingReceipt,
  downloadBookingReceiptPdf,
  getRestaurantBookings,
  acceptBooking,
  rejectBooking,
  markManualRefundCompleted,
  updateBookingStatus,
  getUserBookings,
  getBookingQR,
  regenerateBookingQR,
  resendBookingQR,
  getBookingStatusSummary,
  getBookingPaymentSummary,
  payRemainingBalance,
  checkInBooking,
  confirmBookingTable,
  scanBookingCheckIn,
  getBookingPreparationState,
  startBookingPreparation,
  extendBookingPreparation,
  markBookingPreparationReady,
} from '../controllers/bookingController.js';
import { protect, authorize } from '../middleware/authMiddleware.js';
import { createQrCheckInLimiter } from '../utils/rateLimiters.js';

const router = express.Router();

const qrCheckInLimiter = createQrCheckInLimiter();

// Billing preview before checkout payment
router.post('/billing-preview', protect, getBookingBillingPreview);

// Customer creates a booking
router.post('/', protect, createBooking);

// Customer fetches their own bookings
router.get('/mine', protect, getUserBookings);

// Restaurant fetches their bookings, reviews pending approval, & confirms tables
router.get('/restaurant', protect, authorize('restaurant'), getRestaurantBookings);
router.post('/scan-checkin', protect, authorize('restaurant'), qrCheckInLimiter, scanBookingCheckIn);
router.patch('/:id/accept', protect, authorize('restaurant'), acceptBooking);
router.patch('/:id/reject', protect, authorize('restaurant'), rejectBooking);
router.patch('/:id/confirm-table', protect, authorize('restaurant'), confirmBookingTable);
router.patch('/:bookingId/refund', protect, authorize('restaurant'), markManualRefundCompleted);

// Customer live preparation status, billing tip, receipts, remaining balance & optional reference pass QR
router.get('/:bookingId/status', protect, getBookingStatusSummary);
router.get('/:bookingId/check-in-status', protect, getBookingStatusSummary);
router.get('/:bookingId/preparation', protect, getBookingPreparationState);
router.get('/:bookingId/payment', protect, getBookingPaymentSummary);
router.post('/:id/preparation/start', protect, authorize('restaurant'), startBookingPreparation);
router.patch('/:id/preparation/extend', protect, authorize('restaurant'), extendBookingPreparation);
router.patch('/:id/preparation/ready', protect, authorize('restaurant'), markBookingPreparationReady);
router.patch('/:bookingId/tip', protect, authorize('user'), updateBookingTip);
router.get('/:bookingId/receipt', protect, getBookingReceipt);
router.get('/:bookingId/receipt/pdf', protect, downloadBookingReceiptPdf);
router.post('/:bookingId/pay-remaining', protect, authorize('user'), payRemainingBalance);
router.post('/:bookingId/check-in', protect, authorize('user'), qrCheckInLimiter, checkInBooking);
router.get('/:bookingId/qr', protect, getBookingQR);
router.post('/:bookingId/regenerate-qr', protect, regenerateBookingQR);
router.post('/:bookingId/resend-qr', protect, resendBookingQR);

// Restaurant updates reservation / kitchen status
router.patch('/:id/status', protect, authorize('restaurant'), updateBookingStatus);

export default router;
