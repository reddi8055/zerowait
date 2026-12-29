import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  resolveTrustProxy,
  createLoginAccountLimiter,
  createLoginIpLimiter,
  createRegisterAccountLimiter,
  createRegisterIpLimiter,
  createPaymentLimiter,
  createQrCheckInLimiter,
} from '../utils/rateLimiters.js';

function startTestApp(setupFn) {
  const app = express();
  app.set('trust proxy', resolveTrustProxy());
  app.use(express.json());
  setupFn(app);

  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

test('resolveTrustProxy parses production hop counts safely without permissive boolean true', () => {
  assert.equal(resolveTrustProxy({}), 1);
  assert.equal(resolveTrustProxy({ TRUST_PROXY: 'true' }), 1);
  assert.equal(resolveTrustProxy({ TRUST_PROXY: '2' }), 2);
  assert.equal(resolveTrustProxy({ TRUST_PROXY: 'false' }), false);
  assert.equal(resolveTrustProxy({ TRUST_PROXY: '0' }), false);
});

test('100 simultaneous users behind shared proxy/Wi-Fi can log in and register without 429 lockout', async () => {
  const loginIpLimiter = createLoginIpLimiter();
  const loginAccountLimiter = createLoginAccountLimiter();
  const registerIpLimiter = createRegisterIpLimiter();
  const registerAccountLimiter = createRegisterAccountLimiter();

  const srv = await startTestApp((app) => {
    app.post('/api/auth/login', loginIpLimiter, loginAccountLimiter, (req, res) => {
      if (req.body.password === 'correct-pass') {
        return res.status(200).json({ ok: true, email: req.body.email });
      }
      return res.status(401).json({ error: 'Invalid credentials' });
    });

    app.post('/api/auth/register', registerIpLimiter, registerAccountLimiter, (req, res) => {
      return res.status(201).json({ ok: true, email: req.body.email });
    });
  });

  try {
    // 1) 120 distinct concurrent users all arriving through the SAME reverse-proxy / NAT IP
    const loginBatch = await Promise.all(
      Array.from({ length: 120 }, (_, i) =>
        fetch(`${srv.baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': '198.51.100.50',
          },
          body: JSON.stringify({ email: `customer${i}@example.com`, password: 'correct-pass' }),
        })
      )
    );
    assert.ok(loginBatch.every((r) => r.status === 200), 'Every valid customer among 120 simultaneous logins must return 200');

    // 2) Repeated valid logins for the SAME restaurant account across multiple servers/reloads never trip rate limiting
    for (let i = 0; i < 20; i++) {
      const res = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'spicegarden@gmail.com', password: 'correct-pass' }),
      });
      assert.equal(res.status, 200, `Repeated valid login #${i + 1} must not lock legitimate owner out`);
    }

    // 3) Brute-force failed attempts on ONE account from ONE IP are still blocked after 10 failures
    for (let i = 0; i < 10; i++) {
      const failRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.10',
        },
        body: JSON.stringify({ email: 'target@example.com', password: 'wrong-password' }),
      });
      assert.equal(failRes.status, 401);
    }

    const blockedRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.10',
      },
      body: JSON.stringify({ email: 'target@example.com', password: 'wrong-password' }),
    });
    assert.equal(blockedRes.status, 429);

    // 4) Other users on that same IP AND the target email from a different client IP remain unblocked
    const sameIpOtherUser = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.10',
      },
      body: JSON.stringify({ email: 'bystander@example.com', password: 'correct-pass' }),
    });
    assert.equal(sameIpOtherUser.status, 200);

    const otherIpSameUser = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.99',
      },
      body: JSON.stringify({ email: 'target@example.com', password: 'correct-pass' }),
    });
    assert.equal(otherIpSameUser.status, 200);

    // 5) 110 distinct users can register simultaneously from one shared Wi-Fi/NAT IP
    const regBatch = await Promise.all(
      Array.from({ length: 110 }, (_, i) =>
        fetch(`${srv.baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': '198.51.100.77',
          },
          body: JSON.stringify({ email: `newguest${i}@example.com` }),
        })
      )
    );
    assert.ok(regBatch.every((r) => r.status === 201), 'All 110 concurrent customer signups must succeed');
  } finally {
    await srv.close();
  }
});

test('100 simultaneous authenticated customers on shared IP get independent payment and check-in rate buckets', async () => {
  const paymentLimiter = createPaymentLimiter();
  const qrCheckInLimiter = createQrCheckInLimiter();

  const srv = await startTestApp((app) => {
    // Simulated protect middleware deriving authenticated user identity
    const mockProtect = (req, _res, next) => {
      req.user = { id: req.headers['x-test-user-id'] };
      next();
    };

    app.post('/api/create-order', mockProtect, paymentLimiter, (_req, res) => res.json({ ok: true }));
    app.post('/api/bookings/check-in', mockProtect, qrCheckInLimiter, (_req, res) => res.json({ ok: true }));
  });

  try {
    // 100 distinct users each making 2 requests from the SAME shared NAT IP (200 total > old 30/20 IP limit)
    for (let wave = 0; wave < 2; wave++) {
      const payWave = await Promise.all(
        Array.from({ length: 100 }, (_, u) =>
          fetch(`${srv.baseUrl}/api/create-order`, {
            method: 'POST',
            headers: {
              'X-Forwarded-For': '198.51.100.123',
              'x-test-user-id': `user-${u}`,
            },
          })
        )
      );
      assert.ok(payWave.every((r) => r.status === 200), `All 100 payment requests in wave ${wave + 1} must pass`);
    }

    for (let wave = 0; wave < 2; wave++) {
      const qrWave = await Promise.all(
        Array.from({ length: 100 }, (_, u) =>
          fetch(`${srv.baseUrl}/api/bookings/check-in`, {
            method: 'POST',
            headers: {
              'X-Forwarded-For': '198.51.100.123',
              'x-test-user-id': `user-${u}`,
            },
          })
        )
      );
      assert.ok(qrWave.every((r) => r.status === 200), `All 100 check-in requests in wave ${wave + 1} must pass`);
    }
  } finally {
    await srv.close();
  }
});
