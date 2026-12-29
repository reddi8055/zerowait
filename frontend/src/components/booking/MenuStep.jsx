import { useState, useEffect } from 'react';
import { ShoppingCart, Plus, Minus, Utensils, AlertCircle, Clock } from 'lucide-react';
import { useBooking } from '@/context/BookingContext';
import { CATEGORY_LABELS } from '@/data/mockMenu';
import { API } from '@/lib/api';
import { evaluateMenuItemAvailability } from '@/lib/menuAvailability';
import {
  getDefaultFoodImage,
  getMenuItemImageUrl,
  getRestaurantLogoUrl,
} from '@/lib/utils';

const CATEGORIES = ['starter', 'main', 'dessert', 'drink'];

// Veg / non-veg indicator dot
function VegDot({ isVeg }) {
  return (
    <span className={`inline-block w-3 h-3 rounded-full border-2 flex-shrink-0 ${isVeg ? 'border-green-600 bg-green-500' : 'border-red-600 bg-red-500'}`} />
  );
}

export default function MenuStep({ onNext, onBack }) {
  const {
    restaurant, bookingTime,
    cart, addToCart, removeFromCart,
    menuItems, setMenuItems,
    cartItemCount, cartSubtotal,
    specialInstructions, setSpecialInstructions,
  } = useBooking();
  const [activeCategory, setActiveCategory] = useState('starter');
  const [loading, setLoading] = useState(() => Boolean(restaurant?._id));
  const [menuError, setMenuError] = useState('');

  const refDate = bookingTime ? new Date(bookingTime) : new Date();
  const orderableCount = menuItems.filter((item) => evaluateMenuItemAvailability(item, refDate).isOrderable).length;
  // Enforce at least 1 item only when the restaurant actually has orderable items
  const REQUIRE_CART = orderableCount > 0;

  useEffect(() => {
    if (!restaurant?._id) return;
    let active = true;

    (async () => {
      try {
        const qs = bookingTime ? `?bookingTime=${encodeURIComponent(new Date(bookingTime).toISOString())}` : '';
        const res = await fetch(`${API}/api/menu/${restaurant._id}${qs}`, { credentials: 'include' });
        const data = await res.json();
        if (!active) return;

        if (!res.ok) {
          setMenuError(data.error || 'Failed to load restaurant menu.');
          setMenuItems([]);
          return;
        }

        const items = Array.isArray(data) ? data : [];
        setMenuItems(items);
        setMenuError('');

        const firstAvailableCat = CATEGORIES.find((c) => items.some((i) => i.category === c));
        if (firstAvailableCat) {
          setActiveCategory(firstAvailableCat);
        }
      } catch {
        if (active) {
          setMenuError('Unable to reach server while loading menu.');
          setMenuItems([]);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => { active = false; };
  }, [restaurant?._id, bookingTime, setMenuItems]);

  const categorized = CATEGORIES.reduce((acc, cat) => {
    acc[cat] = menuItems.filter(i => i.category === cat);
    return acc;
  }, {});

  // Available categories that have items
  const availableCats = CATEGORIES.filter(c => categorized[c]?.length > 0);

  const handleProceed = () => {
    if (REQUIRE_CART && cartItemCount === 0) {
      alert('Please add at least one item to continue.');
      return;
    }
    onNext();
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-4">
        <svg className="animate-spin h-8 w-8 text-primary" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
        </svg>
        <p className="text-gray-500 font-semibold">Loading menu…</p>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-4 animate-in fade-in duration-300 pb-36">
      {/* Restaurant name mini header */}
      <div className="glass-card px-6 py-4 rounded-2xl flex items-center gap-3">
        {getRestaurantLogoUrl(restaurant) ? (
          <img
            src={getRestaurantLogoUrl(restaurant)}
            alt={restaurant?.name}
            className="w-10 h-10 rounded-xl object-cover border border-orange-200 bg-white shrink-0"
            referrerPolicy="no-referrer"
          />
        ) : (
          <Utensils className="text-primary shrink-0" size={20} />
        )}
        <div>
          <p className="text-xs text-gray-400 font-bold uppercase tracking-wider">Menu for</p>
          <p className="font-black text-gray-800">{restaurant?.name}</p>
        </div>
      </div>

      {menuError && (
        <div className="flex items-start gap-3 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm font-semibold">
          <AlertCircle size={18} className="shrink-0 mt-0.5" />
          <span>{menuError}</span>
        </div>
      )}

      {/* Category Tabs */}
      {availableCats.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
          {availableCats.map(cat => (
            <button
              key={cat}
              onClick={() => setActiveCategory(cat)}
              className={`px-4 py-2 rounded-xl font-bold text-sm whitespace-nowrap border-2 transition-all
                ${activeCategory === cat
                  ? 'bg-primary text-white border-primary shadow-sm shadow-orange-200'
                  : 'bg-white text-gray-600 border-gray-200 hover:border-primary/40 hover:text-primary'}`}
            >
              {CATEGORY_LABELS[cat] || cat}
            </button>
          ))}
        </div>
      )}

      {/* Empty menu state */}
      {!menuError && menuItems.length === 0 ? (
        <div className="glass-card rounded-2xl p-8 text-center space-y-2">
          <Utensils className="mx-auto text-gray-300" size={36} />
          <p className="font-bold text-gray-700">No menu items listed yet</p>
          <p className="text-sm text-gray-500">
            This restaurant has not added menu items yet. You can still proceed to reserve a table.
          </p>
        </div>
      ) : (
        /* Item Grid */
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {(categorized[activeCategory] || []).map(item => {
            const qty = cart[item._id] || 0;
            const avail = evaluateMenuItemAvailability(item, refDate);
            const itemImg = getMenuItemImageUrl(item);
            const fallbackImg = getDefaultFoodImage(item.category);
            return (
              <div
                key={item._id}
                className={`glass-card rounded-2xl overflow-hidden border border-white/60 transition-shadow ${
                  avail.isOrderable ? 'hover:shadow-md' : 'opacity-80'
                }`}
              >
                {/* Image */}
                <div className="relative h-36 overflow-hidden bg-gray-100">
                  <img
                    src={itemImg}
                    alt={item.name}
                    onError={(e) => {
                      if (!e.currentTarget.src.endsWith(fallbackImg)) {
                        e.currentTarget.src = fallbackImg;
                      }
                    }}
                    className={`w-full h-full object-cover ${avail.isOrderable ? '' : 'grayscale opacity-65'}`}
                    referrerPolicy="no-referrer"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/35 to-transparent" />
                  {!avail.isOrderable ? (
                    <span className="absolute top-2.5 left-2.5 bg-red-600 text-white text-[10px] font-bold px-2.5 py-1 rounded-full shadow">
                      {avail.reasonCode === 'sold_out' ? 'Sold Out' : avail.label}
                    </span>
                  ) : avail.windowLabel ? (
                    <span className="absolute top-2.5 left-2.5 bg-white/95 text-slate-800 border border-slate-200 text-[10px] font-bold px-2.5 py-1 rounded-full shadow inline-flex items-center gap-1">
                      <Clock size={10} /> {avail.windowLabel}
                    </span>
                  ) : null}
                </div>
                {/* Info */}
                <div className="p-4">
                  <div className="flex items-start justify-between gap-2 mb-1">
                    <div className="flex items-center gap-1.5">
                      <VegDot isVeg={item.isVegetarian} />
                      <h3 className="font-bold text-gray-800 text-sm leading-tight">{item.name}</h3>
                    </div>
                    <span className="font-black text-primary text-sm whitespace-nowrap">₹{item.price}</span>
                  </div>
                  {item.description && (
                    <p className="text-xs text-gray-500 line-clamp-2 mb-2">{item.description}</p>
                  )}
                  <p className="text-xs text-gray-400 mb-3">{item.quantity || '1 Portion'}</p>

                  {/* Add / stepper */}
                  {!avail.isOrderable ? (
                    <div className="w-full py-2 px-3 bg-gray-100 text-gray-500 border border-gray-200 rounded-xl font-bold text-xs text-center">
                      {avail.reasonCode === 'sold_out' ? 'Currently Sold Out' : avail.label}
                    </div>
                  ) : qty === 0 ? (
                    <button
                      onClick={() => addToCart(item._id)}
                      className="w-full py-2 bg-primary text-white rounded-xl font-bold text-sm hover:bg-primary/90 transition-all hover:scale-[1.02]"
                    >
                      + Add
                    </button>
                  ) : (
                    <div className="flex items-center justify-between bg-orange-50 border border-orange-200 rounded-xl px-3 py-1.5">
                      <button onClick={() => removeFromCart(item._id)} className="w-7 h-7 flex items-center justify-center rounded-full bg-white border border-gray-200 hover:bg-gray-50">
                        <Minus size={12} />
                      </button>
                      <span className="font-black text-primary text-base">{qty}</span>
                      <button onClick={() => addToCart(item._id)} className="w-7 h-7 flex items-center justify-center rounded-full bg-primary text-white hover:bg-primary/90">
                        <Plus size={12} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Optional Special Food Instructions */}
      {menuItems.length > 0 && (
        <div className="glass-card rounded-2xl p-5 border border-white/60 space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="wizardSpecialInstructions" className="text-xs font-black text-gray-600 uppercase tracking-wider">
              Special Food Instructions (Optional)
            </label>
            <span className="text-[11px] font-semibold text-gray-400">
              {specialInstructions.length}/250
            </span>
          </div>
          <textarea
            id="wizardSpecialInstructions"
            rows={2}
            maxLength={250}
            value={specialInstructions}
            onChange={(e) => setSpecialInstructions(e.target.value.slice(0, 250))}
            placeholder="e.g., Less spicy, less oil, no onion, no garlic..."
            className="w-full px-3.5 py-2.5 border border-gray-200 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary resize-none"
          />
          <p className="text-[11px] text-gray-400">
            Shared directly with the kitchen team (preferences only — please notify staff in person for severe allergies).
          </p>
        </div>
      )}

      {/* Sticky Cart Summary */}
      <div className="fixed bottom-0 left-0 right-0 z-50 px-4 pb-4 pointer-events-none">
        <div className="max-w-2xl mx-auto pointer-events-auto">
          <div className="glass-card rounded-2xl border-2 border-primary/20 shadow-xl px-5 py-4 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="relative">
                <ShoppingCart className="text-primary" size={22} />
                {cartItemCount > 0 && (
                  <span className="absolute -top-2 -right-2 bg-primary text-white text-[10px] font-black w-4 h-4 rounded-full flex items-center justify-center">
                    {cartItemCount}
                  </span>
                )}
              </div>
              <div>
                <p className="text-xs text-gray-400 font-semibold">
                  {cartItemCount === 0
                    ? (menuItems.length === 0 ? 'Table-only booking' : 'Your cart is empty')
                    : `${cartItemCount} item${cartItemCount > 1 ? 's' : ''}`}
                </p>
                {cartSubtotal > 0 && <p className="font-black text-gray-800">₹{cartSubtotal.toFixed(0)}</p>}
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={onBack} className="px-4 py-2.5 rounded-xl font-bold text-sm border border-gray-200 bg-white text-gray-600 hover:bg-gray-50">
                ← Back
              </button>
              <button
                onClick={handleProceed}
                disabled={Boolean(menuError) || (REQUIRE_CART && cartItemCount === 0)}
                className="px-5 py-2.5 bg-primary text-white rounded-xl font-bold text-sm hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                {menuItems.length === 0 ? 'Continue to Confirm →' : 'Proceed to Payment →'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
