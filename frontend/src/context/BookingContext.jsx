import { createContext, useContext, useState } from 'react';

const BookingContext = createContext(null);

export function BookingProvider({ children }) {
  const [restaurant, setRestaurant]     = useState(null);
  const [guests, setGuests]             = useState(0);
  const [bookingTime, setBookingTime]   = useState('');
  const [availableTables, setAvailableTables] = useState([]);
  const [selectedTableIds, setSelectedTableIds] = useState([]);
  const [cart, setCart]                 = useState({});
  const [menuItems, setMenuItems]       = useState([]);
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [tipAmount, setTipAmount]       = useState(0);

  // Logged-in account profile (used for Self bookings)
  const [authUser, setAuthUser]         = useState(null);
  const [authChecked, setAuthChecked]   = useState(false);

  // Booking recipient mode ('self' | 'guest') and isolated guest contact info
  const [bookingFor, setBookingFor]     = useState('self');
  const [guestInfo, setGuestInfo]       = useState({
    name: '',
    email: '',
    countryCode: '+91',
    phone: '',
  });

  // Legacy helpers kept for compatibility
  const [customerName,  setCustomerName]  = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');

  const addToCart = (id) => setCart(p => ({ ...p, [id]: (p[id] || 0) + 1 }));
  const removeFromCart = (id) => setCart(p => {
    if ((p[id] || 0) <= 1) { const n = { ...p }; delete n[id]; return n; }
    return { ...p, [id]: p[id] - 1 };
  });
  const clearCart = () => {
    setCart({});
    setSpecialInstructions('');
    setSelectedTableIds([]);
    setTipAmount(0);
  };

  const cartItemCount = Object.values(cart).reduce((s, q) => s + q, 0);
  const cartSubtotal  = Object.entries(cart).reduce((s, [id, qty]) => {
    const item = menuItems.find(m => m._id === id);
    return s + (item ? item.price * qty : 0);
  }, 0);

  return (
    <BookingContext.Provider value={{
      restaurant, setRestaurant,
      guests, setGuests,
      bookingTime, setBookingTime,
      availableTables, setAvailableTables,
      selectedTableIds, setSelectedTableIds,
      cart, addToCart, removeFromCart, clearCart,
      menuItems, setMenuItems,
      specialInstructions, setSpecialInstructions,
      tipAmount, setTipAmount,
      cartItemCount, cartSubtotal,
      authUser, setAuthUser,
      authChecked, setAuthChecked,
      bookingFor, setBookingFor,
      guestInfo, setGuestInfo,
      customerName,  setCustomerName,
      customerEmail, setCustomerEmail,
      customerPhone, setCustomerPhone,
    }}>
      {children}
    </BookingContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useBooking() {
  const ctx = useContext(BookingContext);
  if (!ctx) throw new Error('useBooking must be used inside <BookingProvider>');
  return ctx;
}
