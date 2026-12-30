import styles from '../legal.module.css';
import { SITE } from '@/lib/i18n';

export const metadata = {
  alternates: { canonical: `${SITE}/privacy-policy` },
  title: 'Privacy Policy',
  description: 'How SILKILINEN collects, uses, and protects your personal data under GDPR.',
};

export default function PrivacyPolicyPage() {
  return (
    <main className={styles.page}>
      <div className={styles.inner}>
        <header className={styles.header}>
          <h1>Privacy Policy</h1>
          <p>Effective date: 1 May 2026 · Last updated: 18 June 2026</p>
        </header>

        <section className={styles.section}>
          <h2>Who we are</h2>
          <p>
            SILKILINEN is an online retailer of silk and linen intimates, operated from Donegal, Ireland.
            We are the data controller for the personal information collected through this website
            (<a href={SITE}>silkilinen.com</a>).
          </p>
          <p>Contact: <a href="mailto:hello@silkilinen.com">hello@silkilinen.com</a></p>
        </section>

        <section className={styles.section}>
          <h2>What data we collect</h2>
          <p>When you place an order we collect:</p>
          <ul>
            <li>Full name and billing address</li>
            <li>Shipping address</li>
            <li>Email address</li>
            <li>Phone number</li>
            <li>Payment information (processed directly by Stripe — we never see your card details)</li>
          </ul>
          <p>When you browse the site we may collect:</p>
          <ul>
            <li>Anonymised usage data via cookies (pages visited, session duration)</li>
            <li>Device and browser type</li>
            <li>IP address (for fraud prevention)</li>
          </ul>
        </section>

        <section className={styles.section}>
          <h2>How we use your data</h2>
          <ul>
            <li>To process and fulfil your order</li>
            <li>To send order confirmation and shipping notifications by email</li>
            <li>To handle returns, refunds, and customer service queries</li>
            <li>To comply with legal obligations (tax records, consumer rights)</li>
            <li>To prevent fraud</li>
          </ul>
          <p>
            Our legal basis for processing is <strong>contract performance</strong> (Article 6(1)(b) GDPR)
            for order-related data, <strong>legitimate interests</strong> (Article 6(1)(f) GDPR)
            for fraud prevention, and <strong>consent</strong> (Article 6(1)(a) GDPR) for the optional
            analytics and marketing cookies described below.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Third parties we share data with</h2>
          <ul>
            <li><strong>Stripe</strong> — payment processing (PCI-DSS compliant). <a href="https://stripe.com/ie/privacy" target="_blank" rel="noopener noreferrer">Stripe Privacy Policy</a></li>
            <li><strong>Railway</strong> — backend server hosting</li>
            <li><strong>Vercel</strong> — frontend hosting and CDN</li>
            <li><strong>MongoDB Atlas</strong> — encrypted cloud database for order records</li>
            <li><strong>Cloudinary</strong> — product image storage and delivery</li>
            <li><strong>Resend</strong> — transactional email delivery (order confirmations)</li>
            <li><strong>Meta Platforms Ireland</strong> — with marketing consent, the Meta Pixel helps us measure Facebook and Instagram ads and show relevant ads. <a href="https://www.facebook.com/privacy/policy/" target="_blank" rel="noopener noreferrer">Meta Privacy Policy</a></li>
            <li><strong>Google Analytics (Google LLC)</strong> — website analytics, loaded only with your consent. <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google Privacy Policy</a></li>
            <li><strong>Microsoft Clarity (Microsoft Corporation)</strong> — behavioural analytics (heatmaps and session replay), loaded only with your consent. <a href="https://privacy.microsoft.com/privacystatement" target="_blank" rel="noopener noreferrer">Microsoft Privacy Statement</a></li>
          </ul>
          <p>We do not sell your personal data to any third party.</p>
        </section>

        <section className={styles.section}>
          <h2>Cookies and analytics</h2>
          <p><strong>Essential storage.</strong> Your cart contents are stored in your browser&apos;s local storage so items persist between visits. No server-side session cookie is created for shop visitors. This storage is strictly necessary and always active.</p>
          <p><strong>Optional marketing cookies.</strong> If you accept marketing cookies, Meta may receive your browser and cookie identifiers, IP address, pages visited, product IDs, cart activity, checkout starts and purchase values. You can withdraw consent in Cookie preferences in the footer.</p>
          <p><strong>Optional analytics cookies.</strong> With your consent, we use <strong>Google Analytics 4</strong> and <strong>Microsoft Clarity</strong> to understand how visitors use the site so we can improve it. These tools are loaded <em>only after</em> you accept analytics cookies in our cookie banner — if you decline, they are never activated. You can change or withdraw your choice at any time using the <strong>Cookie preferences</strong> link in the footer.</p>
          <p>We partner with Microsoft Clarity to capture how you use and interact with our website through behavioural metrics, heatmaps, and session replay, in order to improve our products and services. Website usage data is captured using first- and third-party cookies and other tracking technologies. For more information about how Microsoft collects and uses your data, see the <a href="https://privacy.microsoft.com/privacystatement" target="_blank" rel="noopener noreferrer">Microsoft Privacy Statement</a>.</p>
        </section>

        <section className={styles.section}>
          <h2>How long we keep your data</h2>
          <ul>
            <li>Order records are retained for <strong>7 years</strong> as required by Irish Revenue for tax purposes.</li>
            <li>Email correspondence is retained for <strong>2 years</strong>.</li>
            <li>Analytics data is anonymised and retained for <strong>12 months</strong>.</li>
          </ul>
        </section>

        <section className={styles.section}>
          <h2>Your rights under GDPR</h2>
          <p>You have the right to:</p>
          <ul>
            <li><strong>Access</strong> — request a copy of the personal data we hold about you</li>
            <li><strong>Rectification</strong> — ask us to correct inaccurate data</li>
            <li><strong>Erasure</strong> — ask us to delete your data (subject to legal retention obligations)</li>
            <li><strong>Portability</strong> — receive your data in a structured, machine-readable format</li>
            <li><strong>Restriction</strong> — ask us to limit processing in certain circumstances</li>
            <li><strong>Objection</strong> — object to processing based on legitimate interests</li>
          </ul>
          <p>
            To exercise any of these rights, email us at <a href="mailto:hello@silkilinen.com">hello@silkilinen.com</a>.
            We will respond within 30 days. If you are unsatisfied with our response, you may lodge a complaint
            with the <a href="https://www.dataprotection.ie/" target="_blank" rel="noopener noreferrer">Data Protection Commission of Ireland</a>.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Changes to this policy</h2>
          <p>
            We may update this Privacy Policy from time to time. Material changes will be communicated
            via email if you have placed an order with us. The effective date at the top of this page
            will always reflect the most recent update.
          </p>
        </section>
      </div>
    </main>
  );
}
