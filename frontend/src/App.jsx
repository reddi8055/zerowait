import { BrowserRouter as Router, Routes, Route, Navigate, Link } from 'react-router-dom';
import { useState, useEffect } from 'react';
import Navbar from './components/Navbar';
import Home from './pages/Home';
import Admin from './pages/Admin';
import RestaurantPortal from './pages/RestaurantPortal';
import MapPage from './pages/MapPage';
import RestaurantDetail from './pages/RestaurantDetail';
import MyOrders from './pages/MyOrders';
import FloatingBackground from './components/FloatingBackground';
import BookingWizard from './pages/BookingWizard';
import { API } from './lib/api';

// Pages that need the padded content wrapper (not Map which is full screen)
function PageLayout({ children }) {
  return (
    <div className="max-w-7xl mx-auto px-6 pb-8 pt-[104px]">
      {children}
    </div>
  );
}

function ProtectedRoute({ allowedRoles, children }) {
  const [authState, setAuthState] = useState({ loading: true, user: null });

  useEffect(() => {
    let cancelled = false;
    fetch(`${API}/api/auth/me`, { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : { user: null }))
      .then((data) => {
        if (!cancelled) setAuthState({ loading: false, user: data?.user || null });
      })
      .catch(() => {
        if (!cancelled) setAuthState({ loading: false, user: null });
      });
    return () => { cancelled = true; };
  }, []);

  if (authState.loading) {
    return (
      <div className="min-h-[50vh] flex items-center justify-center font-semibold text-gray-500">
        Verifying access...
      </div>
    );
  }

  if (!authState.user) {
    return <Navigate to="/" replace />;
  }

  if (!allowedRoles.includes(authState.user.role)) {
    const fallbackPath =
      authState.user.role === 'admin'
        ? '/admin'
        : authState.user.role === 'restaurant'
        ? '/restaurant-portal'
        : '/map';

    return (
      <div className="glass-card max-w-md mx-auto p-8 rounded-2xl text-center space-y-4">
        <h2 className="text-2xl font-bold text-gray-800">Access Restricted</h2>
        <p className="text-sm text-gray-500">
          Your account ({authState.user.role}) does not have permission to view this page.
        </p>
        <Link
          to={fallbackPath}
          className="inline-block bg-primary text-white font-bold px-5 py-2.5 rounded-xl hover:bg-primary-dark transition-colors"
        >
          Go to Dashboard
        </Link>
      </div>
    );
  }

  return children;
}

function App() {
  return (
    <Router>
      <div className="min-h-screen flex flex-col relative isolate" style={{ background: 'var(--color-background)' }}>
        <Navbar />
        <FloatingBackground />
        <div className="flex-1">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/login" element={<Home />} />
            <Route path="/map" element={<MapPage />} />
            <Route
              path="/admin"
              element={
                <PageLayout>
                  <ProtectedRoute allowedRoles={['admin']}>
                    <Admin />
                  </ProtectedRoute>
                </PageLayout>
              }
            />
            <Route
              path="/restaurant-portal"
              element={
                <PageLayout>
                  <ProtectedRoute allowedRoles={['restaurant']}>
                    <RestaurantPortal />
                  </ProtectedRoute>
                </PageLayout>
              }
            />
            <Route path="/restaurant/:id" element={<RestaurantDetail />} />
            <Route path="/book/:restaurantId" element={<BookingWizard />} />
            <Route path="/my-orders" element={<PageLayout><MyOrders /></PageLayout>} />
          </Routes>
        </div>
      </div>
    </Router>
  );
}

export default App;
