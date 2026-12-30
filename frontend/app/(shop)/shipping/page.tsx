import { safeJsonLd } from '@/lib/safeJsonLd';
import styles from './page.module.css';
import { SITE } from '@/lib/i18n';
import { FALLBACK_TIERS } from '@/lib/shippingFallback';
import { deliveryCountryName, type PublicDelivery, type PublicDeliveryMethod } from '@/lib/deliveryCountries';
import { DISPATCH_DAYS, getShippingPolicy, shippingServices } from '@/lib/shippingSchema';

export const metadata = {
  alternates: { canonical: `${SITE}/shipping` },
  title: 'Shipping',
  description: 'SILKILINEN delivery countries, shipping costs, and estimated delivery times.',
};


type RateRow = PublicDeliveryMethod & { region: string; countries: string[] };

function rateRows(policy: PublicDelivery | null): RateRow[] {
  if (!policy) return FALLBACK_TIERS.map(tier => ({ ...tier, id: 'standard', label: 'Standard delivery', region: tier.label, countries: [], tracked: null, freeThreshold: null }));
  const rows = new Map<string, RateRow>();
  for (const destination of policy.destinations) {
    for (const method of destination.methods) {
      const key = JSON.stringify([destination.region, method.label, method.cost, method.tracked, method.deliveryMin, method.deliveryMax, method.freeThreshold]);
      const existing = rows.get(key);
      if (existing) existing.countries.push(destination.country);
      else rows.set(key, { ...method, region: destination.region, countries: [destination.country] });
    }
  }
  return [...rows.values()];
}

export default async function ShippingPage() {
  const policy = await getShippingPolicy();
  const rows = rateRows(policy);
  const services = shippingServices(policy);
  return (
    <main className={styles.page}>
      {services.length > 0 && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd({
          '@context': 'https://schema.org',
          '@type': 'OnlineStore',
          '@id': `${SITE}/#store`,
          name: 'Silkilinen',
          url: SITE,
          hasShippingService: services,
        }) }} />
      )}
      <div className={styles.inner}>
        <header className={styles.header}>
          <h1>Shipping</h1>
          <p>Everything you need to know about getting your order — calmly and clearly.</p>
        </header>

        <section className={styles.section}>
          <h2>How we ship</h2>
          <p>
            Orders are normally carefully prepared and dispatched within {DISPATCH_DAYS.min}–{DISPATCH_DAYS.max} business days of payment
            confirmation. If a current dispatch announcement specifies a delay, that announcement takes precedence.
          </p>
          <p style={{ marginTop: '16px' }}>
            <strong>For UK customers:</strong> We ship across the border from Derry to give
            you fast, customs-free UK delivery. No surprise charges, no waiting for customs
            clearance. Buncrana to Derry is a 25-minute drive — one of the quiet advantages
            of being a Donegal brand.
          </p>
          <p style={{ marginTop: '16px' }}>
            Everywhere else: we ship from Donegal, Ireland.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Shipping rates</h2>
          {rows.length === 0 ? <p>Delivery is currently unavailable.</p> : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Destinations</th>
                  <th>Service</th>
                  <th>Cost</th>
                  <th>Free from</th>
                  <th>Estimated delivery</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.region + '-' + row.id + '-' + index}>
                    <td><strong>{row.region === 'Worldwide' && row.countries.length ? 'Other destinations' : row.region}</strong>{row.countries.length > 0 && <p>{row.countries.map(deliveryCountryName).sort().join(', ')}</p>}</td>
                    <td>{row.label}{row.tracked === true ? ' · Tracked' : row.tracked === false ? ' · Untracked' : ''}</td>
                    <td>{row.cost === 0 ? 'Free' : '€' + row.cost.toFixed(2)}</td>
                    <td>{row.freeThreshold === null ? '—' : '€' + row.freeThreshold.toFixed(2)}</td>
                    <td>{row.deliveryMin === row.deliveryMax ? row.deliveryMin : row.deliveryMin + '–' + row.deliveryMax} business days</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>)}
          <p className={styles.note}>
            Delivery times are estimates from dispatch and may vary during busy periods.
          </p>
          {/* Only when the live rates could not be loaded. Saying so costs one
              quiet line; not saying so means a figure that may be out of date
              is presented with exactly the confidence of a current one, on the
              page whose entire job is telling a customer what they will pay. */}
          {!policy && (
            <p className={styles.note}>
              These figures are indicative — we couldn’t load our current rates just now.
              The exact cost for your address is always shown at checkout before you pay.
            </p>
          )}
        </section>

        <section className={styles.section}>
          <h2>Tracking</h2>
          <p>
            If your service includes tracking, you can find the details in your shipping email and in your customer account once the parcel is dispatched.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Customs and duties</h2>
          <p>
            <strong>For UK customers:</strong> No customs charges — we ship from within
            the UK (Derry).
          </p>
          <p style={{ marginTop: '12px' }}>
            <strong>For all other non-EU customers</strong> (US, Canada, Australia, etc.):
            Your parcel may be subject to import duties or taxes when it arrives in your
            country. These charges are the responsibility of the customer and are not
            included in our shipping rates. Please check with your local customs office
            if you&apos;re unsure.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Returns</h2>
          <p>
            For returns information, see our{' '}
            <a href="/returns">Returns &amp; Refunds page</a>.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Questions?</h2>
          <p>
            Reach us at <a href="mailto:hello@silkilinen.com">hello@silkilinen.com</a> — we
            respond within one business day.
          </p>
        </section>
      </div>
    </main>
  );
}
