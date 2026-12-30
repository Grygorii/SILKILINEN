'use client';

import { useState, useEffect, useEffectEvent, useRef } from 'react';
import { useCart } from '@/context/CartContext';
import { useCookieConsent } from '@/context/CookieConsentContext';
import { marketingAllowed, metaEvent } from '@/lib/metaPixel';
import { allowsAnalytics } from '@/lib/analyticsConsent';
import { useCurrency } from '@/context/CurrencyContext';
import { trackBeginCheckout, trackEvent } from '@/lib/analytics';
import { checkoutAnalytics } from '@/lib/checkoutAttribution';
import { rememberConfirmation } from '@/lib/purchaseConfirmation';
import { useCustomer } from '@/context/CustomerContext';
import { loadStripe } from '@stripe/stripe-js';
import {
  Elements,
  AddressElement,
  PaymentElement,
  useStripe,
  useElements,
} from '@stripe/react-stripe-js';
import Button from '@/components/ui/Button';
import GoogleCheckoutSignIn from '@/components/GoogleCheckoutSignIn';
import UKShipBadge from '@/components/UKShipBadge';
import styles from './page.module.css';
import { byDeliveryCountryName, deliveryCountryName, type PublicDeliveryMethod } from '@/lib/deliveryCountries';
import { useDeliveryCountries } from '@/lib/useFreeShipping';
import { usePathname } from 'next/navigation';
import { localeFromPathname, localeHref } from '@/lib/i18n';
import { getDictionary, type StorefrontDictionary } from '@/lib/dictionaries';

const stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!);
const API = process.env.NEXT_PUBLIC_API_URL;

type ShippingInfo = PublicDeliveryMethod & { isFree: boolean };
type SummaryItem = { name: string; price: number; colour?: string; size?: string; quantity: number };
type OrderSummary = {
  // The backend-validated line items the totals below are computed from. Render
  // these (not the raw cart) so the lines a customer sees always sum to what
  // they're charged.
  items?: SummaryItem[];
  subtotal: number;
  discountCode: string | null;
  discountAmount: number;
  // Specific validation message from the backend when a code is rejected.
  // null when accepted, or when no code was attempted.
  discountError?: string | null;
  shipping: ShippingInfo;
  shippingOptions?: ShippingInfo[];
  shippingCountry?: string;
  total: number;
  // The amounts above are already in the charge currency; the symbol renders them.
  currency?: string;
  currencySymbol?: string;
};

function DeliveryChoices({ summary, disabled, onChange }: {
  summary: OrderSummary; disabled: boolean; onChange: (id: string) => void;
}) {
  const options = summary.shippingOptions || [];
  if (!options.length) return null;
  return (
    <fieldset className={styles.deliveryChoices} disabled={disabled}>
      <legend>Delivery service</legend>
      {options.map(option => (
        <label className={styles.deliveryChoice} key={option.id}>
          <input type="radio" name="checkout-delivery-service" checked={summary.shipping.id === option.id} onChange={() => onChange(option.id)} />
          <span><strong>{option.label}</strong><small>
            {option.deliveryMin === option.deliveryMax ? option.deliveryMin : option.deliveryMin + '–' + option.deliveryMax} business days after dispatch
            {option.tracked === true ? ' · Tracked' : option.tracked === false ? ' · Untracked' : ''}
          </small></span>
          <span>{option.isFree ? 'Free' : (summary.currencySymbol ?? '€') + option.cost.toFixed(2)}</span>
        </label>
      ))}
    </fieldset>
  );
}

// ── Payment + address form (must be inside <Elements>) ────────────────────────

function PaymentForm({
  summary,
  onSuccess,
  onCountryChange,
  onServiceChange,
  onEmailBlur,
  currentCountry,
  countries,
  pricing,
  defaultEmail,
  defaultName,
  defaultPhone,
  defaultAddress,
  prefillVersion,
  onBeforeSubmit,
  copy,
}: {
  summary: OrderSummary;
  onSuccess: () => void;
  onCountryChange: (country: string) => void;
  onServiceChange: (id: string) => void;
  onEmailBlur: (email: string) => Promise<OrderSummary | null>;
  currentCountry: string;
  countries: string[];
  pricing: boolean;
  defaultEmail: string;
  defaultName?: string;
  defaultPhone?: string;
  defaultAddress?: { line1?: string; line2?: string; city?: string; state?: string; postal_code?: string; country?: string } | null;
  // Bump when the signed-in identity changes so AddressElement re-mounts
  // and picks up the new defaultValues (Stripe Elements don't update
  // their defaults after mount).
  prefillVersion: string;
  onBeforeSubmit: (email: string, country: string) => Promise<OrderSummary | null>;
  copy: StorefrontDictionary['checkout'];
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [editedEmail, setEmail] = useState<string | null>(null);
  const email = editedEmail ?? defaultEmail;
  const [emailError, setEmailError] = useState('');

  // Conservative email regex — must have local@domain.tld with a real
  // TLD. Catches typos ("foo@bar", "foo@bar.") that HTML5 `type=email`
  // sometimes lets through. Won't catch valid-but-rare addresses; if a
  // real customer hits it we tighten or relax later.
  function isValidEmail(value: string): boolean {
    const trimmed = value.trim();
    if (trimmed.length < 5 || trimmed.length > 254) return false;
    return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(trimmed);
  }

  function handleEmailBlur() {
    if (email.trim() && !isValidEmail(email)) {
      setEmailError('Please enter a valid email address (e.g. you@example.com).');
      return;
    }
    setEmailError('');
    // Persist the email the MOMENT it is valid, not at submit.
    //
    // onBeforeSubmit only ran inside handleSubmit, so a shopper's address
    // reached the cart only if they clicked Pay — and someone who clicks Pay
    // does not need recovering. The customers abandoned-cart email exists for
    // are precisely the ones who typed their address and then stopped, and they
    // were the ones we never captured. Fire-and-forget: this must never delay
    // or block the payment form.
    if (isValidEmail(email)) void onEmailBlur(email.trim());
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements || pricing || submitting) return;

    if (!isValidEmail(email)) {
      setEmailError('Please enter a valid email address.');
      setError('Please enter a valid email address.');
      return;
    }
    setEmailError('');

    setSubmitting(true);
    setError('');

    try {
      const address = await elements.getElement(AddressElement)?.getValue();
      if (!address?.complete) throw new Error('Complete your delivery address before paying.');
      const latest = await onBeforeSubmit(email.trim(), address.value.address.country);
      if (!latest) throw new Error('Delivery pricing could not be confirmed. Check the selected service and try again.');
      const { error: refreshError } = await elements.fetchUpdates();
      if (refreshError) throw new Error(refreshError.message);
      if (latest.total !== summary.total || latest.shipping.id !== summary.shipping.id || latest.shippingCountry !== summary.shippingCountry) {
        throw new Error('Your order total or delivery service changed. Review the updated summary, then continue.');
      }

      const { name, phone, address: postalAddress } = address.value;
      const { error: stripeError } = await stripe.confirmPayment({
        elements,
        confirmParams: {
          return_url: window.location.origin + '/success',
          shipping: { name, phone, address: { ...postalAddress, line2: postalAddress.line2 || undefined } },
        },
        redirect: 'if_required',
      });
      if (stripeError) throw new Error(stripeError.message || 'Payment failed. Please try again.');
      onSuccess();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Payment failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  // Build the AddressElement defaultValues from any data we know about
  // the signed-in customer. Stripe's AddressElement reads these on mount
  // only — the parent re-mounts via prefillVersion when sign-in happens
  // mid-checkout so the defaults take effect.
  const addressDefaults = defaultName || defaultAddress
    ? {
        name: defaultName,
        phone: defaultPhone,
        address: {
          line1: defaultAddress?.line1 || '',
          line2: defaultAddress?.line2 || '',
          city: defaultAddress?.city || '',
          state: defaultAddress?.state || '',
          postal_code: defaultAddress?.postal_code || '',
          country: currentCountry,
        },
      }
    : { address: { country: currentCountry } };

  return (
    <form onSubmit={handleSubmit} className={styles.paymentForm}>
      <h2 className={styles.sectionTitle}>{copy.contact}</h2>
      <div>
        <label className={styles.fieldLabel} htmlFor="checkout-email">
          {copy.email} <span className={styles.req} aria-hidden="true">*</span>
        </label>
        <input
          id="checkout-email"
          type="email"
          required
          className={styles.emailInput}
          value={email}
          onChange={e => { setEmail(e.target.value); if (emailError) setEmailError(''); }}
          onBlur={handleEmailBlur}
          placeholder="you@example.com"
          autoComplete="email"
          aria-invalid={!!emailError}
        />
        {emailError && (
          <p style={{ marginTop: 6, fontSize: 12, color: 'var(--color-danger)' }}>{emailError}</p>
        )}
      </div>

      <div>
        <h2 className={styles.sectionTitle} style={{ marginBottom: 6 }}>{copy.delivery}</h2>
        <p className={styles.requiredNote}>All fields are required unless shown as optional.</p>
      </div>
      <AddressElement
        key={prefillVersion}
        options={{
          mode: 'shipping',
          allowedCountries: countries,
          // Phone is shown but the customer can leave it blank — every
          // other address field stays required by Stripe's per-country
          // rules (name, line1, city, state where applicable, postcode).
          fields: { phone: 'always' },
          validation: { phone: { required: 'never' } },
          defaultValues: addressDefaults,
        }}
        onChange={(event) => {
          const country = event.value?.address?.country;
          if (country && !submitting) onCountryChange(country);
        }}
      />

      <DeliveryChoices summary={summary} disabled={pricing || submitting} onChange={onServiceChange} />

      <h2 className={styles.sectionTitle} style={{ marginTop: '28px' }}>Payment</h2>
      <PaymentElement options={{ layout: 'tabs' }} />

      {error && <p className={styles.payError}>{error}</p>}
      <Button
        type="submit"
        variant={(!stripe || pricing || submitting) ? 'disabled' : 'primary'}
      >
        {submitting ? copy.processing.toUpperCase() : `${copy.continuePayment.toUpperCase()} · ${summary.currencySymbol ?? '€'}${summary.total.toFixed(2)}`}
      </Button>
    </form>
  );
}

// ── Main checkout page ────────────────────────────────────────────────────────

export default function CheckoutPage() {
  const locale = localeFromPathname(usePathname());
  const copy = getDictionary(locale).checkout;
  const { cart, clearCart, removeFromCart, deliveryPreference } = useCart();
  const { currency, format } = useCurrency();
  const { customer, refresh: refreshCustomer } = useCustomer();
  const { countries, policy: deliveryPolicy, ready: deliveryReady } = useDeliveryCountries();
  const allowedCountries = [...countries].sort(byDeliveryCountryName);
  const countryKey = allowedCountries.join(',');
  const savedCountry = customer?.defaultShippingAddress?.country?.trim().toUpperCase() || '';
  const [discountInput, setDiscountInput] = useState('');
  const [destinationChoice, setDestinationChoice] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [summary, setSummary] = useState<OrderSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [intentError, setIntentError] = useState('');
  // Which cart line the backend refused, so we can offer to remove it. A cart
  // holding something that sold out used to dead-end the customer at the final
  // step: a message naming the piece, and no way to proceed except working out
  // for themselves that they had to go back and delete it.
  const [unavailable, setUnavailable] = useState<
    { productId?: string; bundleId?: string; name: string; colour?: string; size?: string } | null
  >(null);

  function dropUnavailableLine() {
    if (!unavailable) return;
    const i = cart.findIndex(item =>
      (unavailable.bundleId && item.bundleId === unavailable.bundleId) ||
      (unavailable.productId && item.productId === unavailable.productId
        && (!unavailable.colour || item.colour === unavailable.colour)
        && (!unavailable.size || item.size === unavailable.size)));
    if (i >= 0) removeFromCart(i);
    // Clear the error either way: the cartKey effect re-quotes on the change,
    // and a stale error would outlive the problem it described.
    setUnavailable(null);
    setIntentError('');
  }

  // Fire begin_checkout once when the page loads with items (first-party funnel
  // + GA4). Cart subtotal is the right value here — discounts/shipping aren't
  // known yet at this funnel stage.
  const { consent, preferences } = useCookieConsent();
  const analyticsAllowed = allowsAnalytics(consent, preferences);
  const marketing = marketingAllowed(consent, preferences);
  const metaStarted = useRef(false);
  useEffect(() => {
    if (!marketing || metaStarted.current || !cart.length) return;
    metaStarted.current = metaEvent('InitiateCheckout', {
      value: Number(cart.reduce((s, i) => s + i.price * i.quantity, 0).toFixed(2)),
      currency: 'EUR', num_items: cart.reduce((s, i) => s + i.quantity, 0),
    });
  }, [cart, marketing]);
  const beginCheckoutFired = useRef(false);
  useEffect(() => {
    if (!analyticsAllowed || beginCheckoutFired.current || cart.length === 0) return;
    const value = cart.reduce((s, i) => s + i.price * i.quantity, 0);
    const count = cart.reduce((s, i) => s + i.quantity, 0);
    beginCheckoutFired.current = trackBeginCheckout(value, count);
  }, [cart, analyticsAllowed]);

  // Bumped every time the signed-in customer identity changes so the
  // Stripe AddressElement (which doesn't update defaultValues after
  // mount) re-mounts with fresh prefill values.
  const prefillVersion = customer?._id || 'guest';
  const [discountError, setDiscountError] = useState('');
  const [appliedCode, setAppliedCode] = useState('');
  const [summaryExpanded, setSummaryExpanded] = useState(false);

  // Refs so updateIntent always reads current values without triggering effects
  const paymentIntentIdRef = useRef('');
  const clientSecretRef = useRef('');
  const countryRef = useRef('');
  const shippingMethodRef = useRef('');
  const priceVersion = useRef(0);
  const intentUpdates = useRef<Promise<void>>(Promise.resolve());
  const preferredCountry = deliveryPreference.country;
  const preferredMethod = deliveryPolicy?.destinations.find(entry => entry.country === preferredCountry)
    ?.methods.find(method => method.id === deliveryPreference.methodId)?.id || '';
  const currentCountry = allowedCountries.includes(destinationChoice) ? destinationChoice
    : allowedCountries.includes(preferredCountry) ? preferredCountry
    : allowedCountries.includes(savedCountry) ? savedCountry
      : allowedCountries.includes('IE') ? 'IE' : allowedCountries[0] || '';
  const previousCartKey = useRef('');
  const appliedCodeRef = useRef('');

  function applySummary(next: OrderSummary) {
    setSummary(next);
    shippingMethodRef.current = next.shipping.id;
    const code = next.discountCode || '';
    setAppliedCode(code);
    appliedCodeRef.current = code;
  }

  // Re-validate the intent whenever the cart composition changes, so the totals
  // ALWAYS match the line items shown. Keyed on each line's id+variant+qty.
  // This also covers the cart loading from localStorage after first paint (so
  // the first intent isn't built from an empty cart), and any edit made via the
  // cart slide-over while on checkout. Without this the totals froze to the
  // first snapshot and drifted from the displayed lines.
  const cartKey = cart.map(i => `${i.productId || i.bundleId}:${i.colour}:${i.size}:${i.quantity}`).join('|') + `|${currency}`;

  // Priced order summary WITHOUT a Stripe intent — same validation, same totals.
  async function fetchQuote(discountCode?: string, country = currentCountry): Promise<OrderSummary | null> {
    const version = ++priceVersion.current;
    setLoading(true);
    setIntentError('');
    try {
      const res = await fetch(`${API}/api/v2/checkout/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: cart.map(i => ({
            productId: i.productId,
            bundleId: i.bundleId,
            name: i.name,
            quantity: i.quantity,
            colour: i.colour,
            size: i.size,
          })),
          shippingCountry: country,
          shippingMethodId: shippingMethodRef.current || (country === preferredCountry ? preferredMethod : ''),
          discountCode: discountCode !== undefined ? discountCode : (appliedCodeRef.current || undefined),
          currency,
        }),
      });
      const data = await res.json();
      if (version !== priceVersion.current) return null;
      if (!res.ok) {
        if (res.status === 409) shippingMethodRef.current = '';
        const err = data;
        setIntentError(err.error || 'Could not load your order');
        setUnavailable(err.unavailable || null);
        return null;
      }
      applySummary(data.orderSummary);
      return data.orderSummary;
    } catch {
      if (version === priceVersion.current) setIntentError('Network error. Please try again.');
      return null;
    } finally {
      if (version === priceVersion.current) setLoading(false);
    }
  }

  async function createIntent() {
    const version = ++priceVersion.current;
    const country = currentCountry;
    // The moment the customer commits to paying — a distinct funnel stage from
    // "opened checkout", and only meaningful now that the intent is created on
    // a deliberate click rather than on page load.
    trackEvent('reached_payment', { itemCount: cart.length });
    setLoading(true);
    setIntentError('');
    try {
      const { attribution, browserSessionId } = checkoutAnalytics();

      const res = await fetch(`${API}/api/v2/checkout/create-intent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: cart.map(i => ({
            productId: i.productId,
            bundleId: i.bundleId,
            name: i.name,
            quantity: i.quantity,
            colour: i.colour,
            size: i.size,
          })),
          // Preserve the chosen country + applied discount across a re-validate
          // (cart change) so the recreated intent doesn't reset them.
          shippingCountry: country,
          shippingMethodId: shippingMethodRef.current || (country === preferredCountry ? preferredMethod : ''),
          discountCode: appliedCodeRef.current || undefined,
          currency,
          attribution,
          browserSessionId,
          locale,
        }),
      });

      const data = await res.json();
      if (version !== priceVersion.current) return;
      if (!res.ok) {
        if (res.status === 409) shippingMethodRef.current = '';
        const err = data;
        setIntentError(err.error || 'Could not initialise checkout');
        setUnavailable(err.unavailable || null);
        return;
      }

      countryRef.current = country;
      setClientSecret(data.clientSecret);
      clientSecretRef.current = data.clientSecret;
      paymentIntentIdRef.current = data.paymentIntentId;
      applySummary(data.orderSummary);
    } catch {
      if (version === priceVersion.current) setIntentError('Network error. Please try again.');
    } finally {
      if (version === priceVersion.current) setLoading(false);
    }
  }

  // Serialise amount changes for this PaymentIntent. A late country or email
  // update must not overwrite the final service and amount used for payment.
  async function updateIntent(country: string, discountCode?: string, email?: string): Promise<OrderSummary | null> {
    const piId = paymentIntentIdRef.current;
    if (!piId) return null;
    const version = ++priceVersion.current;
    const clientSecret = clientSecretRef.current;
    const method = shippingMethodRef.current;
    const code = discountCode ?? appliedCodeRef.current;
    setLoading(true);
    setIntentError('');

    const update = async () => {
      if (piId !== paymentIntentIdRef.current || version !== priceVersion.current) return null;
      try {
        const response = await fetch(API + '/api/v2/checkout/update-intent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentIntentId: piId, clientSecret, shippingCountry: country,
            shippingMethodId: method, discountCode: code, email,
          }),
        });
        const data = await response.json();
        if (piId !== paymentIntentIdRef.current || version !== priceVersion.current) return null;
        if (!response.ok) {
          if (response.status === 409) shippingMethodRef.current = '';
          setIntentError(data.error || 'Could not update your delivery and order total.');
          return null;
        }
        applySummary(data.orderSummary);
        return data.orderSummary as OrderSummary;
      } catch {
        if (version === priceVersion.current) setIntentError('Could not update your order. Please try again.');
        return null;
      } finally {
        if (version === priceVersion.current) setLoading(false);
      }
    };
    const pending = intentUpdates.current.then(update);
    intentUpdates.current = pending.then(() => undefined);
    return pending;
  }

  function syncPaymentEmail(email: string) {
    return updateIntent(currentCountry, undefined, email);
  }

  function confirmDelivery(email: string, country: string) {
    if (country !== countryRef.current) {
      shippingMethodRef.current = '';
      setDestinationChoice(country);
    }
    countryRef.current = country;
    return updateIntent(country, undefined, email);
  }

  const refreshPricing = useEffectEvent(() => {
    if (cart.length === 0 || !deliveryReady || !countryKey) return;
    // Before the customer reaches the payment step we only PRICE the cart — no
    // Stripe intent. Creating one on page load meant every visitor who merely
    // opened checkout became an "Incomplete" payment in Stripe, burying the
    // real abandoned carts. Once they've advanced, keep the existing behaviour:
    // recreate the intent so the charge can never drift from the lines shown.
    const changedCart = previousCartKey.current !== cartKey;
    previousCartKey.current = cartKey;
    if (paymentIntentIdRef.current) {
      if (!allowedCountries.includes(countryRef.current)) {
        countryRef.current = currentCountry;
        shippingMethodRef.current = '';
        void updateIntent(currentCountry);
      } else if (changedCart) void createIntent();
    } else void fetchQuote();
  });

  useEffect(() => { refreshPricing(); }, [cartKey, countryKey, deliveryReady, savedCountry, preferredCountry, preferredMethod]);

  async function applyDiscount() {
    setDiscountError('');
    if (!discountInput.trim()) return;
    // Before the payment step there is no intent to update — re-price instead.
    const code = discountInput.trim();
    const result = paymentIntentIdRef.current
      ? await updateIntent(currentCountry, code)
      : await fetchQuote(code);
    if (!result?.discountCode) {
      // Prefer the specific reason from the backend (expired, already used,
      // minimum order, etc) and only fall back to the generic line when
      // the response shape is unexpected.
      setDiscountError(result?.discountError || 'Invalid or expired discount code');
    }
  }

  function handleCountryChange(country: string) {
    const lastCountry = paymentIntentIdRef.current ? countryRef.current : currentCountry;
    if (country === lastCountry) return;
    countryRef.current = country;
    setDestinationChoice(country);
    shippingMethodRef.current = '';
    if (paymentIntentIdRef.current) void updateIntent(country);
    else void fetchQuote(undefined, country);
  }

  function handleServiceChange(id: string) {
    shippingMethodRef.current = id;
    if (paymentIntentIdRef.current) void updateIntent(currentCountry);
    else void fetchQuote();
  }

  function handleSuccess() {
    rememberConfirmation(paymentIntentIdRef.current, clientSecretRef.current);
    clearCart();
    window.location.assign(localeHref(locale, '/success'));
  }

  if (cart.length === 0) {
    return (
      <main className={styles.page}>
        <div className={styles.empty}>
          <p>Your cart is empty.</p>
          <a href="/shop" className={styles.shopLink}>← Back to shop</a>
        </div>
      </main>
    );
  }

  const displayTotal = summary ? `${summary.currencySymbol ?? '€'}${summary.total.toFixed(2)}` : '—';

  return (
    <main className={styles.page}>
      <h1 className={styles.heading}>{copy.title}</h1>

      <div className={styles.layout}>
        {/* Left — address + payment */}
        <div className={styles.paymentCol}>
          {!customer && (
            // Faster checkout for returning customers — pre-fills email
            // and address from the Customer record. Hidden when already
            // signed in to avoid confusion.
            <div className={styles.returningCustomer}>
              <GoogleCheckoutSignIn onSignedIn={refreshCustomer} />
            </div>
          )}
          {intentError && (
            <div className={styles.intentError}>
              <p style={{ margin: 0 }}>{intentError}</p>
              {!unavailable && currentCountry && <button type="button" className={styles.retryQuote} onClick={() => {
                if (clientSecret) void updateIntent(currentCountry);
                else void fetchQuote();
              }}>Refresh delivery options</button>}
              {unavailable && (
                <button
                  type="button"
                  onClick={dropUnavailableLine}
                  style={{
                    marginTop: 8,
                    background: 'transparent',
                    border: '1px solid currentColor',
                    color: 'inherit',
                    font: 'inherit',
                    fontSize: 12,
                    letterSpacing: 1,
                    textTransform: 'uppercase',
                    padding: '6px 14px',
                    cursor: 'pointer',
                  }}
                >
                  Remove it and continue
                </button>
              )}
            </div>
          )}

          {deliveryReady && !allowedCountries.length && <p className={styles.intentError}>Delivery is currently unavailable.</p>}
          {clientSecret && summary && allowedCountries.length ? (
            <Elements
              // Key by clientSecret: when the cart changes we recreate the
              // intent (new secret), and Stripe Elements can't swap secrets in
              // place — remounting binds the form to the correct PaymentIntent.
              key={clientSecret}
              stripe={stripePromise}
              options={{
                clientSecret,
                locale,
                appearance: {
                  theme: 'stripe',
                  variables: {
                    fontFamily: '"Gill Sans", "Gill Sans MT", Calibri, "Trebuchet MS", sans-serif',
                    colorPrimary: 'var(--color-ink)',
                    borderRadius: '0px',
                  },
                },
              }}
            >
              <PaymentForm
                summary={summary}
                onSuccess={handleSuccess}
                onCountryChange={handleCountryChange}
                onServiceChange={handleServiceChange}
                onEmailBlur={syncPaymentEmail}
                currentCountry={currentCountry}
                countries={allowedCountries}
                pricing={loading || Boolean(summary.shippingCountry && summary.shippingCountry !== currentCountry)}
                defaultEmail={customer?.email || ''}
                defaultName={customer ? `${customer.firstName || ''} ${customer.lastName || ''}`.trim() : undefined}
                defaultPhone={customer?.phone || undefined}
                defaultAddress={customer?.defaultShippingAddress && savedCountry === currentCountry ? {
                  line1:       customer.defaultShippingAddress.line1,
                  line2:       customer.defaultShippingAddress.line2,
                  city:        customer.defaultShippingAddress.city,
                  state:       customer.defaultShippingAddress.county,
                  postal_code: customer.defaultShippingAddress.postcode,
                  country:     customer.defaultShippingAddress.country,
                } : null}
                prefillVersion={prefillVersion}
                onBeforeSubmit={confirmDelivery}
                copy={copy}
              />
            </Elements>
          ) : deliveryReady && allowedCountries.length ? (
            <div className={styles.payGate}>
              <label htmlFor="checkout-country" className={styles.fieldLabel}>{copy.country}</label>
              <select id="checkout-country" className={styles.select} value={currentCountry} autoComplete="country" onChange={e => handleCountryChange(e.target.value)}>
                {allowedCountries.map(code => <option value={code} key={code}>{deliveryCountryName(code)}</option>)}
              </select>
              {summary && <DeliveryChoices summary={summary} disabled={loading || Boolean(summary.shippingCountry && summary.shippingCountry !== currentCountry)} onChange={handleServiceChange} />}
              <Button variant={loading || !summary || Boolean(summary.shippingCountry && summary.shippingCountry !== currentCountry) ? 'disabled' : 'primary'} onClick={() => { if (!loading) void createIntent(); }}>
                {loading ? copy.processing.toUpperCase() : copy.continuePayment.toUpperCase()}
              </Button>
            </div>
          ) : !deliveryReady || loading ? (
            <p className={styles.loadingMsg}>Preparing secure payment…</p>
          ) : null}
        </div>

        {/* Right — order summary */}
        <aside className={styles.summaryCol} data-summary-expanded={summaryExpanded}>
          <button
            type="button"
            className={styles.summaryToggle}
            aria-expanded={summaryExpanded}
            aria-controls="checkout-order-summary"
            onClick={() => setSummaryExpanded(expanded => !expanded)}
          >
            <span>{copy.orderSummary}</span>
            <span className={styles.summaryTotal}>
              <span className={styles.visuallyHidden}>{copy.total} </span>{displayTotal}
            </span>
            <span className={styles.summaryChevron} aria-hidden="true" />
          </button>
          <section className={styles.section} id="checkout-order-summary">
            <h2 className={`${styles.sectionTitle} ${styles.summaryTitle}`}>{copy.orderSummary}</h2>
            <ul className={styles.itemList}>
              {(summary?.items ?? cart).map((item, i) => (
                <li key={i} className={styles.item}>
                  <div className={styles.itemMeta}>
                    <p className={styles.itemName}>{item.name}</p>
                    {(item.colour || item.size) && (
                      <p className={styles.itemVariant}>
                        {[item.colour, item.size].filter(Boolean).join(' / ')}
                      </p>
                    )}
                    <p className={styles.itemQty}>Qty: {item.quantity}</p>
                  </div>
                  <p className={styles.itemPrice}>
                    {summary?.items
                      ? `${summary.currencySymbol ?? '€'}${(item.price * item.quantity).toFixed(2)}`
                      : format(item.price * item.quantity)}
                  </p>
                </li>
              ))}
            </ul>

            <div className={styles.discountRow}>
              <input
                className={styles.discountInput}
                value={discountInput}
                onChange={(e) => setDiscountInput(e.target.value)}
                aria-label="Discount code"
                placeholder="Discount code"
                onKeyDown={(e) => e.key === 'Enter' && applyDiscount()}
              />
              <div className={styles.discountBtnWrap}>
                <Button
                  variant={loading ? 'disabled' : 'secondary'}
                  onClick={applyDiscount}
                >
                  APPLY
                </Button>
              </div>
            </div>
            {discountError && <p className={styles.discountError}>{discountError}</p>}
            {appliedCode && summary?.discountAmount && summary.discountAmount > 0 && (
              <p className={styles.discountApplied}>{appliedCode} — −{summary.currencySymbol ?? '€'}{summary.discountAmount.toFixed(2)}</p>
            )}

            {summary && (
              <div className={styles.totals}>
                <div className={styles.totalRow}>
                  <span>{copy.subtotal}</span>
                  <span>{summary.currencySymbol ?? '€'}{summary.subtotal.toFixed(2)}</span>
                </div>
                {summary.discountAmount > 0 && (
                  <div className={`${styles.totalRow} ${styles.discount}`}>
                    <span>{summary.discountCode ? `Discount (${summary.discountCode})` : 'Collection offer'}</span>
                    <span>−{summary.currencySymbol ?? '€'}{summary.discountAmount.toFixed(2)}</span>
                  </div>
                )}
                <div className={styles.totalRow}>
                  <span>{copy.shipping} — {summary.shipping.label}</span>
                  <span>{summary.shipping.isFree ? copy.free.toUpperCase() : `${summary.currencySymbol ?? '€'}${summary.shipping.cost.toFixed(2)}`}</span>
                </div>
                <div className={`${styles.totalRow} ${styles.grandTotal}`}>
                  <span>{copy.total}</span>
                  <span>{displayTotal}</span>
                </div>
              </div>
            )}

            {/* UK shoppers: reassurance at the payment moment. */}
            <UKShipBadge />
          </section>
        </aside>
      </div>
    </main>
  );
}
