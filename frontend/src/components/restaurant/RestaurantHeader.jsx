import { Menu, RefreshCw, Store, ToggleLeft, ToggleRight } from 'lucide-react';
import { getRestaurantLogoUrl } from '@/lib/utils';

export default function RestaurantHeader({
  title,
  subtitle,
  restaurant,
  onToggleOpen,
  onRefresh,
  mobileMenuOpen,
  onOpenMobileMenu,
}) {
  const logoUrl = getRestaurantLogoUrl(restaurant);
  const formattedToday = new Date().toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  return (
    <header className="rp-header">
      <div className="rp-header-inner">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            aria-expanded={mobileMenuOpen}
            aria-controls="rp-mobile-drawer"
            className="lg:hidden p-2 rounded-xl border border-[var(--rp-border)] bg-white text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)] transition-colors shrink-0"
          >
            <Menu size={18} />
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-[var(--rp-text)] truncate">
                {title}
              </h1>
              {restaurant?.name && (
                <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--rp-muted-surface)] text-[var(--rp-text-secondary)] border border-[var(--rp-border)]">
                  {restaurant.name}
                </span>
              )}
            </div>
            {subtitle && (
              <p className="text-xs sm:text-sm text-[var(--rp-text-secondary)] truncate mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <span className="hidden xl:inline-block text-xs font-medium text-[var(--rp-text-secondary)] pr-2 border-r border-[var(--rp-border)]">
            {formattedToday}
          </span>

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              aria-label="Refresh dashboard data"
              title="Refresh data"
              className="p-2 rounded-xl border border-[var(--rp-border)] bg-white text-[var(--rp-text-secondary)] hover:text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)] transition-colors"
            >
              <RefreshCw size={16} />
            </button>
          )}

          {restaurant && onToggleOpen && (
            <button
              type="button"
              onClick={onToggleOpen}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors"
              style={
                restaurant.isOpen
                  ? {
                      backgroundColor: 'var(--rp-success-soft)',
                      color: 'var(--rp-success)',
                      borderColor: 'var(--rp-success-border)',
                    }
                  : {
                      backgroundColor: 'var(--rp-danger-soft)',
                      color: 'var(--rp-danger)',
                      borderColor: 'var(--rp-danger-border)',
                    }
              }
            >
              {restaurant.isOpen ? <ToggleRight size={16} /> : <ToggleLeft size={16} />}
              <span>{restaurant.isOpen ? 'Open' : 'Closed'}</span>
            </button>
          )}

          <div className="hidden sm:flex items-center pl-1">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt={restaurant?.name || 'Restaurant avatar'}
                className="w-8 h-8 rounded-full object-cover border border-[var(--rp-border)] bg-white"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div
                className="w-8 h-8 rounded-full bg-[#FFF7ED] border border-[#FED7AA] text-[#F97316] flex items-center justify-center"
                aria-hidden="true"
              >
                <Store size={15} />
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}

