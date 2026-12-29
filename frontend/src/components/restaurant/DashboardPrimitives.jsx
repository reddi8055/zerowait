const STATUS_STYLES = {
  confirmed: {
    label: 'Confirmed',
    bg: 'var(--rp-info-soft)',
    color: 'var(--rp-info)',
    border: 'var(--rp-info-border)',
  },
  scheduled: {
    label: 'Scheduled',
    bg: 'var(--rp-info-soft)',
    color: 'var(--rp-info)',
    border: 'var(--rp-info-border)',
  },
  preparing: {
    label: 'Preparing',
    bg: 'var(--rp-warning-soft)',
    color: 'var(--rp-warning)',
    border: 'var(--rp-warning-border)',
  },
  ready: {
    label: 'Ready',
    bg: 'var(--rp-success-soft)',
    color: 'var(--rp-success)',
    border: 'var(--rp-success-border)',
  },
  served: {
    label: 'Served',
    bg: 'var(--rp-success-soft)',
    color: 'var(--rp-success)',
    border: 'var(--rp-success-border)',
  },
  completed: {
    label: 'Completed',
    bg: 'var(--rp-muted-surface)',
    color: 'var(--rp-text)',
    border: 'var(--rp-border)',
  },
  cancelled: {
    label: 'Cancelled',
    bg: 'var(--rp-danger-soft)',
    color: 'var(--rp-danger)',
    border: 'var(--rp-danger-border)',
  },
  pending: {
    label: 'Pending',
    bg: 'var(--rp-warning-soft)',
    color: 'var(--rp-warning)',
    border: 'var(--rp-warning-border)',
  },
};

export function StatusBadge({ status, labelOverride }) {
  const key = String(status || 'pending').trim().toLowerCase();
  const meta = STATUS_STYLES[key] || {
    label: status || 'Unknown',
    bg: 'var(--rp-muted-surface)',
    color: 'var(--rp-text-secondary)',
    border: 'var(--rp-border)',
  };

  return (
    <span
      className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap"
      style={{
        backgroundColor: meta.bg,
        color: meta.color,
        borderColor: meta.border,
      }}
    >
      {labelOverride || meta.label}
    </span>
  );
}

const STAT_TONES = {
  orange: { bg: '#FFF7ED', color: '#F97316', border: '#FED7AA' },
  blue: { bg: '#EFF6FF', color: '#2563EB', border: '#BFDBFE' },
  green: { bg: '#F0FDF4', color: '#16A34A', border: '#BBF7D0' },
  amber: { bg: '#FFFBEB', color: '#D97706', border: '#FDE68A' },
  neutral: { bg: '#F4F4F5', color: '#52525B', border: '#E4E4E7' },
};

export function DashboardStatCard({
  title,
  value,
  subtitle,
  icon: Icon,
  tone = 'orange',
  action,
  loading = false,
}) {
  const palette = STAT_TONES[tone] || STAT_TONES.orange;

  if (loading) {
    return (
      <div className="rp-card p-5 space-y-3" aria-busy="true">
        <div className="flex items-center justify-between">
          <div className="w-10 h-10 rounded-xl rp-skeleton-shimmer" />
          <div className="w-16 h-5 rounded-md rp-skeleton-shimmer" />
        </div>
        <div className="w-28 h-4 rounded rp-skeleton-shimmer" />
        <div className="w-20 h-8 rounded rp-skeleton-shimmer" />
        <div className="w-36 h-3.5 rounded rp-skeleton-shimmer" />
      </div>
    );
  }

  return (
    <div className="rp-card-interactive p-5 flex flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-3">
        <div
          className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border"
          style={{
            backgroundColor: palette.bg,
            color: palette.color,
            borderColor: palette.border,
          }}
        >
          {Icon && <Icon size={20} strokeWidth={2} />}
        </div>
        {action}
      </div>

      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-[var(--rp-text-secondary)]">
          {title}
        </p>
        <p className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--rp-text)] mt-1">
          {value}
        </p>
        {subtitle && (
          <p className="text-xs text-[var(--rp-text-secondary)] mt-1.5 leading-relaxed">
            {subtitle}
          </p>
        )}
      </div>
    </div>
  );
}

export function DashboardSection({
  title,
  subtitle,
  actionLabel,
  onAction,
  actionIcon: ActionIcon,
  children,
  className = '',
}) {
  return (
    <section className={`rp-card overflow-hidden ${className}`}>
      <div className="px-5 py-4 border-b border-[var(--rp-border)] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-[var(--rp-text)] tracking-tight">{title}</h2>
          {subtitle && (
            <p className="text-xs text-[var(--rp-text-secondary)] mt-0.5">{subtitle}</p>
          )}
        </div>
        {actionLabel && onAction && (
          <button
            type="button"
            onClick={onAction}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F97316] hover:text-[#EA580C] px-2.5 py-1.5 rounded-lg hover:bg-[#FFF7ED] transition-colors shrink-0"
          >
            <span>{actionLabel}</span>
            {ActionIcon && <ActionIcon size={14} />}
          </button>
        )}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function DashboardEmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
}) {
  return (
    <div className="py-10 px-4 text-center rounded-xl border border-dashed border-[var(--rp-border)] bg-[var(--rp-bg)]">
      {Icon && (
        <div className="w-11 h-11 rounded-full bg-white border border-[var(--rp-border)] flex items-center justify-center mx-auto mb-3 text-[var(--rp-text-secondary)]">
          <Icon size={20} />
        </div>
      )}
      <p className="text-sm font-semibold text-[var(--rp-text)]">{title}</p>
      {description && (
        <p className="text-xs text-[var(--rp-text-secondary)] mt-1 max-w-xs mx-auto leading-relaxed">
          {description}
        </p>
      )}
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rp-btn-primary"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function DashboardSkeleton({ variant = 'rows', count = 4 }) {
  if (variant === 'stats') {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4" aria-busy="true" aria-label="Loading metrics">
        {Array.from({ length: count }).map((_, idx) => (
          <DashboardStatCard key={idx} loading />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading items">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="flex items-center justify-between gap-3 p-3 rounded-xl border border-[var(--rp-border)]"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-full rp-skeleton-shimmer shrink-0" />
            <div className="space-y-1.5">
              <div className="w-32 h-3.5 rounded rp-skeleton-shimmer" />
              <div className="w-44 h-3 rounded rp-skeleton-shimmer" />
            </div>
          </div>
          <div className="w-20 h-6 rounded-full rp-skeleton-shimmer shrink-0" />
        </div>
      ))}
    </div>
  );
}

