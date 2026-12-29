import { LogOut, Store, X } from 'lucide-react';
import { LogoIcon } from '@/components/Navbar';
import { getRestaurantLogoUrl } from '@/lib/utils';

const WA_DOT_STYLES = {
  ready: { color: '#16A34A', label: 'WhatsApp Connected' },
  authenticated: { color: '#2563EB', label: 'WhatsApp Authenticating' },
  qr: { color: '#D97706', label: 'WhatsApp Waiting for QR' },
  'admin-managed': { color: '#71717A', label: 'WhatsApp Admin Managed' },
};

export default function RestaurantSidebar({
  navItems,
  activeTab,
  onSelectTab,
  restaurant,
  waStatus,
  onLogoutClick,
  onCloseMobile,
}) {
  const logoUrl = getRestaurantLogoUrl(restaurant);

  return (
    <div className="flex flex-col h-full bg-white text-[var(--rp-text)]">
      {/* ZeroWait Brand Header */}
      <div className="px-4 py-4 border-b border-[var(--rp-border)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="bg-[#18181B] rounded-xl p-1 shrink-0">
            <LogoIcon />
          </div>
          <div className="min-w-0">
            <span className="text-base font-extrabold tracking-tight text-[var(--rp-text)] block leading-none">
              ZeroWait<span className="text-[#F97316]">.</span>
            </span>
            <span className="text-[11px] font-medium text-[var(--rp-text-secondary)] block mt-1">
              Partner Portal
            </span>
          </div>
        </div>

        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="lg:hidden p-2 rounded-lg text-[var(--rp-text-secondary)] hover:text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)] transition-colors"
          >
            <X size={18} />
          </button>
        )}
      </div>

      {/* Restaurant Context Card */}
      <div className="px-3.5 pt-3.5 pb-2">
        <div className="p-3 rounded-xl bg-[var(--rp-bg)] border border-[var(--rp-border)] flex items-center gap-3">
          {logoUrl ? (
            <img
              src={logoUrl}
              alt={`${restaurant?.name || 'Restaurant'} logo`}
              className="w-10 h-10 rounded-lg object-cover border border-[var(--rp-border)] bg-white shrink-0"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="w-10 h-10 rounded-lg bg-[#FFF7ED] border border-[#FED7AA] text-[#F97316] flex items-center justify-center shrink-0">
              <Store size={18} />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-[var(--rp-text)] truncate">
              {restaurant?.name || 'Your Restaurant'}
            </p>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{
                  backgroundColor: restaurant?.isOpen ? 'var(--rp-success)' : 'var(--rp-danger)',
                }}
              />
              <span className="text-xs font-medium text-[var(--rp-text-secondary)] truncate">
                {restaurant ? (restaurant.isOpen ? 'Open for bookings' : 'Closed') : 'Loading...'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Navigation Links */}
      <nav aria-label="Restaurant portal navigation" className="flex-1 overflow-y-auto px-3 py-2 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const waDot = item.id === 'whatsapp' ? (WA_DOT_STYLES[waStatus] || { color: '#A1A1AA', label: 'WhatsApp Disconnected' }) : null;

          return (
            <button
              key={item.id}
              type="button"
              data-active={isActive ? 'true' : 'false'}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelectTab(item.id)}
              className="rp-nav-item"
            >
              <Icon size={18} className="rp-nav-icon shrink-0" strokeWidth={isActive ? 2.2 : 1.9} />
              <span className="flex-1 truncate">{item.label}</span>

              {typeof item.count === 'number' && item.count > 0 && (
                <span
                  className="text-[11px] font-bold px-2 py-0.5 rounded-full"
                  style={{
                    backgroundColor: isActive ? '#F97316' : 'var(--rp-muted-surface)',
                    color: isActive ? '#FFFFFF' : 'var(--rp-text-secondary)',
                  }}
                >
                  {item.count}
                </span>
              )}

              {waDot && (
                <span
                  title={waDot.label}
                  aria-label={waDot.label}
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: waDot.color }}
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Footer Logout */}
      <div className="p-3 border-t border-[var(--rp-border)]">
        <button
          type="button"
          onClick={onLogoutClick}
          className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold text-[#DC2626] hover:bg-[#FEF2F2] border border-transparent hover:border-[#FECACA] transition-colors"
        >
          <LogOut size={17} className="shrink-0" />
          <span>Logout</span>
        </button>
      </div>
    </div>
  );
}

