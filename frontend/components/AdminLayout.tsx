'use client';

import { api } from '@/lib/api';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import {
  LayoutDashboard, Package, FileText, Mail, Users,
  Megaphone, Settings, Menu, Bell, X, Layers, Tag, BookOpen, BookMarked, Share2,
  Folder, Gift, Activity, Image as ImageIcon, ShoppingBag, Star, Upload, Boxes, Truck, Sparkles, Zap, Search, Percent, Eye, Workflow, Gem, Library, Plug, Target, Pin, Languages, Heart,
} from 'lucide-react';
import styles from './AdminLayout.module.css';
import LogoutButton from './LogoutButton';
import AdminNotifications from './AdminNotifications';
import AdminToastHost from './AdminToastHost';
import CommandPalette from './CommandPalette';
import paletteStyles from './CommandPalette.module.css';

type NavEntry =
  | { section: string }
  | { label: string; href: string; icon: React.ElementType; exact?: boolean };

// Grouped by what the task actually is, not by an abstract "publish" bucket —
// so the catalogue, the things that sell, marketing, and content each have a
// home you can scan in one glance.
const NAV: NavEntry[] = [
  // Grouped by WHEN you use them, not by what built them. "Core" had become a
  // grab-bag of twelve: six AI agents sitting beside Orders and Customers. The
  // daily commerce screens now lead; every agent lives in one place (Studio).
  { section: 'Today' },
  { label: 'Dashboard',  href: '/admin',           icon: LayoutDashboard, exact: true },
  { label: 'Orders',     href: '/admin/orders',    icon: ShoppingBag },
  { label: 'Customers',  href: '/admin/customers', icon: Users },
  { label: 'Emails',     href: '/admin/emails',    icon: Mail },
  { label: 'Delivery Costs', href: '/admin/settings/shipping', icon: Truck },
  { label: 'Store Notices', href: '/admin/settings/store-notice', icon: Megaphone },
  { label: 'Reviews',    href: '/admin/reviews',   icon: Star },
  { label: 'Inventory',  href: '/admin/inventory', icon: Boxes },
  // Renamed from "Journeys": auditAgents.js also has a "journeys" agent, which
  // analyses site navigation. This one is customer session replay — same word,
  // unrelated things, both surfaced in the admin.
  { label: 'Session Replay', href: '/admin/journeys', icon: Eye },
  { section: 'Catalogue' },
  { label: 'Products',    href: '/admin/products',    icon: Package },
  { label: 'Categories',  href: '/admin/categories',  icon: Folder },
  { label: 'Collections', href: '/admin/collections', icon: Layers },
  { label: 'Bundles',     href: '/admin/bundles',     icon: Gift },
  { label: 'Import',      href: '/admin/import',      icon: Upload },
  // The house of agents — all of them, one group.
  { section: 'Studio' },
  { label: 'Ask AI',      href: '/admin/analyst',     icon: Sparkles },
  { label: 'Manual AI',   href: '/admin/manual-ai',   icon: FileText },
  { label: 'Growth Engine', href: '/admin/growth',    icon: Zap },
  { label: 'The Atelier', href: '/admin/atelier',     icon: Gem },
  { label: 'Site Audit',  href: '/admin/settings/advanced/site-audit', icon: Activity },
  { label: 'Competitors', href: '/admin/competitors', icon: Target },
  { label: 'Marketing Coordinator', href: '/admin/marketing-coordinator', icon: Workflow },
  { label: 'Archivarius', href: '/admin/memory',      icon: Library },
  { section: 'Marketing' },
  { label: 'Marketing',   href: '/admin/marketing',    icon: Megaphone, exact: true },
  { label: 'Wishlist signals', href: '/admin/marketing/wishlist', icon: Heart },
  { label: 'SEO',         href: '/admin/seo',          icon: Search },
  { label: 'Promo codes', href: '/admin/promo-codes',  icon: Tag },
  { label: 'Social',      href: '/admin/social',       icon: Share2 },
  { label: 'Pin Studio',  href: '/admin/pin-studio',   icon: Pin },
  { label: 'Image Studio', href: '/admin/social-assets', icon: ImageIcon },
  { section: 'Content' },
  { label: 'Journal',      href: '/admin/journal',     icon: BookOpen },
  // "Pages" was a second door onto the same CMS — /admin/pages is a per-page
  // overview that deep-links into /admin/content. One entry; the overview is
  // still linked from inside Site Content.
  { label: 'Site Content', href: '/admin/content',     icon: ImageIcon },
  { label: 'Translations', href: '/admin/translations', icon: Languages },
  { section: 'Finance' },
  { label: 'Overview',   href: '/admin/finance',           icon: BookMarked, exact: true },
  { label: 'Expenses',   href: '/admin/finance/expenses',  icon: BookMarked },
  { label: 'Reports',    href: '/admin/finance/reports',   icon: BookMarked },
  { section: 'Settings' },
  { label: 'Business & offers', href: '/admin/settings/business', icon: Percent },
  { label: 'FAQ',        href: '/admin/settings/faq',      icon: BookOpen },
  { label: 'Size guide', href: '/admin/settings/size-guide', icon: BookMarked },
  { label: 'Connections', href: '/admin/connections', icon: Plug },
  { label: 'Settings',   href: '/admin/settings',   icon: Settings, exact: true },
];

const TABS = [
  { label: 'Home',      href: '/admin',           icon: LayoutDashboard, exact: true },
  { label: 'Products',  href: '/admin/products',  icon: Package },
  { label: 'Orders',    href: '/admin/orders',    icon: FileText },
  { label: 'Marketing', href: '/admin/marketing', icon: Megaphone },
  { label: 'Settings',  href: '/admin/settings',  icon: Settings },
] as const;

function isActive(href: string, pathname: string, exact = false): boolean {
  if (exact) return pathname === href;
  return pathname === href || pathname.startsWith(href + '/');
}

function isTabActive(tab: (typeof TABS)[number], pathname: string): boolean {
  if (tab.href === '/admin/products') {
    return pathname.startsWith('/admin/products') || pathname.startsWith('/admin/import');
  }
  return isActive(tab.href, pathname, 'exact' in tab ? tab.exact : false);
}

function useUnreadMail() {
  const [unread, setUnread] = useState<number>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let pending: AbortController | undefined;
    async function refresh() {
      if (document.hidden || pending) return;
      const request = new AbortController();
      pending = request;
      try {
        const data = await api.get<{ unread: number }>('/api/admin/email-inbox/summary', { signal: request.signal });
        if (!request.signal.aborted) {
          setUnread(data.unread);
          setFailed(false);
        }
      } catch {
        if (!request.signal.aborted) setFailed(true);
      } finally {
        if (pending === request) pending = undefined;
      }
    }
    function sync(event: Event) {
      pending?.abort();
      pending = undefined;
      setUnread((event as CustomEvent<number>).detail);
      setFailed(false);
    }
    refresh();
    const timer = setInterval(refresh, 60000);
    window.addEventListener('admin-inbox-count', sync);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      pending?.abort();
      clearInterval(timer);
      window.removeEventListener('admin-inbox-count', sync);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return { unread, failed };
}

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
  active?: string;
}) {
  const pathname = usePathname();
  const { unread, failed } = useUnreadMail();
  const hasMail = !!unread && unread > 0;
  const inboxUrl = hasMail ? '/admin/emails?folder=unread' : '/admin/emails?folder=inbox';
  const label = hasMail ? unread + ' unread email conversation' + (unread === 1 ? '' : 's') : 'Customer inbox';
  const badge = hasMail && <span className={styles.mailBadge}>{unread > 99 ? '99+' : unread}</span>;
  const [open, setOpen] = useState(false);

  return (
    <div className={styles.layout}>
      {/* Sidebar (desktop fixed, mobile drawer) */}
      <aside className={`${styles.sidebar} ${open ? styles.sidebarOpen : ''}`}>
        <div className={styles.sidebarInner}>
          <button
            className={styles.sidebarClose}
            onClick={() => setOpen(false)}
            aria-label="Close menu"
          >
            <X size={18} />
          </button>

          <Link href="/" className={styles.logo}>
            <p className={styles.logoTitle}>SILKILINEN</p>
            <p className={styles.logoSub}>Admin Panel</p>
          </Link>

          <button
            className={paletteStyles.trigger}
            onClick={() => window.dispatchEvent(new Event('open-command-palette'))}
          >
            <span>Search</span>
            <span className={paletteStyles.triggerKey}>⌘K</span>
          </button>

          <nav className={styles.nav}>
            {NAV.map((entry, i) => {
              if ('section' in entry) {
                return <p key={i} className={styles.navSection}>{entry.section}</p>;
              }
              const Icon = entry.icon;
              const active = isActive(entry.href, pathname, entry.exact);
              return (
                <Link
                  key={entry.href}
                  href={entry.href}
                  className={`${styles.navItem} ${active ? styles.navActive : ''}`}
                  onClick={() => setOpen(false)}
                >
                  <Icon size={15} />
                  {entry.label}
                  {entry.href === '/admin/emails' && badge}
                </Link>
              );
            })}
          </nav>

          <div className={styles.sidebarFooter}>
            <LogoutButton />
          </div>
        </div>
      </aside>

      {/* Mobile drawer backdrop */}
      {open && <div className={styles.overlay} onClick={() => setOpen(false)} />}

      {/* Mobile top bar */}
      <header className={styles.topbar}>
        <button className={styles.topbarBtn} onClick={() => setOpen(true)} aria-label="Open menu">
          <Menu size={20} />
        </button>
        <span className={styles.topbarLogo}>SILKILINEN</span>
        <Link className={styles.topbarBtn} href={inboxUrl} aria-label={label} prefetch={false}>
          <Bell size={20} />{badge}
        </Link>
      </header>

      {/* Page content */}
      <main className={styles.main}>
        {pathname === '/admin' && <div role="status">
          {(hasMail || failed) && <Link href={inboxUrl} className={styles.mailAlert} prefetch={false}>
            <Mail size={20} aria-hidden />
            <strong>{failed ? 'Unable to refresh inbox count' : label}</strong>
            <span>{hasMail ? 'View unread' : 'Open inbox'} →</span>
          </Link>}
        </div>}
        {children}
      </main>

      {/* Mobile bottom tabs */}
      <nav className={styles.bottomTabs}>
        {TABS.map(tab => {
          const Icon = tab.icon;
          const active = isTabActive(tab, pathname);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`${styles.tab} ${active ? styles.tabActive : ''}`}
            >
              <Icon size={20} />
              {tab.label}
            </Link>
          );
        })}
      </nav>

      <AdminNotifications />
      <AdminToastHost />
      <CommandPalette />
    </div>
  );
}
