import pkg from 'whatsapp-web.js';
const { Client, LocalAuth, MessageMedia } = pkg;
import qrcodeTerminal from 'qrcode-terminal';
import QRCode from 'qrcode';

// ══════════════════════════════════════════════════════════════════
// WhatsApp client singleton — initialized once at server startup
// LocalAuth persists the session so you only scan QR once
// ══════════════════════════════════════════════════════════════════

let whatsappClient = null;
let whatsappReady  = false;
let whatsappStatus = 'disconnected'; // 'disconnected' | 'qr' | 'authenticated' | 'ready'
let latestQrDataUrl = null;
let isInitializing = false;

export function getWhatsAppStatus() {
  return whatsappStatus;
}

export function getQrDataUrl() {
  return latestQrDataUrl;
}

export function initWhatsApp() {
  if (isInitializing) return;
  isInitializing = true;
  console.log('\n[WhatsApp] 🚀 Initialising WhatsApp Web client...');

  whatsappClient = new Client({
    authStrategy: new LocalAuth({ dataPath: './.wwebjs_auth' }),
    puppeteer: {
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--no-first-run',
        '--disable-gpu',
      ],
    },
  });

  // ── QR Code: scan once with WhatsApp on your phone ─────────────
  whatsappClient.on('qr', async (qr) => {
    isInitializing = false;
    whatsappStatus = 'qr';
    console.log('\n[WhatsApp] 📱 Scan this QR code with your WhatsApp app:');
    console.log('[WhatsApp] Open WhatsApp → Settings → Linked Devices → Link a Device\n');
    qrcodeTerminal.generate(qr, { small: true });

    // Generate base64 data URL for frontend display
    try {
      latestQrDataUrl = await QRCode.toDataURL(qr, { width: 300, margin: 2 });
      console.log('[WhatsApp] 🖼️  QR data URL generated for frontend display.');
    } catch (err) {
      console.error('[WhatsApp] Failed to generate QR data URL:', err.message);
    }
  });

  // ── Ready ───────────────────────────────────────────────────────
  whatsappClient.on('ready', () => {
    isInitializing = false;
    whatsappReady = true;
    whatsappStatus = 'ready';
    latestQrDataUrl = null; // Clear QR once connected
    console.log('\n[WhatsApp] ✅ Client is ready! Messages will now be delivered.\n');
  });

  // ── Authenticated from saved session ───────────────────────────
  whatsappClient.on('authenticated', () => {
    isInitializing = false;
    whatsappStatus = 'authenticated';
    latestQrDataUrl = null;
    console.log('[WhatsApp] 🔑 Authenticated via saved session (no QR scan needed).');
  });

  // ── Auth failure ────────────────────────────────────────────────
  whatsappClient.on('auth_failure', (msg) => {
    isInitializing = false;
    whatsappReady = false;
    whatsappStatus = 'disconnected';
    latestQrDataUrl = null;
    console.error('[WhatsApp] ❌ Auth failed:', msg);
    console.error('[WhatsApp] 💡 Delete ".wwebjs_auth" folder and restart to re-scan QR.');
  });

  // ── Disconnected ────────────────────────────────────────────────
  whatsappClient.on('disconnected', (reason) => {
    isInitializing = false;
    whatsappReady = false;
    whatsappStatus = 'disconnected';
    latestQrDataUrl = null;
    console.warn('[WhatsApp] ⚠️  Disconnected:', reason);
  });

  // Swallow any Puppeteer/network errors so the server never crashes
  whatsappClient.on('error', (err) => {
    console.error('[WhatsApp] ⚠️  Client error (non-fatal):', err.message);
  });

  try {
    whatsappClient.initialize().catch((err) => {
      isInitializing = false;
      whatsappReady = false;
      whatsappStatus = 'disconnected';
      console.error('[WhatsApp] ❌ initialize() failed (non-fatal):', err.message);
    });
  } catch (err) {
    isInitializing = false;
    console.error('[WhatsApp] ❌ initialize() threw synchronously — WhatsApp disabled:', err.message);
    whatsappStatus = 'disconnected';
  }
}

export async function restartWhatsApp() {
  isInitializing = false;
  whatsappReady = false;
  whatsappStatus = 'disconnected';
  latestQrDataUrl = null;
  if (whatsappClient) {
    try {
      await whatsappClient.destroy();
    } catch (err) {
      console.warn('[WhatsApp] ⚠️  Error destroying previous client:', err.message);
    }
    whatsappClient = null;
  }
  initWhatsApp();
}

// ══════════════════════════════════════════════════════════════════
// Normalize phone → WhatsApp chat ID ("919876543210@c.us")
// Accepts: "9876543210", "+919876543210", "919876543210"
// ══════════════════════════════════════════════════════════════════
function toWhatsAppId(raw = '') {
  const str = String(raw || '').trim();
  const digits = str.replace(/\D/g, '');
  if (!str.startsWith('+') && digits.length === 10 && /^[6-9]/.test(digits)) {
    return `91${digits}@c.us`;
  }
  return `${digits}@c.us`;
}

// ══════════════════════════════════════════════════════════════════
// Print the developer Simulator Log when WhatsApp is not connected
// ══════════════════════════════════════════════════════════════════
function printSimulatorLog({ restaurantName, ownerPhone, customerPhone, bookingId }) {
  const ownerDisplay    = ownerPhone   ? `+91 ${ownerPhone.replace(/\D/g, '').slice(-10)}`   : 'Not Set';
  const customerDisplay = customerPhone ? `+91 ${customerPhone.replace(/\D/g, '').slice(-10)}` : 'Unknown';

  console.log('\n╔══════════════════════════════════════════════════════════╗');
  console.log('║         OWNER-CHANNEL SMS ROUTING SIMULATOR              ║');
  console.log('╠══════════════════════════════════════════════════════════╣');
  console.log(`║  DISPATCHED SENDER : ${restaurantName} Business Line     `);
  console.log(`║                      (${ownerDisplay})                   `);
  console.log(`║  RECEIVING CUSTOMER: ${customerDisplay}                  `);
  console.log(`║  BOOKING ID        : ${bookingId}                        `);
  console.log(`║                                                           `);
  console.log(`║  MESSAGE CONTENT:                                         `);
  console.log(`║  Your table reservation at ${restaurantName} is          `);
  console.log(`║  fully confirmed! Show Booking ID ${bookingId}           `);
  console.log(`║  at the restaurant counter.                               `);
  console.log('╚══════════════════════════════════════════════════════════╝\n');
  console.log('[WhatsApp] 💡 To send real messages: scan the QR code shown at server startup.');
  console.log('[WhatsApp]    Open WhatsApp → Settings → Linked Devices → Link a Device\n');
}

// ══════════════════════════════════════════════════════════════════
// Send WhatsApp Message (safe — never throws)
// Falls back to developer simulator if session not ready
// ══════════════════════════════════════════════════════════════════
export async function sendWhatsAppConfirmation(phoneNumber, textBody, meta = {}) {
  const chatId = toWhatsAppId(phoneNumber);

  console.log('\n[WhatsApp] ─────────────────────────────────────────');
  console.log(`[WhatsApp] 📱 To customer: ${chatId}  (raw: "${phoneNumber}")`);

  let shouldFallback = !whatsappClient || !whatsappReady;

  if (!shouldFallback && meta.ownerPhone) {
    const loggedInNumber = whatsappClient.info?.wid?.user;
    const expectedNumber = meta.ownerPhone.replace(/\D/g, '');
    if (!loggedInNumber || !loggedInNumber.endsWith(expectedNumber)) {
      console.warn(`[WhatsApp] ⚠️ Session logged in as ${loggedInNumber || 'unknown'}, but restaurant owner is ${expectedNumber}. Falling back to Simulator log.`);
      shouldFallback = true;
    }
  }

  if (shouldFallback) {
    if (!whatsappClient || !whatsappReady) {
      console.warn('[WhatsApp] ⚠️  Session not active — falling back to Simulator log.');
    }
    printSimulatorLog({
      restaurantName: meta.restaurantName || 'Restaurant',
      ownerPhone:     meta.ownerPhone     || '',
      customerPhone:  phoneNumber,
      bookingId:      meta.bookingId      || 'N/A',
    });
    console.log('[WhatsApp] ─────────────────────────────────────────\n');
    return { ok: false, status: 'unavailable', reason: 'WhatsApp session not active.' };
  }

  try {
    await whatsappClient.sendMessage(chatId, textBody);
    console.log(`[WhatsApp] ✅ Message delivered to ${chatId}`);
    return { ok: true, status: 'sent', reason: '' };
  } catch (err) {
    console.error(`[WhatsApp] ❌ Failed to send to ${chatId}:`, err.message);
    // Print simulator as fallback even when send fails
    printSimulatorLog({
      restaurantName: meta.restaurantName || 'Restaurant',
      ownerPhone:     meta.ownerPhone     || '',
      customerPhone:  phoneNumber,
      bookingId:      meta.bookingId      || 'N/A',
    });
    return { ok: false, status: 'failed', reason: err.message };
  }
  console.log('[WhatsApp] ─────────────────────────────────────────\n');
}

/**
 * Sends a booking confirmation + check-in QR PNG image via WhatsApp.
 * Never throws and never logs secret QR tokens.
 */
export async function sendWhatsAppBookingQR({
  phoneNumber,
  recipientName = 'Guest',
  restaurantName = 'Restaurant',
  tableLabel = 'Auto-assigned',
  bookingId = 'N/A',
  numberOfPeople = 1,
  qrPngBuffer,
  ownerPhone = '',
}) {
  if (!phoneNumber || !String(phoneNumber).trim()) {
    return { ok: false, status: 'skipped', reason: 'Recipient phone number not provided.' };
  }

  const digitsOnly = String(phoneNumber).replace(/\D/g, '');
  if (digitsOnly.length < 8 || digitsOnly.length > 15) {
    return { ok: false, status: 'skipped', reason: 'Invalid recipient phone number.' };
  }

  const chatId = toWhatsAppId(phoneNumber);
  console.log('\n[WhatsApp] ─────────────────────────────────────────');
  console.log(`[WhatsApp] 📱 Dispatching booking QR to ${chatId}`);

  let shouldFallback = !whatsappClient || !whatsappReady;

  if (!shouldFallback && ownerPhone) {
    const loggedInNumber = whatsappClient.info?.wid?.user;
    const expectedNumber = ownerPhone.replace(/\D/g, '');
    if (expectedNumber && (!loggedInNumber || !loggedInNumber.endsWith(expectedNumber))) {
      console.warn(`[WhatsApp] ⚠️ Session mismatch for restaurant owner line. Falling back to Simulator.`);
      shouldFallback = true;
    }
  }

  if (shouldFallback) {
    console.warn('[WhatsApp] ⚠️  WhatsApp session not ready — QR remains available in customer portal.');
    printSimulatorLog({
      restaurantName,
      ownerPhone,
      customerPhone: phoneNumber,
      bookingId,
    });
    console.log('[WhatsApp] ─────────────────────────────────────────\n');
    return { ok: false, status: 'unavailable', reason: 'WhatsApp client is not connected.' };
  }

  const caption =
    `Hello ${recipientName}!\n\n` +
    `Your ZeroWait booking is confirmed.\n` +
    `Restaurant: ${restaurantName}\n` +
    `Table: ${tableLabel}\n` +
    `Booking reference: ${bookingId}\n` +
    `Guests: ${numberOfPeople}\n\n` +
    `Your restaurant will prepare your pre-ordered food according to your reservation schedule, helping reduce your waiting time.\n` +
    `Keep this optional booking reference handy when you arrive at your table.`;

  try {
    if (typeof whatsappClient.isRegisteredUser === 'function') {
      const isRegistered = await whatsappClient.isRegisteredUser(chatId);
      if (!isRegistered) {
        console.warn(`[WhatsApp] ⚠️ Recipient ${chatId} is not registered on WhatsApp.`);
        console.log('[WhatsApp] ─────────────────────────────────────────\n');
        return { ok: false, status: 'failed', reason: 'Recipient phone number is not registered on WhatsApp.' };
      }
    }

    if (qrPngBuffer && Buffer.isBuffer(qrPngBuffer)) {
      const media = new MessageMedia(
        'image/png',
        qrPngBuffer.toString('base64'),
        `zerowait-qr-${bookingId}.png`
      );
      await whatsappClient.sendMessage(chatId, media, { caption });
    } else {
      await whatsappClient.sendMessage(chatId, caption);
    }
    console.log(`[WhatsApp] ✅ Booking QR sent to ${chatId}`);
    console.log('[WhatsApp] ─────────────────────────────────────────\n');
    return { ok: true, status: 'sent', reason: '' };
  } catch (err) {
    console.error(`[WhatsApp] ❌ Failed to send booking QR to ${chatId}:`, err.message);
    console.log('[WhatsApp] ─────────────────────────────────────────\n');
    return { ok: false, status: 'failed', reason: 'WhatsApp delivery failed.' };
  }
}

export { whatsappReady };
