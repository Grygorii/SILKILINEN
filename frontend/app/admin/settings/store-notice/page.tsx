'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import AdminLayout from '@/components/AdminLayout';
import { toast } from '@/lib/adminToast';
import { EMPTY_NOTICE, noticeStatus, type StoreNotice } from '@/lib/storeNotice';
import { ALL_LOCALES, LOCALE_LABELS, type PageLocale } from '@/lib/i18n';
import styles from './page.module.css';

const API = process.env.NEXT_PUBLIC_API_URL;
const endpoint = `${API}/api/settings/store-notice/admin`;
const LOCATIONS = [
  ['allPages', 'All storefront pages'],
  ['product', 'Product pages'],
  ['checkout', 'Checkout'],
  ['cart', 'Shopping bag drawer'],
  ['email', 'Customer order confirmation email (English)'],
] as const;

export default function StoreNoticePage() {
  const [form, setForm] = useState<StoreNotice>(EMPTY_NOTICE);
  const [saved, setSaved] = useState<StoreNotice | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [previewLocale, setPreviewLocale] = useState<PageLocale>('en');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(endpoint, { credentials: 'include', cache: 'no-store' });
      if (!response.ok) throw new Error('Could not load the saved notice.');
      const data: StoreNotice = await response.json();
      setForm(data);
      setSaved(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the saved notice.');
    } finally { setLoading(false); }
  }

  useEffect(() => { void load(); }, []);

  const dirty = saved !== null && JSON.stringify(form) !== JSON.stringify(saved);
  const status = saved ? noticeStatus(saved) : 'Disabled';

  function update<K extends keyof StoreNotice>(key: K, value: StoreNotice[K]) {
    setForm(prev => ({ ...prev, [key]: value }));
  }

  function updateMessage(locale: PageLocale, message: string) {
    setForm(prev => ({
      ...prev,
      // A new English announcement must not keep translations from the
      // previous event. Blank translations fall back to the latest English.
      messages: locale === 'en' && message !== prev.messages.en
        ? { en: message, de: '', fr: '', it: '', es: '' }
        : { ...prev.messages, [locale]: message },
    }));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!saved || saving) return;
    setError('');
    setSaving(true);
    try {
      const response = await fetch(endpoint, {
        method: 'PUT', credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': '1' },
        body: JSON.stringify(form),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save.');
      setForm(data);
      setSaved(data);
      toast('Store notice saved. Customers will see the change within about one minute.', 'success');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally { setSaving(false); }
  }

  return (
    <AdminLayout>
      <div className={styles.page}>
        <Link href="/admin/settings" className={styles.back}>← Settings</Link>
        <header className={styles.heading}>
          <div><h1>Store Notices</h1><p>Holiday dispatch dates, shipping delays and customer announcements.</p></div>
          {saved && <span className={styles.status} data-live={status === 'Live'}>{status}</span>}
        </header>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {loading ? <p role="status">Loading notice…</p> : !saved ? <button className={styles.secondary} onClick={load}>Retry</button> : (
          <form onSubmit={save} className={styles.form}>
            <section className={styles.section}>
              <label className={styles.check}><input type="checkbox" checked={form.enabled} onChange={e => update('enabled', e.target.checked)} /> <strong>Enable notice</strong></label>
              <label className={styles.label} htmlFor="message-en">Customer message (English)</label>
              <textarea id="message-en" value={form.messages.en} maxLength={500} required={form.enabled} rows={4} onChange={e => updateMessage('en', e.target.value)} />
              <p className={styles.hint}>{form.messages.en.length}/500 characters. Changing the English message clears old translations to prevent outdated announcements.</p>
              <details className={styles.translations}>
                <summary>Optional translations</summary>
                {ALL_LOCALES.filter(l => l !== 'en').map(locale => (
                  <div key={locale}>
                    <label className={styles.label} htmlFor={'message-' + locale}>{LOCALE_LABELS[locale]}</label>
                    <textarea id={'message-' + locale} rows={3} maxLength={500} value={form.messages[locale]} onChange={e => updateMessage(locale, e.target.value)} placeholder="Leave blank to use English" />
                  </div>
                ))}
              </details>
            </section>
            <section className={styles.section}>
              <h2>Schedule</h2>
              <div className={styles.dates}>
                <div><label className={styles.label} htmlFor="start">Start date</label><input id="start" type="date" value={form.startDate} onChange={e => update('startDate', e.target.value)} /></div>
                <div><label className={styles.label} htmlFor="end">Last visible day</label><input id="end" type="date" min={form.startDate || undefined} value={form.endDate} onChange={e => update('endDate', e.target.value)} /></div>
              </div>
              <p className={styles.hint}>Dates use Irish time. Leave the start blank to start immediately; leave the end blank to keep showing until disabled. The notice expires at midnight after the last visible day.</p>
            </section>
            <section className={styles.section}>
              <h2>Show notice on</h2>
              {LOCATIONS.map(([key, label]) => {
                const covered = form.placements.allPages && (key === 'product' || key === 'checkout');
                return <label key={key} className={styles.check}><input type="checkbox" checked={covered || Boolean(form.placements[key])} disabled={covered} onChange={e => update('placements', { ...form.placements, [key]: e.target.checked })} /> {label}{covered && <span className={styles.hint}>(included in all pages)</span>}</label>;
              })}
            </section>
            <section className={styles.section}>
              <h2>Preview</h2>
              <label className={styles.label} htmlFor="preview-language">Language</label>
              <select id="preview-language" value={previewLocale} onChange={e => setPreviewLocale(e.target.value as PageLocale)}>
                {ALL_LOCALES.map(locale => <option key={locale} value={locale}>{LOCALE_LABELS[locale]}</option>)}
              </select>
              <p className={styles.preview}>{form.messages[previewLocale] || form.messages.en || 'Your notice will appear here.'}</p>
              <p className={styles.hint}>Preview only · {noticeStatus(form)}</p>
            </section>
            <div className={styles.actions}>
              <button className={styles.primary} disabled={saving || !dirty} type="submit">{saving ? 'Saving…' : 'Save notice'}</button>
              <button className={styles.secondary} disabled={saving || !dirty} type="button" onClick={() => { setForm(saved); setError(''); }}>Undo changes</button>
              {dirty && <span className={styles.hint}>Unsaved changes</span>}
            </div>
          </form>
        )}
      </div>
    </AdminLayout>
  );
}
