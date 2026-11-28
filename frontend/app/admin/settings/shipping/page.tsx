'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ArrowUp, Plus, Truck } from 'lucide-react';
import AdminLayout from '@/components/AdminLayout';
import { api } from '@/lib/api';
import { byDeliveryCountryName, deliveryCountryName, type PublicDeliveryMethod } from '@/lib/deliveryCountries';
import styles from './page.module.css';

const endpoint = '/api/admin/shipping-rates';
const eur = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });

type Rate = { cost: number; freeThreshold: number; deliveryMin: number; deliveryMax: number };
type Region = { label: string; countries: string[] | null; defaults: Rate; effective: Rate };
type Method = Omit<PublicDeliveryMethod, 'freeThreshold'> & { active: boolean; freeEligible: boolean };
type Country = { country: string; region: string; enabled: boolean; inherited: boolean; methods: Method[] };
type Offer = { enabled: boolean; threshold: number | null };
type DeliveryState = { offer: Offer; countries: Country[]; countryCodes: string[]; regions: Region[] };
type NumericMethodKey = 'cost' | 'deliveryMin' | 'deliveryMax';
type EditableMethod = Omit<Method, NumericMethodKey> & Record<NumericMethodKey, string>;

const regionalFields: { key: keyof Rate; name: string; step: string }[] = [
  { key: 'cost', name: 'Standard cost (€)', step: '0.01' },
  { key: 'freeThreshold', name: 'Free from (€)', step: '0.01' },
  { key: 'deliveryMin', name: 'Minimum days', step: '1' },
  { key: 'deliveryMax', name: 'Maximum days', step: '1' },
];

function errorText(cause: unknown) {
  return cause instanceof Error ? cause.message : 'Could not save changes. Try again.';
}

function editableMethod(method: Method): EditableMethod {
  return { ...method, cost: String(method.cost), deliveryMin: String(method.deliveryMin), deliveryMax: String(method.deliveryMax) };
}

function regionalMethod(region: Region): Method {
  const { cost, deliveryMin, deliveryMax } = region.effective;
  return { id: 'standard', label: 'Standard delivery', cost, deliveryMin, deliveryMax, active: true, tracked: null, freeEligible: true };
}

function OfferEditor({ offer, onSave }: { offer: Offer; onSave: (data: DeliveryState, notice: string) => void }) {
  const [enabled, setEnabled] = useState(offer.enabled);
  const [threshold, setThreshold] = useState(offer.threshold === null ? '' : String(offer.threshold));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await api.put<DeliveryState>(endpoint + '/delivery/offer', { enabled, threshold: threshold === '' ? null : Number(threshold) });
      onSave(data, 'Free delivery settings saved.');
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.offer} onSubmit={save}>
      <div><h2>Free delivery</h2><p>Applies to eligible services once the order reaches the minimum after discounts.</p></div>
      <div className={styles.offerControls}>
        <label className={styles.check}><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /> Offer free delivery</label>
        <label className={styles.field}>Minimum order (€)
          <input min="0" type="number" step="0.01" placeholder="Use regional thresholds" value={threshold} onChange={e => setThreshold(e.target.value)} />
        </label>
        <button className={styles.primary} disabled={busy}>{busy ? 'Saving…' : 'Save free delivery'}</button>
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </form>
  );
}

function CountryEditor({ country, region, offer, onSave }: {
  country: Country; region: Region; offer: Offer; onSave: (data: DeliveryState, notice: string) => void;
}) {
  const [enabled, setEnabled] = useState(country.enabled);
  const [inherit, setInherit] = useState(country.inherited);
  const [methods, setMethods] = useState(() => country.methods.map(editableMethod));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const defaultId = methods.find(method => method.active)?.id;

  function change(id: string, next: Partial<EditableMethod>) {
    setInherit(false);
    setMethods(current => current.map(method => method.id === id ? { ...method, ...next } : method));
  }

  function add() {
    setInherit(false);
    setMethods(current => [...current, {
      id: crypto.randomUUID(), label: '', cost: '', deliveryMin: '', deliveryMax: '',
      active: true, tracked: false, freeEligible: false,
    }]);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const values = inherit ? null : methods.map(method => ({
        ...method, cost: Number(method.cost), deliveryMin: Number(method.deliveryMin), deliveryMax: Number(method.deliveryMax),
      }));
      const data = await api.put<DeliveryState>(endpoint + '/delivery/country/' + country.country, { enabled, methods: values });
      onSave(data, deliveryCountryName(country.country) + ' delivery settings saved.');
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.card} onSubmit={save}>
      <header className={styles.cardHeader}>
        <div><h2>{deliveryCountryName(country.country)}</h2><p>{inherit ? 'Uses ' + region.label + ' regional rates.' : 'Uses country-specific delivery services.'}</p></div>
        <label className={styles.check}><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /> Available at checkout</label>
      </header>

      <div className={styles.methods}>
        {methods.map(method => <fieldset className={styles.method} key={method.id}>
          <legend>{method.label || 'New delivery service'}{method.id === defaultId ? ' · Default' : ''}</legend>
          <div className={styles.methodFields}>
            <label className={styles.field}>Service name<input required maxLength={80} value={method.label} onChange={e => change(method.id, { label: e.target.value })} placeholder="Tracked post" /></label>
            <label className={styles.field}>Cost (€)<input required min="0" type="number" step="0.01" value={method.cost} onChange={e => change(method.id, { cost: e.target.value })} /></label>
            <label className={styles.field}>Minimum days<input required type="number" min="0" max="365" step="1" value={method.deliveryMin} onChange={e => change(method.id, { deliveryMin: e.target.value })} /></label>
            <label className={styles.field}>Maximum days<input required type="number" min="0" max="365" step="1" value={method.deliveryMax} onChange={e => change(method.id, { deliveryMax: e.target.value })} /></label>
          </div>
          <div className={styles.methodControls}>
            <label className={styles.check}><input type="checkbox" checked={method.active} onChange={e => change(method.id, { active: e.target.checked })} /> Enabled</label>
            <label className={styles.check}><input type="checkbox" checked={method.tracked === true} onChange={e => change(method.id, { tracked: e.target.checked })} /> Includes tracking</label>
            <label className={styles.check}><input type="checkbox" checked={method.freeEligible} onChange={e => change(method.id, { freeEligible: e.target.checked })} /> Eligible for free delivery</label>
            {method.active && defaultId !== method.id && <button className={styles.secondary} type="button" onClick={() => {
              setInherit(false);
              setMethods(current => [method, ...current.filter(item => item.id !== method.id)]);
            }}><ArrowUp size={14} /> Make default</button>}
            <button className={styles.textButton} type="button" onClick={() => {
              setInherit(false);
              setMethods(current => current.filter(item => item.id !== method.id));
            }}>Remove service</button>
          </div>
        </fieldset>)}
      </div>

      <p className={styles.hint}>{offer.enabled ? 'Free delivery applies at ' + eur.format(offer.threshold ?? region.effective.freeThreshold) + ' for eligible services in this country.' : 'The free-delivery offer is off. Services priced at €0 are still free.'}</p>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} onClick={add}><Plus size={15} /> Add delivery service</button>
        {!inherit && <button type="button" className={styles.secondary} onClick={() => {
          setInherit(true);
          setMethods([editableMethod(regionalMethod(region))]);
        }}>Use regional rate</button>}
        <button className={styles.primary} disabled={busy}>{busy ? 'Saving…' : 'Save country'}</button>
      </div>
    </form>
  );
}

function RegionEditor({ regions, onSaved }: { regions: Region[]; onSaved: (message: string) => void }) {
  const [values, setValues] = useState(() => Object.fromEntries(regions.map(region => [
    region.label, Object.fromEntries(regionalFields.map(field => [field.key, String(region.effective[field.key])])),
  ])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function mutate(reset: boolean) {
    if (reset && !window.confirm('Reset the regional rate defaults used by countries that inherit them?')) return;
    setBusy(true);
    setError('');
    try {
      if (reset) await api.post(endpoint + '/reset');
      else {
        const overrides = Object.fromEntries(regions.map(region => [
          region.label,
          Object.fromEntries(regionalFields.flatMap(({ key }) => {
            const value = Number(values[region.label][key]);
            return value === region.defaults[key] ? [] : [[key, value]];
          })),
        ]));
        await api.put(endpoint, { overrides });
      }
      onSaved(reset ? 'Regional rates reset.' : 'Regional rates saved.');
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return <form className={styles.card} onSubmit={e => { e.preventDefault(); void mutate(false); }}>
    <header className={styles.cardHeader}><div><h2>Regional defaults</h2><p>These rates apply to countries using their regional rate. The storewide minimum takes priority when entered.</p></div></header>
    <div className={styles.methods}>
      {regions.map(region => <fieldset className={styles.method} key={region.label}>
        <legend>{region.label}</legend>
        <div className={styles.methodFields}>
          {regionalFields.map(field => <label className={styles.field} key={field.key}>{field.name}
            <input required min="0" type="number" step={field.step} value={values[region.label][field.key]} onChange={e => setValues(current => ({
              ...current, [region.label]: { ...current[region.label], [field.key]: e.target.value },
            }))} />
          </label>)}
        </div>
      </fieldset>)}
    </div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <div className={styles.actions}>
      <button className={styles.secondary} type="button" disabled={busy} onClick={() => void mutate(true)}>Reset regional rates</button>
      <button className={styles.primary} disabled={busy}>{busy ? 'Saving…' : 'Save regional rates'}</button>
    </div>
  </form>;
}

export default function DeliveryCostsPage() {
  const [data, setData] = useState<DeliveryState>();
  const [country, setCountry] = useState('IE');
  const [adding, setAdding] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [tab, setTab] = useState<'country' | 'region'>('country');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.get<DeliveryState>(endpoint + '/delivery', { signal: controller.signal })
      .then(value => { setData(value); setError(''); setRevision(current => current + 1); })
      .catch(cause => { if (!controller.signal.aborted) setError(errorText(cause)); });
    return () => controller.abort();
  }, [reload]);

  const region = data?.regions.find(value => value.countries?.includes(country)) || data?.regions.find(value => value.countries === null);
  const existing = data?.countries.find(value => value.country === country);
  const selected = existing || (region && { country, region: region.label, enabled: true, inherited: true, methods: [regionalMethod(region)] });
  const managedCodes = new Set(data?.countries.map(value => value.country));
  const options = data ? [...new Set([...managedCodes, country])].sort(byDeliveryCountryName) : [];

  function saveCountry(value: DeliveryState, status: string) {
    setData(value);
    setNotice(status);
    setRevision(current => current + 1);
  }

  return (
    <AdminLayout>
      <div className={styles.page}>
        <header className={styles.header}><Truck size={24} aria-hidden="true" /><div>
          <h1>Delivery Costs</h1><p>Manage checkout destinations, delivery services and free delivery.</p>
        </div></header>
        {notice && <p role="status" className={styles.notice}>{notice}</p>}
        {error && <p role="alert" className={styles.error}>{error} <button type="button" className={styles.textButton} onClick={() => setReload(value => value + 1)}>Retry</button></p>}
        {!data && !error && <p role="status">Loading delivery settings…</p>}
        {data && <>
          <OfferEditor key={JSON.stringify(data.offer)} offer={data.offer} onSave={(value, status) => { setData(value); setNotice(status); }} />
          <nav className={styles.tabs} aria-label="Delivery settings">
            <button type="button" aria-pressed={tab === 'country'} onClick={() => setTab('country')}>Countries</button>
            <button type="button" aria-pressed={tab === 'region'} onClick={() => setTab('region')}>Regional defaults</button>
          </nav>

          {tab === 'country' && <>
            <div className={styles.countryBar}>
              <label className={styles.field}>Delivery country<select value={country} onChange={e => setCountry(e.target.value)}>
                {options.map(code => <option value={code} key={code}>{deliveryCountryName(code)}{data.countries.find(value => value.country === code)?.enabled === false ? ' · Off' : ''}</option>)}
              </select></label>
              <button className={styles.secondary} type="button" aria-expanded={adding} onClick={() => setAdding(value => !value)}><Plus size={15} /> Add country</button>
            </div>
            {adding && <form className={styles.addCountry} onSubmit={e => {
              e.preventDefault();
              if (!newCode) return;
              setCountry(newCode);
              setNewCode('');
              setAdding(false);
            }}>
              <label className={styles.field}>New destination<select autoFocus required value={newCode} onChange={e => setNewCode(e.target.value)}>
                <option value="">Select a country or territory</option>
                {data.countryCodes.filter(code => !managedCodes.has(code)).sort(byDeliveryCountryName).map(code => <option key={code} value={code}>{deliveryCountryName(code)} ({code})</option>)}
              </select></label>
              <button type="submit" className={styles.primary} disabled={!newCode}>Set up country</button>
            </form>}
            {selected && region && <CountryEditor key={country + ':' + revision} country={selected} region={region} offer={data.offer} onSave={saveCountry} />}
          </>}
          {tab === 'region' && <RegionEditor key={revision} regions={data.regions} onSaved={status => {
            setNotice(status);
            setReload(value => value + 1);
          }} />}
        </>}
      </div>
    </AdminLayout>
  );
}
