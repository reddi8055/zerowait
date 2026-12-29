import { useState, useEffect, useRef } from 'react';
import {
  Clock, MapPin, CheckCircle, Store, Plus, Minus,
  ShoppingCart, Mail, Phone, User, Calendar, Hash,
  TimerIcon, Utensils, QrCode, Download, UserCheck, UserPlus, XCircle, Receipt, Heart
} from 'lucide-react';
import { useParams, Link } from 'react-router-dom';
import { MenuItemCard } from '@/components/ui/menu-item-card';
import { API } from '@/lib/api';
import { COUNTRY_CODES, normalizeAndValidatePhone } from '@/lib/phone';
import { computeBillingPreview, formatRefundBadge, roundCurrency } from '@/lib/billing';
import { evaluateMenuItemAvailability } from '@/lib/menuAvailability';
import DigitalReceiptModal from '@/components/booking/DigitalReceiptModal';
import LiveKitchenExperience from '@/components/kitchen/LiveKitchenExperience';
import {
  DEFAULT_RESTAURANT_COVER,
  getDefaultFoodImage,
  getMenuItemImageUrl,
  getRestaurantCoverUrl,
  getRestaurantLogoUrl,
} from '@/lib/utils';

// ─── Defined OUTSIDE component so React doesn't remount on every render ───
const InputField = ({ id, label, icon: Icon, type = 'text', value, onChange, placeholder, error: err, ...rest }) => (
  <div>
    <label htmlFor={id} className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">
      {label}
    </label>
    <div className="relative">
      {Icon && (
        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
          <Icon size={15} />
        </span>
      )}
      <input
        id={id}
        type={type}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        className={`w-full ${Icon ? 'pl-9' : 'pl-4'} pr-4 py-2.5 border rounded-xl text-sm focus:outline-none focus:ring-2 transition-all
          ${err ? 'border-red-400 focus:ring-red-400 bg-red-50' : 'border-gray-200 focus:ring-primary bg-white'}`}
        {...rest}
      />
    </div>
    {err && <p className="text-xs text-red-500 mt-1 font-medium">{err}</p>}
  </div>
);

// Validation helper
const isValidEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);



export default function RestaurantDetails() {
  const params = useParams();
  const restaurantId = params.id;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Booking choices
  const [cart, setCart] = useState({});

  // Self vs Guest booking mode
  const [authUser, setAuthUser] = useState(null);
  const [bookingFor, setBookingFor] = useState('self');
  const [selfPhoneCountry, setSelfPhoneCountry] = useState('+91');
  const [selfPhoneInput, setSelfPhoneInput] = useState('');
  const [savingSelfPhone, setSavingSelfPhone] = useState(false);

  // Guest contact info
  const [customerName,  setCustomerName]  = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerCountryCode, setCustomerCountryCode] = useState('+91');
  const [customerPhone, setCustomerPhone] = useState('');
  const [bookingTime,   setBookingTime]   = useState('');
  const [numberOfPeople, setNumberOfPeople] = useState(1);
  const [tipAmount, setTipAmount] = useState(0);
  const [customTipInput, setCustomTipInput] = useState('');
  const [specialInstructions, setSpecialInstructions] = useState('');

  // UI state
  const [bookingLoading, setBookingLoading] = useState(false);
  const [bookingError,   setBookingError]   = useState('');
  const [fieldErrors,    setFieldErrors]    = useState({});
  const submittingRef = useRef(false);

  // Booking result state
  const [bookingResult, setBookingResult] = useState(null);
  const [receiptOpen, setReceiptOpen] = useState(false);

  const refreshRestaurant = async (customTime = bookingTime) => {
    try {
      const qs = customTime ? `?bookingTime=${encodeURIComponent(new Date(customTime).toISOString())}` : '';
      const res    = await fetch(`${API}/api/restaurants/${restaurantId}${qs}`, { credentials: 'include' });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);
      setData(result);
    } catch {
      setError('Failed to load restaurant details. Are you sure it exists?');
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [restRes, meRes] = await Promise.all([
          fetch(`${API}/api/restaurants/${restaurantId}`, { credentials: 'include' }),
          fetch(`${API}/api/auth/me`, { credentials: 'include' }),
        ]);
        const result = await restRes.json();
        const meData = meRes.ok ? await meRes.json() : { user: null };
        if (!active) return;
        if (!restRes.ok) throw new Error(result.error);
        setData(result);
        setAuthUser(meData?.user || null);
      } catch {
        if (active) setError('Failed to load restaurant details. Are you sure it exists?');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [restaurantId]);

  const handleSaveSelfPhone = async () => {
    setBookingError('');
    const check = normalizeAndValidatePhone(selfPhoneInput, selfPhoneCountry);
    if (!check.valid) {
      setBookingError(check.error);
      return null;
    }
    setSavingSelfPhone(true);
    try {
      const res = await fetch(`${API}/api/auth/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ phone: check.normalized, countryCode: selfPhoneCountry }),
      });
      const d = await res.json();
      if (!res.ok) {
        setBookingError(d.error || 'Could not update phone.');
        return null;
      }
      setAuthUser(d.user);
      setSelfPhoneInput('');
      return d.user;
    } catch {
      setBookingError('Network error while saving phone number.');
      return null;
    } finally {
      setSavingSelfPhone(false);
    }
  };

  const handleAddToCart    = (id) => setCart(p => ({ ...p, [id]: (p[id] || 0) + 1 }));
  const handleRemoveFromCart = (id) => setCart(p => {
    if ((p[id] || 0) <= 1) { const n = { ...p }; delete n[id]; return n; }
    return { ...p, [id]: p[id] - 1 };
  });

  const tablesList = data?.tables || [];
  const freeTablesList = tablesList.filter((t) => t.isAvailable);
  const freeSlotSeats = freeTablesList.reduce((sum, t) => sum + Number(t.seats || 0), 0);
  const hasSlotCapacity = tablesList.length > 0 && freeSlotSeats >= numberOfPeople;
  const isCapacityExceeded = !hasSlotCapacity;

  useEffect(() => {
    const activeBookingId = bookingResult?.bookingId;
    const approvalStatus = bookingResult?.approvalStatus || 'pending';
    if (!activeBookingId || approvalStatus !== 'pending') return undefined;
    let active = true;
    const poll = async () => {
      try {
        const res = await fetch(`${API}/api/bookings/${activeBookingId}/status`, { credentials: 'include' });
        if (!res.ok || !active) return;
        const d = await res.json();
        if (!active) return;
        setBookingResult((prev) => (prev ? {
          ...prev,
          approvalStatus: d.approvalStatus || prev.approvalStatus,
          rejectionReason: d.rejectionReason || '',
          refundStatus: d.refundStatus || 'not_required',
          refundAmount: d.refundAmount || 0,
          refundNote: d.refundNote || '',
          tableConfirmationStatus: d.tableConfirmationStatus || prev.tableConfirmationStatus,
          tableDisplayLabel: d.tableDisplayLabel || prev.tableDisplayLabel,
          tables: d.assignedTables || d.tables || prev.tables,
        } : prev));
      } catch {
        // retry silently on next interval
      }
    };
    const init = setTimeout(poll, 1500);
    const interval = setInterval(poll, 3000);
    return () => {
      active = false;
      clearTimeout(init);
      clearInterval(interval);
    };
  }, [bookingResult?.bookingId, bookingResult?.approvalStatus]);

  useEffect(() => {
    const activeBookingId = bookingResult?.bookingId;
    const confirmed = bookingResult?.tableConfirmationStatus === 'confirmed';
    const hasQrUrl = Boolean(bookingResult?.qr?.qrDataUrl);
    if (!activeBookingId || !confirmed || hasQrUrl) return;
    let active = true;
    fetch(`${API}/api/bookings/${activeBookingId}/qr`, { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((qrData) => {
        if (active && qrData?.qrDataUrl) {
          setBookingResult((prev) => (prev ? { ...prev, qr: qrData } : prev));
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [bookingResult?.bookingId, bookingResult?.tableConfirmationStatus, bookingResult?.qr?.qrDataUrl]);

  const validate = () => {
    const errs = {};
    if (bookingFor === 'guest') {
      if (!customerName.trim())              errs.customerName  = 'Guest name is required.';
      if (!customerEmail.trim())             errs.customerEmail = 'Guest email is required.';
      else if (!isValidEmail(customerEmail)) errs.customerEmail = 'Enter a valid guest email address.';
      const phoneCheck = normalizeAndValidatePhone(customerPhone, customerCountryCode);
      if (!phoneCheck.valid)                 errs.customerPhone = phoneCheck.error;
    }
    if (!numberOfPeople || numberOfPeople < 1) errs.numberOfPeople = 'Number of people must be at least 1.';
    return errs;
  };

  const handleBookTable = async () => {
    if (submittingRef.current || bookingLoading) return;
    setBookingError('');
    if (!hasSlotCapacity) {
      setBookingError(`Only ${freeSlotSeats} seat(s) are currently available for this slot. Please adjust party size or time.`);
      return;
    }

    if (bookingFor === 'self' && authUser && !authUser.phone) {
      if (selfPhoneInput.trim()) {
        const updated = await handleSaveSelfPhone();
        if (!updated) return;
      } else {
        setBookingError('Please add and save your WhatsApp phone number first.');
        return;
      }
    }

    const errs = validate();
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    submittingRef.current = true;
    setBookingLoading(true);

    const cartItems = Object.keys(cart).map(itemId => ({
      menuItemId: itemId,
      quantity: cart[itemId],
    }));

    const payload = {
      restaurantId,
      bookingFor,
      city:                data?.restaurant?.city || '',
      bookingTime:         bookingTime ? new Date(bookingTime).toISOString() : new Date().toISOString(),
      specialInstructions: specialInstructions.trim().slice(0, 250),
      numberOfPeople,
      tipAmount:           data?.restaurant?.billingSettings?.tipping?.enabled ? roundCurrency(tipAmount) : 0,
      items:               cartItems,
    };

    if (bookingFor === 'guest') {
      const phoneCheck = normalizeAndValidatePhone(customerPhone, customerCountryCode);
      payload.recipient = {
        name: customerName.trim(),
        email: customerEmail.trim().toLowerCase(),
        phone: phoneCheck.normalized,
        countryCode: customerCountryCode,
      };
    }

    try {
      const res = await fetch(`${API}/api/bookings`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });

      const text = await res.text();
      let responseData = {};
      try { responseData = JSON.parse(text); } catch { responseData = {}; }

      if (!res.ok) {
        if (res.status === 401) {
          throw new Error('Please log in as a customer to confirm your booking.');
        }
        if (res.status === 409) {
          await refreshRestaurant();
          throw new Error(responseData.error || 'Seating capacity is no longer available for this slot. Please try another time.');
        }
        if (res.status >= 500) {
          throw new Error('Server error while confirming booking. Please try again.');
        }
        throw new Error(responseData.error || 'Failed to confirm booking.');
      }

      const savedBooking = responseData.booking || {};
      setBookingResult({
        bookingId:               responseData.bookingId,
        approvalStatus:          savedBooking.approvalStatus || responseData.approvalStatus || 'pending',
        rejectionReason:         savedBooking.rejectionReason || '',
        refundStatus:            savedBooking.refundStatus || 'not_required',
        refundAmount:            savedBooking.refundAmount || 0,
        refundNote:              savedBooking.refundNote || '',
        waitingTimeStatus:       responseData.waitingTimeStatus,
        tableConfirmationStatus: savedBooking.tableConfirmationStatus || responseData.tableConfirmationStatus || 'awaiting_confirmation',
        tableDisplayLabel:       savedBooking.tableDisplayLabel || '',
        totalPrice:              savedBooking.totalAmount ?? 0,
        advanceAmount:           savedBooking.advanceAmount ?? 0,
        bookingFor:              savedBooking.bookingFor || bookingFor,
        recipient:               savedBooking.recipient || { name: customerName },
        tables:                  savedBooking.assignedTables || savedBooking.tableIds || [],
        items:                   savedBooking.items || cartItems.map(({ menuItemId, quantity }) => {
          const matched = data?.menuItems?.find((m) => m._id === menuItemId);
          return { menuItemId, quantity, name: matched?.name || 'Dish' };
        }),
        status:                  savedBooking.status || 'confirmed',
        kitchenStatus:           savedBooking.kitchenStatus || 'on_hold',
        preparation:             savedBooking.preparation || null,
        serverTime:              savedBooking.serverTime || null,
        qr:                      responseData.qr || null,
        notifications:           responseData.notifications || null,
      });
    } catch (err) {
      setBookingError(err.message || 'Network error while confirming booking. Please try again.');
    } finally {
      submittingRef.current = false;
      setBookingLoading(false);
    }
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center font-bold text-xl">Loading...</div>;
  if (error)   return <div className="min-h-screen flex items-center justify-center font-bold text-red-500">{error}</div>;
  if (!data)   return null;

  const { restaurant, menuItems } = data;

  let totalItems = 0;
  let totalPrice = 0;
  Object.keys(cart).forEach(itemId => {
    const qty  = cart[itemId];
    const item = menuItems.find(m => m._id === itemId);
    if (item) { totalItems += qty; totalPrice += qty * item.price; }
  });
  const billPreview = computeBillingPreview(totalPrice, restaurant?.billingSettings, tipAmount);

  return (
    <div className="min-h-screen bg-transparent flex flex-col pt-[104px]">
      <main className="flex-1 max-w-7xl mx-auto w-full p-6 pb-32">

        {/* Restaurant Header with Cover Photo & Logo */}
        <div className="rounded-3xl mb-8 relative overflow-hidden shadow-lg border border-gray-200/70 min-h-[220px] flex items-end">
          <img
            src={getRestaurantCoverUrl(restaurant)}
            alt={`${restaurant.name} cover`}
            onError={(e) => {
              if (!e.currentTarget.src.endsWith(DEFAULT_RESTAURANT_COVER)) {
                e.currentTarget.src = DEFAULT_RESTAURANT_COVER;
              }
            }}
            className="absolute inset-0 w-full h-full object-cover"
            referrerPolicy="no-referrer"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/45 to-black/20" />
          <div className="relative z-10 p-6 sm:p-8 w-full flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="flex items-center gap-4">
              {getRestaurantLogoUrl(restaurant) ? (
                <img
                  src={getRestaurantLogoUrl(restaurant)}
                  alt={`${restaurant.name} logo`}
                  className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-cover border-2 border-white shadow-lg bg-white shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-white/90 text-primary border-2 border-white shadow-lg flex items-center justify-center shrink-0">
                  <Store size={30} />
                </div>
              )}
              <div>
                <h1 className="text-3xl sm:text-5xl font-black text-white drop-shadow">{restaurant.name}</h1>
                <p className="text-orange-100 flex items-center gap-2 mt-1 text-sm sm:text-base font-medium">
                  <MapPin size={16} /> {restaurant.cuisineType} Cuisine • ⭐ {restaurant.rating || 5}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <div className="bg-white/95 text-primary px-4 py-2 rounded-xl font-bold flex items-center gap-2 text-sm shadow">
                <Clock size={17} /> {restaurant.currentWaitTime} min wait
              </div>
              <div className={`px-4 py-2 rounded-xl font-bold flex items-center gap-2 text-sm shadow ${restaurant.isOpen ? 'bg-green-500 text-white' : 'bg-red-500 text-white'}`}>
                <Store size={17} /> {restaurant.isOpen ? 'OPEN NOW' : 'CLOSED'}
              </div>
            </div>
          </div>
        </div>

        {/* ── APPROVAL / CONFIRMATION / REJECTION SCREEN ── */}
        {bookingResult ? (() => {
          const approvalStatus = bookingResult.approvalStatus || 'pending';
          const isRejected = approvalStatus === 'rejected';
          const isAccepted = approvalStatus === 'accepted';
          const tableLabel = bookingResult.tableDisplayLabel || (bookingResult.tables || []).map((t) => t.tableName || t).join(' + ');
          const refundMeta = formatRefundBadge(bookingResult.refundStatus);
          return (
          <div className={`glass-card p-10 rounded-3xl text-center space-y-6 border animate-in fade-in zoom-in duration-500 ${
            isRejected
              ? 'bg-gradient-to-br from-red-50 to-rose-50 border-red-200'
              : isAccepted
              ? 'bg-gradient-to-br from-green-50 to-emerald-50 border-green-100'
              : 'bg-gradient-to-br from-amber-50 to-orange-50 border-orange-200'
          }`}>
            {isRejected ? (
              <XCircle className="mx-auto text-red-500" size={72} />
            ) : isAccepted ? (
              <CheckCircle className="mx-auto text-green-500" size={72} />
            ) : (
              <Clock className="mx-auto text-orange-500 animate-pulse" size={72} />
            )}
            <div>
              {isRejected ? (
                <>
                  <h2 className="text-4xl font-black text-red-700">Reservation Rejected</h2>
                  {bookingResult.rejectionReason && (
                    <p className="text-sm font-semibold text-red-800 bg-white border border-red-200 rounded-xl p-3 mt-3 max-w-md mx-auto">
                      Reason: {bookingResult.rejectionReason}
                    </p>
                  )}
                  <div className="mt-3">
                    <span className={`inline-block text-xs font-bold px-3 py-1 rounded-full border ${refundMeta.cls}`}>
                      {refundMeta.label}
                      {Number(bookingResult.refundAmount || 0) > 0 ? ` · ₹${Number(bookingResult.refundAmount).toFixed(2)}` : ''}
                    </span>
                    {bookingResult.refundNote && (
                      <p className="text-xs text-red-800 mt-1">{bookingResult.refundNote}</p>
                    )}
                  </div>
                </>
              ) : isAccepted ? (
                <>
                  <h2 className="text-4xl font-black text-green-700">Reservation Accepted! 🎉</h2>
                  <p className="text-green-700 font-bold text-xl mt-2">
                    Table: <span className="underline">{tableLabel || 'Confirmed Table'}</span>
                  </p>
                  <p className="text-green-700 text-sm mt-1">
                    <strong>{restaurant.name}</strong> has accepted your request and scheduled your advance food preparation.
                  </p>
                </>
              ) : (
                <>
                  <h2 className="text-3xl sm:text-4xl font-black text-orange-800">Pending Restaurant Approval</h2>
                  <p className="text-orange-700 text-lg font-bold mt-2">
                    Waiting for {restaurant.name} to accept your request...
                  </p>
                  <p className="text-sm font-medium text-orange-900 bg-white/85 border border-orange-200 rounded-xl p-3 mt-3 max-w-md mx-auto leading-relaxed">
                    Your reservation request has been sent to the restaurant. Food preparation will begin after the restaurant accepts your request.
                  </p>
                </>
              )}
            </div>

            {isAccepted && !isRejected && bookingResult.qr?.qrDataUrl && (
              <div className="max-w-sm mx-auto bg-white rounded-2xl border border-emerald-200 shadow-sm p-5 space-y-3">
                <p className="text-xs font-black uppercase tracking-widest text-emerald-700 flex items-center justify-center gap-1.5">
                  <QrCode size={15} /> Optional Booking Reference Pass
                </p>
                <img
                  src={bookingResult.qr.qrDataUrl}
                  alt="ZeroWait Reference Pass QR"
                  className="w-36 h-36 mx-auto rounded-xl border border-gray-200 p-2 bg-white"
                />
                <p className="text-xs text-gray-600 font-medium">
                  Optional booking reference pass for quick identification upon arrival. Pre-ordered food prepares automatically per your schedule.
                </p>
                <a
                  href={bookingResult.qr.qrDataUrl}
                  download={`zerowait-reference-${bookingResult.bookingId}.png`}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-slate-900 text-white hover:bg-slate-800"
                >
                  <Download size={13} /> Download Reference Pass
                </a>
              </div>
            )}

            {Array.isArray(bookingResult.items) && bookingResult.items.length > 0 && !isRejected && bookingResult.bookingId && (
              <div className="max-w-3xl mx-auto text-left">
                <LiveKitchenExperience
                  order={{
                    _id: bookingResult.bookingId,
                    restaurantId: restaurant,
                    status: bookingResult.status,
                    approvalStatus: bookingResult.approvalStatus,
                    kitchenStatus: bookingResult.kitchenStatus,
                    tableConfirmationStatus: bookingResult.tableConfirmationStatus,
                    tableDisplayLabel: tableLabel,
                    items: bookingResult.items,
                    preparation: bookingResult.preparation,
                    serverTime: bookingResult.serverTime,
                  }}
                  compact
                />
              </div>
            )}

            {/* Booking Card */}
            <div className="max-w-sm mx-auto bg-white rounded-2xl border border-green-200 shadow-md overflow-hidden text-left">
              {/* Booking ID */}
              <div className="bg-gradient-to-r from-orange-500 to-orange-600 px-5 py-4">
                <p className="text-orange-100 text-xs font-bold uppercase tracking-widest flex items-center gap-1">
                  <Hash size={12} /> Booking ID
                </p>
                <p className="text-white font-mono font-black text-lg tracking-widest mt-1 truncate">
                  {bookingResult.bookingId}
                </p>
              </div>

              {/* Details */}
              <div className="divide-y divide-gray-100">
                <div className="px-5 py-3 flex items-center gap-3">
                  <User size={16} className="text-gray-400 shrink-0" />
                  <div>
                    <p className="text-xs text-gray-400 uppercase font-bold tracking-wide">
                      Booking For: {bookingResult.bookingFor === 'guest' ? 'Someone Else' : 'Myself'}
                    </p>
                    <p className="text-sm font-semibold text-gray-800">{bookingResult.recipient?.name || customerName}</p>
                    {bookingResult.recipient?.email && (
                      <p className="text-xs text-gray-500">{bookingResult.recipient.email}</p>
                    )}
                    {bookingResult.recipient?.maskedPhone && (
                      <p className="text-xs text-gray-500">{bookingResult.recipient.maskedPhone}</p>
                    )}
                  </div>
                </div>
                <div className="px-5 py-3 flex items-center gap-3">
                  <Store size={16} className="text-gray-400 shrink-0" />
                  <div>
                    <p className="text-xs text-gray-400 uppercase font-bold tracking-wide">Restaurant</p>
                    <p className="text-sm font-semibold text-gray-800">{restaurant.name}</p>
                  </div>
                </div>
                <div className="px-5 py-3 flex items-center gap-3">
                  <Utensils size={16} className="text-gray-400 shrink-0" />
                  <div>
                    <p className="text-xs text-gray-400 uppercase font-bold tracking-wide">Table Assignment</p>
                    <p className={`text-sm font-bold ${isRejected ? 'text-red-600' : isAccepted ? 'text-green-700' : 'text-orange-600'}`}>
                      {tableLabel || 'Awaiting table assignment from restaurant'}
                    </p>
                  </div>
                </div>
                {bookingTime && (
                  <div className="px-5 py-3 flex items-center gap-3">
                    <Calendar size={16} className="text-gray-400 shrink-0" />
                    <div>
                      <p className="text-xs text-gray-400 uppercase font-bold tracking-wide">Date & Time</p>
                      <p className="text-sm font-semibold text-gray-800">
                        {new Date(bookingTime).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                      </p>
                    </div>
                  </div>
                )}
                <div className="px-5 py-3 flex items-center gap-3">
                  <TimerIcon size={16} className="text-gray-400 shrink-0" />
                  <div>
                    <p className="text-xs text-gray-400 uppercase font-bold tracking-wide">Estimated Wait</p>
                    <p className={`text-sm font-bold ${bookingResult.waitingTimeStatus.includes('Ready') ? 'text-green-600' : 'text-amber-600'}`}>
                      ⏱ {bookingResult.waitingTimeStatus}
                    </p>
                  </div>
                </div>
                <div className="px-5 py-3 flex items-center gap-3">
                  <ShoppingCart size={16} className="text-gray-400 shrink-0" />
                  <div>
                    <p className="text-xs text-gray-400 uppercase font-bold tracking-wide">Total Bill / Advance Paid</p>
                    <p className="text-sm font-semibold text-gray-800">
                      ₹{Number(bookingResult.totalPrice || 0).toFixed(2)} (Advance: ₹{Number(bookingResult.advanceAmount || 0).toFixed(2)})
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => setReceiptOpen(true)}
                className="mt-4 px-5 py-3 bg-white text-slate-800 border border-slate-300 rounded-xl font-bold hover:bg-slate-50 transition-all inline-flex items-center gap-2"
              >
                <Receipt size={16} className="text-primary" /> View / PDF Receipt
              </button>
              <Link
                to="/my-orders"
                className="mt-4 px-6 py-3 bg-slate-900 text-white rounded-xl font-bold hover:bg-slate-800 transition-all"
              >
                Track Live Order Status
              </Link>
              <button
                onClick={() => { setBookingResult(null); setCart({}); setTipAmount(0); setCustomTipInput(''); }}
                className="mt-4 px-8 py-3 bg-primary text-white rounded-xl font-bold hover:bg-primary/90 transition-all hover:scale-105 shadow-md"
              >
                Make Another Booking
              </button>
            </div>

            <DigitalReceiptModal
              isOpen={receiptOpen}
              bookingId={bookingResult.bookingId}
              onClose={() => setReceiptOpen(false)}
            />
          </div>
          );
        })() : (
          <div className="grid lg:grid-cols-3 gap-8">

            {/* Left Column: Tables + Menu */}
            <div className="lg:col-span-2 space-y-8">

              {/* Step 1: Party Size & Time */}
              <div className="glass-card p-6 rounded-3xl">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-6">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-full bg-primary text-white flex items-center justify-center font-bold">1</div>
                    <div>
                      <h2 className="text-2xl font-bold">Party Size &amp; Reservation Time</h2>
                      <p className="text-xs text-gray-500">Pick guests and reservation time. Your table(s) will be assigned by the restaurant upon approval.</p>
                    </div>
                  </div>
                </div>

                {/* Guest Count & Date/Time Selection */}
                <div className="bg-gray-50/70 p-4 rounded-2xl border border-gray-200/80 space-y-4">
                  <div>
                    <p className="text-sm font-bold text-gray-800 mb-3 text-center">How many guests?</p>
                    <div className="flex flex-wrap justify-center items-center gap-2">
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(num => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setNumberOfPeople(num)}
                          className={`w-10 h-10 rounded-full font-bold text-sm transition-all duration-200 border-2 flex items-center justify-center
                            ${numberOfPeople === num
                              ? 'bg-primary border-primary text-white scale-105 shadow-sm'
                              : 'bg-white border-gray-200 text-gray-600 hover:border-primary/40 hover:text-primary'}`}
                        >
                          {num}
                        </button>
                      ))}
                      <input
                        type="number"
                        min="1"
                        step="1"
                        aria-label="Custom number of guests"
                        value={numberOfPeople}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10);
                          if (!Number.isNaN(v) && v >= 1) setNumberOfPeople(v);
                        }}
                        className="w-16 h-10 px-2 text-center rounded-xl border border-gray-200 bg-white text-sm font-bold text-gray-800"
                        title="Custom guest count"
                      />
                    </div>
                  </div>

                  <div className="max-w-sm mx-auto">
                    <label htmlFor="bookingTimeSlot" className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1 text-center">
                      Reservation Date &amp; Time (checks table capacity)
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
                        <Calendar size={15} />
                      </span>
                      <input
                        id="bookingTimeSlot"
                        type="datetime-local"
                        value={bookingTime}
                        onChange={e => {
                          const nextTime = e.target.value;
                          setBookingTime(nextTime);
                          refreshRestaurant(nextTime);
                          const nextRefDate = nextTime ? new Date(nextTime) : new Date();
                          if (data?.menuItems?.length) {
                            const orderableSet = new Set(
                              data.menuItems
                                .filter((m) => evaluateMenuItemAvailability(m, nextRefDate).isOrderable)
                                .map((m) => m._id)
                            );
                            setCart((prev) => {
                              const nextCart = {};
                              Object.entries(prev).forEach(([id, q]) => {
                                if (orderableSet.has(id) && q > 0) nextCart[id] = q;
                              });
                              return nextCart;
                            });
                          }
                        }}
                        className="w-full pl-9 pr-4 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white"
                      />
                    </div>
                  </div>

                  {tablesList.length === 0 ? (
                    <p className="text-center text-xs font-semibold text-red-600 bg-red-50 p-2.5 rounded-xl border border-red-200">
                      This restaurant has no tables configured for booking right now.
                    </p>
                  ) : !hasSlotCapacity ? (
                    <p className="text-center text-xs font-bold text-red-600 bg-red-50 p-2.5 rounded-xl border border-red-200">
                      Only {freeSlotSeats} seat{freeSlotSeats === 1 ? '' : 's'} remain open for this time slot, which is less than {numberOfPeople} guest{numberOfPeople === 1 ? '' : 's'}.
                    </p>
                  ) : (
                    <div className="pt-2 border-t border-gray-200">
                      <p className="text-center text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 p-3 rounded-xl">
                        Seating open for {numberOfPeople} guest{numberOfPeople === 1 ? '' : 's'} ({freeSlotSeats} seats available). The restaurant will assign your table(s) when accepting your pending order.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Step 2: Food Selection */}
              <div className={`glass-card p-6 rounded-3xl transition-opacity duration-500 ${!hasSlotCapacity ? 'opacity-50 pointer-events-none' : 'opacity-100'}`}>
                <div className="flex items-center gap-2 mb-6">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold ${hasSlotCapacity ? 'bg-primary text-white' : 'bg-gray-300 text-white'}`}>2</div>
                  <h2 className="text-2xl font-bold">Pre-Order Food</h2>
                </div>
                {(!menuItems || menuItems.length === 0) ? (
                  <p className="text-gray-500 italic bg-gray-50 p-4 rounded-xl">This restaurant has not added a menu yet.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                    {menuItems.map(item => {
                      const qty = cart[item._id] || 0;
                      const refDate = bookingTime ? new Date(bookingTime) : new Date();
                      const avail = evaluateMenuItemAvailability(item, refDate);
                      const badgeText = !avail.isOrderable
                        ? avail.label
                        : avail.windowLabel
                        ? `Hours: ${avail.windowLabel}`
                        : '';
                      return (
                        <div key={item._id} className="relative flex flex-col items-center">
                          <MenuItemCard
                            imageUrl={getMenuItemImageUrl(item)}
                            fallbackUrl={getDefaultFoodImage(item.category)}
                            description={item.description || ''}
                            isVegetarian={item.isVegetarian !== undefined ? item.isVegetarian : true}
                            name={item.name}
                            price={item.price}
                            originalPrice={item.originalPrice || item.price}
                            quantity={item.quantity || '1 Portion'}
                            showPrepTime={false}
                            disabled={!avail.isOrderable}
                            availabilityBadge={badgeText}
                            unavailableReason={avail.reasonCode === 'sold_out' ? 'Marked Sold Out' : 'Outside hours'}
                            onAdd={() => {
                              if (avail.isOrderable) handleAddToCart(item._id);
                            }}
                            className={qty > 0 ? 'border-primary ring-2 ring-primary/20 shadow-md' : 'shadow-sm'}
                          />
                          {qty > 0 && avail.isOrderable && (
                            <div className="absolute top-3 left-3 bg-primary text-white font-bold text-xs px-2.5 py-1 rounded-full shadow-md z-20 flex items-center gap-1 animate-in fade-in zoom-in duration-300">
                              {qty} in Cart
                            </div>
                          )}
                          {qty > 0 && (
                            <div className="absolute bottom-3 right-3 z-20 flex items-center gap-2 bg-background/90 backdrop-blur-sm rounded-full p-1 border border-border shadow-md animate-in fade-in zoom-in duration-300">
                              <button onClick={() => handleRemoveFromCart(item._id)} className="w-7 h-7 flex items-center justify-center bg-white hover:bg-gray-100 rounded-full text-foreground transition-colors font-bold text-xs shadow-sm border border-gray-100" aria-label="Decrease quantity"><Minus size={10} /></button>
                              <span className="font-bold text-sm w-4 text-center text-foreground">{qty}</span>
                              {avail.isOrderable && (
                                <button onClick={() => handleAddToCart(item._id)} className="w-7 h-7 flex items-center justify-center bg-primary hover:bg-primary/90 rounded-full text-white transition-colors font-bold text-xs shadow-sm" aria-label="Increase quantity"><Plus size={10} /></button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Order Summary */}
            <div className="lg:col-span-1">
              <div className="glass-card p-6 rounded-3xl sticky top-24 border-2 border-transparent hover:border-primary transition-colors duration-500">
                <h3 className="text-xl font-bold mb-4 flex items-center gap-2 border-b pb-4">
                  <ShoppingCart className="text-primary" /> Your Order
                </h3>

                {!hasSlotCapacity ? (
                  <p className="text-gray-400 text-sm italic text-center py-8">
                    Adjust party size or reservation time so available seating capacity covers your group.
                  </p>
                ) : (
                  <div className="space-y-4">
                    <div className="bg-green-50 p-3 rounded-xl border border-green-100 space-y-1 text-xs">
                      <div className="flex justify-between items-center gap-2">
                        <span className="font-medium text-green-800">Table Assignment:</span>
                        <span className="font-bold text-green-800 text-right">
                          Assigned by restaurant upon acceptance
                        </span>
                      </div>
                      <div className="flex justify-between items-center gap-2">
                        <span className="font-medium text-green-800">Party Size:</span>
                        <span className="font-bold text-green-700">
                          {numberOfPeople} guest{numberOfPeople === 1 ? '' : 's'}
                        </span>
                      </div>
                    </div>

                    {totalItems === 0 ? (
                      <p className="text-gray-400 text-sm italic text-center py-4">Your cart is empty. Add some food!</p>
                    ) : (
                      <div className="space-y-3 pt-2">
                        {Object.keys(cart).map(itemId => {
                          const item = menuItems.find(m => m._id === itemId);
                          const qty  = cart[itemId];
                          if (!item || qty === 0) return null;
                          return (
                            <div key={itemId} className="flex justify-between text-sm">
                              <span><span className="font-bold text-gray-500 mr-2">{qty}x</span>{item.name}</span>
                              <span className="font-medium">₹{(qty * item.price).toFixed(2)}</span>
                            </div>
                          );
                        })}

                        {billPreview.tippingEnabled && (
                          <div className="border-t border-dashed pt-3 space-y-2 text-xs">
                            <p className="font-bold text-gray-600 flex items-center gap-1">
                              <Heart size={12} className="text-primary" /> Optional Tip (Not Taxed)
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => { setTipAmount(0); setCustomTipInput(''); }}
                                className={`px-2 py-1 rounded-lg font-bold border ${Number(tipAmount || 0) === 0 ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-gray-600 border-gray-200'}`}
                              >
                                No Tip
                              </button>
                              {billPreview.suggestedTipPercentages.map((pct) => {
                                const amt = roundCurrency(billPreview.subtotal * (pct / 100));
                                return (
                                  <button
                                    key={pct}
                                    type="button"
                                    onClick={() => { setTipAmount(amt); setCustomTipInput(String(amt)); }}
                                    className={`px-2 py-1 rounded-lg font-bold border ${Number(tipAmount) === amt && amt > 0 ? 'bg-primary text-white border-primary' : 'bg-white text-gray-700 border-gray-200'}`}
                                  >
                                    {pct}%
                                  </button>
                                );
                              })}
                              <input
                                type="number"
                                min="0"
                                step="1"
                                placeholder="₹"
                                value={customTipInput}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setCustomTipInput(raw);
                                  const n = Number(raw);
                                  if (raw === '') setTipAmount(0);
                                  else if (Number.isFinite(n) && n >= 0) setTipAmount(roundCurrency(n));
                                }}
                                className="w-16 px-2 py-1 rounded-lg border border-gray-200 text-xs"
                              />
                            </div>
                          </div>
                        )}

                        <div className="border-t border-dashed pt-3 mt-3 space-y-1">
                          <div className="flex justify-between items-center text-sm text-gray-600">
                            <span>Food Subtotal</span>
                            <span>₹{billPreview.subtotal.toFixed(2)}</span>
                          </div>
                          {billPreview.taxAmount > 0 && (
                            <div className="flex justify-between items-center text-sm text-gray-600">
                              <span>GST ({billPreview.gstPercentage}%)</span>
                              <span>₹{billPreview.taxAmount.toFixed(2)}</span>
                            </div>
                          )}
                          {billPreview.serviceChargeAmount > 0 && (
                            <div className="flex justify-between items-center text-sm text-gray-600">
                              <span>Service Charge</span>
                              <span>₹{billPreview.serviceChargeAmount.toFixed(2)}</span>
                            </div>
                          )}
                          {billPreview.additionalCharges.map((ch, idx) => (
                            <div key={idx} className="flex justify-between items-center text-sm text-gray-600">
                              <span>{ch.name}</span>
                              <span>₹{Number(ch.amount || 0).toFixed(2)}</span>
                            </div>
                          ))}
                          {billPreview.tipAmount > 0 && (
                            <div className="flex justify-between items-center text-sm text-emerald-700 font-semibold">
                              <span>Optional Tip</span>
                              <span>₹{billPreview.tipAmount.toFixed(2)}</span>
                            </div>
                          )}
                          <div className="flex justify-between items-center text-lg font-black pt-1">
                            <span>Total</span>
                            <span className="text-primary">₹{billPreview.totalAmount.toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between items-center text-sm font-bold text-orange-600 mt-1 bg-orange-50 p-2 rounded-lg border border-orange-100">
                            <span>Advance to Pay ({billPreview.advanceLabel})</span>
                            <span>₹{billPreview.advanceAmount.toFixed(2)}</span>
                          </div>
                          {billPreview.advanceAmount < billPreview.totalAmount && (
                            <div className="flex justify-between items-center text-xs text-gray-500 pt-1">
                              <span>Due Later at Restaurant</span>
                              <span>₹{billPreview.remainingAmount.toFixed(2)}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* ── Who are you booking for? ── */}
                    <div className="space-y-3 mt-6 pt-4 border-t border-gray-100">
                      <p className="text-xs font-black text-gray-400 uppercase tracking-widest flex items-center gap-1">
                        <User size={12} /> Who are you booking for?
                      </p>
                      <p className="text-[11px] text-gray-500">
                        We&apos;ll send the booking QR and confirmation to the selected email and WhatsApp number.
                      </p>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => { setBookingFor('self'); setFieldErrors({}); setBookingError(''); }}
                          className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-bold ${
                            bookingFor === 'self' ? 'border-primary bg-orange-50 text-primary' : 'border-gray-200 bg-white text-gray-600'
                          }`}
                        >
                          <UserCheck size={14} /> Myself
                        </button>
                        <button
                          type="button"
                          onClick={() => { setBookingFor('guest'); setFieldErrors({}); setBookingError(''); }}
                          className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-bold ${
                            bookingFor === 'guest' ? 'border-primary bg-orange-50 text-primary' : 'border-gray-200 bg-white text-gray-600'
                          }`}
                        >
                          <UserPlus size={14} /> Someone Else
                        </button>
                      </div>

                      {bookingFor === 'self' ? (
                        !authUser ? (
                          <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs text-gray-600 space-y-2">
                            <p className="font-semibold">Log in to book for yourself with your registered details.</p>
                            <Link to="/" className="inline-block bg-slate-900 text-white px-3 py-1.5 rounded-lg font-bold">
                              Go to Login
                            </Link>
                          </div>
                        ) : (
                          <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs space-y-1.5">
                            <p><strong>Name:</strong> {authUser.name}</p>
                            <p><strong>Email:</strong> {authUser.email}</p>
                            {authUser.phone ? (
                              <p><strong>WhatsApp:</strong> {authUser.phone}</p>
                            ) : (
                              <div className="bg-orange-50 border border-orange-200 rounded-lg p-2 space-y-2 mt-1">
                                <p className="font-semibold text-orange-800">Add a WhatsApp phone number to your profile:</p>
                                <div className="flex gap-1.5">
                                  <select
                                    value={selfPhoneCountry}
                                    onChange={(e) => setSelfPhoneCountry(e.target.value)}
                                    className="px-2 py-1.5 rounded-lg border border-orange-200 bg-white text-xs font-semibold"
                                  >
                                    {COUNTRY_CODES.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
                                  </select>
                                  <input
                                    type="tel"
                                    value={selfPhoneInput}
                                    onChange={(e) => setSelfPhoneInput(e.target.value)}
                                    placeholder="9876543210"
                                    className="flex-1 px-2.5 py-1.5 rounded-lg border border-orange-200 bg-white text-xs"
                                  />
                                  <button
                                    type="button"
                                    disabled={savingSelfPhone}
                                    onClick={handleSaveSelfPhone}
                                    className="px-2.5 py-1.5 rounded-lg bg-primary text-white font-bold text-xs disabled:opacity-50"
                                  >
                                    {savingSelfPhone ? '...' : 'Save'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )
                      ) : (
                        <div className="space-y-3">
                          <InputField
                            id="customerName"
                            label="Guest Full Name"
                            icon={User}
                            value={customerName}
                            onChange={e => setCustomerName(e.target.value)}
                            placeholder="Enter guest name"
                            error={fieldErrors.customerName}
                          />

                          <InputField
                            id="customerEmail"
                            label="Guest Email Address"
                            icon={Mail}
                            type="email"
                            value={customerEmail}
                            onChange={e => setCustomerEmail(e.target.value)}
                            placeholder="guest@example.com"
                            error={fieldErrors.customerEmail}
                          />

                          <div>
                            <label htmlFor="customerPhone" className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">
                              Guest WhatsApp Number
                            </label>
                            <div className="flex gap-2">
                              <select
                                aria-label="Guest country code"
                                value={customerCountryCode}
                                onChange={(e) => setCustomerCountryCode(e.target.value)}
                                className="px-2.5 py-2.5 border border-gray-200 rounded-xl text-xs font-semibold bg-white"
                              >
                                {COUNTRY_CODES.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
                              </select>
                              <div className="relative flex-1">
                                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
                                  <Phone size={15} />
                                </span>
                                <input
                                  id="customerPhone"
                                  type="tel"
                                  value={customerPhone}
                                  onChange={e => setCustomerPhone(e.target.value)}
                                  placeholder="9876543210"
                                  maxLength={18}
                                  className={`w-full pl-9 pr-4 py-2.5 border rounded-xl text-sm focus:outline-none focus:ring-2 transition-all ${
                                    fieldErrors.customerPhone ? 'border-red-400 focus:ring-red-400 bg-red-50' : 'border-gray-200 focus:ring-primary bg-white'
                                  }`}
                                />
                              </div>
                            </div>
                            {fieldErrors.customerPhone && (
                              <p className="text-xs text-red-500 mt-1 font-medium">{fieldErrors.customerPhone}</p>
                            )}
                          </div>
                        </div>
                      )}

                      <div>
                        <label htmlFor="specialInstructions" className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">
                          Special Food Instructions (optional · {specialInstructions.length}/250)
                        </label>
                        <textarea
                          id="specialInstructions"
                          rows={2}
                          maxLength={250}
                          value={specialInstructions}
                          onChange={(e) => setSpecialInstructions(e.target.value.slice(0, 250))}
                          placeholder="Less spicy, less oil, no onion, no garlic..."
                          className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white resize-none"
                        />
                      </div>

                      <div>
                        <p className="text-xs text-gray-500">
                          Your reservation request is sent to the restaurant for acceptance before kitchen preparation begins.
                        </p>
                      </div>


                    </div>



                    {bookingError && (
                      <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-bold p-3 rounded-xl">
                        {bookingError}
                      </div>
                    )}

                    <button
                      id="confirmBookingBtn"
                      onClick={handleBookTable}
                      disabled={bookingLoading || isCapacityExceeded}
                      className="w-full bg-primary text-white py-4 rounded-xl font-bold hover:bg-primary/90 transition-all disabled:opacity-50 disabled:scale-100 hover:scale-105 shadow-md mt-6"
                    >
                      {bookingLoading ? (
                        <span className="flex items-center justify-center gap-2">
                          <svg className="animate-spin h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                          </svg>
                          Confirming...
                        </span>
                      ) : billPreview.advanceAmount <= 0 ? 'Confirm Reservation' : 'Confirm Booking & Pay'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Customer Reviews */}
        <div className="mt-12 glass-card p-8 rounded-3xl animate-in fade-in zoom-in duration-500" style={{ animationDelay: '0.2s' }}>
          <h2 className="text-2xl font-black mb-6 flex items-center gap-2">
            ⭐ Customer Reviews
            <span className="text-gray-400 font-medium text-lg">({restaurant.totalReviews || 0})</span>
          </h2>
          {(!restaurant.reviews || restaurant.reviews.length === 0) ? (
            <p className="text-gray-500 italic bg-gray-50 p-6 rounded-2xl text-center">No reviews yet. Be the first to dine and review!</p>
          ) : (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
              {restaurant.reviews.map((review, idx) => (
                <div key={idx} className="bg-white p-6 rounded-2xl border border-gray-100 shadow-sm hover:shadow-md transition-shadow">
                  <div className="flex items-center justify-between mb-3">
                    <span className="font-bold text-gray-800">{review.userName}</span>
                    <span className="text-yellow-400 font-black tracking-widest text-lg">
                      {'★'.repeat(review.rating)}{'☆'.repeat(5 - review.rating)}
                    </span>
                  </div>
                  <p className="text-gray-600 text-sm italic">"{review.comment || 'No comment provided.'}"</p>
                  <div className="mt-4 text-xs font-bold text-gray-400 uppercase">
                    {new Date(review.createdAt).toLocaleDateString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

      </main>
    </div>
  );
}
