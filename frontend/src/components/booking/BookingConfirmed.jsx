import { useState } from 'react';
import {
  CheckCircle, Hash, Users, Calendar, ShoppingCart, CreditCard,
  Store, QrCode, Download, RefreshCw, Mail, MessageCircle, Copy, Check
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { API } from '@/lib/api';

function formatNotifLabel(channel, status) {
  if (channel === 'email') {
    if (status === 'accepted') return 'Email: Sent to SMTP';
    if (status === 'failed') return 'Email: Delivery failed (QR saved below)';
    return 'Email: Not sent';
  }
  if (status === 'sent') return 'WhatsApp: Sent';
  if (status === 'unavailable') return 'WhatsApp: Unavailable (QR saved below)';
  if (status === 'failed') return 'WhatsApp: Failed (QR saved below)';
  return 'WhatsApp: Skipped';
}

export default function BookingConfirmed({ booking, restaurant, guests, bookingTime, cart, menuItems, advancePaid, balanceDue }) {
  const bookingId = booking?.bookingId;
  const savedBooking = booking?.booking || {};
  const [qrDataUrl, setQrDataUrl] = useState(booking?.qr?.qrDataUrl || '');
  const [qrPayload, setQrPayload] = useState(booking?.qr?.qrPayload || '');
  const [notifications, setNotifications] = useState(booking?.notifications || null);
  const [resending, setResending] = useState(false);
  const [resendMsg, setResendMsg] = useState('');
  const [copied, setCopied] = useState(false);

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `zerowait-checkin-${bookingId || 'qr'}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleCopyPayload = async () => {
    if (!qrPayload) return;
    try {
      await navigator.clipboard.writeText(qrPayload);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleResend = async () => {
    if (!bookingId || resending) return;
    setResending(true);
    setResendMsg('');
    try {
      const res = await fetch(`${API}/api/bookings/${bookingId}/resend-qr`, {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        setResendMsg(data.error || 'Could not resend notification right now.');
      } else {
        if (data.notifications) setNotifications(data.notifications);
        setResendMsg('Notification retry processed.');
      }
    } catch {
      setResendMsg('Network error while resending.');
    } finally {
      setResending(false);
    }
  };

  const handleLoadQrFallback = async () => {
    if (!bookingId) return;
    try {
      const res = await fetch(`${API}/api/bookings/${bookingId}/qr`, { credentials: 'include' });
      const data = await res.json();
      if (res.ok && data.qrDataUrl) {
        setQrDataUrl(data.qrDataUrl);
        setQrPayload(data.qrPayload || '');
      }
    } catch {
      // keep existing state
    }
  };

  const emailStatus = notifications?.email?.status || savedBooking.emailNotificationStatus;
  const waStatus = notifications?.whatsapp?.status || savedBooking.whatsappNotificationStatus;
  const anyNotifFailed = ['failed', 'unavailable'].includes(emailStatus) || ['failed', 'unavailable'].includes(waStatus);
  const recipient = savedBooking.recipient || {};
  const bookingForLabel = savedBooking.bookingFor === 'guest' ? 'Someone Else' : 'Myself';
  const serverRemaining = savedBooking.remainingAmount ?? balanceDue ?? 0;

  return (
    <div className="max-w-lg mx-auto animate-in fade-in zoom-in duration-500">
      <div className="glass-card p-8 rounded-3xl text-center space-y-6 bg-gradient-to-br from-green-50 to-emerald-50 border border-green-100">
        <CheckCircle className="mx-auto text-green-500" size={72} />
        <div>
          <h2 className="text-3xl font-black text-green-700">Booking Confirmed! &#127881;</h2>
          <p className="text-green-600 mt-1">
            Your table at <strong>{restaurant?.name}</strong> is reserved.
          </p>
          <p className="text-xs font-medium text-green-800 bg-white/80 border border-green-200 rounded-xl p-3 mt-3">
            Your restaurant will prepare your pre-ordered food according to your reservation schedule, helping reduce your waiting time.
          </p>
        </div>

        {/* Optional Booking Reference Pass */}
        <div className="max-w-sm mx-auto bg-white rounded-2xl border border-orange-200 shadow-sm p-5 space-y-3">
          <div className="flex items-center justify-center gap-2 text-orange-700 font-black text-xs uppercase tracking-widest">
            <QrCode size={16} /> Optional Booking Reference Pass
          </div>

          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="ZeroWait Booking Reference"
              className="w-40 h-40 mx-auto rounded-xl border border-gray-200 p-2 bg-white shadow-sm"
            />
          ) : (
            <button
              type="button"
              onClick={handleLoadQrFallback}
              className="px-4 py-2 text-xs font-bold bg-orange-100 text-orange-700 rounded-lg hover:bg-orange-200"
            >
              Load Reference Pass
            </button>
          )}

          <p className="text-xs text-gray-600 font-medium leading-relaxed">
            {anyNotifFailed
              ? 'Your booking is confirmed and awaiting your arrival. The kitchen is not released until table check-in. Some notifications could not be sent.'
              : 'Confirmation details were sent or queued for the selected recipient. Scan the assigned table QR after arrival to release the kitchen.'}
          </p>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {qrDataUrl && (
              <button
                type="button"
                onClick={handleDownloadQr}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-900 text-white hover:bg-slate-800 transition-colors"
              >
                <Download size={13} /> Download Pass
              </button>
            )}
            {qrPayload && (
              <button
                type="button"
                onClick={handleCopyPayload}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-gray-700 hover:bg-gray-200 transition-colors"
              >
                {copied ? <Check size={13} className="text-green-600" /> : <Copy size={13} />}
                {copied ? 'Copied' : 'Copy Code'}
              </button>
            )}
            {bookingId && (
              <button
                type="button"
                onClick={handleResend}
                disabled={resending}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-orange-50 text-orange-700 border border-orange-200 hover:bg-orange-100 transition-colors disabled:opacity-50"
              >
                <RefreshCw size={13} className={resending ? 'animate-spin' : ''} />
                {resending ? 'Sending...' : 'Resend Confirmation'}
              </button>
            )}
          </div>

          {resendMsg && (
            <p className="text-xs font-semibold text-orange-700">{resendMsg}</p>
          )}

          {/* Notification delivery indicators */}
          {(emailStatus || waStatus) && (
            <div className="flex flex-col gap-1 pt-2 border-t border-gray-100 text-[11px] font-semibold text-left">
              {emailStatus && (
                <div className="flex items-center gap-1.5 text-gray-600">
                  <Mail size={12} className="text-blue-500 shrink-0" />
                  <span>{formatNotifLabel('email', emailStatus)}</span>
                </div>
              )}
              {waStatus && (
                <div className="flex items-center gap-1.5 text-gray-600">
                  <MessageCircle size={12} className="text-green-600 shrink-0" />
                  <span>{formatNotifLabel('whatsapp', waStatus)}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Booking Details Card */}
        <div className="max-w-sm mx-auto bg-white rounded-2xl border border-green-200 shadow-md overflow-hidden text-left">
          <div className="bg-gradient-to-r from-orange-500 to-orange-600 px-5 py-4">
            <p className="text-orange-100 text-xs font-bold uppercase tracking-widest flex items-center gap-1">
              <Hash size={12} /> Booking Reference
            </p>
            <p className="text-white font-mono font-black text-base tracking-wider mt-1 truncate">
              {bookingId || 'N/A'}
            </p>
          </div>

          <div className="divide-y divide-gray-100">
            <div className="px-5 py-3 flex items-center gap-3">
              <Store size={16} className="text-gray-400 shrink-0" />
              <div>
                <p className="text-xs text-gray-400 uppercase font-bold tracking-wide">Restaurant</p>
                <p className="text-sm font-semibold text-gray-800">{restaurant?.name}</p>
              </div>
            </div>

            <div className="px-5 py-3 space-y-1 text-sm bg-orange-50/40">
              <div className="flex justify-between">
                <span className="text-xs text-gray-400 uppercase font-bold">Booking For</span>
                <span className="font-bold text-primary">{bookingForLabel}</span>
              </div>
              {recipient.name && (
                <div className="flex justify-between">
                  <span className="text-xs text-gray-400 uppercase font-bold">Recipient</span>
                  <span className="font-semibold text-gray-800">{recipient.name}</span>
                </div>
              )}
              {recipient.email && (
                <div className="flex justify-between">
                  <span className="text-xs text-gray-400 uppercase font-bold">Email</span>
                  <span className="font-semibold text-gray-700 truncate max-w-[190px]">{recipient.email}</span>
                </div>
              )}
              {recipient.maskedPhone && (
                <div className="flex justify-between">
                  <span className="text-xs text-gray-400 uppercase font-bold">WhatsApp</span>
                  <span className="font-semibold text-gray-700">{recipient.maskedPhone}</span>
                </div>
              )}
            </div>

            <div className="px-5 py-3 flex items-center gap-3">
              <Users size={16} className="text-gray-400 shrink-0" />
              <div>
                <p className="text-xs text-gray-400 uppercase font-bold tracking-wide">Guests &amp; Table</p>
                <p className="text-sm font-semibold text-gray-800">
                  {guests} {guests === 1 ? 'guest' : 'guests'}
                  {savedBooking?.tableIds?.length > 0 && (
                    <span className="text-gray-500">
                      {' · '}
                      {savedBooking.tableIds.map((t) => t.tableName || t).join(', ')}
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="px-5 py-3 flex items-center justify-between">
              <div>
                <p className="text-xs text-gray-400 uppercase font-bold tracking-wide">Preparation Status</p>
                <p className="text-sm font-semibold text-gray-800 capitalize">
                  {savedBooking.status || 'confirmed'} ·{' '}
                  <span className="text-blue-700">
                    {savedBooking.kitchenStatus === 'not_applicable' ? 'Table Reservation' : 'Food Preparation Scheduled'}
                  </span>
                </p>
                {savedBooking.recommendedPrepStartAt && savedBooking.kitchenStatus !== 'not_applicable' && (
                  <p className="text-xs text-gray-500 mt-0.5">
                    Recommended Prep Start: {new Date(savedBooking.recommendedPrepStartAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                  </p>
                )}
              </div>
            </div>

            {bookingTime && (
              <div className="px-5 py-3 flex items-center gap-3">
                <Calendar size={16} className="text-gray-400 shrink-0" />
                <div>
                  <p className="text-xs text-gray-400 uppercase font-bold tracking-wide">Date &amp; Time</p>
                  <p className="text-sm font-semibold text-gray-800">
                    {new Date(bookingTime).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                  </p>
                </div>
              </div>
            )}

            {cart && Object.keys(cart).length > 0 && (
              <div className="px-5 py-3">
                <p className="text-xs text-gray-400 uppercase font-bold tracking-wide mb-2 flex items-center gap-1">
                  <ShoppingCart size={12} /> Pre-Ordered Items (Scheduled for Preparation)
                </p>
                <ul className="space-y-1">
                  {Object.entries(cart).map(([id, qty]) => {
                    const item = menuItems?.find(m => m._id === id);
                    if (!item) return null;
                    return (
                      <li key={id} className="text-sm text-gray-700 flex justify-between">
                        <span>
                          <span className="font-bold text-gray-500">{qty}&times;</span> {item.name}
                        </span>
                        <span className="font-semibold">&#8377;{(item.price * qty).toFixed(0)}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {savedBooking.specialInstructions && (
              <div className="px-5 py-3 bg-amber-50/50">
                <p className="text-xs text-amber-700 uppercase font-bold tracking-wide mb-1">Special Food Instructions</p>
                <p className="text-sm text-gray-800">{savedBooking.specialInstructions}</p>
              </div>
            )}

            <div className="px-5 py-3">
              <p className="text-xs text-gray-400 uppercase font-bold tracking-wide mb-2 flex items-center gap-1">
                <CreditCard size={12} /> Payment Summary
              </p>
              <div className="space-y-1 text-sm">
                <div className="flex justify-between text-gray-700 font-semibold">
                  <span>Total bill</span>
                  <span>&#8377;{(savedBooking.totalAmount ?? ((advancePaid || 0) + (serverRemaining || 0))).toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-green-700 font-bold">
                  <span>Advance paid</span>
                  <span>&#8377;{(advancePaid ?? savedBooking.advanceAmount ?? 0).toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-orange-600 font-bold">
                  <span>Remaining balance</span>
                  <span>&#8377;{Number(serverRemaining).toFixed(2)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* CTA Buttons */}
        <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
          <Link
            to="/my-orders"
            className="px-6 py-3 bg-primary text-white rounded-xl font-bold hover:bg-primary/90 transition-all hover:scale-105 shadow-md text-sm"
          >
            Track Live Order Status
          </Link>
          <Link
            to="/map"
            className="px-6 py-3 bg-white text-gray-700 border border-gray-200 rounded-xl font-bold hover:bg-gray-50 transition-all text-sm"
          >
            Explore More
          </Link>
        </div>
      </div>
    </div>
  );
}
