/**
 * paymentRoutes.js — Razorpay server-side order creation
 *
 * PRODUCTION NOTE: Never expose RAZORPAY_KEY_SECRET to the client.
 * This endpoint creates a Razorpay order server-side and returns order_id.
 * The frontend uses this order_id when opening Razorpay Checkout, then
 * the payment_id/signature must be verified server-side before confirming.
 *
 * TEST CARD: 4111 1111 1111 1111 | Any future expiry | Any CVV | Any OTP
 */
import express from 'express';
import mongoose from 'mongoose';
import { protect } from '../middleware/authMiddleware.js';
import Restaurant from '../models/Restaurant.js';
import Booking from '../models/Booking.js';
import { validateAndCalculateBookingPricing, roundCurrency } from '../utils/pricing.js';

const router = express.Router();

/**
 * POST /api/create-order
 * Supports either:
 *   A) Advance payment order: { restaurantId, items: [{ menuItemId, quantity }] }
 *   B) Remaining balance order: { bookingId, payRemaining: true }
 * Derives amounts exclusively on the server from MongoDB.
 */
router.post('/', protect, async (req, res) => {
  try {
    const { restaurantId, items, bookingId, payRemaining } = req.body;

    if (payRemaining && bookingId) {
      if (!mongoose.isValidObjectId(bookingId)) {
        return res.status(400).json({ error: 'Valid bookingId is required.' });
      }
      const booking = await Booking.findById(bookingId).lean();
      if (!booking) return res.status(404).json({ error: 'Booking not found.' });
      if (booking.userId.toString() !== req.user.id) {
        return res.status(403).json({ error: 'Not authorized to pay for this booking.' });
      }
      if (booking.status !== 'served') {
        return res.status(409).json({ error: 'Remaining payment is available after food has been served.' });
      }
      const remaining = roundCurrency(
        booking.remainingAmount ?? Math.max(0, (booking.totalAmount || 0) - (booking.advanceAmount || 0))
      );
      if (booking.paymentStatus === 'paid' || remaining <= 0) {
        return res.status(409).json({ error: 'Remaining balance has already been paid.' });
      }

      const amountPaise = Math.round(remaining * 100);
      const keyId = process.env.RAZORPAY_KEY_ID;
      const keySecret = process.env.RAZORPAY_KEY_SECRET;
      if (!keyId || !keySecret || keyId === 'rzp_test_XXXXXXXX') {
        return res.json({
          orderId: null,
          amount: amountPaise,
          currency: 'INR',
          demoMode: true,
          remainingAmount: remaining,
        });
      }

      try {
        const Razorpay = (await import('razorpay')).default;
        const instance = new Razorpay({ key_id: keyId, key_secret: keySecret });
        const order = await instance.orders.create({
          amount: amountPaise,
          currency: 'INR',
          receipt: `zerowait_rem_${Date.now()}`,
        });
        return res.json({
          orderId: order.id,
          amount: order.amount,
          currency: order.currency,
          demoMode: false,
          remainingAmount: remaining,
        });
      } catch {
        return res.json({
          orderId: null,
          amount: amountPaise,
          currency: 'INR',
          demoMode: true,
          remainingAmount: remaining,
        });
      }
    }

    if (!restaurantId || !mongoose.isValidObjectId(restaurantId)) {
      return res.status(400).json({ error: 'Valid restaurantId is required.' });
    }

    const restaurant = await Restaurant.findById(restaurantId).lean();
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant not found.' });
    }

    let pricing;
    try {
      pricing = await validateAndCalculateBookingPricing(restaurantId, items);
    } catch (err) {
      return res.status(err.statusCode || 400).json({ error: err.message });
    }

    if (pricing.advanceAmount <= 0) {
      return res.status(400).json({ error: 'Advance payment amount must be greater than zero.' });
    }

    const amountPaise = Math.round(pricing.advanceAmount * 100);
    const keyId       = process.env.RAZORPAY_KEY_ID;
    const keySecret   = process.env.RAZORPAY_KEY_SECRET;

    if (!keyId || !keySecret || keyId === 'rzp_test_XXXXXXXX') {
      console.warn('[Payment] ⚠️  Razorpay keys not configured — running in demo mode.');
      return res.json({
        orderId: null,
        amount: amountPaise,
        currency: 'INR',
        demoMode: true,
        pricing: {
          subtotal: pricing.subtotal,
          taxAmount: pricing.taxAmount,
          totalAmount: pricing.totalAmount,
          advanceAmount: pricing.advanceAmount,
        },
      });
    }

    let Razorpay;
    try {
      const mod = await import('razorpay');
      Razorpay  = mod.default;
    } catch {
      console.warn('[Payment] ⚠️  razorpay package not installed — running in demo mode.');
      return res.json({
        orderId: null,
        amount: amountPaise,
        currency: 'INR',
        demoMode: true,
        pricing: {
          subtotal: pricing.subtotal,
          taxAmount: pricing.taxAmount,
          totalAmount: pricing.totalAmount,
          advanceAmount: pricing.advanceAmount,
        },
      });
    }

    const instance = new Razorpay({ key_id: keyId, key_secret: keySecret });
    const order    = await instance.orders.create({
      amount:   amountPaise,
      currency: 'INR',
      receipt:  `zerowait_${Date.now()}`,
    });

    return res.json({
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      demoMode: false,
      pricing: {
        subtotal: pricing.subtotal,
        taxAmount: pricing.taxAmount,
        totalAmount: pricing.totalAmount,
        advanceAmount: pricing.advanceAmount,
      },
    });
  } catch (error) {
    console.error('[Payment] create-order error:', error);
    return res.status(500).json({ error: 'Failed to create payment order.' });
  }
});

export default router;
