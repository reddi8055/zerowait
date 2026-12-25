import express from 'express';
import { protect, authorize } from '../middleware/authMiddleware.js';
import { getWhatsAppStatus, getQrDataUrl, sendWhatsAppConfirmation, restartWhatsApp } from '../utils/whatsapp.js';

const router = express.Router();

// GET /api/whatsapp/status — Get WhatsApp connection status + QR
router.get('/status', protect, authorize('restaurant'), (req, res) => {
  const status = getWhatsAppStatus();
  const qrDataUrl = getQrDataUrl();
  res.json({ status, qrDataUrl });
});

// POST /api/whatsapp/restart — Re-initialize WhatsApp client to generate a fresh QR
router.post('/restart', protect, authorize('restaurant'), async (req, res) => {
  await restartWhatsApp();
  res.json({ status: getWhatsAppStatus(), qrDataUrl: getQrDataUrl() });
});

// POST /api/whatsapp/send-message — Quick reply to a customer
router.post('/send-message', protect, authorize('restaurant'), async (req, res) => {
  const { phone, message, sendViaEmail, customerEmail, customerName, restaurantName } = req.body;

  if (!message) {
    return res.status(400).json({ error: 'Message is required.' });
  }

  const results = { whatsapp: null, email: null };

  // Send WhatsApp if phone provided
  if (phone) {
    try {
      await sendWhatsAppConfirmation(phone, message, { restaurantName: restaurantName || 'Restaurant' });
      results.whatsapp = 'sent';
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
