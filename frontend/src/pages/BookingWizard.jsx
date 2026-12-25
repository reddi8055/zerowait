import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { BookingProvider, useBooking } from '@/context/BookingContext';
import Stepper from '@/components/booking/Stepper';
import GuestStep from '@/components/booking/GuestStep';
import MenuStep from '@/components/booking/MenuStep';
import PaymentStep from '@/components/booking/PaymentStep';
import BookingConfirmed from '@/components/booking/BookingConfirmed';
import { API } from '@/lib/api';

// Inner wizard — needs BookingContext
function WizardInner() {
  const { restaurantId } = useParams();
  const navigate = useNavigate();
  const {
    restaurant, setRestaurant,
    guests, bookingTime, cart, menuItems,
    setAuthUser, setAuthChecked,
    setCustomerName, setCustomerEmail, setCustomerPhone,
  } = useBooking();

  const [step,      setStep]      = useState(1);    // 1 | 2 | 3
  const [confirmed, setConfirmed] = useState(null); // booking result or null
  const [loadError, setLoadError] = useState('');

  // Load restaurant data once
  useEffect(() => {
    if (!restaurantId) return;
    fetch(`${API}/api/restaurants/${restaurantId}`, { credentials: 'include' })
      .then(r => r.json())
      .then(data => {
        if (data.restaurant) {
          setRestaurant(data.restaurant);
        } else if (data._id) {
          setRestaurant(data);
        } else {
          setLoadError('Restaurant not found.');
        }
      })
      .catch(() => setLoadError('Failed to load restaurant.'));
  }, [restaurantId, setRestaurant]);

  // Pre-fill customer info from logged-in user
  useEffect(() => {
    fetch(`${API}/api/auth/me`, { credentials: 'include' })
      .then(r => (r.ok ? r.json() : { user: null }))
      .then(data => {
        if (data?.user) {
          setAuthUser(data.user);
          setCustomerName(data.user.name  || '');
          setCustomerEmail(data.user.email || '');
          setCustomerPhone(data.user.phone || '');
        } else {
          setAuthUser(null);
        }
      })
      .catch(() => setAuthUser(null))
      .finally(() => setAuthChecked(true));
  }, [setAuthUser, setAuthChecked, setCustomerName, setCustomerEmail, setCustomerPhone]);

  if (loadError) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 pt-[104px]">
        <p className="text-red-500 font-bold text-lg">{loadError}</p>
        <button
          onClick={() => navigate('/map')}
          className="px-6 py-3 bg-primary text-white rounded-xl font-bold hover:bg-primary/90"
        >
          &larr; Back to Explore
        </button>
      </div>
    );
  }

  if (!restaurant) {
    return (
      <div className="min-h-screen flex items-center justify-center pt-[104px]">
        <svg className="animate-spin h-8 w-8 text-primary" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
        </svg>
      </div>
    );
  }

  if (confirmed) {
    return (
      <div className="min-h-screen bg-transparent pt-[104px]">
        <main className="max-w-7xl mx-auto px-4 py-6">
          <BookingConfirmed
            booking={confirmed}
            restaurant={restaurant}
            guests={guests}
            bookingTime={bookingTime}
            cart={cart}
            menuItems={menuItems}
            advancePaid={confirmed.advancePaid}
            balanceDue={confirmed.balanceDue}
          />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-transparent pt-[104px]">
      <main className="max-w-7xl mx-auto px-4 py-4">
        <Stepper currentStep={step} />
        <div className="mt-2">
          {step === 1 && <GuestStep onNext={() => setStep(2)} />}
          {step === 2 && <MenuStep  onNext={() => setStep(3)} onBack={() => setStep(1)} />}
          {step === 3 && (
            <PaymentStep
              onBack={() => setStep(2)}
              onSuccess={(result) => setConfirmed(result)}
            />
          )}
        </div>
      </main>
    </div>
  );
}

// Page export — wraps in BookingProvider
export default function BookingWizard() {
  return (
    <BookingProvider>
      <WizardInner />
    </BookingProvider>
  );
}
