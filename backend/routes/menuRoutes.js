import express from 'express';
import {
  getMenu,
  addMenuItem,
  updateMenuItem,
  uploadMenuItemImage,
  deleteMenuItemImage,
  deleteMenuItem,
  getPublicMenu,
} from '../controllers/menuController.js';
import { protect, authorize } from '../middleware/authMiddleware.js';
import { uploadSingleImage, uploadOptionalImage } from '../middleware/uploadMiddleware.js';

const router = express.Router();

// Restaurant owner menu management
router.get('/', protect, authorize('restaurant'), getMenu);
router.post('/', protect, authorize('restaurant'), uploadOptionalImage('image'), addMenuItem);
router.patch('/:id', protect, authorize('restaurant'), uploadOptionalImage('image'), updateMenuItem);
router.patch('/:id/image', protect, authorize('restaurant'), uploadSingleImage('image'), uploadMenuItemImage);
router.delete('/:id/image', protect, authorize('restaurant'), deleteMenuItemImage);
router.delete('/:id', protect, authorize('restaurant'), deleteMenuItem);

// Public: visitors and customers browse a restaurant's available menu
router.get('/:restaurantId', getPublicMenu);

export default router;
