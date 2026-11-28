'use client';

import { useState, useEffect, Fragment, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import AdminLayout from '@/components/AdminLayout';
import AdminErrorBanner from '@/components/AdminErrorBanner';
import { toast } from '@/lib/adminToast';
import { orderReference, type ShippingAddress } from '@/lib/orderDelivery';
import OrderDeliveryAddress from './_components/OrderDeliveryAddress';
import styles from './page.module.css';

const API = process.env.NEXT_PUBLIC_API_URL;

type OrderItem = {
  name: string;
  price: number;
  colour: string;
  size: string;
  quantity: number;
};

type Order = {
  _id: string;
  orderNumber?: string;
  stripeSessionId: string;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  shippingAddress: ShippingAddress | null;
  items: OrderItem[];
  total: number;
  shippingCost: number;
  shippingMethod: string | null;
  shippingTracked?: boolean;
  status: string;
  trackingNumber?: string;
  createdAt: string;
};

const STATUS_OPTIONS = ['all', 'pending', 'paid', 'processing', 'shipped', 'delivered', 'cancelled', 'returned', 'partially_refunded', 'refunded', 'failed'];
const DISPATCH_STATUSES = 'paid,processing';
const VALID_STATUSES_SET = new Set([...STATUS_OPTIONS, DISPATCH_STATUSES]);

const STATUS_BADGE: Record<string, string> = {
  pending: styles.badgePending,
  paid: styles.badgePaid,
  processing: styles.badgeProcessing,
  shipped: styles.badgeShipped,
  delivered: styles.badgeDelivered,
  cancelled: styles.badgeCancelled,
  returned: styles.badgeCancelled,
  refunded: styles.badgeCancelled,
  partially_refunded: styles.badgeCancelled,
  failed: styles.badgeFailed,
};

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-IE', {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

function OrderPreview({ order, id }: { order: Order; id: string }) {
  const reference = orderReference(order);
  const tracking = order.trackingNumber || (order.shippingTracked === false ? 'Untracked service' : 'No tracking number');

  return (
    <div id={id}>
      <div className={styles.detailMeta}>
        <div className={styles.metaBlock}>
          <h4>Delivery address</h4>
          <OrderDeliveryAddress address={order.shippingAddress} customerName={order.customerName} reference={reference} />
        </div>
        <div className={styles.metaBlock}>
          <h4>Delivery service</h4>
          <p>{order.shippingMethod || 'Service not recorded'}</p>
          <p>{tracking}</p>
        </div>
        <div className={styles.metaBlock}>
          <h4>Buyer</h4>
          <p>{order.customerName || '—'}</p>
          <p>{order.customerEmail || '—'}</p>
          {order.customerPhone && <p>{order.customerPhone}</p>}
        </div>
      </div>
      <div className={styles.itemsScroll}>
        <table className={styles.itemsTable} aria-label={'Items in order ' + reference}>
          <thead><tr><th>Product</th><th>Colour</th><th>Size</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead>
          <tbody>{order.items.map((item, i) => (
            <tr key={i}>
              <td>{item.name}</td><td>{item.colour || '—'}</td><td>{item.size || '—'}</td><td>{item.quantity}</td>
              <td>€{Number(item.price).toFixed(2)}</td><td>€{(item.price * item.quantity).toFixed(2)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className={styles.detailFooter}>
        {order.stripeSessionId && <span className={styles.sessionId}>{order.stripeSessionId}</span>}
        <Link href={'/admin/orders/' + order._id} className={styles.viewLink}>View full order →</Link>
      </div>
    </div>
  );
}

function PreviewToggle({ expanded, id, reference, onToggle }: {
  expanded: boolean; id: string; reference: string; onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.previewToggle}
      aria-label={(expanded ? 'Hide' : 'Show') + ' preview for order ' + reference}
      aria-expanded={expanded}
      aria-controls={expanded ? id : undefined}
      onClick={event => { event.stopPropagation(); onToggle(); }}
    >
      <ChevronDown size={15} aria-hidden="true" />
    </button>
  );
}

export default function AdminOrdersPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<Order[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  // Honour ?status= links from the dashboard / Growth Engine / Today strip —
  // without this they landed on an unfiltered list.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const s = new URLSearchParams(window.location.search).get('status');
    if (s && VALID_STATUSES_SET.has(s)) setStatusFilter(s);
  }, []);

  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});
  const [countsTotal, setCountsTotal] = useState(0);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API}/api/orders/status-counts`, { credentials: 'include' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        setStatusCounts(data.counts ?? {});
        setCountsTotal(data.total ?? 0);
      } catch (err) {
        console.error('[orders] status counts failed:', err);
        toast('Could not load status counts', 'error');
      }
    })();
  }, []);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    const params = new URLSearchParams();
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (search) params.set('search', search);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    params.set('page', String(page));
    params.set('limit', '50');

    setLoadError('');
    try {
      const res = await fetch(`${API}/api/orders?${params}`, { credentials: 'include', signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setOrders(Array.isArray(data.orders) ? data.orders : []);
      setTotal(data.total ?? 0);
      setPages(data.pages ?? 1);
    } catch (err) {
      if (signal?.aborted) return;
      console.error('[orders] load failed:', err);
      setLoadError('Could not load orders. Check your connection and try again.');
      setOrders([]);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [statusFilter, search, from, to, page]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  function applySearch() {
    setSearch(searchInput.trim());
    setPage(1);
  }

  function toggle(id: string) {
    setExpandedId(prev => (prev === id ? null : id));
  }

  function clearFilters() {
    setStatusFilter('all'); setSearch(''); setSearchInput('');
    setFrom(''); setTo(''); setPage(1);
  }

  const hasActiveFilters = statusFilter !== 'all' || !!search || !!from || !!to;

  return (
    <AdminLayout active="orders">
      <div className={styles.header}>
        <h2>Orders</h2>
        <span className={styles.count}>{total} total</span>
        <Link
          href="/admin/orders/new"
          style={{
            marginLeft: 'auto', fontSize: 12, padding: '8px 14px',
            border: '1px solid var(--color-ink)', background: 'var(--color-ink)',
            color: 'var(--admin-surface)', textDecoration: 'none',
          }}
        >
          + New order
        </Link>
      </div>

      {/* Status chips */}
      <div className={styles.chipRow}>
        <button
          className={`${styles.chip} ${statusFilter === 'all' ? styles.chipActive : ''}`}
          aria-pressed={statusFilter === 'all'}
          onClick={() => { setStatusFilter('all'); setPage(1); }}
        >
          All ({countsTotal})
        </button>
        <button
          className={styles.chip + (statusFilter === DISPATCH_STATUSES ? ' ' + styles.chipActive : '')}
          aria-pressed={statusFilter === DISPATCH_STATUSES}
          onClick={() => { setStatusFilter(DISPATCH_STATUSES); setPage(1); }}
        >
          To dispatch ({(statusCounts.paid || 0) + (statusCounts.processing || 0)})
        </button>
        {STATUS_OPTIONS.filter(s => s !== 'all' && (statusCounts[s] ?? 0) > 0).map(s => (
          <button
            key={s}
            className={`${styles.chip} ${statusFilter === s ? styles.chipActive : ''}`}
            aria-pressed={statusFilter === s}
            onClick={() => { setStatusFilter(s); setPage(1); }}
          >
            {s.charAt(0).toUpperCase() + s.slice(1).replaceAll('_', ' ')} ({statusCounts[s]})
          </button>
        ))}
      </div>

      {/* Filter bar */}
      <div className={styles.filterBar}>
        <div className={styles.searchWrap}>
          <input
            className={styles.filterInput}
            type="search"
            aria-label="Search orders"
            placeholder="Order #, name or email…"
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && applySearch()}
          />
          <button className={styles.searchBtn} onClick={applySearch}>Search</button>
        </div>

        <div className={styles.dateRange}>
          <input
            className={styles.filterInput}
            type="date"
            aria-label="Orders from date"
            value={from}
            onChange={e => { setFrom(e.target.value); setPage(1); }}
          />
          <span className={styles.dateSep}>–</span>
          <input
            className={styles.filterInput}
            type="date"
            aria-label="Orders to date"
            value={to}
            onChange={e => { setTo(e.target.value); setPage(1); }}
          />
        </div>

        {hasActiveFilters && (
          <button className={styles.clearBtn} onClick={clearFilters}>Clear</button>
        )}
      </div>

      <AdminErrorBanner error={loadError} onRetry={() => void load()} />

      {loading ? (
        <p className={styles.loading}>Loading…</p>
      ) : orders.length === 0 ? (
        <div className={styles.emptyState}>
          <p className={styles.empty}>
            {hasActiveFilters ? 'No orders match your filters.' : 'No orders yet.'}
          </p>
          {hasActiveFilters && (
            <button className={styles.clearBtn} onClick={clearFilters}>Clear filters</button>
          )}
        </div>
      ) : (
        <>
          {(statusFilter === DISPATCH_STATUSES || statusFilter === 'paid' || statusFilter === 'processing') && total > 0 && (
            <div className={styles.fulfilBanner}>
              {total} {total === 1 ? 'order' : 'orders'} waiting to ship
            </div>
          )}

          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <colgroup>
                <col className={styles.orderCol} />
                <col />
                <col className={styles.deliveryCol} />
                <col className={styles.quantityCol} />
                <col className={styles.totalCol} />
                <col className={styles.statusCol} />
                <col className={styles.previewCol} />
              </colgroup>
              <thead>
                <tr><th>Order</th><th>Buyer</th><th>Delivery to</th><th>Items</th><th>Total</th><th>Status</th><td /></tr>
              </thead>
              <tbody>
                {orders.map(order => {
                  const href = '/admin/orders/' + order._id;
                  const reference = orderReference(order);
                  const previewId = 'order-preview-desktop-' + order._id;
                  const expanded = expandedId === order._id;
                  const badgeClass = STATUS_BADGE[order.status] || styles.badgePending;
                  return (
                    <Fragment key={order._id}>
                      <tr className={styles.summaryRow + (expanded ? ' ' + styles.summaryRowOpen : '')} onClick={() => router.push(href)}>
                        <td>
                          <Link className={styles.orderRef} href={href} onClick={event => event.stopPropagation()}>#{reference}</Link>
                          <span className={styles.dateCell}>{formatDate(order.createdAt)}</span>
                        </td>
                        <td>
                          <span className={styles.customerName}>{order.customerName || '—'}</span>
                          <span className={styles.customerEmail}>{order.customerEmail || '—'}</span>
                        </td>
                        <td><OrderDeliveryAddress compact address={order.shippingAddress} customerName={order.customerName} reference={reference} /></td>
                        <td>{order.items.reduce((sum, item) => sum + item.quantity, 0)}</td>
                        <td>€{(order.total ?? 0).toFixed(2)}</td>
                        <td><span className={styles.badge + ' ' + badgeClass}>{order.status.replaceAll('_', ' ')}</span></td>
                        <td className={styles.chevronCell}><PreviewToggle expanded={expanded} id={previewId} reference={reference} onToggle={() => toggle(order._id)} /></td>
                      </tr>
                      {expanded && <tr className={styles.detailRow}><td colSpan={7}>
                        <div className={styles.detail}><OrderPreview order={order} id={previewId} /></div>
                      </td></tr>}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className={styles.cardList}>
            {orders.map(order => {
              const href = '/admin/orders/' + order._id;
              const reference = orderReference(order);
              const previewId = 'order-preview-mobile-' + order._id;
              const expanded = expandedId === order._id;
              const badgeClass = STATUS_BADGE[order.status] || styles.badgePending;
              const quantity = order.items.reduce((sum, item) => sum + item.quantity, 0);
              return (
                <article key={order._id} className={styles.orderCard + (expanded ? ' ' + styles.orderCardOpen : '')} onClick={() => router.push(href)}>
                  <div className={styles.cardRow1}>
                    <Link className={styles.orderRef} href={href} onClick={event => event.stopPropagation()}>#{reference}</Link>
                    <div className={styles.cardTotalChevron}>
                      <strong className={styles.cardTotal}>€{(order.total ?? 0).toFixed(2)}</strong>
                      <PreviewToggle expanded={expanded} id={previewId} reference={reference} onToggle={() => toggle(order._id)} />
                    </div>
                  </div>
                  <div className={styles.cardBadgeDate}>
                    <span className={styles.badge + ' ' + badgeClass}>{order.status.replaceAll('_', ' ')}</span>
                    <span className={styles.cardDate}>{formatDate(order.createdAt)} · {quantity} {quantity === 1 ? 'item' : 'items'}</span>
                  </div>
                  {!expanded && <div className={styles.cardDelivery}>
                    <OrderDeliveryAddress compact address={order.shippingAddress} customerName={order.customerName} reference={reference} />
                  </div>}
                  {expanded && <div className={styles.cardDetailInner} onClick={event => event.stopPropagation()}>
                    <OrderPreview order={order} id={previewId} />
                  </div>}
                </article>
              );
            })}
          </div>

          {pages > 1 && (
            <div className={styles.pagination}>
              <button
                className={styles.pageBtn}
                disabled={page === 1}
                onClick={() => setPage(p => p - 1)}
              >← Prev</button>
              <span className={styles.pageInfo}>Page {page} of {pages} · {total} orders</span>
              <button
                className={styles.pageBtn}
                disabled={page === pages}
                onClick={() => setPage(p => p + 1)}
              >Next →</button>
            </div>
          )}
        </>
      )}
    </AdminLayout>
  );
}
