import nodemailer from 'nodemailer';
import { sendWhatsAppConfirmation, sendWhatsAppBookingQR } from './whatsapp.js';

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getEmailConfig() {
  const user = (process.env.SMTP_USER || process.env.EMAIL_USER || '').trim();
  const pass = (process.env.SMTP_PASS || process.env.EMAIL_PASS || '').trim();
  const host = (process.env.SMTP_HOST || '').trim();
  const port = process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : 587;
  const secure = process.env.SMTP_SECURE === 'true';
  const fromEmail = (process.env.EMAIL_FROM || user).trim();
  return { user, pass, host, port, secure, fromEmail };
}

function isEmailConfigured(cfg) {
  if (!cfg.user || cfg.user.includes('your_')) return false;
  if (!cfg.pass || cfg.pass === 'abcdefghijklmnop' || cfg.pass.includes('your_')) return false;
  return true;
}

// ══════════════════════════════════════════════════════════════════
// UTILITY: Calculate Waiting Time
// Peak 7 PM – 9 PM → "15 mins waiting time"
// All other times  → "0 mins - Table Ready"
// ══════════════════════════════════════════════════════════════════
export function calculateWaitingTime(bookingTime, currentWaitTime = 0) {
  try {
    let wait = Number(currentWaitTime) || 0;
    const hour = new Date(bookingTime).getHours();

    if (hour >= 19 && hour < 21 && wait < 15) {
      wait = 15;
    }

    if (wait > 0) return `${wait} mins waiting time`;
  } catch { /* fall through */ }
  return '0 mins - Table Ready';
}

// ══════════════════════════════════════════════════════════════════
// NODEMAILER: SMTP / Gmail transporter
// ══════════════════════════════════════════════════════════════════
function createTransporter() {
  const cfg = getEmailConfig();
  const baseTimeouts = {
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 8000,
  };

  if (cfg.host) {
    return nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port || 587,
      secure: cfg.secure,
      auth: { user: cfg.user, pass: cfg.pass },
      ...baseTimeouts,
    });
  }

  return nodemailer.createTransport({
    service: 'gmail',
    auth: { user: cfg.user, pass: cfg.pass },
    ...baseTimeouts,
  });
}

// ══════════════════════════════════════════════════════════════════
// EMAIL HTML TEMPLATE — Restaurant-branded + Smart Check-In QR
// ══════════════════════════════════════════════════════════════════
function buildEmailHtml({
  customerName,
  restaurantName,
  city,
  bookingTime,
  waitingTimeStatus,
  bookingId,
  tableLabel,
  numberOfPeople,
  hasQrAttachment,
}) {
  const formattedDate = bookingTime
    ? new Date(bookingTime).toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'short' })
    : 'As scheduled';

  const safeCustomer = escapeHtml(customerName);
  const safeRestaurant = escapeHtml(restaurantName);
  const safeCity = escapeHtml(city || 'Your city');
  const safeTable = escapeHtml(tableLabel || 'Assigned at arrival');
  const safeGuests = escapeHtml(String(numberOfPeople || 1));
  const safeBookingId = escapeHtml(bookingId);
  const safeWaitStatus = escapeHtml(waitingTimeStatus || '0 mins - Table Ready');

  const isReady    = String(waitingTimeStatus).includes('Ready');
  const waitColor  = isReady ? '#16a34a' : '#d97706';
  const waitBg     = isReady ? '#f0fdf4' : '#fffbeb';
  const waitBorder = isReady ? '#bbf7d0' : '#fde68a';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>ZeroWait Booking Confirmed — ${safeRestaurant}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:'Segoe UI',Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 0;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0"
  style="background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.10);">

  <tr>
    <td style="background:linear-gradient(135deg,#f97316,#ea580c);padding:40px 40px 32px;text-align:center;">
      <p style="margin:0 0 8px;font-size:12px;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:rgba(255,255,255,0.85);">
        ZeroWait Smart Dining
      </p>
      <h1 style="margin:0;color:#fff;font-size:26px;font-weight:800;">Booking Confirmed at ${safeRestaurant}!</h1>
      <p style="margin:8px 0 0;color:rgba(255,255,255,0.85);font-size:14px;">
        📍 ${safeCity}
      </p>
    </td>
  </tr>

  <tr><td style="padding:28px 40px 8px;">
    <p style="margin:0;font-size:17px;color:#1e293b;">Hello <strong>${safeCustomer}</strong>,</p>
    <p style="margin:10px 0 0;font-size:15px;color:#64748b;line-height:1.65;">
      ${safeRestaurant} has confirmed your reservation and assigned <strong>${safeTable}</strong> for your visit.
    </p>
  </td></tr>

  <tr><td style="padding:20px 40px;">
    <table width="100%" cellpadding="0" cellspacing="0"
      style="border-radius:12px;border:1px solid #e2e8f0;overflow:hidden;font-size:14px;">
      <tr style="background:#f8fafc;">
        <td style="padding:12px 20px;border-bottom:1px solid #e2e8f0;width:38%;
            font-size:11px;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.8px;">
          Booking Reference
        </td>
        <td style="padding:12px 20px;border-bottom:1px solid #e2e8f0;">
          <code style="font-size:13px;font-weight:700;color:#0f172a;background:#f1f5f9;padding:2px 8px;border-radius:4px;">
            ${safeBookingId}
          </code>
        </td>
      </tr>
      <tr>
        <td style="padding:12px 20px;border-bottom:1px solid #e2e8f0;background:#f8fafc;
            font-size:11px;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.8px;">
          Restaurant
        </td>
        <td style="padding:12px 20px;border-bottom:1px solid #e2e8f0;font-weight:600;color:#1e293b;">
          ${safeRestaurant}
        </td>
      </tr>
      <tr>
        <td style="padding:12px 20px;border-bottom:1px solid #e2e8f0;background:#f8fafc;
            font-size:11px;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.8px;">
          Booking For
        </td>
        <td style="padding:12px 20px;border-bottom:1px solid #e2e8f0;font-weight:600;color:#1e293b;">
          ${safeCustomer}
        </td>
      </tr>
      <tr>
        <td style="padding:12px 20px;border-bottom:1px solid #e2e8f0;background:#f8fafc;
            font-size:11px;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.8px;">
          Table &amp; Guests
        </td>
        <td style="padding:12px 20px;border-bottom:1px solid #e2e8f0;font-weight:600;color:#1e293b;">
          ${safeTable} · ${safeGuests} Guest(s)
        </td>
      </tr>
      <tr style="background:#f8fafc;">
        <td style="padding:12px 20px;
            font-size:11px;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.8px;">
          Date &amp; Time
        </td>
        <td style="padding:12px 20px;font-weight:600;color:#1e293b;">🕐 ${escapeHtml(formattedDate)}</td>
      </tr>
    </table>
  </td></tr>

  ${hasQrAttachment ? `
  <tr><td style="padding:8px 40px 20px;">
    <table width="100%" cellpadding="0" cellspacing="0"
      style="background:#fff7ed;border:2px solid #fed7aa;border-radius:16px;">
      <tr><td style="padding:24px;text-align:center;">
        <p style="margin:0 0 8px;font-size:12px;font-weight:800;color:#9a3412;text-transform:uppercase;letter-spacing:1px;">
          Venue Check-In QR Pass · Assigned Table: ${safeTable}
        </p>
        <img src="cid:zerowait-checkin-qr" alt="ZeroWait Booking Reference QR" width="220" height="220"
          style="display:block;margin:12px auto;border-radius:12px;border:4px solid #ffffff;box-shadow:0 4px 12px rgba(0,0,0,0.08);" />
        <p style="margin:12px 0 0;font-size:13px;color:#7c2d12;line-height:1.55;font-weight:600;">
          Present this QR code when you arrive at ${safeRestaurant}. Restaurant staff will scan it at the venue to check you in and send your pre-ordered food to the kitchen.
        </p>
      </td></tr>
    </table>
  </td></tr>` : ''}

  <tr><td style="padding:4px 40px 24px;">
    <table width="100%" cellpadding="0" cellspacing="0"
      style="background:${waitBg};border:1px solid ${waitBorder};border-radius:12px;">
      <tr><td style="padding:16px;text-align:center;">
        <p style="margin:0;font-size:11px;font-weight:700;color:${waitColor};text-transform:uppercase;letter-spacing:1px;">
          Estimated Waiting Time
        </p>
        <p style="margin:8px 0 0;font-size:20px;font-weight:900;color:${waitColor};">
          ⏱ ${safeWaitStatus}
        </p>
      </td></tr>
    </table>
  </td></tr>

  <tr><td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:20px 40px;text-align:center;">
    <p style="margin:0;font-size:13px;color:#94a3b8;">
      Powered by <strong style="color:#f97316;">ZeroWait</strong> — Skip the queue, enjoy the food! 🚀
    </p>
  </td></tr>

</table>
</td></tr>
</table>
</body>
</html>`;
}

// ══════════════════════════════════════════════════════════════════
// EXPORT: Send Booking Confirmation + Check-In QR Email
// Returns { ok, status: 'accepted' | 'failed' | 'skipped', messageId?, error? }
// ══════════════════════════════════════════════════════════════════
export async function sendConfirmationEmail({
  ownerEmail,
  restaurantName,
  customerEmail,
  qrPngBuffer,
  ...rest
}) {
  if (!customerEmail || !String(customerEmail).trim()) {
    return { ok: false, status: 'skipped', error: 'No customer email provided.' };
  }

  const cfg = getEmailConfig();
  if (!isEmailConfigured(cfg)) {
    console.warn('[Email] ⚠️  SMTP/Email credentials not configured — skipping email notification.');
    return { ok: false, status: 'skipped', error: 'Email service is not configured.' };
  }

  console.log('\n[Email] ─────────────────────────────────────────');
  console.log(`[Email] 📧 Sending booking QR to: ${customerEmail}`);

  try {
    const transporter = createTransporter();
    const hasQrAttachment = Boolean(qrPngBuffer && Buffer.isBuffer(qrPngBuffer));

    const mailOptions = {
      from:    `"${restaurantName} (ZeroWait)" <${cfg.fromEmail}>`,
      replyTo: ownerEmail || cfg.fromEmail,
      to:      customerEmail,
      subject: `ZeroWait Booking Confirmation — ${restaurantName}`,
      html:    buildEmailHtml({ restaurantName, hasQrAttachment, ...rest }),
      attachments: hasQrAttachment
        ? [
            {
              filename: `zerowait-qr-${rest.bookingId || 'checkin'}.png`,
              content: qrPngBuffer,
              contentType: 'image/png',
              cid: 'zerowait-checkin-qr',
            },
          ]
        : [],
    };

    const info = await transporter.sendMail(mailOptions);
    console.log(`[Email] ✅ Accepted by SMTP server! Message-ID: ${info.messageId}`);
    console.log('[Email] ─────────────────────────────────────────\n');
    return { ok: true, status: 'accepted', messageId: info.messageId };
  } catch (err) {
    console.error(`[Email] ❌ FAILED — ${err.code || err.name}: ${err.message}`);
    console.log('[Email] ─────────────────────────────────────────\n');
    return { ok: false, status: 'failed', error: 'SMTP server rejected or could not be reached.' };
  }
}

// ══════════════════════════════════════════════════════════════════
// EXPORT: Send Booking Confirmation + Check-In QR WhatsApp
// ══════════════════════════════════════════════════════════════════
export async function sendConfirmationWhatsApp({
  ownerPhone,
  customerPhone,
  customerName,
  restaurantName,
  bookingTime,
  waitingTimeStatus,
  bookingId,
  tableLabel,
  numberOfPeople,
  qrPngBuffer,
}) {
  if (qrPngBuffer && Buffer.isBuffer(qrPngBuffer)) {
    return await sendWhatsAppBookingQR({
      phoneNumber: customerPhone,
      recipientName: customerName,
      restaurantName,
      tableLabel,
      bookingId,
      numberOfPeople,
      qrPngBuffer,
      ownerPhone,
    });
  }

  const formattedTime = bookingTime
    ? new Date(bookingTime).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
    : 'your scheduled time';

  const message =
    `🍽️ *Booking Confirmed — ${restaurantName}!*\n\n` +
    `Hi *${customerName}*,\n` +
    `Your table is confirmed for *${formattedTime}*.\n\n` +
    `📋 *Booking ID:* \`${bookingId}\`\n` +
    `⏱ *Estimated Wait:* ${waitingTimeStatus}\n\n` +
    `Show your Booking ID at the restaurant counter. See you soon! 🚀\n` +
    `— *${restaurantName}*`;

  await sendWhatsAppConfirmation(customerPhone, message, {
    ownerPhone,
    restaurantName,
    customerName,
    bookingId,
  });

  return { ok: false, status: 'unavailable', reason: 'Text fallback executed.' };
}

// ══════════════════════════════════════════════════════════════════
// EXPORT: Send Quick Reply Email
// ══════════════════════════════════════════════════════════════════
export async function sendQuickReplyEmail({ customerEmail, customerName, restaurantName, message }) {
  const cfg = getEmailConfig();
  if (!isEmailConfigured(cfg)) {
    console.error('[Email] ❌ Email credentials not configured — skipping.');
    return;
  }

  const safeRestaurant = escapeHtml(restaurantName);
  const safeCustomer = escapeHtml(customerName);
  const safeMessage = escapeHtml(message);

  try {
    const transporter = createTransporter();

    const html = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:'Segoe UI',sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 0;">
<tr><td align="center">
<table width="600" style="background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.10);">
  <tr><td style="background:linear-gradient(135deg,#f97316,#ea580c);padding:30px 40px;text-align:center;">
    <h1 style="margin:0;color:#fff;font-size:22px;">📩 Message from ${safeRestaurant}</h1>
  </td></tr>
  <tr><td style="padding:28px 40px;">
    <p style="margin:0 0 10px;font-size:16px;color:#1e293b;">Hi <strong>${safeCustomer}</strong> 👋</p>
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:20px;margin:16px 0;">
      <p style="margin:0;font-size:15px;color:#334155;line-height:1.7;white-space:pre-wrap;">${safeMessage}</p>
    </div>
    <p style="margin:16px 0 0;font-size:13px;color:#94a3b8;">— ${safeRestaurant} via ZeroWait</p>
  </td></tr>
  <tr><td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 40px;text-align:center;">
    <p style="margin:0;font-size:12px;color:#cbd5e1;">Powered by <strong style="color:#f97316;">ZeroWait</strong></p>
  </td></tr>
</table>
</td></tr>
</table>
</body></html>`;

    await transporter.sendMail({
      from: `"${restaurantName}" <${cfg.fromEmail}>`,
      to: customerEmail,
      subject: `📩 Message from ${restaurantName}`,
      html,
    });
    console.log('[Email] ✅ Quick reply sent!');
  } catch (err) {
    console.error(`[Email] ❌ Quick reply failed: ${err.message}`);
  }
}

// ══════════════════════════════════════════════════════════════════
// EXPORT: Send Status Update Notification (WhatsApp + Email)
// ══════════════════════════════════════════════════════════════════
export async function sendStatusUpdateNotifications({
  status,
  customerName,
  customerPhone,
  customerEmail,
  restaurantName,
  bookingId,
  notifyViaWhatsApp = true,
  notifyViaEmail = true,
  ownerPhone = '',
  reason = '',
  refundNote = '',
}) {
  const statusMessages = {
    accepted:
      `✅ Your reservation at *${restaurantName}* has been accepted!\n\n` +
      `📋 Booking: \`${bookingId}\`\n` +
      `Your table is reserved and your food preparation is now scheduled. See you soon! 🍽️`,
    rejected:
      `❌ Your reservation request at *${restaurantName}* was declined.\n\n` +
      `📋 Booking: \`${bookingId}\`` +
      (reason ? `\n📝 Reason: ${reason}` : '') +
      (refundNote ? `\n💳 Refund Status: ${refundNote}` : ''),
    preparing: `👨‍🍳 *${restaurantName}* is now preparing your order!\n\n📋 Booking: \`${bookingId}\`\nSit back and relax, your food is being freshly made! 🔥`,
    ready: `✅ Your order at *${restaurantName}* is READY!\n\n📋 Booking: \`${bookingId}\`\nPlease proceed to your table. Enjoy your meal! 🍽️`,
    served: `🎉 Thank you for dining at *${restaurantName}*!\n\n📋 Booking: \`${bookingId}\`\nWe hope you enjoyed your meal. See you again soon! ⭐`,
    cancelled:
      `❌ Your booking at *${restaurantName}* has been cancelled.\n\n` +
      `📋 Booking: \`${bookingId}\`` +
      (reason ? `\n📝 Reason: ${reason}` : '') +
      `\nWe're sorry for the inconvenience. Hope to see you soon!`,
  };

  const message = statusMessages[status];
  if (!message) return;

  if (notifyViaWhatsApp && customerPhone) {
    sendWhatsAppConfirmation(customerPhone, message, { ownerPhone, restaurantName, bookingId })
      .catch(err => console.error('[Notify] WhatsApp status update failed:', err.message));
  }

  if (notifyViaEmail && customerEmail) {
    sendQuickReplyEmail({ customerEmail, customerName, restaurantName, message: message.replace(/\*/g, '') })
      .catch(err => console.error('[Notify] Email status update failed:', err.message));
  }
}
