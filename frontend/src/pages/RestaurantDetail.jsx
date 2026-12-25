import { useState, useEffect, useRef } from 'react';
import {
  Clock, MapPin, CheckCircle, Store, Plus, Minus,
  ShoppingCart, Mail, Phone, User, Calendar, Hash,
  TimerIcon, Utensils, QrCode, Download, UserCheck, UserPlus
} from 'lucide-react';
import { useParams, Link } from 'react-router-dom';
import { MenuItemCard } from '@/components/ui/menu-item-card';
import { API } from '@/lib/api';
import { COUNTRY_CODES, normalizeAndValidatePhone } from '@/lib/phone';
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
  const [selectedSeats, setSelectedSeats] = useState([]);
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
  const [specialInstructions, setSpecialInstructions] = useState('');

  // UI state
  const [bookingLoading, setBookingLoading] = useState(false);
  const [bookingError,   setBookingError]   = useState('');
  const [fieldErrors,    setFieldErrors]    = useState({});
  const submittingRef = useRef(false);

  // Booking result state
  const [bookingResult, setBookingResult] = useState(null); // { bookingId, waitingTimeStatus, totalPrice, advanceAmount }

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

  const totalSelectedSeats = selectedSeats.length;
  const isCapacityExceeded = numberOfPeople > totalSelectedSeats;
  
  const toggleSeatSelection = (tableId, seatIndex) => {
    const seatId = `${tableId}-${seatIndex}`;
    setSelectedSeats(prev => {
      if (prev.includes(seatId)) {
        return prev.filter(id => id !== seatId);
      } else {
        if (prev.length >= numberOfPeople) {
          alert(`You can only select ${numberOfPeople} seats. Unselect a seat first.`);
          return prev;
        }
        return [...prev, seatId];
      }
    });
  };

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
    if (selectedSeats.length === 0) {
      setBookingError('Please select at least one seat.');
      return;
    }
    if (isCapacityExceeded) {
      setBookingError(`Not enough seats selected for ${numberOfPeople} people. Please select more tables.`);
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
      tableIds:            [...new Set(selectedSeats.map(id => id.split('-')[0]))],
      bookingFor,
      city:                data?.restaurant?.city || '',
      bookingTime:         bookingTime ? new Date(bookingTime).toISOString() : new Date().toISOString(),
      specialInstructions: specialInstructions.trim().slice(0, 250),
      numberOfPeople,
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
          setSelectedSeats([]);
          await refreshRestaurant();
          throw new Error(responseData.error || 'This table is no longer available. Please select another table.');
        }
        if (res.status >= 500) {
          throw new Error('Server error while confirming booking. Please try again.');
        }
        throw new Error(responseData.error || 'Failed to confirm booking.');
      }

      const savedBooking = responseData.booking || {};
      setBookingResult({
        bookingId:         responseData.bookingId,
        waitingTimeStatus: responseData.waitingTimeStatus,
        totalPrice:        savedBooking.totalAmount ?? 0,
        advanceAmount:     savedBooking.advanceAmount ?? 0,
        bookingFor:        savedBooking.bookingFor || bookingFor,
        recipient:         savedBooking.recipient || { name: customerName },
        tables:            savedBooking.tableIds || [],
        qr:                responseData.qr || null,
        notifications:     responseData.notifications || null,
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

  const { restaurant, tables, menuItems } = data;

  let totalItems = 0;
  let totalPrice = 0;
  Object.keys(cart).forEach(itemId => {
    const qty  = cart[itemId];
    const item = menuItems.find(m => m._id === itemId);
    if (item) { totalItems += qty; totalPrice += qty * item.price; }
  });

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

        {/* ── SUCCESS SCREEN ── */}
        {bookingResult ? (
          <div className="glass-card p-10 rounded-3xl text-center space-y-6 bg-gradient-to-br from-green-50 to-emerald-50 border border-green-100 animate-in fade-in zoom-in duration-500">
            <CheckCircle className="mx-auto text-green-500" size={72} />
            <div>
              <h2 className="text-4xl font-black text-green-700">Booking Confirmed! 🎉</h2>
              <p className="text-green-600 text-lg mt-2">
                Your table at <strong>{restaurant.name}</strong> is all set.
              </p>
              <p className="text-sm font-medium text-green-800 bg-white/80 border border-green-200 rounded-xl p-3 mt-3 max-w-md mx-auto">
                Your restaurant will prepare your pre-ordered food according to your reservation schedule, helping reduce your waiting time.
              </p>
              {(customerEmail || customerPhone) && (
                <p className="text-green-500 text-sm mt-1">
                  Confirmation sent to recipient.
                </p>
              )}
            </div>

            {/* Optional Booking Reference QR Code */}
            {bookingResult.qr?.qrDataUrl && (
              <div className="max-w-sm mx-auto bg-white rounded-2xl border border-orange-200 shadow-sm p-5 space-y-3">
                <p className="text-xs font-black uppercase tracking-widest text-orange-700 flex items-center justify-center gap-1.5">
                  <QrCode size={15} /> Optional Booking Reference Pass
                </p>
                <img
                  src={bookingResult.qr.qrDataUrl}
                  alt="ZeroWait Booking Reference"
                  className="w-40 h-40 mx-auto rounded-xl border border-gray-200 p-2 bg-white"
                />
                <p className="text-xs text-gray-600 font-medium">
                  Your food preparation starts automatically per schedule—no QR check-in required.
                </p>
                <a
                  href={bookingResult.qr.qrDataUrl}
                  download={`zerowait-reference-${bookingResult.bookingId}.png`}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-slate-900 text-white hover:bg-slate-800"
                >
                  <Download size={13} /> Download Reference
                </a>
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
                    <p className="text-xs text-gray-400 uppercase font-bold tracking-wide">Total (incl. 5% GST) / Advance</p>
                    <p className="text-sm font-semibold text-gray-800">
                      ₹{Number(bookingResult.totalPrice || 0).toFixed(2)} (Advance: ₹{Number(bookingResult.advanceAmount || 0).toFixed(2)})
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <button
              onClick={() => { setBookingResult(null); setCart({}); setSelectedSeats([]); }}
              className="mt-4 px-8 py-3 bg-primary text-white rounded-xl font-bold hover:bg-primary/90 transition-all hover:scale-105 shadow-md"
            >
              Make Another Booking
            </button>
          </div>
        ) : (
          <div className="grid lg:grid-cols-3 gap-8">

            {/* Left Column: Tables + Menu */}
            <div className="lg:col-span-2 space-y-8">

              {/* Step 1: Table Selection */}
              <div className="glass-card p-6 rounded-3xl">
                <div className="flex items-center gap-2 mb-6">
                  <div className="w-8 h-8 rounded-full bg-primary text-white flex items-center justify-center font-bold">1</div>
                  <h2 className="text-2xl font-bold">Select Your Table</h2>
                </div>

                {/* ── BMS Style Number of People Selector ── */}
                <div className="mb-8 bg-gray-50/50 p-4 rounded-2xl border border-gray-100">
                  <p className="text-sm font-bold text-gray-800 mb-3 text-center">How many people?</p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(num => (
                      <button
                        key={num}
                        onClick={() => {
                          setNumberOfPeople(num);
                          if (selectedSeats.length > num) {
                            setSelectedSeats(prev => prev.slice(0, num));
                          }
                        }}
                        className={`w-10 h-10 rounded-full font-bold text-sm transition-all duration-200 border-2 flex items-center justify-center
                          ${numberOfPeople === num 
                            ? 'bg-primary border-primary text-white scale-110 shadow-md shadow-orange-200' 
                            : 'bg-white border-gray-200 text-gray-600 hover:border-primary/40 hover:text-primary'}`}
                      >
                        {num}
                      </button>
                    ))}
                  </div>
                  {isCapacityExceeded && selectedSeats.length > 0 && (
                    <p className="text-center text-xs font-bold text-red-500 mt-3 bg-red-50 p-2 rounded-lg border border-red-100">
                      You selected {numberOfPeople} people, but only picked {totalSelectedSeats} seats. Please select more seats!
                    </p>
                  )}
                </div>

                {tables.length === 0 ? (
                  <p className="text-gray-500 italic bg-gray-50 p-4 rounded-xl text-center">No tables available.</p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
                    {tables.map(table => {
                      const isTableSelected = selectedSeats.some(id => id.startsWith(table._id));
                      return (
                        <div
                          key={table._id}
                          className={`p-4 rounded-3xl border-2 transition-all flex flex-col items-center justify-center gap-2
                            ${!table.isAvailable
                              ? 'border-gray-200 bg-gray-50 opacity-75'
                              : isTableSelected
                                ? 'border-emerald-500 bg-emerald-50/20 shadow-md shadow-emerald-100'
                                : 'border-gray-100 bg-white hover:border-emerald-300 hover:shadow-sm'}`}
                        >
                          {/* Table Top */}
                          <div className={`w-full py-2 rounded-xl border-[3px] flex items-center justify-center transition-all
                            ${!table.isAvailable
                              ? 'border-gray-300 bg-gray-200 text-gray-500 opacity-60'
                              : isTableSelected 
                                ? 'border-emerald-500 bg-emerald-50 text-emerald-700' 
                                : 'border-gray-200 bg-gray-50 text-gray-400'}`}>
                            <span className="font-black text-xs uppercase tracking-widest flex items-center gap-1">
                              <Utensils size={14} /> {table.tableName} {!table.isAvailable && '(Booked)'}
                            </span>
                          </div>
                          
                          {/* Chairs Row (BMS Style) */}
                          <div className="flex items-center justify-center gap-2 mt-1 flex-wrap">
                            {Array.from({ length: table.seats }).map((_, i) => {
                              const seatId = `${table._id}-${i}`;
                              const isSelected = selectedSeats.includes(seatId);
                              
                              return (
                                <button 
                                  key={i} 
                                  disabled={!table.isAvailable}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleSeatSelection(table._id, i);
                                  }}
                                  className={`w-8 h-8 rounded border-[2px] flex items-center justify-center text-xs font-bold transition-all ${
                                    !table.isAvailable
                                      ? 'border-gray-400 bg-gray-300 text-gray-600 cursor-not-allowed opacity-60'
                                      : isSelected 
                                        ? 'border-emerald-500 bg-emerald-500 text-white shadow-sm scale-110 cursor-pointer' 
                                        : 'border-emerald-500 bg-white text-gray-500 hover:bg-emerald-50 hover:scale-105 cursor-pointer'
                                  }`} 
                                  title={`Seat ${i+1}`}
                                >
                                   {String(i + 1).padStart(2, '0')}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Step 2: Food Selection */}
              <div className={`glass-card p-6 rounded-3xl transition-opacity duration-500 ${selectedSeats.length === 0 ? 'opacity-50 pointer-events-none' : 'opacity-100'}`}>
                <div className="flex items-center gap-2 mb-6">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold ${selectedSeats.length > 0 ? 'bg-primary text-white' : 'bg-gray-300 text-white'}`}>2</div>
                  <h2 className="text-2xl font-bold">Pre-Order Food</h2>
                </div>
                {(!menuItems || menuItems.length === 0) ? (
                  <p className="text-gray-500 italic bg-gray-50 p-4 rounded-xl">This restaurant has not added a menu yet.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                    {menuItems.map(item => {
                      const qty = cart[item._id] || 0;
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
                            prepTimeInMinutes={item.prepTime || 10}
                            onAdd={() => handleAddToCart(item._id)}
                            className={qty > 0 ? 'border-primary ring-2 ring-primary/20 shadow-md' : 'shadow-sm'}
                          />
                          {qty > 0 && (
                            <div className="absolute top-3 left-3 bg-primary text-white font-bold text-xs px-2.5 py-1 rounded-full shadow-md z-20 flex items-center gap-1 animate-in fade-in zoom-in duration-300">
                              {qty} in Cart
                            </div>
                          )}
                          {qty > 0 && (
                            <div className="absolute bottom-3 right-3 z-20 flex items-center gap-2 bg-background/90 backdrop-blur-sm rounded-full p-1 border border-border shadow-md animate-in fade-in zoom-in duration-300">
                              <button onClick={() => handleRemoveFromCart(item._id)} className="w-7 h-7 flex items-center justify-center bg-white hover:bg-gray-100 rounded-full text-foreground transition-colors font-bold text-xs shadow-sm border border-gray-100" aria-label="Decrease quantity"><Minus size={10} /></button>
                              <span className="font-bold text-sm w-4 text-center text-foreground">{qty}</span>
                              <button onClick={() => handleAddToCart(item._id)} className="w-7 h-7 flex items-center justify-center bg-primary hover:bg-primary/90 rounded-full text-white transition-colors font-bold text-xs shadow-sm" aria-label="Increase quantity"><Plus size={10} /></button>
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

                {!selectedSeats.length ? (
                  <p className="text-gray-400 text-sm italic text-center py-8">Select at least one seat to begin your order.</p>
                ) : (
                  <div className="space-y-4">
                    <div className="flex justify-between items-center bg-green-50 p-3 rounded-xl border border-green-100">
                      <span className="text-sm font-medium text-green-800">Selected Tables:</span>
                      <span className="font-bold text-green-700 max-w-[60%] text-right">
                        {[...new Set(selectedSeats.map(id => id.split('-')[0]))].map(id => tables.find(t => t._id === id)?.tableName).join(', ')}
                      </span>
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
                        <div className="border-t border-dashed pt-3 mt-3 space-y-1">
                          <div className="flex justify-between items-center text-sm text-gray-600">
                            <span>Subtotal</span>
                            <span>₹{totalPrice.toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between items-center text-sm text-gray-600">
                            <span>GST (5%)</span>
                            <span>₹{(totalPrice * 0.05).toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between items-center text-lg font-black pt-1">
                            <span>Total</span>
                            <span className="text-primary">₹{(totalPrice * 1.05).toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between items-center text-sm font-bold text-orange-600 mt-1 bg-orange-50 p-2 rounded-lg border border-orange-100">
                            <span>Advance to Pay (30%)</span>
                            <span>₹{(totalPrice * 1.05 * 0.30).toFixed(2)}</span>
                          </div>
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
                        <label htmlFor="bookingTime" className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">
                          Date & Time (optional)
                        </label>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
                            <Calendar size={15} />
                          </span>
                          <input
                            id="bookingTime"
                            type="datetime-local"
                            value={bookingTime}
                            onChange={e => {
                              const nextTime = e.target.value;
                              setBookingTime(nextTime);
                              setSelectedSeats([]);
                              refreshRestaurant(nextTime);
                            }}
                            className="w-full pl-9 pr-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white"
                          />
                        </div>
                        <p className="text-xs text-gray-400 mt-1">Peak hours (7–9 PM) may have a wait time.</p>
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
                      disabled={selectedSeats.length === 0 || bookingLoading || isCapacityExceeded}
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
                      ) : 'Confirm Booking & Pay'}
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
