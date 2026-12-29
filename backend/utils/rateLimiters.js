import { rateLimit, ipKeyGenerator } from 'express-rate-limit';

/**
 * Resolves Express `trust proxy` safely for reverse proxies (Render, Railway, Nginx, Vite)
 * while avoiding permissive boolean `true` that express-rate-limit v8 rejects.
 */
export function resolveTrustProxy(env = process.env) {
  const raw = env?.TRUST_PROXY;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return 1;
  }
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === 'false' || normalized === '0' || normalized === 'off') {
    return false;
  }
  if (normalized === 'true' || normalized === 'on') {
    return 1;
  }
  const hops = Number.parseInt(normalized, 10);
  return Number.isFinite(hops) && hops > 0 ? hops : 1;
}

export function getClientIp(req) {
  const rawIp = String(req?.ip || req?.socket?.remoteAddress || '127.0.0.1').trim();
  return ipKeyGenerator(rawIp || '127.0.0.1');
}

function normalizeEmailKey(email) {
  return String(email || '').trim().toLowerCase();
}

function buildUserOrIpKey(prefix, req) {
  if (req?.user?.id) {
    return `${prefix}:u:${String(req.user.id)}`;
  }
  return `${prefix}:ip:${getClientIp(req)}`;
}

/**
 * Per-(IP + account email) failed-login guard.
 * Successful logins are skipped so legitimate logins across portals/devices never accumulate locks.
 */
export function createLoginAccountLimiter({
  windowMs = 15 * 60 * 1000,
  limit = 10,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => {
      const email = normalizeEmailKey(req?.body?.email);
      const ip = getClientIp(req);
      return email ? `login:${ip}:${email}` : `login:${ip}`;
    },
    message: { error: 'Too many authentication attempts. Please try again later.' },
  });
}

/**
 * High per-IP failed-login ceiling to stop large credential-stuffing sweeps
 * without blocking 100+ distinct legitimate users sharing a college/office/restaurant Wi-Fi IP.
 */
export function createLoginIpLimiter({
  windowMs = 15 * 60 * 1000,
  limit = 300,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => `login-ip:${getClientIp(req)}`,
    message: { error: 'Too many authentication attempts from this network. Please try again later.' },
  });
}

/**
 * Per-(IP + email) registration guard paired with a generous per-IP ceiling
 * so 100+ concurrent signups on shared NAT/Wi-Fi succeed cleanly.
 */
export function createRegisterAccountLimiter({
  windowMs = 15 * 60 * 1000,
  limit = 10,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => {
      const email = normalizeEmailKey(req?.body?.email);
      const ip = getClientIp(req);
      return email ? `reg:${ip}:${email}` : `reg:${ip}`;
    },
    message: { error: 'Too many registration attempts for this account. Please try again later.' },
  });
}

export function createRegisterIpLimiter({
  windowMs = 15 * 60 * 1000,
  limit = 200,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => `reg-ip:${getClientIp(req)}`,
    message: { error: 'Too many registration requests from this network. Please try again later.' },
  });
}

/**
 * User-scoped operational limiters (must be mounted after `protect` middleware
 * so 100+ simultaneous users on the same proxy/Wi-Fi each receive their own bucket).
 */
export function createPaymentLimiter({
  windowMs = 10 * 60 * 1000,
  limit = 60,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => buildUserOrIpKey('pay', req),
    message: { error: 'Too many payment requests. Please try again later.' },
  });
}

export function createQrCheckInLimiter({
  windowMs = 10 * 60 * 1000,
  limit = 120,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => buildUserOrIpKey('qr', req),
    message: { error: 'Too many check-in attempts. Please try again later.' },
  });
}

export function createWhatsappLimiter({
  windowMs = 10 * 60 * 1000,
  limit = 120,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => buildUserOrIpKey('wa', req),
    message: { error: 'Too many WhatsApp operations. Please try again later.' },
  });
}

