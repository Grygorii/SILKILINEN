'use client';

import { useRouter } from 'next/navigation';
import Card from '../Card';
import styles from './Zone3Working.module.css';

type TopProduct = {
  productId: string; productName: string; imageUrl: string | null;
  unitsSold: number; revenue: number; linkTo: string;
};
type TrafficSource = {
  source: string; displayLabel: string;
  visitors: number; buyers: number;
  conversionPercent: number | null;
  percentOfTraffic: number | null;
  attributedOrders?: number;
  revenue?: number;
};
type BestConverting = {
  productId: string; productName: string; imageUrl: string | null;
  conversionPercent: number; linkTo: string;
} | null;
type GeoCountry = { country: string; countryCode: string | null; visitors: number; percentOfTraffic: number | null };
type GeoCity    = { city: string; country: string | null; visitors: number; percentOfTraffic: number | null };

type ChatgptSignal = 'browser_referrer' | 'landing_tag' | 'checkout_source' | 'source_only';

type Zone3Data = {
  topProducts30d:           TopProduct[];
  topTrafficSources30d:     TrafficSource[];
  topCountries30d:          GeoCountry[];
  topCities30d:             GeoCity[];
  bestConvertingProduct30d: BestConverting;
  showConversion:           boolean;
  attribution?: {
    summary: { orders: number; netRevenueEUR: number; linkedOrders: number; unlinkedOrders: number };
    quality?: { minimumConversionBrowsers?: number };
    orders: { id: string; orderNumber: string; createdAt?: string; totalEUR: number; sourceLabel: string; firstBrowserSourceLabel?: string; chatgptSignal?: ChatgptSignal; basis: string; linkTo: string }[];
  };
};

function fmtCents(cents: number) {
  return `€${(cents / 100).toFixed(2)}`;
}

const orderDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Europe/Dublin' });
const sourceEvidence: Record<string, string> = {
  first_observed_browser_source: 'Source on first tracked visit',
  recorded_order_source: 'Source saved with the order',
  observed_landing_source: 'Source recorded on arrival',
  browser_not_observed_in_window: 'Browser activity unavailable for this period',
  missing_link: 'Source could not be assigned',
  manual_order: 'Manual order',
};

const chatgptEvidence: Record<ChatgptSignal, string> = {
  browser_referrer: 'ChatGPT referral observed on arrival',
  landing_tag: 'ChatGPT-tagged landing link · browser referrer unconfirmed',
  checkout_source: 'ChatGPT recorded at checkout · landing unverified',
  source_only: 'ChatGPT source recorded · landing unverified',
};

export default function Zone3Working({ data }: { data: Zone3Data }) {
  const router = useRouter();
  const { topProducts30d, topTrafficSources30d, bestConvertingProduct30d, showConversion } = data;
  const topCountries30d = data.topCountries30d ?? [];
  const topCities30d    = data.topCities30d    ?? [];

  return (
    <Card title="WHAT'S WORKING">
      {data.attribution && <div style={{ padding: 16, marginBottom: 20, background: 'var(--admin-bg)', fontSize: 13, lineHeight: 1.8 }}>
        <strong>{data.attribution.summary.orders} purchases · €{data.attribution.summary.netRevenueEUR.toFixed(2)} net order value (30 days)</strong><br />
        {data.attribution.summary.linkedOrders} orders linked to browsers; {data.attribution.summary.unlinkedOrders} website orders unlinked.
        {data.attribution.summary.unlinkedOrders > 0 && <>  Those orders still count toward paid orders and net sales.</>}
        <details style={{ marginTop: 8 }}><summary style={{ cursor: 'pointer' }}>Order source details</summary>
          {data.attribution.orders.map(order => <p key={order.id}>
            {order.createdAt && <time dateTime={order.createdAt} className={styles.orderDate}>{orderDate.format(new Date(order.createdAt))} · </time>}
            <a href={order.linkTo}>{order.orderNumber || 'View order'}</a> · €{order.totalEUR.toFixed(2)} · {order.sourceLabel}
            <span className={styles.orderDate}> · {sourceEvidence[order.basis] || 'Source evidence unavailable'}
              {order.firstBrowserSourceLabel && ' · First tracked as ' + order.firstBrowserSourceLabel}
              {order.chatgptSignal && <> · <strong>{chatgptEvidence[order.chatgptSignal]}</strong></>}
            </span>
          </p>)}
        </details>
      </div>}
      <div className={styles.grid}>

        {/* Top products */}
        <div>
          <p style={{ fontSize: 10, letterSpacing: '1.5px', textTransform: 'uppercase', color: 'var(--admin-ink-muted)', marginBottom: 12 }}>
            Top products (30 days)
          </p>
          {topProducts30d.length === 0 ? (
            <p style={{ fontSize: 13, color: 'var(--admin-ink-muted)', fontStyle: 'italic' }}>
              Top products will appear here once you have orders.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {topProducts30d.map(p => (
                <button
                  key={String(p.productId)}
                  onClick={() => router.push(p.linkTo)}
                  style={{
                    display:    'flex',
                    alignItems: 'center',
                    gap:         10,
                    background: 'none',
                    border:     '1px solid var(--admin-line)',
                    padding:    '10px 12px',
                    cursor:     'pointer',
                    textAlign:  'left',
                    width:      '100%',
                  }}
                >
                  {p.imageUrl ? (
                    <img src={p.imageUrl} alt={p.productName} style={{ width: 36, height: 36, objectFit: 'cover', flexShrink: 0 }} />
                  ) : (
                    <div style={{ width: 36, height: 36, background: 'var(--admin-bg)', flexShrink: 0 }} />
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p style={{ fontSize: 13, color: 'var(--admin-ink)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {p.productName}
                    </p>
                    <p style={{ fontSize: 11, color: 'var(--admin-ink-muted)' }}>
                      {p.unitsSold} sold · {fmtCents(p.revenue)}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right column: traffic sources + best converting */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          <div>
            <p className={styles.sectionLabel}>Traffic and orders by source (30 days)</p>
            {topTrafficSources30d.length === 0 ? (
              <p className={styles.empty}>Source data will appear as visits or paid orders are recorded.</p>
            ) : (
              <>
                <div className={styles.tableWrap}>
                  <table className={styles.sourceTable} aria-label="Traffic and paid orders by source">
                    <thead><tr>
                      <th scope="col">Source</th>
                      <th scope="col">Browsers</th>
                      <th scope="col">Paid orders</th>
                      <th scope="col">Net sales</th>
                      {showConversion && <th scope="col">Conversion</th>}
                    </tr></thead>
                    <tbody>{topTrafficSources30d.map(row => (
                      <tr key={row.source}>
                        <th scope="row">{row.source === 'unknown' ? 'Source unassigned' : row.displayLabel}</th>
                        <td>{row.visitors}{row.percentOfTraffic != null && <small>{row.percentOfTraffic.toFixed(1)}%</small>}</td>
                        <td>{row.attributedOrders ?? '—'}</td>
                        <td>{row.revenue == null ? '—' : fmtCents(row.revenue)}</td>
                        {showConversion && <td>{row.conversionPercent == null ? '—' : row.conversionPercent.toFixed(1) + '%'}</td>}
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
                {showConversion && <p className={styles.tableNote}>
                  Conversion needs at least {data.attribution?.quality?.minimumConversionBrowsers ?? 20} tracked browsers for the source and a matching browser for every website order in the period. A rate is also withheld when checkout and first-visit sources differ for that row.
                </p>}
              </>
            )}
          </div>

          {/* Top countries */}
          {topCountries30d.length > 0 && (
            <div>
              <p style={{ fontSize: 10, letterSpacing: '1.5px', textTransform: 'uppercase', color: 'var(--admin-ink-muted)', marginBottom: 12 }}>
                Recorded locations (30 days)
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
                {topCountries30d.map(c => (
                  <div key={c.country} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0', borderBottom: '1px solid var(--admin-line)', fontSize: 13 }}>
                    <span style={{ flex: 1, color: 'var(--admin-ink)' }}>{c.country}</span>
                    <span style={{ color: 'var(--admin-ink-muted)', fontSize: 12, textAlign: 'right' }}>
                      {c.percentOfTraffic != null ? `${c.percentOfTraffic.toFixed(1)}%` : `${c.visitors}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Top cities */}
          {topCities30d.length > 0 && (
            <div>
              <p style={{ fontSize: 10, letterSpacing: '1.5px', textTransform: 'uppercase', color: 'var(--admin-ink-muted)', marginBottom: 12 }}>
                Recorded cities (30 days)
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
                {topCities30d.map(c => (
                  <div key={`${c.city}-${c.country}`} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0', borderBottom: '1px solid var(--admin-line)', fontSize: 13 }}>
                    <span style={{ flex: 1, color: 'var(--admin-ink)' }}>{c.city}{c.country ? `, ${c.country}` : ''}</span>
                    <span style={{ color: 'var(--admin-ink-muted)', fontSize: 12, textAlign: 'right' }}>
                      {c.percentOfTraffic != null ? `${c.percentOfTraffic.toFixed(1)}%` : `${c.visitors}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Best converting */}
          <div>
            <p style={{ fontSize: 10, letterSpacing: '1.5px', textTransform: 'uppercase', color: 'var(--admin-ink-muted)', marginBottom: 12 }}>
              Best converting
            </p>
            {bestConvertingProduct30d === null ? (
              <p style={{ fontSize: 13, color: 'var(--admin-ink-muted)', fontStyle: 'italic' }}>
                Not ranked: reliable product-to-purchase linkage is not yet established. Sales above remain available.
              </p>
            ) : (
              <button
                onClick={() => router.push(bestConvertingProduct30d!.linkTo)}
                style={{
                  display:    'flex',
                  alignItems: 'center',
                  gap:         10,
                  background: 'none',
                  border:     '1px solid var(--admin-line)',
                  padding:    '10px 12px',
                  cursor:     'pointer',
                  textAlign:  'left',
                  width:      '100%',
                }}
              >
                {bestConvertingProduct30d.imageUrl ? (
                  <img
                    src={bestConvertingProduct30d.imageUrl}
                    alt={bestConvertingProduct30d.productName}
                    style={{ width: 36, height: 36, objectFit: 'cover', flexShrink: 0 }}
                  />
                ) : (
                  <div style={{ width: 36, height: 36, background: 'var(--admin-bg)', flexShrink: 0 }} />
                )}
                <div>
                  <p style={{ fontSize: 13, color: 'var(--admin-ink)' }}>{bestConvertingProduct30d.productName}</p>
                  <p style={{ fontSize: 11, color: 'var(--admin-success)' }}>
                    {bestConvertingProduct30d.conversionPercent.toFixed(1)}% of viewers buy
                  </p>
                </div>
              </button>
            )}
          </div>
        </div>

      </div>
      <p style={{ marginTop: 16, fontSize: 12, color: 'var(--admin-ink-muted)' }}>Traffic shares use tracked browser IDs, not verified people or timed sessions. Location is not proof of buyer demand or bots. Product sales above are units and gross line values, not order counts or net revenue.</p>
    </Card>
  );
}
