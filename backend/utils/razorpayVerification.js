import crypto from 'crypto';

export function verifyRazorpaySignature(secret, orderId, paymentId, signature) {
  if (!secret || !orderId || !paymentId || typeof signature !== 'string') return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  const suppliedBuffer = Buffer.from(signature, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  return suppliedBuffer.length === expectedBuffer.length &&
    crypto.timingSafeEqual(suppliedBuffer, expectedBuffer);
}

export function isVerifiedRazorpayOrder(order, orderId, amountPaise, currency = 'INR') {
  return Boolean(
    order &&
    order.id === orderId &&
    order.amount === amountPaise &&
    order.currency === currency
  );
}

export function isVerifiedRazorpayPayment(
  payment,
  orderId,
  paymentId,
  amountPaise,
  currency = 'INR'
) {
  return Boolean(
    payment &&
    payment.id === paymentId &&
    payment.order_id === orderId &&
    payment.amount === amountPaise &&
    payment.currency === currency &&
    payment.status === 'captured'
  );
}
