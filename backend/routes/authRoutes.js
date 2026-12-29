import express from 'express';
import { login, register, logout, getMe, updateProfile } from '../controllers/authController.js';
import { protect } from '../middleware/authMiddleware.js';
import {
  createLoginAccountLimiter,
  createLoginIpLimiter,
  createRegisterAccountLimiter,
  createRegisterIpLimiter,
} from '../utils/rateLimiters.js';

const router = express.Router();

const loginAccountLimiter = createLoginAccountLimiter();
const loginIpLimiter = createLoginIpLimiter();
const registerAccountLimiter = createRegisterAccountLimiter();
const registerIpLimiter = createRegisterIpLimiter();

router.post('/login', loginIpLimiter, loginAccountLimiter, login);
router.post('/register', registerIpLimiter, registerAccountLimiter, register);
router.post('/logout', logout);
router.get('/me', protect, getMe);
router.patch('/profile', protect, updateProfile);

export default router;
