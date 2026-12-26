import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  isDemoPaymentsAllowed,
  requireConfiguredSecret,
  validateStartupSecrets,
} from '../utils/securityConfig.js';
import {
  isVerifiedRazorpayOrder,
  isVerifiedRazorpayPayment,
  verifyRazorpaySignature,
} from '../utils/razorpayVerification.js';
import { runSeed } from '../controllers/seedController.js';

test('startup secrets are required, strong enough, and distinct', () => {
  assert.throws(() => requireConfiguredSecret('JWT_SECRET', {}), /JWT_SECRET is required/);
  assert.throws(() => requireConfiguredSecret('QR_TOKEN_SECRET', {}), /QR_TOKEN_SECRET is required/);
  assert.throws(() => requireConfiguredSecret('JWT_SECRET', { JWT_SECRET: 'short' }), /at least 32 characters/);
  assert.throws(() => requireConfiguredSecret('JWT_SECRET', {
    JWT_SECRET: 'replace_with_a_long_but_placeholder_secret_value',
  }), /not safe/);
  assert.throws(() => validateStartupSecrets({
    JWT_SECRET: 'same-secret-value-at-least-thirty-two-characters',
    QR_TOKEN_SECRET: 'same-secret-value-at-least-thirty-two-characters',
  }), /must be different/);
});

test('development demo payments require an explicit development environment', () => {
  assert.equal(isDemoPaymentsAllowed({ NODE_ENV: 'development', ALLOW_DEMO_PAYMENTS: 'true' }), true);
  assert.equal(isDemoPaymentsAllowed({ NODE_ENV: 'production', ALLOW_DEMO_PAYMENTS: 'true' }), false);
  assert.equal(isDemoPaymentsAllowed({ NODE_ENV: 'test', ALLOW_DEMO_PAYMENTS: 'true' }), false);
  assert.equal(isDemoPaymentsAllowed({ ALLOW_DEMO_PAYMENTS: 'true' }), false);
});

test('Razorpay proof requires a valid signature and matching captured payment', () => {
  const secret = 'test-razorpay-secret';
  const orderId = 'order_expected';
  const paymentId = 'pay_expected';
  const amountPaise = 12345;
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  assert.equal(verifyRazorpaySignature(secret, orderId, paymentId, signature), true);
  assert.equal(verifyRazorpaySignature(secret, orderId, paymentId, 'invalid'), false);
  assert.equal(isVerifiedRazorpayOrder({
    id: orderId,
    amount: amountPaise,
    currency: 'INR',
  }, orderId, amountPaise), true);
  assert.equal(isVerifiedRazorpayOrder({
    id: 'order_other',
    amount: amountPaise,
    currency: 'INR',
  }, orderId, amountPaise), false);
  assert.equal(isVerifiedRazorpayPayment({
    id: paymentId,
    order_id: orderId,
    amount: amountPaise,
    currency: 'INR',
    status: 'captured',
  }, orderId, paymentId, amountPaise), true);
  assert.equal(isVerifiedRazorpayPayment({
    id: paymentId,
    order_id: orderId,
    amount: amountPaise - 1,
    currency: 'INR',
    status: 'captured',
  }, orderId, paymentId, amountPaise), false);
  assert.equal(isVerifiedRazorpayPayment({
    id: paymentId,
    order_id: orderId,
    amount: amountPaise,
    currency: 'INR',
    status: 'authorized',
  }, orderId, paymentId, amountPaise), false);
});

test('auth utility can be imported before dotenv has populated JWT_SECRET', () => {
  const authUrl = new URL('../utils/auth.js', import.meta.url).href;
  const child = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `await import(${JSON.stringify(authUrl)});`],
    {
      env: { ...process.env, JWT_SECRET: '' },
      encoding: 'utf8',
    }
  );

  assert.equal(child.status, 0, child.stderr);
});

test('seed refuses production and missing destructive confirmation before database writes', async () => {
  const original = {
    nodeEnv: process.env.NODE_ENV,
    allowSeed: process.env.ALLOW_DESTRUCTIVE_SEED,
  };
  try {
    process.env.NODE_ENV = 'production';
    process.env.ALLOW_DESTRUCTIVE_SEED = 'true';
    await assert.rejects(runSeed({ confirmation: 'WIPE_DATABASE' }), /disabled in production/);

    process.env.NODE_ENV = 'development';
    delete process.env.ALLOW_DESTRUCTIVE_SEED;
    await assert.rejects(runSeed(), /disabled/);
    process.env.ALLOW_DESTRUCTIVE_SEED = 'true';
    await assert.rejects(runSeed(), /explicit confirmation/);
  } finally {
    if (original.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original.nodeEnv;
    if (original.allowSeed === undefined) delete process.env.ALLOW_DESTRUCTIVE_SEED;
    else process.env.ALLOW_DESTRUCTIVE_SEED = original.allowSeed;
  }
});
