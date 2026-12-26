import express from 'express';
import { protect, authorize } from '../middleware/authMiddleware.js';
import { getWhatsAppStatus, getQrDataUrl, sendWhatsAppConfirmation, restartWhatsApp } from '../utils/whatsapp.js';
import { rateLimit } from 'express-rate-limit';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Booking from '../models/Booking.js';

const router = express.Router();

const whatsappLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many WhatsApp operations. Please try again later.' },
});

router.use(whatsappLimiter);

const requireGlobalSessionManager = (req, res, next) => {
  const configuredManagerId = String(process.env.WHATSAPP_MANAGER_USER_ID || '').trim();
  if (
    req.user?.role === 'admin' ||
    (configuredManagerId && String(req.user?.id) === configuredManagerId)
  ) {
    return next();
  }
  return res.status(403).json({
    error: 'Global WhatsApp session management is restricted to an administrator or the configured manager.',
  });
};

// GET /api/whatsapp/status — Get WhatsApp connection status + QR
router.get('/status', protect, requireGlobalSessionManager, (req, res) => {
  const status = getWhatsAppStatus();
  const qrDataUrl = getQrDataUrl();
  res.json({ status, qrDataUrl });
});

// POST /api/whatsapp/restart — Re-initialize WhatsApp client to generate a fresh QR
router.post('/restart', protect, requireGlobalSessionManager, async (req, res) => {
  await restartWhatsApp();
  res.json({ status: getWhatsAppStatus(), qrDataUrl: getQrDataUrl() });
});

// POST /api/whatsapp/send-message — Quick reply to a customer
router.post('/send-message', protect, authorize('restaurant'), async (req, res) => {
  const { bookingId, message, sendViaEmail, sendViaWhatsApp = true, restaurantName } = req.body;

  if (!message) {
    return res.status(400).json({ error: 'Message is required.' });
  }
  if (String(message).length > 1500) {
    return res.status(400).json({ error: 'Message cannot exceed 1500 characters.' });
  }
  if (!mongoose.isValidObjectId(bookingId)) {
    return res.status(400).json({ error: 'A valid bookingId is required.' });
  }

  const restaurant = await Restaurant.findOne({ ownerId: req.user.id }).lean();
  if (!restaurant) return res.status(404).json({ error: 'Restaurant not found.' });

  const booking = await Booking.findOne({ _id: bookingId, restaurantId: restaurant._id })
    .select('+recipient.email +recipient.phone')
    .lean();
  if (!booking) return res.status(404).json({ error: 'Booking not found for your restaurant.' });

  const phone = booking.recipient?.phone || booking.customerPhone || '';
  const customerEmail = booking.recipient?.email || booking.customerEmail || '';
  const customerName = booking.recipient?.name || booking.customerName || 'Customer';
  if (sendViaWhatsApp && phone) {
    const digits = String(phone).replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) {
      return res.status(400).json({ error: 'Invalid WhatsApp recipient phone number.' });
    }
  } else if (sendViaWhatsApp) {
    return res.status(400).json({ error: 'No WhatsApp recipient phone number is available for this booking.' });
  }

  const results = { whatsapp: null, email: null };

  // Send WhatsApp if phone provided
  if (phone && sendViaWhatsApp) {
    try {
      const whatsappResult = await sendWhatsAppConfirmation(phone, message, { restaurantName: restaurantName || 'Restaurant' });
      results.whatsapp = whatsappResult?.status || 'failed';
    } catch (err) {
      results.whatsapp = `failed: ${err.message}`;
    }
  }

  // Send Email if requested
  if (sendViaEmail && customerEmail) {
    try {
      const { sendQuickReplyEmail } = await import('../utils/notifications.js');
      await sendQuickReplyEmail({
        customerEmail,
        customerName: customerName || 'Customer',
        restaurantName: restaurantName || 'Restaurant',
        message,
      });
      results.email = 'sent';
    } catch (err) {
      results.email = `failed: ${err.message}`;
    }
  }

  res.json({ success: true, results });
});

export default router;
