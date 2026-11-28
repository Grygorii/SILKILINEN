'use client';

import { useState } from 'react';
import { useCustomer } from '@/context/CustomerContext';
import { api } from '@/lib/api';
import { useDeliveryCountries } from '@/lib/useFreeShipping';
import { byDeliveryCountryName, deliveryCountryName } from '@/lib/deliveryCountries';
import styles from '../account.module.css';

const EMPTY = { line1: '', line2: '', city: '', county: '', postcode: '', country: 'IE' };

export default function AddressesPage() {
  const { customer, refresh } = useCustomer();
  const { countries, ready } = useDeliveryCountries();
  const allowed = [...countries].sort(byDeliveryCountryName);
  const [edited, setEdited] = useState<typeof EMPTY | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  const address = customer?.defaultShippingAddress;
  const form = edited || { ...EMPTY, ...address, country: address?.country?.trim().toUpperCase() || 'IE' };

  function set(field: keyof typeof EMPTY, value: string) {
    setEdited(current => ({ ...(current || form), [field]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!allowed.includes(form.country)) {
      setError('Choose a country currently available for delivery.');
      return;
    }
    setSaving(true); setError(''); setSaved(false);
    try {
      await api.put('/api/customers/me', { defaultShippingAddress: form });
      await refresh();
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <a href="/account" className={styles.back}>← Back to account</a>
      <div className={styles.pageHeader}>
        <h1>Default shipping address</h1>
        <p>Used to pre-fill your details at checkout</p>
      </div>

      <form onSubmit={handleSubmit} className={styles.form}>
        <div className={styles.field}>
          <label htmlFor="line1">Address line 1</label>
          <input id="line1" name="line1" autoComplete="address-line1" type="text" value={form.line1} onChange={e => set('line1', e.target.value)} placeholder="12 Grafton Street" />
        </div>
        <div className={styles.field}>
          <label htmlFor="line2">Address line 2</label>
          <input id="line2" name="line2" autoComplete="address-line2" type="text" value={form.line2} onChange={e => set('line2', e.target.value)} placeholder="Apt 4" />
        </div>
        <div className={styles.fieldRow}>
          <div className={styles.field}>
            <label htmlFor="city">City / Town</label>
            <input id="city" name="city" autoComplete="address-level2" type="text" value={form.city} onChange={e => set('city', e.target.value)} placeholder="Dublin" />
          </div>
          <div className={styles.field}>
            <label htmlFor="county">County</label>
            <input id="county" name="county" autoComplete="address-level1" type="text" value={form.county} onChange={e => set('county', e.target.value)} placeholder="Dublin" />
          </div>
        </div>
        <div className={styles.fieldRow}>
          <div className={styles.field}>
            <label htmlFor="postcode">Postcode / Eircode</label>
            <input id="postcode" name="postcode" autoComplete="postal-code" type="text" value={form.postcode} onChange={e => set('postcode', e.target.value)} placeholder="D02 VX39" />
          </div>
          <div className={styles.field}>
            <label htmlFor="country">Country</label>
            <select id="country" name="country" autoComplete="country" required value={form.country} disabled={!ready} onChange={e => set('country', e.target.value)}>
              {!allowed.includes(form.country) && <option value={form.country} disabled>{deliveryCountryName(form.country)} · unavailable</option>}
              {allowed.map(code => <option value={code} key={code}>{deliveryCountryName(code)}</option>)}
            </select>
          </div>
        </div>

        {error && <p className={styles.errorMsg} role="alert">{error}</p>}
        {saved && <p className={styles.successMsg} role="status">Address saved</p>}

        <button type="submit" className={styles.saveBtn} disabled={saving || !ready || !allowed.length} aria-busy={saving}>
          {saving ? 'Saving…' : 'Save address'}
        </button>
      </form>
    </>
  );
}
