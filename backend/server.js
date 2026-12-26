import express from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';
import connectDB from './config/db.js';
import { initWhatsApp } from './utils/whatsapp.js';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { validateStartupSecrets } from './utils/securityConfig.js';

dotenv.config();

validateStartupSecrets();

// ── Global safety net: prevent Puppeteer/WhatsApp errors from killing the process ──
process.on('unhandledRejection', (reason, promise) => {
  const msg = reason?.message || String(reason);
  // Puppeteer/WhatsApp-web.js failures are non-fatal — log and continue
  if (
    msg.includes('Puppeteer') ||
    msg.includes('puppeteer') ||
    msg.includes('wppconnect') ||
    msg.includes('wa-version') ||
    msg.includes('ECONNRESET') ||
    msg.includes('Protocol error') ||
    msg.includes('Session closed')
  ) {
    console.error('[Process] ⚠️  Non-fatal unhandledRejection (WhatsApp/Puppeteer):', msg);
    return; // swallow — server stays alive
  }
  console.error('[Process] ❌ Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (err) => {
  const msg = err?.message || String(err);
  if (
    msg.includes('Puppeteer') ||
    msg.includes('puppeteer') ||
    msg.includes('Protocol error') ||
    msg.includes('Session closed') ||
    msg.includes('ECONNRESET')
  ) {
    console.error('[Process] ⚠️  Non-fatal uncaughtException (WhatsApp/Puppeteer):', msg);
    return; // swallow
  }
  console.error('[Process] ❌ Uncaught Exception — shutting down:', err);
  process.exit(1);
});

const app = express();

app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

// Connect Database
connectDB();

// Init Middleware
app.use(express.json());
app.use(cookieParser());

// ── CORS: allow localhost in dev AND production domain via env var ──────────
const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  // Set FRONTEND_URL in your deployment env (e.g. https://zerowait.vercel.app)
  ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL] : []),
];

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, curl, Postman)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    callback(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true,
}));

// ── Serve uploaded files as static safely ───────────────────────────────────
app.use(
  '/uploads',
  express.static(path.join(process.cwd(), 'uploads'), {
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  })
);

// ── Routes ──────────────────────────────────────────────────────────────────
import authRoutes       from './routes/authRoutes.js';
import restaurantRoutes from './routes/restaurantRoutes.js';
import menuRoutes       from './routes/menuRoutes.js';
import adminRoutes      from './routes/adminRoutes.js';
import seedRoutes       from './routes/seedRoutes.js';
import bookingRoutes    from './routes/bookingRoutes.js';
import uploadRoutes     from './routes/uploadRoutes.js';
import whatsappRoutes   from './routes/whatsappRoutes.js';
import paymentRoutes    from './routes/paymentRoutes.js';

app.use('/api/auth',        authRoutes);
app.use('/api/restaurants', restaurantRoutes);
app.use('/api/restaurant',  restaurantRoutes);
app.use('/api/menu',        menuRoutes);
app.use('/api/admin',       adminRoutes);
app.use('/api/seed',        seedRoutes);
app.use('/api/bookings',    bookingRoutes);
app.use('/api/upload',      uploadRoutes);
app.use('/api/whatsapp',    whatsappRoutes);
app.use('/api/create-order', paymentRoutes);

// ── Health check (useful for deployment platforms) ──────────────────────────
app.get('/health', (_req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

// ── Start Server ────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`\n✅ Server started on port ${PORT}`);
  // Initialise WhatsApp Web (non-blocking — server continues even if it fails)
  try {
    initWhatsApp();
  } catch (err) {
    console.error('[WhatsApp] ⚠️  initWhatsApp() threw synchronously (non-fatal):', err.message);
  }
});
