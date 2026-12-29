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
import {
  validateAndCalculateBookingPricing,
  resolveBookingBillingSnapshot,
  parseValidatedTip,
  roundCurrency,
} from '../utils/pricing.js';
import RazorpayPaymentRecord from '../models/RazorpayPaymentRecord.js';
import { isDemoPaymentsAllowed } from '../utils/securityConfig.js';
import { createPaymentLimiter } from '../utils/rateLimiters.js';

const router = express.Router();

const paymentLimiter = createPaymentLimiter();

/**
 * POST /api/create-order
 * Supports either:
 *   A) Advance payment order: { restaurantId, items: [{ menuItemId, quantity }] }
 *   B) Remaining balance order: { bookingId, payRemaining: true }
 * Derives amounts exclusively on the server from MongoDB.
 */
router.post('/', protect, paymentLimiter, async (req, res) => {
  try {
    const { restaurantId, items, bookingId, payRemaining, tipAmount, bookingTime } = req.body;

    if (payRemaining && bookingId) {
      if (!mongoose.isValidObjectId(bookingId)) {
        return res.status(400).json({ error: 'Valid bookingId is required.' });
      }
      const booking = await Booking.findById(bookingId).lean();
      if (!booking) return res.status(404).json({ error: 'Booking not found.' });
      if (booking.userId.toString() !== req.user.id) {
        return res.status(403).json({ error: 'Not authorized to pay for this booking.' });
      }
      if (booking.approvalStatus === 'rejected' || booking.status === 'cancelled') {
        return res.status(409).json({ error: 'Cancelled or rejected bookings cannot be paid.' });
      }
      if (booking.status !== 'served') {
        return res.status(409).json({ error: 'Remaining payment is available after food has been served.' });
      }
      const baseSnapshot = resolveBookingBillingSnapshot(booking);
      const restaurantForBooking = await Restaurant.findById(booking.restaurantId).lean();
      const tippingEnabled = Boolean(
        baseSnapshot.tippingEnabled ?? baseSnapshot.billingSettingsSnapshot?.tipping?.enabled ?? restaurantForBooking?.billingSettings?.tipping?.enabled
      );
      let resolvedTip = roundCurrency(booking.tipAmount ?? baseSnapshot.tipAmount ?? 0);
      if (tipAmount !== undefined) {
        try {
          resolvedTip = parseValidatedTip(tipAmount, tippingEnabled);
        } catch (err) {
          return res.status(err.statusCode || 400).json({ error: err.message });
        }
      }
      const currentTipInTotal = roundCurrency(booking.tipAmount ?? baseSnapshot.tipAmount ?? 0);
      const totalWithTip = roundCurrency((baseSnapshot.totalAmount || 0) - currentTipInTotal + resolvedTip);
      const settledSoFar = roundCurrency((booking.advanceAmount || 0) + (booking.finalCollectedAmount || 0));
      const remaining = roundCurrency(Math.max(0, totalWithTip - settledSoFar));
      if (booking.paymentStatus === 'paid' || remaining <= 0) {
        return res.status(409).json({ error: 'Remaining balance has already been paid.' });
      }

      const amountPaise = Math.round(remaining * 100);
      const keyId = process.env.RAZORPAY_KEY_ID;
      const keySecret = process.env.RAZORPAY_KEY_SECRET;
      if (!keyId || !keySecret || keyId === 'rzp_test_XXXXXXXX') {
        if (process.env.NODE_ENV === 'production') {
          return res.status(503).json({ error: 'Payment service is not configured.' });
        }
        if (!isDemoPaymentsAllowed()) {
          return res.status(503).json({ error: 'Demo payments are disabled. Configure Razorpay or development demo mode.' });
        }
        return res.json({
          orderId: null,
          amount: amountPaise,
          currency: 'INR',
          demoMode: true,
          remainingAmount: remaining,
          tipAmount: resolvedTip,
          totalAmount: totalWithTip,
        });
      }

      if (booking.remainingPaymentOrderId) {
        const activeRecord = await RazorpayPaymentRecord.findOne({
          orderId: booking.remainingPaymentOrderId,
          userId: req.user.id,
          bookingId: booking._id,
          kind: 'remaining',
          status: { $in: ['created', 'consumed'] },
        }).lean();
        if (activeRecord?.status === 'created' && activeRecord.expectedAmountPaise === amountPaise) {
          return res.json({
            orderId: activeRecord.orderId,
            amount: activeRecord.expectedAmountPaise,
            currency: activeRecord.currency,
            demoMode: false,
            remainingAmount: remaining,
            tipAmount: resolvedTip,
            totalAmount: totalWithTip,
          });
        }
        if (activeRecord?.status === 'consumed') {
          return res.status(409).json({ error: 'A remaining payment is already being verified.' });
        }
        if (activeRecord?.status === 'created') {
          await RazorpayPaymentRecord.updateOne(
            { _id: activeRecord._id, status: 'created' },
            { $set: { status: 'failed' } }
          );
        }
        await Booking.updateOne(
          { _id: booking._id, remainingPaymentOrderId: booking.remainingPaymentOrderId },
          { $set: { remainingPaymentOrderId: '' } }
        );
      }

      try {
        const Razorpay = (await import('razorpay')).default;
        const instance = new Razorpay({ key_id: keyId, key_secret: keySecret });
        const order = await instance.orders.create({
          amount: amountPaise,
          currency: 'INR',
          receipt: `zerowait_rem_${Date.now()}`,
        });
        await RazorpayPaymentRecord.create({
          orderId: order.id,
          userId: req.user.id,
          restaurantId: booking.restaurantId,
          bookingId: booking._id,
          kind: 'remaining',
          expectedAmountPaise: amountPaise,
          currency: 'INR',
          status: 'created',
        });
        const claimed = await Booking.findOneAndUpdate(
          {
            _id: booking._id,
            userId: req.user.id,
            status: 'served',
            paymentStatus: { $in: ['partial', null] },
            remainingPaymentOrderId: { $in: ['', null] },
          },
          { $set: { remainingPaymentOrderId: order.id } },
          { new: true }
        );
        if (!claimed) {
          await RazorpayPaymentRecord.updateOne(
            { orderId: order.id, status: 'created' },
            { $set: { status: 'failed' } }
          );
          const latestBooking = await Booking.findById(booking._id).lean();
          const winningRecord = latestBooking?.remainingPaymentOrderId
            ? await RazorpayPaymentRecord.findOne({
                orderId: latestBooking.remainingPaymentOrderId,
                userId: req.user.id,
                bookingId: booking._id,
                kind: 'remaining',
                status: 'created',
              }).lean()
            : null;
          if (winningRecord) {
            return res.json({
              orderId: winningRecord.orderId,
              amount: winningRecord.expectedAmountPaise,
              currency: winningRecord.currency,
              demoMode: false,
              remainingAmount: remaining,
            });
          }
          return res.status(409).json({ error: 'Remaining payment state changed. Please refresh and try again.' });
        }
        return res.json({
          orderId: order.id,
          amount: order.amount,
          currency: order.currency,
          demoMode: false,
          remainingAmount: remaining,
        });
      } catch (error) {
        console.error('[Payment] Remaining Razorpay order creation failed:', error);
        return res.status(503).json({ error: 'Razorpay order creation failed.' });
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
      pricing = await validateAndCalculateBookingPricing(
        restaurantId,
        items,
        restaurant.billingSettings || {},
        tipAmount ?? 0,
        bookingTime || null
      );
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
      if (process.env.NODE_ENV === 'production') {
        return res.status(503).json({ error: 'Payment service is not configured.' });
      }
      if (!isDemoPaymentsAllowed()) {
        return res.status(503).json({ error: 'Demo payments are disabled. Configure Razorpay or ALLOW_DEMO_PAYMENTS=true.' });
      }
      return res.json({
        orderId: null,
        amount: amountPaise,
        currency: 'INR',
        demoMode: true,
        pricing: {
          subtotal: pricing.subtotal,
          taxAmount: pricing.taxAmount,
          serviceChargeAmount: pricing.serviceChargeAmount,
          additionalChargesAmount: pricing.additionalChargesAmount,
          tipAmount: pricing.tipAmount,
          totalAmount: pricing.totalAmount,
          advanceAmount: pricing.advanceAmount,
          remainingAmount: pricing.remainingAmount,
          billingSnapshot: pricing.snapshot,
        },
      });
    }

    let Razorpay;
    try {
      const mod = await import('razorpay');
      Razorpay  = mod.default;
    } catch (error) {
      console.error('[Payment] Razorpay integration import failed:', error);
      return res.status(503).json({ error: 'Razorpay payment integration is unavailable.' });
    }

    const instance = new Razorpay({ key_id: keyId, key_secret: keySecret });
    const order    = await instance.orders.create({
      amount:   amountPaise,
      currency: 'INR',
      receipt:  `zerowait_${Date.now()}`,
    });

    await RazorpayPaymentRecord.create({
      orderId: order.id,
      userId: req.user.id,
      restaurantId,
      kind: 'advance',
      expectedAmountPaise: amountPaise,
      currency: 'INR',
      itemFingerprint: JSON.stringify(items || []).slice(0, 500),
      status: 'created',
    });

    return res.json({
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      demoMode: false,
      pricing: {
        subtotal: pricing.subtotal,
        taxAmount: pricing.taxAmount,
        serviceChargeAmount: pricing.serviceChargeAmount,
        additionalChargesAmount: pricing.additionalChargesAmount,
        tipAmount: pricing.tipAmount,
        totalAmount: pricing.totalAmount,
        advanceAmount: pricing.advanceAmount,
        remainingAmount: pricing.remainingAmount,
        billingSnapshot: pricing.snapshot,
      },
    });
  } catch (error) {
    console.error('[Payment] create-order error:', error);
    return res.status(500).json({ error: 'Failed to create payment order.' });
  }
});

export default router;
