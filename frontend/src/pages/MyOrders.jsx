import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Clock, CheckCircle, ChefHat, Utensils, XCircle,
  QrCode, Download, RefreshCw, Copy, Check, RotateCw, CreditCard, Sparkles
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { API } from '@/lib/api';
import TableCheckInScanner from '@/components/booking/TableCheckInScanner';

function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function getKitchenDisplayStatus(order) {
  if (order.status === 'cancelled' || order.kitchenStatus === 'cancelled') {
    return { label: 'Cancelled', cls: 'bg-red-50 text-red-600 border-red-200' };
  }
  if (!order.items || order.items.length === 0) {
    return { label: 'Table Only', cls: 'bg-slate-50 text-slate-600 border-slate-200' };
  }
  if (order.status === 'completed') {
    return { label: 'Served & Completed', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  }
  if (order.status === 'served' || order.kitchenStatus === 'served') {
    return { label: 'Served', cls: 'bg-green-50 text-green-700 border-green-200' };
  }
  if (order.status === 'ready' || order.kitchenStatus === 'ready') {
    return { label: 'Ready to Serve', cls: 'bg-orange-50 text-orange-700 border-orange-200' };
  }
  if (order.status === 'preparing' || order.kitchenStatus === 'preparing') {
    return { label: 'Preparing', cls: 'bg-yellow-50 text-yellow-700 border-yellow-200' };
  }
  if (order.status === 'pending' || order.paymentStatus === 'unpaid') {
    return { label: 'Payment Pending', cls: 'bg-gray-100 text-gray-600 border-gray-200' };
  }
  if (order.kitchenCategory === 'due_for_preparation' || order.isDueForPreparation) {
    return { label: 'Due for Prep', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
  }
  return { label: 'Scheduled', cls: 'bg-blue-50 text-blue-700 border-blue-200' };
}

function getFriendlyOrderMessage(order) {
  if (order.status === 'cancelled' || order.kitchenStatus === 'cancelled') {
    return 'This reservation has been cancelled.';
  }
  if (order.status === 'pending' || order.paymentStatus === 'unpaid') {
    return 'Complete your advance payment to confirm your reservation.';
  }
  if (order.status === 'served' || order.status === 'completed' || order.kitchenStatus === 'served') {
    return 'Your pre-ordered food has been served. Enjoy your meal!';
  }
  if (order.status === 'ready' || order.kitchenStatus === 'ready') {
    return 'Your food is ready! The restaurant will serve it when appropriate.';
  }
  if (order.status === 'preparing' || order.kitchenStatus === 'preparing') {
    return 'Your food is being freshly prepared.';
  }
  if (!order.items || order.items.length === 0) {
    return 'Your table reservation is confirmed for your selected date and time.';
  }
  if (order.checkInStatus !== 'checked_in') {
    return 'Please scan the table QR at your assigned table. Kitchen preparation will begin after check-in.';
  }
  if (order.kitchenCategory === 'due_for_preparation' || order.isDueForPreparation) {
    return 'The restaurant will start preparing your food soon.';
  }
  return 'Your food is scheduled for preparation before your reservation.';
}

function getProgressSteps(order) {
  const isPaidConfirmed = order.status !== 'pending' && order.paymentStatus !== 'unpaid';
  const ks = order.kitchenStatus || 'scheduled';
  const stageIdx =
    order.status === 'completed' || order.status === 'served' || ks === 'served' ? 4
    : order.status === 'ready' || ks === 'ready' ? 3
    : order.status === 'preparing' || ks === 'preparing' ? 2
    : isPaidConfirmed ? 1
    : 0;

  return [
    { key: 'confirmed', label: 'Booking Confirmed', done: isPaidConfirmed, active: !isPaidConfirmed },
    { key: 'scheduled', label: 'Food Preparation Scheduled', done: stageIdx >= 1, active: stageIdx === 1 },
    { key: 'preparing', label: 'Preparing', done: stageIdx >= 2, active: stageIdx === 2 },
    { key: 'ready', label: 'Ready to Serve', done: stageIdx >= 3, active: stageIdx === 3 },
    { key: 'served', label: 'Served', done: stageIdx >= 4, active: stageIdx === 4 },
  ];
}

function formatDateTime(value) {
  if (!value) return 'Scheduled time unavailable';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'Scheduled time unavailable';
  return `${d.toLocaleDateString()} at ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

export default function MyOrders() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshError, setRefreshError] = useState('');
  const [payingBookingId, setPayingBookingId] = useState(null);
  const [paymentBanner, setPaymentBanner] = useState(null);
  const inFlightRef = useRef(false);

  // Review Modal State
  const [reviewModal, setReviewModal] = useState({ isOpen: false, bookingId: null, restaurantId: null });
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState('');

  // Optional Reference Pass Modal State
  const [qrModal, setQrModal] = useState({
    isOpen: false,
    loading: false,
    bookingId: null,
    qrDataUrl: '',
    qrPayload: '',
    restaurantName: '',
    tableLabel: '',
    guests: 0,
    status: 'confirmed',
    emailStatus: '',
    whatsappStatus: '',
    error: '',
  });
  const [qrActionMsg, setQrActionMsg] = useState('');
  const [resendingQr, setResendingQr] = useState(false);
  const [regeneratingQr, setRegeneratingQr] = useState(false);
  const [copiedPayload, setCopiedPayload] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const fetchOrders = useCallback(async ({ background = false } = {}) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const res = await fetch(`${API}/api/bookings/mine`, { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setOrders(Array.isArray(data) ? data : []);
        setRefreshError('');
      } else if (background) {
        setRefreshError('Live status refresh temporarily unavailable — showing last loaded data.');
      }
    } catch {
      if (background) {
        setRefreshError('Live status refresh temporarily paused — retrying automatically.');
      }
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(`${API}/api/bookings/mine`, { credentials: 'include' });
        if (active && res.ok) {
          const data = await res.json();
          setOrders(Array.isArray(data) ? data : []);
          setRefreshError('');
        }
      } catch {
        if (active) setRefreshError('Could not load live updates right now.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  // Lightweight polling (~10s) while user has active or unsettled orders
  const hasActiveOrder = orders.some(
    (o) => !['completed', 'cancelled'].includes(o.status) || (o.remainingAmount > 0 && o.paymentStatus !== 'paid' && o.status !== 'cancelled')
  );
  useEffect(() => {
    if (!hasActiveOrder) return;
    const id = setInterval(() => fetchOrders({ background: true }), 10000);
    return () => clearInterval(id);
  }, [hasActiveOrder, fetchOrders]);

  const handlePayRemaining = async (order) => {
    if (payingBookingId) return;
    setPayingBookingId(order._id);
    setPaymentBanner(null);

    const finalizePayment = async (proof = {}) => {
      const res = await fetch(`${API}/api/bookings/${order._id}/pay-remaining`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(proof),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPaymentBanner({
          bookingId: order._id,
          type: 'error',
          text: data.error || 'Could not complete remaining payment.',
        });
        setPayingBookingId(null);
        return;
      }
      setPaymentBanner({
        bookingId: order._id,
        type: 'success',
        text: data.message || 'Remaining balance paid successfully.',
      });
      setPayingBookingId(null);
      fetchOrders();
    };

    try {
      const orderRes = await fetch(`${API}/api/create-order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ bookingId: order._id, payRemaining: true }),
      });
      const orderData = await orderRes.json().catch(() => ({}));
      if (!orderRes.ok) {
        setPaymentBanner({
          bookingId: order._id,
          type: 'error',
          text: orderData.error || 'Unable to start remaining balance payment.',
        });
        setPayingBookingId(null);
        return;
      }

      const rzpKey = import.meta.env.VITE_RAZORPAY_KEY_ID;
      if (orderData.demoMode || !orderData.orderId || !rzpKey || rzpKey === 'rzp_test_XXXXXXXX') {
        await finalizePayment({});
        return;
      }

      const loaded = await loadRazorpayScript();
      if (!loaded) {
        setPaymentBanner({
          bookingId: order._id,
          type: 'error',
          text: 'Could not load payment gateway. Please try again.',
        });
        setPayingBookingId(null);
        return;
      }

      const options = {
        key: rzpKey,
        amount: orderData.amount,
        currency: orderData.currency || 'INR',
        name: 'ZeroWait',
        description: `Remaining balance for ${order.restaurantId?.name || 'Reservation'}`,
        order_id: orderData.orderId,
        handler: async (response) => {
          try {
            await finalizePayment({
              razorpayPaymentId: response.razorpay_payment_id,
              razorpayOrderId: response.razorpay_order_id,
              razorpaySignature: response.razorpay_signature,
            });
          } catch {
            setPaymentBanner({
              bookingId: order._id,
              type: 'error',
              text: 'Payment confirmation failed. Please check your order status.',
            });
            setPayingBookingId(null);
          }
        },
        modal: {
          ondismiss: () => setPayingBookingId(null),
        },
        theme: { color: '#F97316' },
      };

      const rzp = new window.Razorpay(options);
      rzp.on('payment.failed', (resp) => {
        setPaymentBanner({
          bookingId: order._id,
          type: 'error',
          text: resp?.error?.description || 'Payment failed.',
        });
        setPayingBookingId(null);
      });
      rzp.open();
    } catch {
      setPaymentBanner({
        bookingId: order._id,
        type: 'error',
        text: 'Network error while processing payment.',
      });
      setPayingBookingId(null);
    }
  };

  const openQrModal = async (order) => {
    setQrActionMsg('');
    setCopiedPayload(false);
    setQrModal({
      isOpen: true,
      loading: true,
      bookingId: order._id,
      qrDataUrl: '',
      qrPayload: '',
      restaurantName: order.restaurantId?.name || 'Restaurant',
      tableLabel: order.tableIds?.map((t) => t.tableName).join(', ') || 'Assigned Table',
      guests: order.numberOfPeople,
      status: order.status,
      emailStatus: order.emailNotificationStatus || '',
      whatsappStatus: order.whatsappNotificationStatus || '',
      error: '',
    });

    try {
      const res = await fetch(`${API}/api/bookings/${order._id}/qr`, { credentials: 'include' });
      const data = await res.json();
      if (!res.ok) {
        setQrModal((prev) => ({ ...prev, loading: false, error: data.error || 'Could not load booking reference.' }));
        return;
      }
      setQrModal((prev) => ({
        ...prev,
        loading: false,
        qrDataUrl: data.qrDataUrl || '',
        qrPayload: data.qrPayload || '',
        status: data.status || prev.status,
        emailStatus: data.emailNotificationStatus || prev.emailStatus,
        whatsappStatus: data.whatsappNotificationStatus || prev.whatsappStatus,
      }));
    } catch {
      setQrModal((prev) => ({ ...prev, loading: false, error: 'Network error while loading booking reference.' }));
    }
  };

  const handleResendQr = async () => {
    if (!qrModal.bookingId || resendingQr) return;
    setResendingQr(true);
    setQrActionMsg('');
    try {
      const res = await fetch(`${API}/api/bookings/${qrModal.bookingId}/resend-qr`, {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        setQrActionMsg(data.error || 'Could not resend confirmation.');
      } else {
        setQrActionMsg('Notification retry processed.');
        setQrModal((prev) => ({
          ...prev,
          emailStatus: data.notifications?.email?.status || prev.emailStatus,
          whatsappStatus: data.notifications?.whatsapp?.status || prev.whatsappStatus,
        }));
      }
    } catch {
      setQrActionMsg('Network error while resending confirmation.');
    } finally {
      setResendingQr(false);
    }
  };

  const handleRegenerateQr = async () => {
    if (!qrModal.bookingId || regeneratingQr) return;
    setRegeneratingQr(true);
    setQrActionMsg('');
    try {
      const res = await fetch(`${API}/api/bookings/${qrModal.bookingId}/regenerate-qr`, {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        setQrActionMsg(data.error || 'Could not rotate booking reference.');
      } else {
        setQrModal((prev) => ({
          ...prev,
          qrDataUrl: data.qrDataUrl || prev.qrDataUrl,
          qrPayload: data.qrPayload || prev.qrPayload,
        }));
        setQrActionMsg('Reference QR regenerated.');
      }
    } catch {
      setQrActionMsg('Network error while rotating booking reference.');
    } finally {
      setRegeneratingQr(false);
    }
  };

  const handleCopyPayload = async () => {
    if (!qrModal.qrPayload) return;
    try {
      await navigator.clipboard.writeText(qrModal.qrPayload);
      setCopiedPayload(true);
      setTimeout(() => setCopiedPayload(false), 2000);
    } catch {
      setCopiedPayload(false);
    }
  };

  const submitReview = async (e) => {
    e.preventDefault();
    setReviewLoading(true);
    setReviewError('');
    try {
      const res = await fetch(`${API}/api/restaurants/${reviewModal.restaurantId}/reviews`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ rating, comment, bookingId: reviewModal.bookingId }),
      });
      const data = await res.json();
      if (res.ok) {
        setReviewModal({ isOpen: false, bookingId: null, restaurantId: null });
        setRating(5);
        setComment('');
        fetchOrders();
      } else {
        setReviewError(data.error || 'Failed to submit review');
      }
    } catch {
      setReviewError('Failed to connect to server');
    } finally {
      setReviewLoading(false);
    }
  };

  if (loading) {
    return <div className="min-h-[50vh] flex items-center justify-center font-bold text-xl text-gray-500">Loading your orders...</div>;
  }

  const getStatusBadge = (status) => {
    switch (status) {
      case 'pending':
        return <span className="flex items-center gap-1 bg-amber-50 text-amber-700 px-3 py-1 rounded-full text-sm font-bold border border-amber-200"><Clock size={16} /> Pending Payment</span>;
      case 'confirmed':
        return <span className="flex items-center gap-1 bg-blue-50 text-blue-600 px-3 py-1 rounded-full text-sm font-bold border border-blue-100"><CheckCircle size={16} /> Confirmed</span>;
      case 'preparing':
        return <span className="flex items-center gap-1 bg-yellow-50 text-yellow-600 px-3 py-1 rounded-full text-sm font-bold border border-yellow-100"><ChefHat size={16} /> Preparing Food</span>;
      case 'ready':
        return <span className="flex items-center gap-1 bg-orange-50 text-orange-600 px-3 py-1 rounded-full text-sm font-bold border border-orange-100"><Utensils size={16} /> Ready to Serve</span>;
      case 'served':
        return <span className="flex items-center gap-1 bg-green-50 text-green-600 px-3 py-1 rounded-full text-sm font-bold border border-green-100"><CheckCircle size={16} /> Served</span>;
      case 'completed':
        return <span className="flex items-center gap-1 bg-emerald-50 text-emerald-700 px-3 py-1 rounded-full text-sm font-bold border border-emerald-200"><CheckCircle size={16} /> Completed</span>;
      case 'cancelled':
        return <span className="flex items-center gap-1 bg-red-50 text-red-600 px-3 py-1 rounded-full text-sm font-bold border border-red-100"><XCircle size={16} /> Cancelled</span>;
      default:
        return <span className="bg-gray-100 text-gray-600 px-3 py-1 rounded-full text-sm font-bold">{status}</span>;
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-in fade-in zoom-in duration-500 pb-16">
      <div className="glass-card p-8 rounded-3xl relative overflow-hidden flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="absolute -top-10 -right-10 w-40 h-40 bg-primary opacity-5 rounded-full blur-3xl"></div>
        <div className="relative z-10">
          <h1 className="text-3xl font-black mb-2 flex items-center gap-3">
            <Utensils className="text-primary" size={32} /> My Orders & Live Prep
          </h1>
          <p className="text-gray-500 text-sm">
            Track your reservation and live kitchen status. Pre-ordered food is released to the kitchen after your table QR check-in.
          </p>
        </div>
        <button
          type="button"
          onClick={() => fetchOrders()}
          className="relative z-10 inline-flex items-center justify-center gap-2 bg-slate-900 hover:bg-primary text-white font-bold px-4 py-2.5 rounded-2xl text-xs shadow-md transition-colors shrink-0"
        >
          <RefreshCw size={15} /> Refresh Status
        </button>
      </div>

      {refreshError && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-2.5 rounded-2xl text-xs font-semibold flex items-center justify-between">
          <span>{refreshError}</span>
          <button type="button" onClick={() => fetchOrders()} className="underline font-bold">Retry now</button>
        </div>
      )}

      {orders.length === 0 ? (
        <div className="glass-card p-12 rounded-3xl text-center space-y-4">
          <Utensils size={64} className="mx-auto text-gray-300 mb-4" />
          <h2 className="text-2xl font-bold text-gray-700">No orders yet</h2>
          <p className="text-gray-500">Looks like you haven't booked any tables or ordered food recently.</p>
          <Link to="/map" className="inline-block mt-4 bg-primary text-white px-6 py-3 rounded-xl font-bold hover:bg-primary-dark transition-all hover:-translate-y-1 shadow-md">
            Find a Restaurant
          </Link>
        </div>
      ) : (
        <div className="space-y-6">
          {orders.map((order) => {
            const hasFood = Boolean(order.items && order.items.length > 0);
            const isCancelled = order.status === 'cancelled';
            const remainingAmt = Number(
              order.remainingAmount ?? Math.max(0, (order.totalAmount || 0) - (order.advanceAmount || 0))
            );
            const canPayRemaining = order.status === 'served' && remainingAmt > 0 && order.paymentStatus !== 'paid';
            const canShowOptionalRef = order.hasQr && !['served', 'completed', 'cancelled'].includes(order.status);
            const canReview = ['served', 'completed'].includes(order.status) && !order.isReviewed;
            const steps = hasFood ? getProgressSteps(order) : [];
            const kitchenBadge = getKitchenDisplayStatus(order);

            return (
              <div key={order._id} className="glass-card p-6 rounded-3xl border border-gray-100 hover:border-orange-200 transition-colors shadow-sm">
                <div className="flex flex-col md:flex-row justify-between md:items-start gap-4 mb-4 border-b border-gray-100 pb-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-xl font-black text-gray-800">{order.restaurantId?.name || 'Unknown Restaurant'}</h2>
                      <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                        order.bookingFor === 'guest'
                          ? 'bg-purple-50 text-purple-700 border-purple-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}>
                        {order.bookingFor === 'guest' ? 'For Someone Else' : 'For Myself'}
                      </span>
                    </div>
                    <p className="text-sm text-gray-600 font-semibold">
                      Reservation: {formatDateTime(order.reservationStart || order.bookingTime)}
                    </p>
                    <p className="text-sm text-gray-500 font-medium">
                      Tables: {order.tableIds?.map(t => t.tableName).join(', ') || 'N/A'} • {order.numberOfPeople} People
                    </p>
                    {(order.recipient?.name || order.customerName) && (
                      <p className="text-xs text-gray-600">
                        Recipient: <strong>{order.recipient?.name || order.customerName}</strong>
                        {order.recipient?.email && ` · ${order.recipient.email}`}
                        {order.recipient?.maskedPhone && ` · ${order.recipient.maskedPhone}`}
                      </p>
                    )}
                    <p className={`text-xs font-bold pt-1 ${isCancelled ? 'text-red-600' : 'text-orange-600'}`}>
                      {getFriendlyOrderMessage(order)}
                    </p>
                    {!isCancelled && hasFood && order.status === 'confirmed' && (
                      <p className="text-[11px] text-gray-500">
                        Your restaurant will prepare your pre-ordered food according to your reservation schedule, helping reduce your waiting time.
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {getStatusBadge(order.status)}
                    {hasFood && (
                      <span className={`text-xs font-bold px-3 py-1 rounded-full border ${kitchenBadge.cls}`}>
                        Kitchen: {kitchenBadge.label}
                      </span>
                    )}
                    {canShowOptionalRef && (
                      <button
                        type="button"
                        onClick={() => openQrModal(order)}
                        className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 bg-slate-100 text-slate-700 border border-slate-200 rounded-full hover:bg-slate-200 transition-colors"
                      >
                        <QrCode size={14} /> Booking Pass
                      </button>
                    )}
                    {canReview && (
                      <button
                        type="button"
                        onClick={() => setReviewModal({ isOpen: true, bookingId: order._id, restaurantId: order.restaurantId?._id })}
                        className="text-xs font-bold px-3 py-1.5 bg-gradient-to-r from-orange-400 to-primary text-white rounded-full hover:scale-105 transition-all shadow-md shadow-orange-200"
                      >
                        ★ Leave Review
                      </button>
                    )}
                    {order.isReviewed && (
                      <span className="text-xs font-bold px-3 py-1.5 bg-gray-100 text-gray-500 rounded-full border border-gray-200">
                        Reviewed ✓
                      </span>
                    )}
                  </div>
                </div>

                {/* Live Food Preparation Stepper */}
                {!isCancelled && hasFood && (
                  <div className="mb-5 bg-slate-50 border border-slate-200/80 rounded-2xl p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <span className="text-xs font-black uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                        <Sparkles size={14} className="text-primary" /> Live Food Status
                      </span>
                      {order.recommendedPrepStartAt && order.kitchenStatus === 'scheduled' && (
                        <span className="text-[11px] font-semibold text-slate-500">
                          Recommended kitchen start: {new Date(order.recommendedPrepStartAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      {steps.map((step) => (
                        <div
                          key={step.key}
                          className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-2 transition-colors ${
                            step.done
                              ? 'bg-green-50 border-green-200 text-green-800'
                              : step.active
                              ? 'bg-orange-50 border-orange-300 text-orange-800'
                              : 'bg-white border-slate-200 text-slate-400'
                          }`}
                        >
                          <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] shrink-0 ${
                            step.done ? 'bg-green-600 text-white' : 'border border-current'
                          }`}>
                            {step.done ? '✓' : '○'}
                          </span>
                          <span className="leading-tight">{step.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid md:grid-cols-2 gap-6">
                  <div className="space-y-3">
                    <h3 className="text-sm font-bold text-gray-400 uppercase tracking-wider">Order Details</h3>
                    {hasFood ? (
                      <ul className="space-y-2">
                        {order.items.map((item, idx) => (
                          <li key={idx} className="flex items-center justify-between text-sm bg-gray-50 px-3 py-1.5 rounded-lg">
                            <div className="flex items-center">
                              <span className="font-bold text-gray-500 w-7">{item.quantity}x</span>
                              <span className="font-semibold text-gray-800">{item.name}</span>
                            </div>
                            {item.priceAtBooking !== undefined && (
                              <span className="text-xs font-semibold text-gray-500">
                                ₹{(Number(item.priceAtBooking) * Number(item.quantity)).toFixed(2)}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm text-gray-400 italic">Table reservation only</p>
                    )}

                    {order.specialInstructions && (
                      <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs">
                        <p className="font-bold text-amber-900">Special Kitchen Instructions:</p>
                        <p className="text-amber-800 mt-0.5">{order.specialInstructions}</p>
                        <p className="text-[10px] text-amber-700 mt-1">
                          Shared with kitchen staff; please inform staff directly for severe food allergies.
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="bg-gray-50 p-4 rounded-2xl flex flex-col justify-between border border-gray-100 space-y-3">
                    <div className="space-y-2">
                      <div className="flex justify-between items-center">
                        <span className="text-gray-500 font-medium text-sm">Total Order Amount</span>
                        <span className="font-black text-lg text-gray-900">₹{(order.totalAmount || 0).toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-orange-600 font-bold text-sm">Advance Paid</span>
                        <span className="font-bold text-orange-600 bg-orange-100 px-2 py-0.5 rounded-lg text-sm">
                          ₹{(order.advanceAmount || 0).toFixed(2)}
                        </span>
                      </div>
                      <div className="flex justify-between items-center pt-1 border-t border-gray-200/70">
                        <span className="text-gray-700 font-bold text-sm">Remaining Balance</span>
                        {order.paymentStatus === 'paid' || remainingAmt <= 0 ? (
                          <span className="font-bold text-green-700 bg-green-100 px-2.5 py-0.5 rounded-lg text-xs">
                            ₹0.00 • Paid in Full ✓
                          </span>
                        ) : (
                          <span className="font-black text-slate-900 text-sm">₹{remainingAmt.toFixed(2)}</span>
                        )}
                      </div>
                    </div>

                    {paymentBanner && paymentBanner.bookingId === order._id && (
                      <div className={`text-xs font-bold p-2.5 rounded-xl border ${
                        paymentBanner.type === 'success'
                          ? 'bg-green-50 text-green-700 border-green-200'
                          : 'bg-red-50 text-red-700 border-red-200'
                      }`}>
                        {paymentBanner.text}
                      </div>
                    )}

                    {canPayRemaining && (
                      <button
                        type="button"
                        disabled={payingBookingId === order._id}
                        onClick={() => handlePayRemaining(order)}
                        className="w-full flex items-center justify-center gap-2 bg-slate-900 hover:bg-primary text-white font-bold py-2.5 px-4 rounded-xl text-sm transition-colors shadow-sm disabled:opacity-50"
                      >
                        <CreditCard size={16} />
                        {payingBookingId === order._id
                          ? 'Processing Balance...'
                          : `Pay Remaining Balance (₹${remainingAmt.toFixed(2)})`}
                      </button>
                    )}

                    <div className="text-xs text-gray-400 flex items-center gap-1 pt-1">
                      <Clock size={12} /> Booked on {new Date(order.createdAt).toLocaleDateString()} at {new Date(order.createdAt).toLocaleTimeString()}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Optional Booking Reference Pass Modal */}
      {qrModal.isOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md p-6 rounded-3xl relative shadow-2xl space-y-4 text-center">
            <button
              type="button"
              onClick={() => setQrModal((prev) => ({ ...prev, isOpen: false }))}
              className="absolute top-4 right-4 text-gray-400 hover:text-gray-800"
            >
              <XCircle size={24} />
            </button>

            <div>
              <p className="text-xs font-black uppercase tracking-widest text-primary">Optional Booking Reference</p>
              <h2 className="text-xl font-black text-gray-900 mt-1">{qrModal.restaurantName}</h2>
              <p className="text-xs text-gray-500 font-semibold mt-0.5">
                {qrModal.tableLabel} · {qrModal.guests} Guest(s) · Ref: {qrModal.bookingId}
              </p>
            </div>

            {qrModal.loading ? (
              <p className="py-12 text-sm font-semibold text-gray-500">Loading booking reference...</p>
            ) : qrModal.error ? (
              <div className="bg-red-50 border border-red-200 text-red-700 text-sm font-semibold p-4 rounded-xl">
                {qrModal.error}
              </div>
            ) : (
              <>
                <img
                  src={qrModal.qrDataUrl}
                  alt="ZeroWait Booking Reference"
                  className="w-56 h-56 mx-auto rounded-2xl border-2 border-orange-200 p-2 bg-white shadow-sm"
                />
                <p className="text-xs text-gray-600 font-medium leading-relaxed">
                  Use this booking pass together with the table QR when you arrive. Kitchen preparation starts only after successful table check-in.
                </p>

                <div className="flex flex-wrap justify-center gap-2">
                  {qrModal.qrPayload && qrModal.status === 'confirmed' && (
                    <button
                      type="button"
                      onClick={() => setScannerOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-green-600 text-white hover:bg-green-700"
                    >
                      <QrCode size={14} /> Scan at Table
                    </button>
                  )}
                  {qrModal.qrDataUrl && (
                    <a
                      href={qrModal.qrDataUrl}
                      download={`zerowait-booking-${qrModal.bookingId}.png`}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-slate-900 text-white hover:bg-slate-800"
                    >
                      <Download size={14} /> Download
                    </a>
                  )}
                  {qrModal.qrPayload && (
                    <button
                      type="button"
                      onClick={handleCopyPayload}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-gray-100 text-gray-700 hover:bg-gray-200"
                    >
                      {copiedPayload ? <Check size={14} className="text-green-600" /> : <Copy size={14} />}
                      {copiedPayload ? 'Copied' : 'Copy Code'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleResendQr}
                    disabled={resendingQr}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-orange-50 text-orange-700 border border-orange-200 hover:bg-orange-100 disabled:opacity-50"
                  >
                    <RefreshCw size={14} className={resendingQr ? 'animate-spin' : ''} />
                    {resendingQr ? 'Sending...' : 'Resend Confirmation'}
                  </button>
                  <button
                    type="button"
                    onClick={handleRegenerateQr}
                    disabled={regeneratingQr}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 disabled:opacity-50"
                  >
                    <RotateCw size={14} className={regeneratingQr ? 'animate-spin' : ''} />
                    {regeneratingQr ? 'Refreshing...' : 'Refresh Pass'}
                  </button>
                </div>

                {qrActionMsg && (
                  <p className="text-xs font-semibold text-orange-700 bg-orange-50 p-2 rounded-lg">{qrActionMsg}</p>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {scannerOpen && qrModal.qrPayload && (
        <TableCheckInScanner
          bookingId={qrModal.bookingId}
          bookingQrPayload={qrModal.qrPayload}
          onClose={() => setScannerOpen(false)}
          onSuccess={() => {
            setScannerOpen(false);
            setQrModal((prev) => ({
              ...prev,
              status: 'confirmed',
              isOpen: false,
            }));
            fetchOrders();
          }}
        />
      )}

      {/* Review Modal */}
      {reviewModal.isOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
          <div className="glass-card w-full max-w-md p-8 rounded-3xl relative animate-in fade-in zoom-in duration-300">
            <button
              type="button"
              onClick={() => setReviewModal({ isOpen: false, bookingId: null, restaurantId: null })}
              className="absolute top-4 right-4 text-gray-400 hover:text-gray-800 transition-colors"
            >
              <XCircle size={24} />
            </button>
            <h2 className="text-2xl font-black text-gray-800 mb-2">How was your meal?</h2>
            <p className="text-gray-500 text-sm mb-6">Leave a review for other customers to see.</p>

            {reviewError && (
              <div className="bg-red-50 text-red-600 text-sm font-bold p-3 rounded-xl mb-4 border border-red-100">{reviewError}</div>
            )}

            <form onSubmit={submitReview} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Rating</label>
                <div className="flex gap-2">
                  {[1, 2, 3, 4, 5].map(num => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => setRating(num)}
                      className={`text-3xl transition-transform hover:scale-110 ${rating >= num ? 'text-yellow-400' : 'text-gray-200'}`}
                    >
                      ★
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Comment (Optional)</label>
                <textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary min-h-[100px]"
                  placeholder="The food was amazing!"
                ></textarea>
              </div>
              <button
                type="submit"
                disabled={reviewLoading}
                className="w-full bg-primary text-white font-bold py-3 rounded-xl hover:bg-primary-dark transition-all shadow-md mt-4 disabled:opacity-50"
              >
                {reviewLoading ? 'Submitting...' : 'Submit Review'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
