import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CalendarCheck,
  CheckCircle,
  CreditCard,
  Eye,
  QrCode,
  Receipt,
  Search,
  ShoppingBag,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { DashboardEmptyState, StatusBadge } from './DashboardPrimitives';
import DigitalReceiptModal from '../booking/DigitalReceiptModal';
import { formatRefundBadge } from '@/lib/billing';

const REJECT_PRESETS = [
  'Fully booked for this time slot',
  'Kitchen unavailable for requested items',
  'Selected table under maintenance / private event',
  'Unable to accommodate requested party size',
];

function isSameLocalDay(value, refDate) {
  if (!value) return false;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return false;
  return (
    d.getFullYear() === refDate.getFullYear() &&
    d.getMonth() === refDate.getMonth() &&
    d.getDate() === refDate.getDate()
  );
}

function getBookingTables(booking) {
  if (Array.isArray(booking?.assignedTables) && booking.assignedTables.length > 0) {
    return booking.assignedTables;
  }
  const fromIds = Array.isArray(booking?.tableIds)
    ? booking.tableIds.filter((t) => t && typeof t === 'object' && t.tableName)
    : [];
  if (fromIds.length > 0) return fromIds;
  if (Array.isArray(booking?.tableSnapshots) && booking.tableSnapshots.length > 0) {
    return booking.tableSnapshots;
  }
  return [];
}

function formatDateOnly(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTimeOnly(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function RestaurantReservationsSection({
  bookings,
  tables = [],
  busyBookingId,
  statusMsg,
  statusError,
  onConfirmTable,
  onAcceptBooking,
  onRejectBooking,
  onMarkManualRefund,
  onOpenScanner,
  onUpdateStatus,
  onConfirmCounterPayment,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState('all');
  const [selectedBooking, setSelectedBooking] = useState(null);
  const [tableSelections, setTableSelections] = useState({});
  const [reassignBookingId, setReassignBookingId] = useState(null);
  const [rejectModal, setRejectModal] = useState({ booking: null, reason: '', error: '' });
  const [paymentModal, setPaymentModal] = useState({
    booking: null,
    paymentMethod: 'cash_collected',
    collectedAmount: '',
    completeReservation: true,
    error: '',
  });
  const [receiptBookingId, setReceiptBookingId] = useState(null);

  useEffect(() => {
    if (!selectedBooking) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setSelectedBooking(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedBooking]);

  const now = new Date();
  const startOfTodayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  const matchesFilter = (booking, mode) => {
    const approval = booking.approvalStatus || 'accepted';
    if (mode === 'all') return true;
    if (mode === 'pending_approval') {
      return approval === 'pending' && booking.status !== 'cancelled';
    }
    if (mode === 'accepted') {
      return approval === 'accepted' && booking.status !== 'cancelled';
    }
    if (mode === 'rejected') {
      return approval === 'rejected';
    }
    if (mode === 'awaiting_table') {
      return booking.status !== 'cancelled' && booking.tableConfirmationStatus === 'awaiting_confirmation';
    }
    const whenVal = booking.reservationStart || booking.bookingTime || booking.createdAt;
    if (mode === 'today') return isSameLocalDay(whenVal, now);
    if (mode === 'upcoming') {
      const ts = whenVal ? new Date(whenVal).getTime() : 0;
      return ['confirmed', 'preparing', 'ready'].includes(booking.status) && ts >= startOfTodayMs;
    }
    return booking.status === mode;
  };

  const filterTabs = [
    { id: 'all', label: 'All' },
    { id: 'pending_approval', label: 'Pending Approval' },
    { id: 'accepted', label: 'Accepted' },
    { id: 'rejected', label: 'Rejected' },
    { id: 'today', label: "Today's" },
    { id: 'upcoming', label: 'Upcoming' },
    { id: 'preparing', label: 'Preparing' },
    { id: 'ready', label: 'Ready' },
    { id: 'served', label: 'Served' },
    { id: 'completed', label: 'Completed' },
    { id: 'cancelled', label: 'Cancelled' },
  ];

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredBookings = bookings.filter((booking) => {
    if (!matchesFilter(booking, filterMode)) return false;
    if (!normalizedQuery) return true;

    const assigned = getBookingTables(booking);
    const haystack = [
      booking._id,
      booking.recipient?.name,
      booking.customerName,
      booking.recipient?.maskedPhone,
      booking.customerPhone,
      ...assigned.map((t) => t.tableName),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });

  // Sync selectedBooking with latest fetched status if details dialog is open
  const liveSelectedBooking = selectedBooking
    ? bookings.find((b) => b._id === selectedBooking._id) || selectedBooking
    : null;

  const getFinancials = (booking) => {
    const subtotal = Number(booking.subtotal || 0);
    const taxAmount = Number(booking.taxAmount || 0);
    const serviceChargeAmount = Number(booking.serviceChargeAmount || 0);
    const additionalChargesAmount = Number(booking.additionalChargesAmount || 0);
    const tipAmount = Number(booking.tipAmount || 0);
    const total = Number(booking.totalAmount || 0);
    const advance = Number(booking.advanceAmount || 0);
    const finalCollected = Number(booking.finalCollectedAmount || 0);
    const overpaid = Number(booking.overpaidAmount || 0);
    const remaining = Number(
      booking.remainingAmount ?? Math.max(0, total - advance - finalCollected)
    );
    const isSettled = booking.paymentStatus === 'paid' || remaining <= 0;
    return {
      subtotal,
      taxAmount,
      serviceChargeAmount,
      additionalChargesAmount,
      tipAmount,
      total,
      advance,
      finalCollected,
      overpaid,
      remaining,
      isSettled,
    };
  };

  const openPaymentCollection = (booking) => {
    const { remaining } = getFinancials(booking);
    setPaymentModal({
      booking,
      paymentMethod: 'cash_collected',
      collectedAmount: remaining.toFixed(2),
      completeReservation: true,
      error: '',
    });
  };

  const handleSubmitManualPayment = async (e) => {
    e.preventDefault();
    if (!paymentModal.booking || !onConfirmCounterPayment) return;
    const { remaining } = getFinancials(paymentModal.booking);
    const amt = Number(paymentModal.collectedAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setPaymentModal((p) => ({ ...p, error: 'Collected amount must be greater than zero.' }));
      return;
    }
    if (amt > remaining + 0.01) {
      setPaymentModal((p) => ({
        ...p,
        error: `Collected amount cannot exceed remaining balance (₹${remaining.toFixed(2)}).`,
      }));
      return;
    }
    const ok = await onConfirmCounterPayment(
      paymentModal.booking._id,
      paymentModal.completeReservation,
      paymentModal.paymentMethod,
      amt
    );
    if (ok) {
      setPaymentModal({
        booking: null,
        paymentMethod: 'cash_collected',
        collectedAmount: '',
        completeReservation: true,
        error: '',
      });
    }
  };

  const handleSubmitReject = async (e) => {
    e.preventDefault();
    if (!rejectModal.booking || !onRejectBooking) return;
    const cleanReason = rejectModal.reason.trim();
    if (!cleanReason) {
      setRejectModal((p) => ({ ...p, error: 'Please select or enter a rejection reason.' }));
      return;
    }
    const ok = await onRejectBooking(rejectModal.booking._id, cleanReason);
    if (ok) {
      setRejectModal({ booking: null, reason: '', error: '' });
    }
  };

  return (
    <div className="space-y-5">
      {/* Search & Filters Card */}
      <section className="rp-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--rp-text-secondary)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by customer name, booking ID, phone, or table..."
              aria-label="Search reservations"
              className="w-full pl-10 pr-8 py-2.5 rounded-xl border border-[var(--rp-border)] bg-white text-sm text-[var(--rp-text)] placeholder-[var(--rp-text-secondary)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-[var(--rp-text-secondary)] hover:text-[var(--rp-text)]"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenScanner && (
              <button
                type="button"
                onClick={onOpenScanner}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg rp-btn-primary text-xs font-semibold"
              >
                <QrCode size={14} /> Scan Customer QR
              </button>
            )}
            <p className="text-xs font-medium text-[var(--rp-text-secondary)]">
              Showing <span className="font-bold text-[var(--rp-text)]">{filteredBookings.length}</span> of {bookings.length} reservations
            </p>
          </div>
        </div>

        {/* Simple Filter Pills */}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter reservations by status">
          {filterTabs.map((tab) => {
            const count = bookings.filter((b) => matchesFilter(b, tab.id)).length;
            const active = filterMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--rp-primary-soft)',
                        color: 'var(--rp-primary-hover)',
                        borderColor: 'var(--rp-primary-border)',
                      }
                    : {
                        backgroundColor: '#FFFFFF',
                        color: 'var(--rp-text-secondary)',
                        borderColor: 'var(--rp-border)',
                      }
                }
              >
                {tab.label} ({count})
              </button>
            );
          })}
        </div>
      </section>

      {statusMsg && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold border bg-[#F0FDF4] border-[#BBF7D0] text-[#16A34A]">
          <CheckCircle size={17} className="shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}
      {statusError && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold border bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]">
          <AlertCircle size={17} className="shrink-0" />
          <span>{statusError}</span>
        </div>
      )}

      {/* Reservations List */}
      {filteredBookings.length === 0 ? (
        <section className="rp-card p-6">
          <DashboardEmptyState
            icon={CalendarCheck}
            title="No matching reservations found."
            description={
              searchQuery || filterMode !== 'all'
                ? 'Try clearing your search input or selecting All reservations.'
                : 'Confirmed table bookings and food pre-orders will appear here.'
            }
            actionLabel={searchQuery || filterMode !== 'all' ? 'Reset Filters' : undefined}
            onAction={
              searchQuery || filterMode !== 'all'
                ? () => {
                    setSearchQuery('');
                    setFilterMode('all');
                  }
                : undefined
            }
          />
        </section>
      ) : (
        <div className="space-y-3">
          {filteredBookings.map((booking) => {
            const customerName = booking.recipient?.name || booking.customerName || 'Guest';
            const whenVal = booking.reservationStart || booking.bookingTime || booking.createdAt;
            const assignedTables = getBookingTables(booking);
            const tableNamesLabel = assignedTables.length > 0
              ? assignedTables.map((t) => t.tableName).join(' + ')
              : 'Waiting confirmation';
            const combinedSeats = assignedTables.reduce((s, t) => s + Number(t.seats || 0), 0);
            const { total, advance, tipAmount, remaining, isSettled } = getFinancials(booking);
            const items = Array.isArray(booking.items) ? booking.items : [];
            const isBusy = busyBookingId === booking._id;
            const approval = booking.approvalStatus || 'accepted';
            const isPendingApproval = approval === 'pending' && booking.status !== 'cancelled';
            const isRejected = approval === 'rejected';
            const needsTableConfirmation =
              booking.status !== 'cancelled' &&
              booking.status !== 'completed' &&
              booking.tableConfirmationStatus === 'awaiting_confirmation';
            const isCheckedIn = booking.checkInStatus === 'checked_in';
            const showTableAssignPanel =
              (isPendingApproval || needsTableConfirmation || reassignBookingId === booking._id) &&
              !['cancelled', 'served', 'completed'].includes(booking.status);
            const chosenIds =
              tableSelections[booking._id] ??
              assignedTables.map((t) => t._id).filter(Boolean);
            const chosenTables = tables.filter((t) => chosenIds.includes(t._id));
            const chosenSeats = chosenTables.reduce((s, t) => s + Number(t.seats || 0), 0);
            const canSubmitTableConfirm =
              chosenTables.length > 0 && chosenSeats >= Number(booking.numberOfPeople || 1);
            const refundMeta = formatRefundBadge(booking.refundStatus);
            const canCompleteManualRefund =
              isRejected && ['manual_refund_required', 'refund_failed'].includes(booking.refundStatus);

            const togglePickTable = (tableId) => {
              setTableSelections((prev) => {
                const current = prev[booking._id] ?? assignedTables.map((t) => t._id).filter(Boolean);
                const next = current.includes(tableId)
                  ? current.filter((id) => id !== tableId)
                  : [...current, tableId];
                return { ...prev, [booking._id]: next };
              });
            };

            return (
              <article
                key={booking._id}
                className={`rp-card p-4 sm:p-5 space-y-3 ${
                  isPendingApproval || needsTableConfirmation
                    ? 'border-l-4 border-l-[#F97316] bg-[#FFFDF9]'
                    : isRejected
                    ? 'border-l-4 border-l-[#DC2626] bg-[#FFF9F9]'
                    : ''
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                  {/* Left Summary */}
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-[var(--rp-text)] truncate">
                        {customerName}
                      </h3>
                      <span className="text-[11px] font-mono text-[var(--rp-text-secondary)]">
                        #{String(booking._id).slice(-6)}
                      </span>
                      <StatusBadge status={booking.status} />
                      {isPendingApproval ? (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#FFF7ED] text-[#C2410C] border border-[#FED7AA]">
                          Pending Restaurant Approval
                        </span>
                      ) : isRejected ? (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA]">
                          Rejected
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#F0FDF4] text-[#16A34A] border border-[#BBF7D0]">
                          Accepted
                        </span>
                      )}
                      {isCheckedIn && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#F0FDF4] text-[#16A34A] border border-[#BBF7D0]">
                          Seated / Checked In
                        </span>
                      )}
                      {booking.bookingFor === 'guest' && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#F3E8FF] text-[#7E22CE] border border-[#E9D5FF]">
                          Guest Booking
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--rp-text-secondary)]">
                      <span>{formatDateOnly(whenVal)} · {formatTimeOnly(whenVal)}</span>
                      <span className="inline-flex items-center gap-1 font-medium text-[var(--rp-text)]">
                        <Users size={13} /> {booking.numberOfPeople} Guest{Number(booking.numberOfPeople) === 1 ? '' : 's'}
                      </span>
                      <span className="font-semibold text-[var(--rp-text)]">
                        Tables: {tableNamesLabel}
                        {combinedSeats > 0 ? ` (${combinedSeats} seats)` : ''}
                      </span>
                    </div>

                    {items.length > 0 && (
                      <p className="text-xs text-[var(--rp-text-secondary)] flex items-center gap-1.5">
                        <ShoppingBag size={13} className="text-[#F97316] shrink-0" />
                        <span className="truncate">
                          {items.map((it) => `${it.quantity}x ${it.name}`).join(', ')}
                        </span>
                      </p>
                    )}

                    {booking.specialInstructions && (
                      <p className="text-xs px-2.5 py-1.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] inline-block">
                        Note: {booking.specialInstructions}
                      </p>
                    )}
                  </div>

                  {/* Right Financials & Details CTA */}
                  <div className="flex sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-2 shrink-0">
                    <div className="text-left lg:text-right text-xs space-y-0.5">
                      <p className="font-bold text-[var(--rp-text)] text-sm">
                        Total: ₹{total.toFixed(2)}
                        {tipAmount > 0 ? <span className="text-xs text-[#16A34A] font-semibold ml-1">(incl. ₹{tipAmount.toFixed(0)} tip)</span> : null}
                      </p>
                      <p className="text-[var(--rp-text-secondary)]">
                        Advance: ₹{advance.toFixed(2)} ·{' '}
                        <span className={isSettled ? 'text-[#16A34A] font-semibold' : 'text-[#DC2626] font-semibold'}>
                          {isSettled ? 'Balance Paid' : `Due: ₹${remaining.toFixed(2)}`}
                        </span>
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setReceiptBookingId(booking._id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[var(--rp-border)] bg-white text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)] transition-colors"
                      >
                        <Receipt size={14} className="text-[#F97316]" /> Receipt
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedBooking(booking)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[var(--rp-border)] bg-white text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)] transition-colors"
                      >
                        <Eye size={14} /> Details
                      </button>
                    </div>
                  </div>
                </div>

                {isRejected && (
                  <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs space-y-1.5">
                    {booking.rejectionReason && (
                      <p className="text-[#7F1D1D]">
                        <strong>Rejection Reason:</strong> {booking.rejectionReason}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`font-bold px-2.5 py-0.5 rounded-full border ${refundMeta.cls}`}>
                          {refundMeta.label}
                          {Number(booking.refundAmount || 0) > 0 ? ` · ₹${Number(booking.refundAmount).toFixed(2)}` : ''}
                        </span>
                        {booking.refundNote && <span className="text-[#7F1D1D]">{booking.refundNote}</span>}
                      </div>
                      {canCompleteManualRefund && onMarkManualRefund && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onMarkManualRefund(booking._id)}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-900 text-white hover:bg-[#16A34A] disabled:opacity-50"
                        >
                          Mark Manual Refund Completed
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Pending Approval / Table Assignment Controls */}
                {showTableAssignPanel && (onAcceptBooking || onConfirmTable) && (
                  <div className="p-3.5 rounded-xl border border-[#FED7AA] bg-[#FFF7ED]/70 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-bold text-[#9A3412]">
                        {isPendingApproval
                          ? `Pending Order — Assign Table(s) for ${booking.numberOfPeople} Guest(s) & Accept or Reject:`
                          : needsTableConfirmation
                          ? `Assign Table(s) for ${booking.numberOfPeople} Guest(s):`
                          : 'Reassign Table(s):'}
                      </p>
                      <div className="flex items-center gap-2">
                        {tables.length > 0 && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              const open = tables.filter((t) => t.operationalStatus !== 'unavailable' && t.operationalStatus !== 'occupied');
                              const single = [...open].filter((t) => Number(t.seats || 0) >= Number(booking.numberOfPeople || 1)).sort((a, b) => Number(a.seats || 0) - Number(b.seats || 0))[0];
                              if (single) {
                                setTableSelections((prev) => ({ ...prev, [booking._id]: [single._id] }));
                                return;
                              }
                              const sorted = [...open].sort((a, b) => Number(b.seats || 0) - Number(a.seats || 0));
                              const pick = [];
                              let total = 0;
                              for (const t of sorted) {
                                if (total >= Number(booking.numberOfPeople || 1)) break;
                                pick.push(t._id);
                                total += Number(t.seats || 0);
                              }
                              if (pick.length > 0) setTableSelections((prev) => ({ ...prev, [booking._id]: pick }));
                            }}
                            className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white text-[#C2410C] border border-[#FED7AA] hover:bg-[#FFF7ED]"
                          >
                            Auto-Pick Available
                          </button>
                        )}
                        <span className={`text-[11px] font-semibold ${canSubmitTableConfirm ? 'text-[#16A34A]' : 'text-[#C2410C]'}`}>
                          Selected: {chosenTables.length > 0 ? chosenTables.map((t) => t.tableName).join(' + ') : 'None'} ({chosenSeats}/{booking.numberOfPeople} seats)
                        </span>
                      </div>
                    </div>

                    {tables.length === 0 ? (
                      <p className="text-xs text-[#DC2626] font-semibold">
                        Add at least one table in the Tables section first.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {tables.map((tbl) => {
                          const picked = chosenIds.includes(tbl._id);
                          const isUnavail = tbl.operationalStatus === 'unavailable';
                          return (
                            <button
                              key={tbl._id}
                              type="button"
                              disabled={isBusy || isUnavail}
                              onClick={() => togglePickTable(tbl._id)}
                              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-40"
                              style={
                                picked
                                  ? { backgroundColor: '#F97316', color: '#FFFFFF', borderColor: '#EA580C' }
                                  : { backgroundColor: '#FFFFFF', color: '#18181B', borderColor: '#E4E4E7' }
                              }
                            >
                              {tbl.tableName} ({tbl.seats} ch{tbl.operationalStatus === 'occupied' ? ' · Occupied' : tbl.operationalStatus === 'reserved' ? ' · Reserved' : ''})
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {isPendingApproval && onAcceptBooking ? (
                        <>
                          <button
                            type="button"
                            disabled={isBusy || !canSubmitTableConfirm}
                            onClick={async () => {
                              await onAcceptBooking(booking._id, chosenIds);
                            }}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#16A34A] text-white hover:bg-[#15803D] disabled:opacity-50"
                          >
                            <CheckCircle size={13} /> {isBusy ? 'Processing...' : (assignedTables.length === 0 ? 'Assign Table(s) & Accept' : 'Accept & Unlock Kitchen')}
                          </button>
                          {onRejectBooking && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setRejectModal({ booking, reason: REJECT_PRESETS[0], error: '' })}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2] disabled:opacity-50"
                            >
                              <XCircle size={13} /> Reject Reservation
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={isBusy || !canSubmitTableConfirm}
                            onClick={async () => {
                              const ok = await onConfirmTable(booking._id, chosenIds);
                              if (ok) setReassignBookingId(null);
                            }}
                            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#16A34A] text-white hover:bg-[#15803D] disabled:opacity-50"
                          >
                            {isBusy ? 'Confirming...' : 'Confirm Table & Send to Customer'}
                          </button>
                          {!needsTableConfirmation && (
                            <button
                              type="button"
                              onClick={() => setReassignBookingId(null)}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-[var(--rp-border)] bg-white text-[var(--rp-text)]"
                            >
                              Cancel Edit
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}

                {/* Supported Status Actions */}
                {booking.status !== 'cancelled' && booking.status !== 'completed' && !isPendingApproval && (
                  <div className="flex flex-wrap gap-2 pt-3 border-t border-[var(--rp-border)]">
                    {!needsTableConfirmation && !isCheckedIn && booking.status === 'confirmed' && onConfirmTable && reassignBookingId !== booking._id && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setReassignBookingId(booking._id)}
                        className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-[var(--rp-border)] bg-white text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)] disabled:opacity-50"
                      >
                        Change Table
                      </button>
                    )}
                    {booking.status === 'served' && !isSettled && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openPaymentCollection(booking)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#18181B] text-white hover:bg-[#EA580C] transition-colors disabled:opacity-50"
                      >
                        <CreditCard size={13} /> Collect Final Payment
                      </button>
                    )}
                    {booking.status === 'served' && isSettled && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onUpdateStatus(booking._id, 'completed')}
                        className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#16A34A] text-white hover:bg-[#15803D] transition-colors disabled:opacity-50"
                      >
                        Complete Reservation
                      </button>
                    )}
                    {booking.status === 'confirmed' && items.length === 0 && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onUpdateStatus(booking._id, 'served')}
                        className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] text-[#16A34A] hover:bg-[#DCFCE7] transition-colors disabled:opacity-50"
                      >
                        Mark Seated / Served
                      </button>
                    )}
                    {booking.status !== 'served' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onUpdateStatus(booking._id, 'cancelled')}
                        className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2] transition-colors disabled:opacity-50"
                      >
                        Cancel Reservation
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Reservation Details Modal */}
      {liveSelectedBooking && (() => {
        const b = liveSelectedBooking;
        const customerName = b.recipient?.name || b.customerName || 'Guest';
        const whenVal = b.reservationStart || b.bookingTime || b.createdAt;
        const assignedTables = getBookingTables(b);
        const combinedSeats = assignedTables.reduce((s, t) => s + Number(t.seats || 0), 0);
        const items = Array.isArray(b.items) ? b.items : [];
        const {
          subtotal,
          taxAmount,
          serviceChargeAmount,
          additionalChargesAmount,
          tipAmount,
          total,
          advance,
          finalCollected,
          overpaid,
          remaining,
          isSettled,
        } = getFinancials(b);
        const additionalList = Array.isArray(b.billingSnapshot?.additionalCharges)
          ? b.billingSnapshot.additionalCharges
          : [];
        const isBusy = busyBookingId === b._id;

        return (
          <div
            className="fixed inset-0 z-50 bg-zinc-950/45 backdrop-blur-[1px] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rp-res-detail-title"
          >
            <div className="bg-white border border-[var(--rp-border)] rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 shadow-xl space-y-5">
              <div className="flex items-start justify-between gap-3 border-b border-[var(--rp-border)] pb-4">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 id="rp-res-detail-title" className="text-lg font-bold text-[var(--rp-text)]">
                      Reservation Details
                    </h3>
                    <StatusBadge status={b.status} />
                  </div>
                  <p className="text-xs font-mono text-[var(--rp-text-secondary)] mt-1">
                    Booking ID: {b._id}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedBooking(null)}
                  aria-label="Close reservation details"
                  className="p-1.5 rounded-lg text-[var(--rp-text-secondary)] hover:bg-[var(--rp-muted-surface)]"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Customer & Reservation Info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-[var(--rp-bg)] border border-[var(--rp-border)] space-y-1">
                  <p className="font-semibold text-[var(--rp-text-secondary)] uppercase">Customer</p>
                  <p className="text-sm font-bold text-[var(--rp-text)]">{customerName}</p>
                  <p className="text-[var(--rp-text-secondary)]">
                    Type: {b.bookingFor === 'guest' ? 'Booked for Guest' : 'Self Booking'}
                  </p>
                  <p className="text-[var(--rp-text-secondary)]">
                    Guests: {b.numberOfPeople}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-[var(--rp-bg)] border border-[var(--rp-border)] space-y-1">
                  <p className="font-semibold text-[var(--rp-text-secondary)] uppercase">Schedule &amp; Tables</p>
                  <p className="font-semibold text-[var(--rp-text)]">
                    {formatDateOnly(whenVal)} · {formatTimeOnly(whenVal)}
                  </p>
                  <p className="text-[var(--rp-text)] font-medium">
                    {assignedTables.length > 0
                      ? assignedTables.map((t) => `${t.tableName}${t.seats ? ` (${t.seats} chairs)` : ''}`).join(' + ')
                      : 'Table unassigned'}
                  </p>
                  {combinedSeats > 0 && (
                    <p className="text-[var(--rp-text-secondary)]">
                      Combined capacity: {combinedSeats} seats
                    </p>
                  )}
                </div>
              </div>

              {/* Pre-ordered Food */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--rp-text-secondary)]">
                  Pre-Ordered Food ({items.length})
                </h4>
                {items.length === 0 ? (
                  <p className="text-xs text-[var(--rp-text-secondary)] p-3 rounded-xl bg-[var(--rp-bg)] border border-[var(--rp-border)]">
                    Table-only reservation (no pre-ordered food items).
                  </p>
                ) : (
                  <div className="rounded-xl border border-[var(--rp-border)] divide-y divide-[var(--rp-border)]">
                    {items.map((item, idx) => (
                      <div key={idx} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                        <div>
                          <span className="font-bold text-[var(--rp-text)] mr-1.5">{item.quantity}×</span>
                          <span className="font-medium text-[var(--rp-text)]">{item.name}</span>
                        </div>
                        <span className="font-semibold text-[var(--rp-text)]">
                          ₹{(Number(item.priceAtBooking || 0) * Number(item.quantity || 1)).toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Special Instructions */}
              {b.specialInstructions && (
                <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs">
                  <p className="font-semibold text-[#92400E] uppercase mb-0.5">Special Instructions</p>
                  <p className="text-[#78350F]">{b.specialInstructions}</p>
                </div>
              )}

              {/* Payment Breakdown */}
              <div className="p-3.5 rounded-xl bg-[var(--rp-bg)] border border-[var(--rp-border)] text-xs space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-[var(--rp-text-secondary)]">Payment Status</span>
                  <span className="font-bold uppercase text-[var(--rp-text)]">{b.paymentStatus || 'partial'}</span>
                </div>
                {subtotal > 0 && (
                  <div className="flex justify-between text-[var(--rp-text-secondary)]">
                    <span>Food Subtotal</span>
                    <span>₹{subtotal.toFixed(2)}</span>
                  </div>
                )}
                {taxAmount > 0 && (
                  <div className="flex justify-between text-[var(--rp-text-secondary)]">
                    <span>GST</span>
                    <span>₹{taxAmount.toFixed(2)}</span>
                  </div>
                )}
                {serviceChargeAmount > 0 && (
                  <div className="flex justify-between text-[var(--rp-text-secondary)]">
                    <span>Service Charge</span>
                    <span>₹{serviceChargeAmount.toFixed(2)}</span>
                  </div>
                )}
                {additionalChargesAmount > 0 && additionalList.map((ch, idx) => (
                  <div key={idx} className="flex justify-between text-[var(--rp-text-secondary)]">
                    <span>{ch.name}</span>
                    <span>₹{Number(ch.amount || 0).toFixed(2)}</span>
                  </div>
                ))}
                {tipAmount > 0 && (
                  <div className="flex justify-between text-[#16A34A] font-medium">
                    <span>Optional Customer Tip (Untaxed)</span>
                    <span>₹{tipAmount.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-sm text-[var(--rp-text)] pt-1 border-t border-[var(--rp-border)]">
                  <span>Total Amount</span>
                  <span>₹{total.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-[#16A34A] font-semibold">
                  <span>Advance Paid</span>
                  <span>₹{advance.toFixed(2)}</span>
                </div>
                {finalCollected > 0 && (
                  <div className="flex justify-between text-[#16A34A] font-semibold">
                    <span>Final Settlement Collected</span>
                    <span>₹{finalCollected.toFixed(2)}</span>
                  </div>
                )}
                {overpaid > 0 && (
                  <div className="flex justify-between text-[#D97706] font-semibold">
                    <span>Overpayment Recorded</span>
                    <span>₹{overpaid.toFixed(2)}</span>
                  </div>
                )}
                <div className={`flex justify-between font-semibold ${isSettled ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
                  <span>Remaining Balance</span>
                  <span>{isSettled ? 'Settled (₹0.00)' : `₹${remaining.toFixed(2)}`}</span>
                </div>
              </div>

              {/* Modal Actions */}
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--rp-border)]">
                <button
                  type="button"
                  onClick={() => setReceiptBookingId(b._id)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-xl border border-[var(--rp-border)] bg-white text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)]"
                >
                  <Receipt size={14} className="text-[#F97316]" /> View / PDF Receipt
                </button>
                {b.status === 'served' && !isSettled && (b.approvalStatus || 'accepted') === 'accepted' && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setSelectedBooking(null);
                      openPaymentCollection(b);
                    }}
                    className="text-xs font-semibold px-3.5 py-2 rounded-xl bg-[#18181B] text-white hover:bg-[#EA580C] disabled:opacity-50"
                  >
                    Collect Final Payment
                  </button>
                )}
                {b.status === 'served' && isSettled && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onUpdateStatus(b._id, 'completed')}
                    className="text-xs font-semibold px-3.5 py-2 rounded-xl bg-[#16A34A] text-white hover:bg-[#15803D] disabled:opacity-50"
                  >
                    Complete Reservation
                  </button>
                )}
                {b.status === 'confirmed' && items.length === 0 && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onUpdateStatus(b._id, 'served')}
                    className="text-xs font-semibold px-3.5 py-2 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] text-[#16A34A] hover:bg-[#DCFCE7] disabled:opacity-50"
                  >
                    Mark Seated / Served
                  </button>
                )}
                {!['served', 'completed', 'cancelled'].includes(b.status) && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onUpdateStatus(b._id, 'cancelled')}
                    className="text-xs font-semibold px-3.5 py-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2] disabled:opacity-50"
                  >
                    Cancel Reservation
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedBooking(null)}
                  className="text-xs font-semibold px-3.5 py-2 rounded-xl border border-[var(--rp-border)] bg-white text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Reject Reservation Modal */}
      {rejectModal.booking && (
        <div className="fixed inset-0 z-50 bg-zinc-950/45 backdrop-blur-[1px] flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitReject}
            className="bg-white border border-[var(--rp-border)] rounded-2xl w-full max-w-md p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[#DC2626]">Reject Reservation Request</h3>
                <p className="text-xs text-[var(--rp-text-secondary)] mt-0.5">
                  Tables will be freed immediately and any advance payment will be marked for refund.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRejectModal({ booking: null, reason: '', error: '' })}
                className="p-1 rounded-lg text-[var(--rp-text-secondary)] hover:bg-[var(--rp-muted-surface)]"
              >
                <X size={17} />
              </button>
            </div>

            {rejectModal.error && (
              <div className="p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs font-semibold text-[#DC2626]">
                {rejectModal.error}
              </div>
            )}

            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase text-[var(--rp-text-secondary)]">Quick Reasons</p>
              <div className="flex flex-wrap gap-1.5">
                {REJECT_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRejectModal((p) => ({ ...p, reason: preset, error: '' }))}
                    className={`px-2.5 py-1 rounded-lg text-xs border transition-colors ${
                      rejectModal.reason === preset
                        ? 'bg-[#FEF2F2] border-[#DC2626] text-[#DC2626] font-semibold'
                        : 'bg-white border-[var(--rp-border)] text-[var(--rp-text)]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-[var(--rp-text-secondary)] mb-1">
                Reason Shown to Customer *
              </label>
              <textarea
                rows={3}
                maxLength={300}
                required
                value={rejectModal.reason}
                onChange={(e) => setRejectModal((p) => ({ ...p, reason: e.target.value, error: '' }))}
                placeholder="Explain clearly why this request cannot be accommodated..."
                className="w-full px-3 py-2 border border-[var(--rp-border)] rounded-xl text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--rp-border)]">
              <button
                type="button"
                onClick={() => setRejectModal({ booking: null, reason: '', error: '' })}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-[var(--rp-border)] bg-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyBookingId === rejectModal.booking._id}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#DC2626] text-white hover:bg-[#B91C1C] disabled:opacity-50"
              >
                {busyBookingId === rejectModal.booking._id ? 'Rejecting...' : 'Confirm Rejection'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manual Final Payment Collection Modal */}
      {paymentModal.booking && (
        <div className="fixed inset-0 z-50 bg-zinc-950/45 backdrop-blur-[1px] flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitManualPayment}
            className="bg-white border border-[var(--rp-border)] rounded-2xl w-full max-w-md p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[var(--rp-text)]">Record Manual Final Settlement</h3>
                <p className="text-xs text-[var(--rp-text-secondary)] mt-0.5">
                  Manual confirmation at the restaurant — does not charge a live card online.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setPaymentModal({
                    booking: null,
                    paymentMethod: 'cash_collected',
                    collectedAmount: '',
                    completeReservation: true,
                    error: '',
                  })
                }
                className="p-1 rounded-lg text-[var(--rp-text-secondary)] hover:bg-[var(--rp-muted-surface)]"
              >
                <X size={17} />
              </button>
            </div>

            {paymentModal.error && (
              <div className="p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs font-semibold text-[#DC2626]">
                {paymentModal.error}
              </div>
            )}

            <div>
              <label className="block text-[11px] font-bold uppercase text-[var(--rp-text-secondary)] mb-1">
                Collection Method
              </label>
              <select
                value={paymentModal.paymentMethod}
                onChange={(e) => setPaymentModal((p) => ({ ...p, paymentMethod: e.target.value, error: '' }))}
                className="w-full px-3 py-2 border border-[var(--rp-border)] rounded-xl text-sm bg-white"
              >
                <option value="cash_collected">Cash Collected</option>
                <option value="upi_collected">UPI Collected</option>
                <option value="card_collected">Card Collected (POS Terminal)</option>
                <option value="other_manual">Other Manual Payment</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-[var(--rp-text-secondary)] mb-1">
                Collected Amount (₹)
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={paymentModal.collectedAmount}
                onChange={(e) => setPaymentModal((p) => ({ ...p, collectedAmount: e.target.value, error: '' }))}
                className="w-full px-3 py-2 border border-[var(--rp-border)] rounded-xl text-sm"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--rp-text)] cursor-pointer">
              <input
                type="checkbox"
                checked={paymentModal.completeReservation}
                onChange={(e) =>
                  setPaymentModal((p) => ({ ...p, completeReservation: e.target.checked }))
                }
                className="w-4 h-4 accent-[#F97316]"
              />
              Mark reservation Completed &amp; release reserved tables once settled
            </label>

            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--rp-border)]">
              <button
                type="button"
                onClick={() =>
                  setPaymentModal({
                    booking: null,
                    paymentMethod: 'cash_collected',
                    collectedAmount: '',
                    completeReservation: true,
                    error: '',
                  })
                }
                className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-[var(--rp-border)] bg-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyBookingId === paymentModal.booking._id}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#16A34A] text-white hover:bg-[#15803D] disabled:opacity-50"
              >
                {busyBookingId === paymentModal.booking._id ? 'Recording...' : 'Confirm & Settle'}
              </button>
            </div>
          </form>
        </div>
      )}

      <DigitalReceiptModal
        isOpen={Boolean(receiptBookingId)}
        bookingId={receiptBookingId}
        onClose={() => setReceiptBookingId(null)}
      />
    </div>
  );
}

