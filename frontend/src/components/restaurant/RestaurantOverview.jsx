import {
  AlertCircle,
  ArrowRight,
  CalendarCheck,
  ChefHat,
  Clock,
  Grid,
  Store,
  Users,
  Utensils,
} from 'lucide-react';
import {
  DashboardEmptyState,
  DashboardSection,
  DashboardSkeleton,
  DashboardStatCard,
  StatusBadge,
} from './DashboardPrimitives';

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

function getInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'G';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatReservationWhen(value) {
  if (!value) return 'Scheduled time unavailable';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'Scheduled time unavailable';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function summarizePreOrder(items = []) {
  if (!Array.isArray(items) || items.length === 0) return 'Table reservation only';
  const totalCount = items.reduce((sum, item) => sum + Number(item?.quantity || 1), 0);
  const firstItem = items[0]?.name ? ` (${items[0].name}${items.length > 1 ? ` +${items.length - 1}` : ''})` : '';
  return `${totalCount} pre-ordered item${totalCount === 1 ? '' : 's'}${firstItem}`;
}

export default function RestaurantOverview({
  restaurant,
  bookings,
  kitchenQueue,
  tables,
  loading,
  loadError,
  refreshError,
  onRetry,
  onNavigate,
  onUpdateWaitTime,
}) {
  const today = new Date();

  const todayBookings = bookings.filter((b) =>
    isSameLocalDay(b.reservationStart || b.bookingTime || b.createdAt, today)
  );
  const todayNonCancelled = todayBookings.filter((b) => b.status !== 'cancelled');
  const todayCancelledCount = todayBookings.length - todayNonCancelled.length;

  const dueCount = kitchenQueue.filter(
    (b) => b.kitchenCategory === 'due_for_preparation' || (b.kitchenStatus === 'scheduled' && b.isDueForPreparation)
  ).length;
  const scheduledCount = kitchenQueue.filter(
    (b) => b.kitchenCategory === 'upcoming' || (b.kitchenStatus === 'scheduled' && !b.isDueForPreparation)
  ).length;
  const preparingCount = kitchenQueue.filter(
    (b) => b.status === 'preparing' || b.kitchenStatus === 'preparing'
  ).length;
  const readyCount = kitchenQueue.filter(
    (b) => b.status === 'ready' || b.kitchenStatus === 'ready'
  ).length;
  const servedCount = bookings.filter(
    (b) => (b.status === 'served' || b.kitchenStatus === 'served') && b.status !== 'completed'
  ).length;
  const activeKitchenCount = dueCount + scheduledCount + preparingCount + readyCount;

  const getTableOpStatus = (tbl) =>
    tbl?.operationalStatus || (tbl?.isAvailable ? 'available' : 'unavailable');
  const availableTablesCount = tables.filter((t) => getTableOpStatus(t) === 'available').length;
  const occupiedTablesCount = tables.filter((t) => getTableOpStatus(t) === 'occupied').length;
  const reservedTablesCount = tables.filter((t) => getTableOpStatus(t) === 'reserved').length;

  // Upcoming active bookings first, followed by recent bookings (up to 5 rows)
  const activeStatuses = new Set(['confirmed', 'preparing', 'ready', 'served']);
  const pendingApprovalCount = bookings.filter(
    (b) => b.approvalStatus === 'pending' && b.status !== 'cancelled'
  ).length;
  const sortedPreview = [...bookings].sort((a, b) => {
    const aPending = a.approvalStatus === 'pending' ? 0 : 1;
    const bPending = b.approvalStatus === 'pending' ? 0 : 1;
    if (aPending !== bPending) return aPending - bPending;
    const aActive = activeStatuses.has(a.status) ? 0 : 1;
    const bActive = activeStatuses.has(b.status) ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;
    const aTime = new Date(a.reservationStart || a.bookingTime || a.createdAt || 0).getTime();
    const bTime = new Date(b.reservationStart || b.bookingTime || b.createdAt || 0).getTime();
    return aActive === 0 ? aTime - bTime : bTime - aTime;
  });
  const previewBookings = sortedPreview.slice(0, 5);

  const quickActions = [
    {
      id: 'reservations',
      label: 'Manage Reservations',
      hint: pendingApprovalCount > 0 ? `${pendingApprovalCount} pending approval request(s)` : `${bookings.length} total bookings`,
      icon: CalendarCheck,
    },
    {
      id: 'kitchen',
      label: 'Open Kitchen',
      hint: `${activeKitchenCount} active pre-orders`,
      icon: ChefHat,
    },
    {
      id: 'billing',
      label: 'Billing Settings',
      hint: 'GST, service charge, fees & tips',
      icon: Utensils,
    },
    {
      id: 'menu',
      label: 'Manage Menu',
      hint: 'Add dishes & upload photos',
      icon: Utensils,
    },
    {
      id: 'tables',
      label: 'Manage Tables',
      hint: `${tables.length} configured tables`,
      icon: Grid,
    },
    {
      id: 'profile',
      label: 'Restaurant Profile',
      hint: 'Cover, logo & details',
      icon: Store,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Initial Load or Background Poll Error Banner */}
      {(loadError || refreshError) && (
        <div
          role="alert"
          className="rp-card p-4 flex flex-wrap items-center justify-between gap-3"
          style={{
            backgroundColor: loadError ? 'var(--rp-danger-soft)' : 'var(--rp-warning-soft)',
            borderColor: loadError ? 'var(--rp-danger-border)' : 'var(--rp-warning-border)',
            color: loadError ? 'var(--rp-danger)' : 'var(--rp-warning)',
          }}
        >
          <div className="flex items-center gap-2.5 text-sm font-semibold">
            <AlertCircle size={18} className="shrink-0" />
            <span>{loadError || refreshError}</span>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white border border-[var(--rp-border)] text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)] transition-colors"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Overview KPI Metrics */}
      {loading ? (
        <DashboardSkeleton variant="stats" count={4} />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <DashboardStatCard
            title="Today's Reservations"
            value={todayNonCancelled.length}
            subtitle={
              todayCancelledCount > 0
                ? `${todayCancelledCount} cancelled today · ${bookings.length} total`
                : `${bookings.length} total reservation${bookings.length === 1 ? '' : 's'} on record`
            }
            icon={CalendarCheck}
            tone="orange"
          />

          <DashboardStatCard
            title="Active Kitchen Orders"
            value={activeKitchenCount}
            subtitle={`${dueCount} due now · ${preparingCount} preparing · ${readyCount} ready`}
            icon={ChefHat}
            tone="amber"
          />

          <DashboardStatCard
            title="Available Tables"
            value={tables.length > 0 ? `${availableTablesCount} / ${tables.length}` : '0'}
            subtitle={
              tables.length > 0
                ? `${occupiedTablesCount} occupied · ${reservedTablesCount} reserved`
                : 'Configure tables in Tables section'
            }
            icon={Grid}
            tone="green"
          />

          <DashboardStatCard
            title="Live Wait Time"
            value={`${restaurant?.currentWaitTime ?? 0} min`}
            subtitle={
              restaurant?.isOpen
                ? 'Estimated guest wait · Open now'
                : 'Restaurant currently closed'
            }
            icon={Clock}
            tone="blue"
            action={
              restaurant && onUpdateWaitTime ? (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Decrease wait time by 5 minutes"
                    onClick={() => onUpdateWaitTime(-5)}
                    className="w-7 h-7 rounded-lg border border-[var(--rp-border)] bg-white hover:bg-[var(--rp-muted-surface)] text-xs font-bold text-[var(--rp-text)] transition-colors"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    aria-label="Increase wait time by 5 minutes"
                    onClick={() => onUpdateWaitTime(5)}
                    className="w-7 h-7 rounded-lg border border-[#FED7AA] bg-[#FFF7ED] hover:bg-[#FFEDD5] text-xs font-bold text-[#EA580C] transition-colors"
                  >
                    +
                  </button>
                </div>
              ) : null
            }
          />
        </div>
      )}

      {/* Main Overview Split Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Recent / Upcoming Reservations Preview */}
        <DashboardSection
          className="xl:col-span-7"
          title="Recent & Upcoming Reservations"
          subtitle="Latest customer bookings with table allocation and pre-order counts"
          actionLabel="View All"
          actionIcon={ArrowRight}
          onAction={() => onNavigate('reservations')}
        >
          {loading ? (
            <DashboardSkeleton variant="rows" count={4} />
          ) : previewBookings.length === 0 ? (
            <DashboardEmptyState
              icon={CalendarCheck}
              title="No upcoming reservations yet."
              description="Confirmed table bookings and food pre-orders for your restaurant will appear here."
            />
          ) : (
            <div className="divide-y divide-[var(--rp-border)] -mx-5 -my-5">
              {previewBookings.map((booking) => {
                const customerName = booking.recipient?.name || booking.customerName || 'Guest';
                const tableLabel = booking.tableDisplayLabel
                  || (booking.assignedTables?.length
                    ? booking.assignedTables.map((t) => t.tableName).filter(Boolean).join(' + ')
                    : booking.tableIds?.length
                    ? booking.tableIds.map((t) => t.tableName).filter(Boolean).join(' + ')
                    : booking.tableSnapshots?.length
                    ? booking.tableSnapshots.map((t) => t.tableName).filter(Boolean).join(' + ')
                    : booking.tableConfirmationStatus === 'awaiting_confirmation'
                    ? 'Needs table confirmation'
                    : 'Assigned table');
                const whenLabel = formatReservationWhen(booking.reservationStart || booking.bookingTime || booking.createdAt);
                const preOrderLabel = summarizePreOrder(booking.items);

                return (
                  <div
                    key={booking._id}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--rp-bg)] transition-colors"
                  >
                    <div className="flex items-start sm:items-center gap-3 min-w-0">
                      <div
                        className="w-9 h-9 rounded-full bg-[#FFF7ED] border border-[#FED7AA] text-[#EA580C] text-xs font-bold flex items-center justify-center shrink-0"
                        aria-hidden="true"
                      >
                        {getInitials(customerName)}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-[var(--rp-text)] truncate">
                            {customerName}
                          </span>
                          <span className="text-[11px] font-mono text-[var(--rp-text-secondary)]">
                            #{String(booking._id).slice(-6)}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--rp-text-secondary)] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-medium text-[var(--rp-text)]">{tableLabel}</span>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1">
                            <Users size={12} /> {booking.numberOfPeople || 1} guest{Number(booking.numberOfPeople || 1) === 1 ? '' : 's'}
                          </span>
                          <span>·</span>
                          <span>{whenLabel}</span>
                        </p>
                        <p className="text-[11px] text-[var(--rp-text-secondary)] mt-0.5 truncate">
                          {preOrderLabel}
                        </p>
                      </div>
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1.5 shrink-0 pl-12 sm:pl-0">
                      <StatusBadge status={booking.status} />
                      {typeof booking.totalAmount === 'number' && booking.totalAmount > 0 && (
                        <span className="text-xs font-semibold text-[var(--rp-text)]">
                          ₹{booking.totalAmount.toFixed(2)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </DashboardSection>

        {/* Right Column: Kitchen Overview Preview + Quick Actions */}
        <div className="xl:col-span-5 space-y-6">
          <DashboardSection
            title="Kitchen Overview"
            subtitle="Summary of confirmed food pre-order stages"
            actionLabel="Open Kitchen"
            actionIcon={ArrowRight}
            onAction={() => onNavigate('kitchen')}
          >
            {loading ? (
              <DashboardSkeleton variant="rows" count={2} />
            ) : (
              <div className="grid grid-cols-2 gap-3">
                {[
                  {
                    label: 'Scheduled',
                    count: dueCount + scheduledCount,
                    hint: dueCount > 0 ? `${dueCount} due now` : 'Upcoming prep',
                    tone: dueCount > 0 ? '#EA580C' : '#2563EB',
                    bg: dueCount > 0 ? '#FFF7ED' : '#EFF6FF',
                    border: dueCount > 0 ? '#FED7AA' : '#BFDBFE',
                  },
                  {
                    label: 'Preparing',
                    count: preparingCount,
                    hint: 'Cooking in kitchen',
                    tone: '#D97706',
                    bg: '#FFFBEB',
                    border: '#FDE68A',
                  },
                  {
                    label: 'Ready',
                    count: readyCount,
                    hint: 'Ready to serve',
                    tone: '#16A34A',
                    bg: '#F0FDF4',
                    border: '#BBF7D0',
                  },
                  {
                    label: 'Served',
                    count: servedCount,
                    hint: 'Delivered to tables',
                    tone: '#18181B',
                    bg: '#F4F4F5',
                    border: '#E4E4E7',
                  },
                ].map((stage) => (
                  <div
                    key={stage.label}
                    className="p-3.5 rounded-xl border"
                    style={{
                      backgroundColor: stage.bg,
                      borderColor: stage.border,
                    }}
                  >
                    <p className="text-xs font-semibold text-[var(--rp-text-secondary)]">
                      {stage.label}
                    </p>
                    <p
                      className="text-2xl font-bold tracking-tight mt-1"
                      style={{ color: stage.tone }}
                    >
                      {stage.count}
                    </p>
                    <p className="text-[11px] text-[var(--rp-text-secondary)] mt-0.5">
                      {stage.hint}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </DashboardSection>

          <DashboardSection
            title="Quick Actions"
            subtitle="Jump directly to portal management tools"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-2">
              {quickActions.map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.id}
                    type="button"
                    onClick={() => onNavigate(action.id)}
                    className="w-full flex items-center justify-between gap-3 p-3 rounded-xl border border-[var(--rp-border)] bg-white hover:bg-[#FFF7ED] hover:border-[#FED7AA] transition-colors text-left group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-[var(--rp-muted-surface)] group-hover:bg-white border border-[var(--rp-border)] group-hover:border-[#FED7AA] text-[var(--rp-text-secondary)] group-hover:text-[#F97316] flex items-center justify-center shrink-0 transition-colors">
                        <Icon size={17} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[var(--rp-text)] truncate">
                          {action.label}
                        </p>
                        <p className="text-xs text-[var(--rp-text-secondary)] truncate">
                          {action.hint}
                        </p>
                      </div>
                    </div>
                    <ArrowRight
                      size={15}
                      className="text-[var(--rp-text-secondary)] group-hover:text-[#F97316] shrink-0 transition-colors"
                    />
                  </button>
                );
              })}
            </div>
          </DashboardSection>
        </div>
      </div>
    </div>
  );
}

