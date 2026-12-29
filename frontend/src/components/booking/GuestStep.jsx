import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, Users, UserCheck, UserPlus, Mail, Phone, User, CheckCircle, AlertCircle, Edit3, Utensils } from 'lucide-react';
import { useBooking } from '@/context/BookingContext';
import { API } from '@/lib/api';
import { COUNTRY_CODES, normalizeAndValidatePhone } from '@/lib/phone';

const GUEST_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function GuestStep({ onNext }) {
  const {
    restaurant,
    guests, setGuests,
    bookingTime, setBookingTime,
    availableTables, setAvailableTables,
    setSelectedTableIds,
    authUser, setAuthUser, authChecked,
    bookingFor, setBookingFor,
    guestInfo, setGuestInfo,
    setCustomerPhone,
  } = useBooking();

  const [error, setError] = useState('');
  const fetchKey = `${restaurant?._id || ''}|${bookingTime || ''}`;
  const [tablesState, setTablesState] = useState({ key: '', error: '' });
  const tablesLoading = Boolean(restaurant?._id) && tablesState.key !== fetchKey;
  const tablesError = tablesState.key === fetchKey ? tablesState.error : '';
  const [selfPhoneCountry, setSelfPhoneCountry] = useState('+91');
  const [selfPhoneInput, setSelfPhoneInput] = useState('');
  const [editingSelfPhone, setEditingSelfPhone] = useState(false);
  const [savingPhone, setSavingPhone] = useState(false);
  const [phoneMsg, setPhoneMsg] = useState({ type: '', text: '' });

  useEffect(() => {
    if (!restaurant?._id) return;
    let active = true;
    const qs = bookingTime
      ? `?bookingTime=${encodeURIComponent(new Date(bookingTime).toISOString())}`
      : '';
    fetch(`${API}/api/restaurants/${restaurant._id}${qs}`, { credentials: 'include' })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (!active) return;
        if (!ok) {
          setTablesState({ key: fetchKey, error: d?.error || 'Could not load tables for this restaurant.' });
          setAvailableTables([]);
          return;
        }
        const list = Array.isArray(d?.tables) ? d.tables : [];
        setAvailableTables(list);
        setSelectedTableIds([]);
        setTablesState({ key: fetchKey, error: '' });
      })
      .catch(() => {
        if (active) setTablesState({ key: fetchKey, error: 'Network error while checking table availability.' });
      });
    return () => { active = false; };
  }, [restaurant?._id, bookingTime, fetchKey, setAvailableTables, setSelectedTableIds]);

  const freeTables = availableTables.filter((t) => t.isAvailable);
  const freeSlotSeats = freeTables.reduce((sum, t) => sum + Number(t.seats || 0), 0);
  const hasSlotCapacity = !tablesLoading && availableTables.length > 0 && freeSlotSeats >= guests;
  const hasValidSelection = guests >= 1 && (tablesLoading || hasSlotCapacity);

  const saveSelfPhoneToProfile = async () => {
    setPhoneMsg({ type: '', text: '' });
    const phoneCheck = normalizeAndValidatePhone(selfPhoneInput, selfPhoneCountry);
    if (!phoneCheck.valid) {
      setPhoneMsg({ type: 'error', text: phoneCheck.error });
      return null;
    }

    setSavingPhone(true);
    try {
      const res = await fetch(`${API}/api/auth/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ phone: phoneCheck.normalized, countryCode: selfPhoneCountry }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPhoneMsg({ type: 'error', text: data.error || 'Could not save phone number.' });
        return null;
      }
      setAuthUser(data.user);
      setCustomerPhone(data.user.phone || '');
      setEditingSelfPhone(false);
      setSelfPhoneInput('');
      setPhoneMsg({ type: 'success', text: 'WhatsApp number saved to your profile.' });
      return data.user;
    } catch {
      setPhoneMsg({ type: 'error', text: 'Network error while saving phone number.' });
      return null;
    } finally {
      setSavingPhone(false);
    }
  };

  const handleContinue = async () => {
    setError('');
    if (!guests || guests < 1) {
      setError('Please select the number of guests.');
      return;
    }
    if (!tablesLoading && availableTables.length === 0) {
      setError('No tables are available at this restaurant.');
      return;
    }
    if (!tablesLoading && freeSlotSeats < guests) {
      setError(`Only ${freeSlotSeats} seat(s) remain open for your selected time. Please adjust guests or time.`);
      return;
    }

    if (bookingFor === 'self') {
      if (authChecked && authUser) {
        // If user has no saved phone yet (or is editing), save & validate it first
        if (!authUser.phone || editingSelfPhone) {
          if (selfPhoneInput.trim()) {
            const updatedUser = await saveSelfPhoneToProfile();
            if (!updatedUser) return;
          } else if (!authUser.phone) {
            setError('Please enter and save a valid WhatsApp phone number to receive your booking QR.');
            return;
          }
        }
      }
    } else {
      if (!guestInfo.name.trim()) {
        setError('Please enter the guest full name.');
        return;
      }
      if (!guestInfo.email.trim() || !EMAIL_REGEX.test(guestInfo.email.trim())) {
        setError('Please enter a valid guest email address.');
        return;
      }
      const phoneCheck = normalizeAndValidatePhone(guestInfo.phone, guestInfo.countryCode);
      if (!phoneCheck.valid) {
        setError(phoneCheck.error);
        return;
      }
    }

    onNext();
  };

  const needsSelfPhone = Boolean(authUser && !authUser.phone);

  return (
    <div className="max-w-lg mx-auto space-y-6 animate-in fade-in zoom-in duration-300">

      {/* Restaurant Hero */}
      <div className="glass-card rounded-3xl overflow-hidden">
        {restaurant?.imageUrl ? (
          <div className="relative h-40 overflow-hidden">
            <img
              src={restaurant.imageUrl}
              alt={restaurant.name}
              className="w-full h-full object-cover"
              referrerPolicy="no-referrer"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
            <div className="absolute bottom-4 left-5 text-white">
              <p className="text-xs font-bold uppercase tracking-widest opacity-80">
                {restaurant.cuisineType} Cuisine
              </p>
              <h2 className="text-2xl font-black">{restaurant.name}</h2>
            </div>
          </div>
        ) : (
          <div className="p-6 pb-4 bg-gradient-to-r from-orange-500 to-orange-600">
            <h2 className="text-2xl font-black text-white">{restaurant?.name}</h2>
            <p className="text-orange-100 text-sm">{restaurant?.cuisineType} Cuisine</p>
          </div>
        )}

        <div className="p-6 space-y-6">
          {/* Guest count chips */}
          <div>
            <label className="flex items-center gap-2 text-xs font-black text-gray-500 uppercase tracking-widest mb-3">
              <Users size={14} /> Number of Guests
            </label>
            <div className="flex flex-wrap gap-2">
              {GUEST_OPTIONS.map(n => (
                <button
                  key={n}
                  type="button"
                  onClick={() => { setGuests(n); setError(''); }}
                  className={`w-11 h-11 rounded-full font-black text-sm border-2 transition-all duration-200
                    ${guests === n
                      ? 'bg-primary border-primary text-white scale-110 shadow-md shadow-orange-200'
                      : 'bg-white border-gray-200 text-gray-600 hover:border-primary/50 hover:text-primary'}`}
                >
                  {n}
                </button>
              ))}
              <button
                type="button"
                onClick={() => { setGuests(11); setError(''); }}
                className={`px-4 h-11 rounded-full font-black text-sm border-2 transition-all duration-200
                  ${guests > 10
                    ? 'bg-primary border-primary text-white shadow-md shadow-orange-200'
                    : 'bg-white border-gray-200 text-gray-600 hover:border-primary/50 hover:text-primary'}`}
              >
                10+
              </button>
            </div>
          </div>

          {/* Date / Time (optional) */}
          <div>
            <label htmlFor="bookingTime" className="flex items-center gap-2 text-xs font-black text-gray-500 uppercase tracking-widest mb-2">
              <Calendar size={14} /> Date &amp; Time
              <span className="normal-case font-normal text-gray-400">(optional)</span>
            </label>
            <input
              id="bookingTime"
              type="datetime-local"
              value={bookingTime}
              onChange={e => setBookingTime(e.target.value)}
              min={new Date().toISOString().slice(0, 16)}
              className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white"
            />
            <p className="text-xs text-gray-400 mt-1">Peak hours (7&ndash;9 PM) may have a wait time.</p>
          </div>

          {/* Seating Availability (Restaurant assigns table(s) during pending approval) */}
          <div className="border-t border-gray-100 pt-5 space-y-3">
            <div>
              <h3 className="text-xs font-black text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
                <Utensils size={14} /> Table Assignment
              </h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Tables are assigned directly by the restaurant while reviewing your pending order.
              </p>
            </div>

            {tablesError && (
              <p className="text-xs font-semibold text-red-600 bg-red-50 border border-red-200 p-2.5 rounded-xl">
                {tablesError}
              </p>
            )}

            {tablesLoading ? (
              <div className="h-12 rounded-xl bg-gray-100 animate-pulse" />
            ) : availableTables.length === 0 ? (
              <p className="text-xs text-red-600 font-semibold bg-red-50 border border-red-200 p-3 rounded-xl">
                No tables are currently configured for booking at this restaurant.
              </p>
            ) : freeSlotSeats < guests ? (
              <p className="text-xs font-bold text-red-600 bg-red-50 border border-red-200 px-3 py-2.5 rounded-xl">
                Only {freeSlotSeats} free seat{freeSlotSeats === 1 ? '' : 's'} available for this date &amp; time. Please pick another time or reduce guests.
              </p>
            ) : (
              <div className="rounded-xl p-3 text-xs border bg-emerald-50 border-emerald-200 text-emerald-800 font-semibold flex items-center gap-2">
                <CheckCircle size={15} className="text-emerald-600 shrink-0" />
                <span>
                  Seating available for {guests} guest{guests === 1 ? '' : 's'} ({freeSlotSeats} seats open). The restaurant will assign your table(s) when accepting your order.
                </span>
              </div>
            )}
          </div>

          {/* Who are you booking for? */}
          <div className="border-t border-gray-100 pt-5 space-y-4">
            <div>
              <h3 className="text-xs font-black text-gray-500 uppercase tracking-widest">
                Who are you booking for?
              </h3>
              <p className="text-xs text-gray-500 mt-1">
                We&apos;ll send the booking QR and confirmation to the selected email and WhatsApp number.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => { setBookingFor('self'); setError(''); }}
                className={`flex items-center justify-center gap-2 py-3 px-4 rounded-xl border-2 font-bold text-sm transition-all ${
                  bookingFor === 'self'
                    ? 'border-primary bg-orange-50 text-primary shadow-sm'
                    : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                }`}
              >
                <UserCheck size={17} /> Myself
              </button>
              <button
                type="button"
                onClick={() => { setBookingFor('guest'); setError(''); }}
                className={`flex items-center justify-center gap-2 py-3 px-4 rounded-xl border-2 font-bold text-sm transition-all ${
                  bookingFor === 'guest'
                    ? 'border-primary bg-orange-50 text-primary shadow-sm'
                    : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                }`}
              >
                <UserPlus size={17} /> Someone Else
              </button>
            </div>

            {/* OPTION A: MYSELF */}
            {bookingFor === 'self' && (
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-4 space-y-3">
                {!authChecked ? (
                  <p className="text-xs text-gray-500 font-medium">Loading your profile...</p>
                ) : !authUser ? (
                  <div className="space-y-2 text-xs text-gray-600">
                    <p className="font-semibold">
                      Log in so your registered name, email, and WhatsApp number are pre-filled automatically.
                    </p>
                    <Link
                      to="/"
                      className="inline-block bg-slate-900 text-white font-bold px-3 py-1.5 rounded-lg hover:bg-primary transition-colors"
                    >
                      Go to Login
                    </Link>
                  </div>
                ) : (
                  <>
                    <div className="space-y-2">
                      <div>
                        <label className="block text-[11px] font-bold text-gray-400 uppercase mb-1">Full Name</label>
                        <div className="flex items-center gap-2 px-3 py-2.5 bg-white border border-gray-200 rounded-xl text-sm font-semibold text-gray-800">
                          <User size={15} className="text-gray-400 shrink-0" />
                          <span>{authUser.name}</span>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-gray-400 uppercase mb-1">Registered Email</label>
                        <div className="flex items-center gap-2 px-3 py-2.5 bg-white border border-gray-200 rounded-xl text-sm font-semibold text-gray-800">
                          <Mail size={15} className="text-gray-400 shrink-0" />
                          <span className="truncate">{authUser.email}</span>
                        </div>
                      </div>

                      {!needsSelfPhone && !editingSelfPhone ? (
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-[11px] font-bold text-gray-400 uppercase">Registered WhatsApp Number</label>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSelfPhone(true);
                                setSelfPhoneInput(authUser.phone || '');
                                setPhoneMsg({ type: '', text: '' });
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-primary hover:underline"
                            >
                              <Edit3 size={11} /> Edit Phone
                            </button>
                          </div>
                          <div className="flex items-center gap-2 px-3 py-2.5 bg-white border border-gray-200 rounded-xl text-sm font-semibold text-gray-800">
                            <Phone size={15} className="text-green-600 shrink-0" />
                            <span>{authUser.phone}</span>
                          </div>
                        </div>
                      ) : (
                        <div className="bg-orange-50 border border-orange-200 rounded-xl p-3 space-y-2">
                          <p className="text-xs font-bold text-orange-800">
                            {needsSelfPhone
                              ? 'Add your WhatsApp phone number to receive booking QR notifications:'
                              : 'Update your registered WhatsApp number:'}
                          </p>
                          <div className="flex gap-2">
                            <select
                              aria-label="Profile phone country code"
                              value={selfPhoneCountry}
                              onChange={(e) => setSelfPhoneCountry(e.target.value)}
                              className="px-2.5 py-2 rounded-lg border border-orange-200 bg-white text-xs font-semibold"
                            >
                              {COUNTRY_CODES.map((c) => (
                                <option key={c.code} value={c.code}>{c.code}</option>
                              ))}
                            </select>
                            <input
                              type="tel"
                              value={selfPhoneInput}
                              onChange={(e) => setSelfPhoneInput(e.target.value)}
                              placeholder="9876543210"
                              className="flex-1 px-3 py-2 rounded-lg border border-orange-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                            />
                            <button
                              type="button"
                              disabled={savingPhone}
                              onClick={saveSelfPhoneToProfile}
                              className="px-3 py-2 rounded-lg bg-primary text-white text-xs font-bold hover:bg-primary-dark disabled:opacity-50"
                            >
                              {savingPhone ? 'Saving...' : 'Save'}
                            </button>
                          </div>
                          {editingSelfPhone && !needsSelfPhone && (
                            <button
                              type="button"
                              onClick={() => { setEditingSelfPhone(false); setPhoneMsg({ type: '', text: '' }); }}
                              className="text-[11px] font-semibold text-gray-500 hover:underline"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      )}

                      {phoneMsg.text && (
                        <p className={`text-xs font-semibold flex items-center gap-1 ${
                          phoneMsg.type === 'success' ? 'text-green-700' : 'text-red-600'
                        }`}>
                          {phoneMsg.type === 'success' ? <CheckCircle size={13} /> : <AlertCircle size={13} />}
                          {phoneMsg.text}
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* OPTION B: SOMEONE ELSE (GUEST) */}
            {bookingFor === 'guest' && (
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-4 space-y-3">
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Guest Full Name *</label>
                  <input
                    type="text"
                    value={guestInfo.name}
                    onChange={(e) => setGuestInfo((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="e.g. Anjali Sharma"
                    className="w-full px-3 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Guest Email Address *</label>
                  <input
                    type="email"
                    value={guestInfo.email}
                    onChange={(e) => setGuestInfo((prev) => ({ ...prev, email: e.target.value }))}
                    placeholder="guest@example.com"
                    className="w-full px-3 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Guest WhatsApp Number *</label>
                  <div className="flex gap-2">
                    <select
                      aria-label="Guest country code"
                      value={guestInfo.countryCode}
                      onChange={(e) => setGuestInfo((prev) => ({ ...prev, countryCode: e.target.value }))}
                      className="px-2.5 py-2.5 bg-white border border-gray-200 rounded-xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-primary"
                    >
                      {COUNTRY_CODES.map((c) => (
                        <option key={c.code} value={c.code}>{c.code}</option>
                      ))}
                    </select>
                    <input
                      type="tel"
                      value={guestInfo.phone}
                      onChange={(e) => setGuestInfo((prev) => ({ ...prev, phone: e.target.value }))}
                      placeholder="9876543210"
                      maxLength={18}
                      className="flex-1 px-3 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Guest does not need a ZeroWait account to receive or show the QR at the restaurant.
                  </p>
                </div>
              </div>
            )}
          </div>

          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2.5 rounded-xl text-xs font-bold flex items-start gap-2">
              <AlertCircle size={15} className="shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>
      </div>

      {/* Continue button */}
      <button
        type="button"
        onClick={handleContinue}
        disabled={!hasValidSelection || savingPhone}
        className="w-full bg-primary text-white py-4 rounded-xl font-black text-base hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-all hover:scale-[1.02] shadow-md shadow-orange-200/50"
      >
        Continue &rarr;
      </button>
    </div>
  );
}
