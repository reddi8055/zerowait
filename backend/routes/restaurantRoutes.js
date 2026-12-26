import express from 'express';
import {
  createRestaurant,
  getRestaurants,
  getRestaurantDetails,
  updateRestaurantByAdmin,
  deleteRestaurant,
  getMyRestaurant,
  updateMyRestaurant,
  uploadRestaurantCover,
  deleteRestaurantCover,
  uploadRestaurantLogo,
  deleteRestaurantLogo,
  changePassword,
  addReview,
  getMyTables,
  getMyTableQR,
  updateMyTable,
  updateMyTableStatus,
} from '../controllers/restaurantController.js';
import {
  getKitchenQueue,
  updateBookingStatus,
  confirmRemainingPaymentByRestaurant,
} from '../controllers/bookingController.js';
import { protect, authorize } from '../middleware/authMiddleware.js';
import { uploadSingleImage, uploadOptionalRestaurantMedia } from '../middleware/uploadMiddleware.js';

const router = express.Router();

router.get('/', getRestaurants);
router.post('/', protect, authorize('admin'), uploadOptionalRestaurantMedia, createRestaurant);

// Restaurant owner routes (must precede /:id routes)
router.get('/mine', protect, authorize('restaurant'), getMyRestaurant);
router.patch('/mine', protect, authorize('restaurant'), updateMyRestaurant);
router.patch('/mine/cover', protect, authorize('restaurant'), uploadSingleImage('image'), uploadRestaurantCover);
router.delete('/mine/cover', protect, authorize('restaurant'), deleteRestaurantCover);
router.patch('/mine/logo', protect, authorize('restaurant'), uploadSingleImage('image'), uploadRestaurantLogo);
router.delete('/mine/logo', protect, authorize('restaurant'), deleteRestaurantLogo);
router.get('/mine/tables', protect, authorize('restaurant'), getMyTables);
router.get('/mine/tables/:tableId/qr', protect, authorize('restaurant'), getMyTableQR);
router.patch('/mine/tables/:tableId/status', protect, authorize('restaurant'), updateMyTableStatus);
router.patch('/mine/tables/:tableId', protect, authorize('restaurant'), updateMyTable);
router.post('/change-password', protect, changePassword);

// Restaurant kitchen dashboard & order lifecycle routes
router.get('/kitchen-queue', protect, authorize('restaurant'), getKitchenQueue);
router.get('/kitchen-orders', protect, authorize('restaurant'), getKitchenQueue);
router.patch('/orders/:bookingId/status', protect, authorize('restaurant'), updateBookingStatus);
router.patch('/orders/:bookingId/payment', protect, authorize('restaurant'), confirmRemainingPaymentByRestaurant);

// Public restaurant details + customer review
router.get('/:id', getRestaurantDetails);
router.post('/:id/reviews', protect, authorize('user'), addReview);

// Restaurant cover/logo management by explicit ID (restaurant owner of that restaurant OR admin)
router.patch('/:id/cover', protect, authorize('restaurant', 'admin'), uploadSingleImage('image'), uploadRestaurantCover);
router.delete('/:id/cover', protect, authorize('restaurant', 'admin'), deleteRestaurantCover);
router.patch('/:id/logo', protect, authorize('restaurant', 'admin'), uploadSingleImage('image'), uploadRestaurantLogo);
router.delete('/:id/logo', protect, authorize('restaurant', 'admin'), deleteRestaurantLogo);

// Admin restaurant management
router.patch('/:id', protect, authorize('admin'), uploadOptionalRestaurantMedia, updateRestaurantByAdmin);
router.delete('/:id', protect, authorize('admin'), deleteRestaurant);

export default router;
