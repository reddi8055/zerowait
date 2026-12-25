import express from 'express';
import { seedDatabase } from '../controllers/seedController.js';
import { protect, authorize } from '../middleware/authMiddleware.js';

const router = express.Router();

// Admin-only seeding (blocked in production inside controller)
router.post('/', protect, authorize('admin'), seedDatabase);
router.get('/', protect, authorize('admin'), seedDatabase);

export default router;
