import { useEffect, useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ShoppingCart, Users, Calendar, CreditCard, AlertCircle, Info, UserCheck, Heart } from 'lucide-react';
import { useBooking } from '@/context/BookingContext';
import { API } from '@/lib/api';
import { normalizeAndValidatePhone, maskPhone } from '@/lib/phone';
import { computeBillingPreview, roundCurrency } from '@/lib/billing';

/**
 * Loads the Razorpay checkout script once.
 */
function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload  = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

async function safeParseJson(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

export default function PaymentStep({ onBack, onSuccess }) {
  const {
    restaurant, guests, bookingTime,
    cart, menuItems, cartSubtotal, clearCart,
    specialInstructions,
    tipAmount, setTipAmount,
    authUser, bookingFor, guestInfo,
    customerName, customerPhone, customerEmail,
  } = useBooking();

  const localPreview = computeBillingPreview(cartSubtotal, restaurant?.billingSettings, tipAmount);
  const [serverPreview, setServerPreview] = useState(null);
  const [customTipInput, setCustomTipInput] = useState(tipAmount > 0 ? String(tipAmount) : '');

  useEffect(() => {
    if (!restaurant?._id || !authUser) return undefined;
    let active = true;
    const payloadItems = Object.entries(cart).map(([id, qty]) => ({ menuItemId: id, quantity: qty }));
    fetch(`${API}/api/bookings/billing-preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        restaurantId: restaurant._id,
        items: payloadItems,
        bookingTime: bookingTime || new Date().toISOString(),
        tipAmount: localPreview.tippingEnabled ? roundCurrency(tipAmount) : 0,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && d) setServerPreview(d);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [restaurant?._id, authUser, cart, bookingTime, tipAmount, localPreview.tippingEnabled]);

  const subtotal = roundCurrency(serverPreview?.subtotal ?? localPreview.subtotal);
  const gst = roundCurrency(serverPreview?.taxAmount ?? localPreview.taxAmount);
  const serviceCharge = roundCurrency(serverPreview?.serviceChargeAmount ?? localPreview.serviceChargeAmount);
  const additionalCharges = Array.isArray(serverPreview?.billingSnapshot?.additionalCharges)
    ? serverPreview.billingSnapshot.additionalCharges
    : localPreview.additionalCharges;
  const activeTip = roundCurrency(serverPreview?.tipAmount ?? localPreview.tipAmount);
  const total = roundCurrency(serverPreview?.totalAmount ?? localPreview.totalAmount);
  const advancePay = roundCurrency(serverPreview?.advanceAmount ?? localPreview.advanceAmount);
  const balanceDue = roundCurrency(serverPreview?.remainingAmount ?? localPreview.remainingAmount);

  const [paying, setPaying] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [needsLogin, setNeedsLogin] = useState(false);
  const submittingRef = useRef(false);

  const rzpKey = import.meta.env.VITE_RAZORPAY_KEY_ID;
  const isDemoMode = !rzpKey || rzpKey === 'rzp_test_XXXXXXXX';

  const getFriendlyBookingError = (status, data) => {
    if (status === 401) return 'Please log in as a customer to complete your booking.';
    if (status === 403) return data.error || 'You do not have permission to make this booking.';
    if (status === 404) return data.error || 'Selected restaurant or menu items could not be found.';
    if (status === 409) return data.error || 'This table is no longer available. Please select another table.';
    if (status >= 500) return 'Server error while confirming your booking. Please try again shortly.';
    return data.error || 'Invalid booking details. Please review and try again.';
  };

  const buildOrderItemsPayload = () =>
    Object.entries(cart).map(([id, qty]) => ({
      menuItemId: id,
      quantity: qty,
    }));

  const submitBooking = async (paymentData = {}) => {
    setErrorMsg('');
    setNeedsLogin(false);

    try {
      const bookingBody = {
        restaurantId:        restaurant._id,
        bookingFor,
        numberOfPeople:      guests,
        bookingTime:         bookingTime || new Date().toISOString(),
        specialInstructions: String(specialInstructions || '').trim().slice(0, 250),
        items:               buildOrderItemsPayload(),
        ...(localPreview.tippingEnabled ? { tipAmount: roundCurrency(tipAmount) } : { tipAmount: 0 }),
        razorpayPaymentId:   paymentData.razorpay_payment_id || '',
        razorpayOrderId:     paymentData.razorpay_order_id   || '',
        razorpaySignature:   paymentData.razorpay_signature  || '',
      };

      if (bookingFor === 'guest') {
        const phoneCheck = normalizeAndValidatePhone(guestInfo.phone, guestInfo.countryCode);
        bookingBody.recipient = {
          name: guestInfo.name.trim(),
          email: guestInfo.email.trim().toLowerCase(),
          phone: phoneCheck.valid ? phoneCheck.normalized : guestInfo.phone.trim(),
          countryCode: guestInfo.countryCode,
        };
      }

      const bookingRes = await fetch(`${API}/api/bookings`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(bookingBody),
      });

      const bookingData = await safeParseJson(bookingRes);

      if (bookingRes.status === 401) {
        setNeedsLogin(true);
        setErrorMsg(getFriendlyBookingError(401, bookingData));
        return;
      }

      if (!bookingRes.ok) {
        setErrorMsg(getFriendlyBookingError(bookingRes.status, bookingData));
        return;
      }

      const savedBooking  = bookingData.booking || {};
      const serverTotal   = savedBooking.totalAmount ?? total;
      const serverAdvance = savedBooking.advanceAmount ?? advancePay;
      const serverBalance = roundCurrency(serverTotal - serverAdvance);

      clearCart();
      onSuccess({
        bookingId:         bookingData.bookingId,
        paymentId:         paymentData.razorpay_payment_id || '',
        advancePaid:       serverAdvance,
        balanceDue:        serverBalance,
        waitingTimeStatus: bookingData.waitingTimeStatus,
        booking:           savedBooking,
        qr:                bookingData.qr || null,
        notifications:     bookingData.notifications || null,
      });
    } catch {
      setErrorMsg('Network error while confirming your booking. Your reservation was not saved — please try again.');
    } finally {
      submittingRef.current = false;
      setPaying(false);
    }
  };

  const handlePay = async () => {
    if (submittingRef.current || paying) return;
    submittingRef.current = true;
    setErrorMsg('');
    setNeedsLogin(false);
    setPaying(true);

    // Table-only reservation (no food items -> ₹0 advance)
    if (advancePay <= 0) {
      await submitBooking({});
      return;
    }

    // Simulated payment mode when Razorpay public key is not configured
    if (isDemoMode) {
      setTimeout(async () => {
        const demoPaymentId = `pay_demo_${Date.now()}`;
        await submitBooking({ razorpay_payment_id: demoPaymentId });
      }, 500);
      return;
    }

    try {
      const scriptLoaded = await loadRazorpayScript();
      if (!scriptLoaded) {
        setErrorMsg('Could not load Razorpay checkout. Check your internet connection.');
        submittingRef.current = false;
        setPaying(false);
        return;
      }

      const orderRes = await fetch(`${API}/api/create-order`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          restaurantId: restaurant._id,
          items: buildOrderItemsPayload(),
          bookingTime: bookingTime || new Date().toISOString(),
          tipAmount: localPreview.tippingEnabled ? roundCurrency(tipAmount) : 0,
        }),
      });
      const orderData = await safeParseJson(orderRes);

      if (orderRes.status === 401) {
        setNeedsLogin(true);
        setErrorMsg(getFriendlyBookingError(401, orderData));
        submittingRef.current = false;
        setPaying(false);
        return;
      }

      if (!orderRes.ok) {
        setErrorMsg(getFriendlyBookingError(orderRes.status, orderData));
        submittingRef.current = false;
        setPaying(false);
        return;
      }

      if (orderData.demoMode) {
        await submitBooking({ razorpay_payment_id: `pay_demo_${Date.now()}` });
        return;
      }

      const options = {
        key:         rzpKey,
        amount:      orderData.amount,
        currency:    orderData.currency || 'INR',
        name:        'ZeroWait',
        description: `Advance booking at ${restaurant?.name}`,
        ...(orderData.orderId ? { order_id: orderData.orderId } : {}),
        prefill: {
          name:    customerName  || '',
          email:   customerEmail || '',
          contact: customerPhone || '',
        },
        theme: { color: '#f97316' },
        handler: async (response) => {
          await submitBooking(response);
        },
        modal: {
          ondismiss: () => {
            setErrorMsg('Payment cancelled. You can retry anytime.');
            submittingRef.current = false;
            setPaying(false);
          },
        },
      };

      const rzp = new window.Razorpay(options);
      rzp.on('payment.failed', (resp) => {
        setErrorMsg(`Payment failed: ${resp.error?.description || 'Unknown error'}. Please retry.`);
        submittingRef.current = false;
        setPaying(false);
      });
      rzp.open();
    } catch {
      setErrorMsg('Something went wrong while starting payment. Please try again.');
      submittingRef.current = false;
      setPaying(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto space-y-5 animate-in fade-in duration-300 pb-10">

      {/* Error Alert */}
      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm font-semibold space-y-2 animate-in fade-in">
          <div className="flex items-start gap-3">
            <AlertCircle size={18} className="shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
          {needsLogin && (
            <Link
              to="/"
              className="inline-block ml-7 text-xs font-bold bg-red-600 text-white px-3 py-1.5 rounded-lg hover:bg-red-700 transition-colors"
            >
              Go to Login
            </Link>
          )}
        </div>
      )}

      {/* Order Summary */}
      <div className="glass-card rounded-3xl overflow-hidden border border-white/60">
        <div className="bg-gradient-to-r from-orange-500 to-orange-600 px-6 py-4">
          <h3 className="text-white font-black text-lg">Order Summary</h3>
          <p className="text-orange-100 text-sm">{restaurant?.name}</p>
        </div>

        <div className="p-6 space-y-4">
          {/* Guests + Time + Tables + Recipient */}
          <div className="flex flex-wrap gap-4">
            <div className="flex items-center gap-2 text-sm text-gray-600">
              <Users size={15} className="text-primary" />
              <span className="font-semibold">{guests} {guests === 1 ? 'Guest' : 'Guests'}</span>
            </div>
            {bookingTime && (
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <Calendar size={15} className="text-primary" />
                <span className="font-semibold">
                  {new Date(bookingTime).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                </span>
              </div>
            )}
          </div>

          <div className="bg-orange-50/70 border border-orange-200 rounded-xl px-3 py-2 text-xs text-orange-800 space-y-0.5">
            <div>
              <span className="font-bold">Table Assignment:</span>{' '}
              Assigned by the restaurant during order confirmation
            </div>
            <p className="text-[11px] text-orange-700">
              After submitting, the restaurant assigns your table(s) and accepts your request before food preparation starts.
            </p>
          </div>

          <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-bold text-gray-500 uppercase flex items-center gap-1">
                <UserCheck size={13} className="text-primary" /> Booking For
              </span>
              <span className="font-bold text-gray-800">
                {bookingFor === 'guest' ? 'Someone Else' : 'Myself'}
              </span>
            </div>
            <div className="flex justify-between text-gray-600">
              <span>Recipient</span>
              <span className="font-semibold text-gray-800">
                {bookingFor === 'guest' ? guestInfo.name : (authUser?.name || customerName || 'Registered User')}
              </span>
            </div>
            <div className="flex justify-between text-gray-600">
              <span>Email</span>
              <span className="font-semibold text-gray-800">
                {bookingFor === 'guest' ? guestInfo.email : (authUser?.email || customerEmail || 'N/A')}
              </span>
            </div>
            <div className="flex justify-between text-gray-600">
              <span>WhatsApp</span>
              <span className="font-semibold text-gray-800">
                {bookingFor === 'guest'
                  ? maskPhone(normalizeAndValidatePhone(guestInfo.phone, guestInfo.countryCode).normalized || guestInfo.phone)
                  : maskPhone(authUser?.phone || customerPhone || 'Not set')}
              </span>
            </div>
          </div>

          {/* Items */}
          {Object.keys(cart).length > 0 && (
            <div className="border-t border-dashed border-gray-200 pt-4 space-y-2">
              <p className="text-xs font-black text-gray-400 uppercase tracking-widest flex items-center gap-1 mb-2">
                <ShoppingCart size={12} /> Items
              </p>
              {Object.entries(cart).map(([id, qty]) => {
                const item = menuItems.find(m => m._id === id);
                if (!item) return null;
                return (
                  <div key={id} className="flex justify-between text-sm">
                    <span><span className="font-bold text-gray-400 mr-1">{qty}&times;</span>{item.name}</span>
                    <span className="font-semibold text-gray-700">&#8377;{(item.price * qty).toFixed(0)}</span>
                  </div>
                );
              })}
            </div>
          )}

          {specialInstructions?.trim() && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900">
              <p className="font-bold uppercase tracking-wider text-[10px] text-amber-700 mb-0.5">Special Instructions</p>
              <p className="font-medium">{specialInstructions.trim()}</p>
            </div>
          )}

          {/* Optional Tip Selector (strictly when restaurant enables tipping; defaults to ₹0) */}
          {localPreview.tippingEnabled && (
            <div className="border-t border-dashed border-gray-200 pt-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-black text-gray-600 uppercase tracking-wider flex items-center gap-1.5">
                  <Heart size={13} className="text-primary" /> Optional Tip (Not Taxed)
                </p>
                <span className="text-[11px] font-semibold text-gray-400">Optional</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => { setTipAmount(0); setCustomTipInput(''); }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                    Number(tipAmount || 0) === 0
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  No Tip (₹0)
                </button>
                {localPreview.suggestedTipPercentages.map((pct) => {
                  const pctRupees = roundCurrency(subtotal * (pct / 100));
                  const isPicked = Number(tipAmount) === pctRupees && pctRupees > 0;
                  return (
                    <button
                      key={pct}
                      type="button"
                      disabled={subtotal <= 0}
                      onClick={() => { setTipAmount(pctRupees); setCustomTipInput(String(pctRupees)); }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors disabled:opacity-40 ${
                        isPicked
                          ? 'bg-primary text-white border-primary'
                          : 'bg-white text-gray-700 border-gray-200 hover:border-primary/50'
                      }`}
                    >
                      {pct}% (₹{pctRupees.toFixed(0)})
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="wizardCustomTip" className="text-[11px] font-semibold text-gray-500 whitespace-nowrap">
                  Custom Tip (₹):
                </label>
                <input
                  id="wizardCustomTip"
                  type="number"
                  min="0"
                  step="1"
                  value={customTipInput}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setCustomTipInput(raw);
                    const n = Number(raw);
                    if (raw === '') setTipAmount(0);
                    else if (Number.isFinite(n) && n >= 0) setTipAmount(roundCurrency(n));
                  }}
                  placeholder="0"
                  className="w-28 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-xs font-semibold"
                />
              </div>
            </div>
          )}

          {/* Price breakdown */}
          <div className="border-t border-dashed border-gray-200 pt-4 space-y-2">
            <div className="flex justify-between text-sm text-gray-600">
              <span>Food Subtotal</span>
              <span>&#8377;{subtotal.toFixed(2)}</span>
            </div>
            {gst > 0 && (
              <div className="flex justify-between text-sm text-gray-600">
                <span>GST ({localPreview.gstPercentage}%)</span>
                <span>&#8377;{gst.toFixed(2)}</span>
              </div>
            )}
            {serviceCharge > 0 && (
              <div className="flex justify-between text-sm text-gray-600">
                <span>
                  Service Charge ({localPreview.serviceChargeType === 'percentage'
                    ? `${localPreview.serviceChargeValue}%`
                    : `₹${localPreview.serviceChargeValue}`})
                </span>
                <span>&#8377;{serviceCharge.toFixed(2)}</span>
              </div>
            )}
            {additionalCharges.map((ch, idx) => (
              <div key={idx} className="flex justify-between text-sm text-gray-600">
                <span>{ch.name}</span>
                <span>&#8377;{Number(ch.amount || 0).toFixed(2)}</span>
              </div>
            ))}
            {activeTip > 0 && (
              <div className="flex justify-between text-sm text-emerald-700 font-semibold">
                <span>Optional Tip (separate from taxes)</span>
                <span>&#8377;{activeTip.toFixed(2)}</span>
              </div>
            )}
            <div className="flex justify-between font-black text-base pt-1 border-t border-gray-200">
              <span>Total</span>
              <span className="text-primary">&#8377;{total.toFixed(2)}</span>
            </div>
          </div>

          {/* Pay now / pay at restaurant */}
          <div className="bg-orange-50 border border-orange-200 rounded-2xl p-4 space-y-2">
            <div className="flex justify-between items-center">
              <div>
                <p className="text-xs font-black text-orange-800 uppercase tracking-wide">
                  Pay Now ({localPreview.advanceLabel})
                </p>
                <p className="text-xs text-orange-600 mt-0.5">
                  {advancePay <= 0
                    ? 'No advance deposit needed for this restaurant'
                    : 'Required by restaurant policy to submit reservation'}
                </p>
              </div>
              <span className="text-orange-700 font-black text-xl">&#8377;{advancePay.toFixed(2)}</span>
            </div>
            <div className="border-t border-orange-200 pt-2 flex justify-between items-center">
              <div>
                <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Pay at Restaurant</p>
                <p className="text-xs text-gray-400 mt-0.5">
                  {balanceDue <= 0 ? 'Fully covered by advance payment' : 'Remaining balance due later'}
                </p>
              </div>
              <span className="text-gray-600 font-bold">&#8377;{balanceDue.toFixed(2)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Demo Mode Notice */}
      {isDemoMode && advancePay > 0 && (
        <div className="bg-amber-50 border border-amber-200/90 rounded-2xl p-4 text-xs text-amber-900 space-y-1">
          <div className="flex items-center gap-1.5 font-bold text-amber-800">
            <Info size={15} className="text-amber-600 shrink-0" />
            <span>Test / Demo Mode</span>
          </div>
          <p className="text-amber-700 leading-relaxed">
            Razorpay key is not configured. Clicking below simulates a payment and validates and creates your booking on the server.
          </p>
        </div>
      )}

      {/* Buttons */}
      <div className="flex gap-3">
        <button
          onClick={onBack}
          disabled={paying}
          className="px-5 py-4 rounded-xl font-bold border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 transition-all disabled:opacity-50"
        >
          &larr; Back
        </button>
        <button
          onClick={handlePay}
          disabled={paying}
          className="flex-1 py-4 bg-primary text-white rounded-xl font-black text-base hover:bg-primary/90 disabled:opacity-50 transition-all hover:scale-[1.02] shadow-md shadow-orange-200/50 flex items-center justify-center gap-2"
        >
          {paying ? (
            <svg className="animate-spin h-5 w-5 text-white" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
            </svg>
          ) : (
            <CreditCard size={18} />
          )}
          {paying
            ? (isDemoMode ? 'Confirming booking...' : 'Processing...')
            : advancePay <= 0
              ? 'Confirm Table Reservation'
              : (isDemoMode ? `Simulate Payment · \u20B9${advancePay.toFixed(2)}` : `Pay \u20B9${advancePay.toFixed(2)}`)}
        </button>
      </div>

      <p className="text-center text-xs text-gray-400 font-semibold">
        {isDemoMode
          ? '\u26A1 Demo Checkout \u00B7 Add VITE_RAZORPAY_KEY_ID in frontend/.env for live Razorpay test modal'
          : '\uD83D\uDD12 Secured by Razorpay \u00B7 Test mode'}
      </p>
    </div>
  );
}
