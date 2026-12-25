import express from 'express';
import { getStats, getAdminRestaurants } from '../controllers/adminController.js';
import { protect, authorize } from '../middleware/authMiddleware.js';

const router = express.Router();

router.get('/stats', protect, authorize('admin'), getStats);
router.get('/restaurants', protect, authorize('admin'), getAdminRestaurants);

export default router;
