'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronDown, Search, User, ShoppingBag, Menu, X, Heart } from 'lucide-react';
import SearchSuggestions from './SearchSuggestions';
import { useCart } from '@/context/CartContext';
import { useWishlist } from '@/context/WishlistContext';
import { useCustomer } from '@/context/CustomerContext';
import CartPanel from './CartPanel';
import CurrencySwitcher from './CurrencySwitcher';
import SideMenu from './SideMenu';
import styles from './Navbar.module.css';

const API = process.env.NEXT_PUBLIC_API_URL;

const NAV_AFTER = [
  { label: 'Journal', href: '/journal' },
  { label: 'About', href: '/about' },
];
// Wide desktops surface the categories in the order selected in admin.
const MAX_NAV_CATEGORIES = 4;

export default function Navbar() {
  const { cartCount } = useCart();
  const { count: wishlistCount } = useWishlist();
  const { customer, signOut } = useCustomer();
  const [cartOpen, setCartOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  // Controlled so the suggestions can see what is being typed. The ref stays
  // for focus management.
  const [searchQuery, setSearchQuery] = useState('');
  const [scrolled, setScrolled] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const shopRef = useRef<HTMLDetailsElement>(null);
  const shopSummaryRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const mobileSearchButtonRef = useRef<HTMLButtonElement>(null);
  const desktopSearchButtonRef = useRef<HTMLButtonElement>(null);
  const restoreSearchFocus = useRef(false);
  const router = useRouter();
  const pathname = usePathname();

  // Live categories for the desktop nav (same source the side menu uses).
  const [navCategories, setNavCategories] = useState<{ slug: string; label: string }[]>([]);
  useEffect(() => {
    fetch(`${API}/api/categories`)
      .then(r => (r.ok ? r.json() : []))
      .then((data: { slug: string; label: string; count: number }[]) => {
        setNavCategories(
          (Array.isArray(data) ? data : [])
            .filter(c => c.count > 0)
            .map(c => ({ slug: c.slug, label: c.label })),
        );
      })
      .catch(() => {});
  }, []);

  const shopActive = pathname === '/shop';
  const categoryLinks = navCategories.map(({ slug, label }) => ({ label, href: `/shop?category=${encodeURIComponent(slug)}` }));

  useEffect(() => {
    const handler = () => setCartOpen(true);
    window.addEventListener('openCart', handler);
    return () => window.removeEventListener('openCart', handler);
  }, []);

  useEffect(() => {
    function outside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setAccountOpen(false);
      }
      if (shopRef.current?.open && !shopRef.current.contains(e.target as Node)) {
        shopRef.current.open = false;
      }
    }
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      setAccountOpen(false);
      if (shopRef.current?.open) {
        shopRef.current.open = false;
        shopSummaryRef.current?.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    function onScroll() { setScrolled(window.scrollY > 20); }
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (searchOpen) {
      searchRef.current?.focus();
    } else if (restoreSearchFocus.current) {
      restoreSearchFocus.current = false;
      const mobileButton = mobileSearchButtonRef.current;
      const trigger = mobileButton?.getClientRects().length ? mobileButton : desktopSearchButtonRef.current;
      trigger?.focus();
    }
  }, [searchOpen]);

  function handleSearch(e: { preventDefault(): void }) {
    e.preventDefault();
    submitSearch();
  }

  function submitSearch() {
    const q = searchQuery.trim();
    if (!q) return;
    router.push(`/shop?q=${encodeURIComponent(q)}`);
    closeSearch();
  }

  function closeSearch(returnFocus = false) {
    restoreSearchFocus.current = returnFocus;
    setSearchOpen(false);
    // Clear on close, or reopening the bar shows stale suggestions for a query
    // the visitor has already moved on from.
    setSearchQuery('');
  }

  return (
    <>
      <nav className={`${styles.nav} ${scrolled ? styles.scrolled : ''}`}>
        {searchOpen ? (
          <div className={styles.searchBar}>
            <form onSubmit={handleSearch} className={styles.searchForm}>
              <Search size={16} strokeWidth={1.5} className={styles.searchIcon} />
              <input
                ref={searchRef}
                className={styles.searchInput}
                type="search"
                placeholder="Search silk, linen, robes..."
                autoComplete="off"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                onKeyDown={e => { if (e.key === 'Escape') closeSearch(true); }}
                role="combobox"
                aria-expanded={searchQuery.trim().length >= 2}
                aria-controls="search-suggestions"
                aria-autocomplete="list"
              />
            </form>
            <button className={styles.iconBtn} onClick={() => closeSearch(true)} aria-label="Close search">
              <X size={20} strokeWidth={1.5} />
            </button>
            <div id="search-suggestions" className={styles.searchSuggestWrap}>
              <SearchSuggestions
                query={searchQuery}
                onNavigate={closeSearch}
                onSubmitAll={submitSearch}
              />
            </div>
          </div>
        ) : (
          <>
            <div className={styles.navLeft}>
              <button className={`${styles.iconBtn} ${styles.hamburger}`} onClick={() => setMenuOpen(true)} aria-label="Open menu">
                <Menu size={20} strokeWidth={1.5} />
              </button>
              <button
                ref={mobileSearchButtonRef}
                className={`${styles.iconBtn} ${styles.mobileSearch}`}
                onClick={() => setSearchOpen(true)}
                aria-label="Search"
              >
                <Search size={20} strokeWidth={1.5} />
              </button>
              <Link href="/" className={`${styles.logoLink} ${styles.logoDesktop}`}>
                <span className={styles.logoText}>SILKILINEN</span>
                <span className={styles.logoSub}>Silk &amp; Linen</span>
              </Link>
            </div>

            <div className={styles.navCenter}>
              <Link href="/" className={`${styles.logoLink} ${styles.logoMobile}`}>
                <span className={styles.logoText}>SILKILINEN</span>
                <span className={styles.logoSub}>Silk &amp; Linen</span>
              </Link>
              <nav className={styles.desktopNav} aria-label="Main navigation">
                <Link
                  href="/shop"
                  className={`${styles.desktopNavLink} ${styles.wideShop} ${shopActive ? styles.desktopNavLinkActive : ''}`}
                >
                  Shop
                </Link>
                <details className={styles.compactShop} ref={shopRef}>
                  <summary ref={shopSummaryRef} className={`${styles.desktopNavLink} ${shopActive ? styles.desktopNavLinkActive : ''}`}>
                    Shop <ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />
                  </summary>
                  <div className={styles.shopDropdown}>
                    {[{ label: 'Shop all', href: '/shop' }, ...categoryLinks].map(({ label, href }) => (
                      <Link key={href} href={href} className={styles.dropItem} onNavigate={() => {
                        if (shopRef.current) shopRef.current.open = false;
                      }}>
                        {label}
                      </Link>
                    ))}
                  </div>
                </details>
                {categoryLinks.slice(0, MAX_NAV_CATEGORIES).map(({ label, href }) => (
                  <Link key={href} href={href} className={`${styles.desktopNavLink} ${styles.wideCategory}`} title={label}>
                    {label}
                  </Link>
                ))}
                {NAV_AFTER.map(({ label, href }) => {
                  const active = pathname === href || pathname.startsWith(`${href}/`);
                  return (
                    <Link
                      key={href}
                      href={href}
                      className={`${styles.desktopNavLink} ${active ? styles.desktopNavLinkActive : ''}`}
                    >
                      {label}
                    </Link>
                  );
                })}
              </nav>
            </div>

            <div className={styles.navRight}>
              <span className={styles.desktopOnly}><CurrencySwitcher /></span>
              <button ref={desktopSearchButtonRef} className={`${styles.iconBtn} ${styles.desktopOnly}`} onClick={() => setSearchOpen(true)} aria-label="Search">
                <Search size={20} strokeWidth={1.5} />
              </button>

              <Link
                href="/wishlist"
                className={styles.iconBtn}
                aria-label={`Wishlist${wishlistCount > 0 ? `, ${wishlistCount} item${wishlistCount !== 1 ? 's' : ''}` : ''}`}
              >
                <Heart size={20} strokeWidth={1.5} fill="none" />
                {wishlistCount > 0 && <span className={styles.badge}>{wishlistCount}</span>}
              </Link>

              <div className={`${styles.accountWrap} ${styles.desktopOnly}`} ref={dropdownRef}>
                <button
                  className={styles.iconBtn}
                  onClick={() => setAccountOpen(o => !o)}
                  aria-label={customer ? 'Account menu' : 'Sign in'}
                  aria-expanded={accountOpen}
                  aria-haspopup="true"
                >
                  <User size={20} strokeWidth={1.5} />
                </button>
                {accountOpen && (
                  <div className={styles.accountDropdown} role="menu">
                    {customer ? (
                      <>
                        <div className={styles.dropGreeting}>
                          Hi, {customer.firstName || customer.email}
                        </div>
                      <Link href="/account" className={styles.dropItem} role="menuitem" onClick={() => setAccountOpen(false)}>My account</Link>
                        <Link href="/account/orders" className={styles.dropItem} role="menuitem" onClick={() => setAccountOpen(false)}>Orders</Link>
                      <Link href="/wishlist" className={styles.dropItem} role="menuitem" onClick={() => setAccountOpen(false)}>
                          Wishlist{wishlistCount > 0 ? ` (${wishlistCount})` : ''}
                        </Link>
                        <Link href="/account/profile" className={styles.dropItem} role="menuitem" onClick={() => setAccountOpen(false)}>Profile</Link>
                        <div className={styles.dropDivider} />
                        <button
                          className={styles.dropSignOut}
                          role="menuitem"
                          onClick={async () => { await signOut(); setAccountOpen(false); window.location.href = '/'; }}
                        >
                          Sign out
                        </button>
                      </>
                    ) : (
                      <>
                        <Link href="/account/sign-in" className={styles.dropItem} role="menuitem" onClick={() => setAccountOpen(false)}>Sign in</Link>
                        <Link href="/account/sign-in" className={styles.dropItem} role="menuitem" onClick={() => setAccountOpen(false)}>Create account</Link>
                      </>
                    )}
                  </div>
                )}
              </div>

              <button
                className={styles.iconBtn}
                onClick={() => setCartOpen(true)}
                aria-label={`Cart${cartCount > 0 ? `, ${cartCount} item${cartCount !== 1 ? 's' : ''}` : ''}`}
              >
                <ShoppingBag size={20} strokeWidth={1.5} />
                {cartCount > 0 && <span className={styles.badge}>{cartCount}</span>}
              </button>
            </div>
          </>
        )}
      </nav>

      <SideMenu isOpen={menuOpen} onClose={() => setMenuOpen(false)} />
      <CartPanel isOpen={cartOpen} onClose={() => setCartOpen(false)} />
    </>
  );
}
