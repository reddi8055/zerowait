import { useEffect, useState } from 'react';
import { LogOut, X } from 'lucide-react';
import RestaurantSidebar from './RestaurantSidebar';
import RestaurantHeader from './RestaurantHeader';

export default function RestaurantPortalLayout({
  navItems,
  activeTab,
  onSelectTab,
  headerTitle,
  headerSubtitle,
  restaurant,
  waStatus,
  onToggleOpen,
  onRefresh,
  onLogout,
  children,
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  // Close mobile drawer or logout modal cleanly on Escape
  useEffect(() => {
    if (!mobileMenuOpen && !confirmLogoutOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
        if (!loggingOut) setConfirmLogoutOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileMenuOpen, confirmLogoutOpen, loggingOut]);

  // Prevent background body scroll while mobile drawer is open, restoring safely on close/unmount
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileMenuOpen]);

  const handleSelectNav = (tabId) => {
    onSelectTab(tabId);
    setMobileMenuOpen(false);
  };

  const handleConfirmLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
      setConfirmLogoutOpen(false);
    }
  };

  return (
    <div className="rp-portal">
      {/* Desktop Sticky Sidebar */}
      <aside className="rp-sidebar hidden lg:flex">
        <RestaurantSidebar
          navItems={navItems}
          activeTab={activeTab}
          onSelectTab={handleSelectNav}
          restaurant={restaurant}
          waStatus={waStatus}
          onLogoutClick={() => setConfirmLogoutOpen(true)}
        />
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-zinc-950/45 backdrop-blur-[1px]"
            aria-hidden="true"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside
            id="rp-mobile-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Restaurant navigation drawer"
            className="relative z-10 w-72 max-w-[85vw] h-full bg-white border-r border-[var(--rp-border)] shadow-xl"
          >
            <RestaurantSidebar
              navItems={navItems}
              activeTab={activeTab}
              onSelectTab={handleSelectNav}
              restaurant={restaurant}
              waStatus={waStatus}
              onLogoutClick={() => {
                setMobileMenuOpen(false);
                setConfirmLogoutOpen(true);
              }}
              onCloseMobile={() => setMobileMenuOpen(false)}
            />
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="rp-main">
        <RestaurantHeader
          title={headerTitle}
          subtitle={headerSubtitle}
          restaurant={restaurant}
          onToggleOpen={onToggleOpen}
          onRefresh={onRefresh}
          mobileMenuOpen={mobileMenuOpen}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="rp-content">{children}</main>
      </div>

      {/* Logout Confirmation Modal */}
      {confirmLogoutOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/45 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rp-logout-title"
        >
          <div className="bg-white border border-[var(--rp-border)] rounded-2xl w-full max-w-sm p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] flex items-center justify-center shrink-0">
                  <LogOut size={18} />
                </div>
                <div>
                  <h2 id="rp-logout-title" className="text-base font-bold text-[var(--rp-text)]">
                    Log out of ZeroWait?
                  </h2>
                  <p className="text-xs text-[var(--rp-text-secondary)] mt-0.5">
                    You will return to the sign-in screen.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !loggingOut && setConfirmLogoutOpen(false)}
                aria-label="Cancel logout"
                className="p-1.5 rounded-lg text-[var(--rp-text-secondary)] hover:bg-[var(--rp-muted-surface)]"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => setConfirmLogoutOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold border border-[var(--rp-border)] bg-white text-[var(--rp-text)] hover:bg-[var(--rp-muted-surface)] transition-colors disabled:opacity-50"
              >
                Stay Signed In
              </button>
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleConfirmLogout}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#DC2626] hover:bg-[#B91C1C] text-white transition-colors disabled:opacity-50"
              >
                {loggingOut ? 'Signing out...' : 'Log Out'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

