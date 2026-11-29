'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { brand } from '@/lib/brand';
import styles from './page.module.css';

const endpoint = '/api/admin/email-campaigns';
type Presentation = 'standard' | 'christmas';
const blank = { name: '', subject: '', body: '', promoCode: '', presentation: 'standard' as Presentation, featuredProductIds: [] as string[] };
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

type Fields = typeof blank;
type Status = 'draft' | 'queued' | 'paused';
type Campaign = Fields & {
  _id: string; status: Status; audienceCount: number; eligible: number; offerValid: boolean; offerPercent?: number; preview: string;
  counts: { scheduled: number; sent: number; failed: number; cancelled: number };
};
type Overview = {
  campaigns: { _id: string; name: string; status: Status }[];
  notices: { _id: string; at: string; campaigns: string[]; readAt?: string }[];
  unread: number; configured: boolean; products: { _id: string; name: string }[];
};

export default function CampaignsPanel({ onActivity, onRead }: { onActivity: () => void; onRead: () => void }) {
  const [overview, setOverview] = useState<Overview>();
  const [selected, setSelected] = useState('');
  const [detail, setDetail] = useState<Campaign>();
  const [draft, setDraft] = useState<Fields>(blank);
  const [creating, setCreating] = useState(false);
  const [addresses, setAddresses] = useState('');
  const [testEmail, setTestEmail] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.get<Overview>(endpoint, { signal: controller.signal }).then(value => {
      setOverview(value);
      setSelected(id => id || value.campaigns[0]?._id || '');
    }).catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    if (!selected || creating) return;
    const controller = new AbortController();
    api.get<Campaign>(endpoint + '/' + selected, { signal: controller.signal }).then(value => {
      if (controller.signal.aborted) return;
      setDetail(value);
      setDraft({ name: value.name, subject: value.subject, body: value.body, promoCode: value.promoCode || '',
        presentation: value.presentation || 'standard', featuredProductIds: value.featuredProductIds || [] });
      setConfirming(false);
    }).catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [selected, creating, revision]);

  const campaign = detail?._id === selected && !creating ? detail : undefined;
  const sending = campaign?.status === 'queued' && campaign.counts.scheduled > 0;
  useEffect(() => {
    if (sending) {
      const timer = window.setInterval(() => setRevision(n => n + 1), 10000);
      return () => window.clearInterval(timer);
    }
  }, [sending]);

  async function perform(action: () => Promise<void>, success: string, refresh = true) {
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      await action();
      setFeedback(success);
      if (refresh) setRevision(n => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The campaign could not be updated.');
    } finally { setBusy(false); }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void perform(async () => {
      if (creating) {
        const result = await api.post<{ id: string }>(endpoint, draft);
        setSelected(result.id);
        setCreating(false);
      } else if (campaign) await api.put(endpoint + '/' + campaign._id, draft);
    }, 'Draft saved.');
  }

  const preview = campaign?.preview.replace(/<head>/i, '<head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src https://res.cloudinary.com ' + brand.url + '/email/; style-src \'unsafe-inline\'">');
  const dirty = campaign && (['name', 'subject', 'body', 'promoCode', 'presentation'] as const)
    .some(key => draft[key] !== (campaign[key] || blank[key]));
  const productsChanged = campaign && JSON.stringify(draft.featuredProductIds) !== JSON.stringify(campaign.featuredProductIds || []);
  const unsaved = dirty || productsChanged;

  return <section className={styles.workspace} aria-labelledby="campaigns-heading">
    <div className={styles.sectionHeader}>
      <div><h2 id="campaigns-heading">Campaigns</h2><p>Draft an offer, review the audience and choose when to send.</p></div>
      <button type="button" className={styles.primary} disabled={busy} onClick={() => {
        setCreating(true); setDraft(blank); setAddresses(''); setConfirming(false);
      }}>New campaign</button>
    </div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {feedback && <p role="status" className={styles.notice}>{feedback}</p>}
    {overview && overview.unread > 0 && <div className={styles.notice} role="status">
      {overview.unread} new {overview.unread === 1 ? 'unsubscribe' : 'unsubscribes'}.
      {' '}<button className={styles.textButton} type="button" disabled={busy} onClick={() =>
        void perform(async () => { await api.post(endpoint + '/notices/read', {}); onRead(); }, 'Unsubscribe notifications marked as read.')}>Mark as read</button>
    </div>}
    <div className={styles.processPicker} aria-label="Saved campaigns">
      {overview?.campaigns.map(item => <button key={item._id} type="button" disabled={busy}
        aria-pressed={item._id === selected && !creating} onClick={() => {
          setSelected(item._id); setCreating(false); setAddresses(''); setConfirming(false);
        }}>{item.name}</button>)}
    </div>
    {!overview && !error && <p role="status">Loading campaigns…</p>}
    {selected && !campaign && !creating && !error && <p role="status">Loading campaign…</p>}
    {overview && !selected && !creating && <p>Create a draft to get started.</p>}
    <div className={styles.campaignGrid}>
      <div>
        {(creating || campaign?.status === 'draft') && <form className={styles.formFields} onSubmit={save}>
          <label>Campaign name<input value={draft.name} maxLength={80} required onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
          <label>Subject<input value={draft.subject} maxLength={180} required onChange={e => setDraft({ ...draft, subject: e.target.value })} /></label>
          <label>Message<textarea rows={8} value={draft.body} maxLength={10000} required onChange={e => setDraft({ ...draft, body: e.target.value })} /></label>
          <label>Discount code<input value={draft.promoCode} maxLength={40} onChange={e => setDraft({ ...draft, promoCode: e.target.value })} /></label>
          <label>Email design<select value={draft.presentation} onChange={e => setDraft({ ...draft, presentation: e.target.value as Presentation })}>
            <option value="standard">Classic</option>
            <option value="christmas">Christmas</option>
          </select></label>
          {[0, 1, 2].map(index => <label key={index}>Featured product {index + 1}
            <select value={draft.featuredProductIds[index] || ''} disabled={index > draft.featuredProductIds.length}
              onChange={event => {
                const selected = event.target.value;
                const next = [...draft.featuredProductIds];
                if (selected) next[index] = selected;
                else next.splice(index, 1);
                setDraft({ ...draft, featuredProductIds: next });
              }}>
              <option value="">No product</option>
              {(overview?.products || []).filter(item => !draft.featuredProductIds.includes(item._id) || draft.featuredProductIds[index] === item._id)
                .map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
            </select>
          </label>)}
          <button className={styles.secondary} disabled={busy} type="submit">Save draft</button>
        </form>}
        {campaign && <>
          <h3>Audience</h3>
          <p className={styles.campaignCounts}>
            {campaign.audienceCount} on list
            {campaign.status === 'draft'
              ? ' · ' + campaign.eligible + ' eligible to send'
              : ' · ' + campaign.counts.scheduled + ' queued · ' + campaign.counts.sent + ' accepted · ' + campaign.counts.failed + ' failed · ' + campaign.counts.cancelled + ' skipped'}
          </p>
          {campaign.status === 'draft' ? <>
            <form className={styles.formFields} onSubmit={e => {
              e.preventDefault();
              void perform(async () => {
                await api.post(endpoint + '/' + campaign._id + '/audience', { addresses });
                setAddresses('');
              }, 'Address list updated.');
            }}>
              <label>Add email addresses<textarea rows={3} placeholder="Paste an email column from a spreadsheet" value={addresses} onChange={e => setAddresses(e.target.value)} /></label>
              <button className={styles.secondary} disabled={!addresses.trim() || busy} type="submit">Add to audience</button>
            </form>
            <p className={styles.campaignNote}>Only people with a recorded marketing opt-in can receive this campaign. Unsubscribes are removed automatically.</p>
            {!campaign.offerValid && <p className={styles.error}>The saved discount code is unavailable.</p>}
            {confirming ? <div className={styles.notice}>
              <p>Queue this email for {campaign.eligible} {campaign.eligible === 1 ? 'recipient' : 'recipients'}?</p>
              <div className={styles.actions}>
                <button className={styles.secondary} type="button" onClick={() => setConfirming(false)}>Cancel</button>
                <button className={styles.primary} type="button" disabled={busy || !!unsaved} onClick={() => void perform(
                  () => api.post<void>(endpoint + '/' + campaign._id + '/launch', { confirmedCount: campaign.eligible, confirmedOffer: campaign.offerPercent ?? null }),
                  'Campaign queued. Delivery progress will appear here.',
                )}>Confirm send</button>
              </div>
            </div> : <button className={styles.primary} type="button" disabled={busy || !!unsaved || !overview?.configured || !campaign.eligible || !campaign.offerValid}
              onClick={() => setConfirming(true)}>Review send</button>}
          </> : <div className={styles.actions}>
            <button className={styles.secondary} type="button" onClick={onActivity}>Send history</button>
            {campaign.counts.scheduled > 0 && <button className={styles.secondary} type="button" disabled={busy} onClick={() => {
              const status = campaign.status === 'paused' ? 'queued' : 'paused';
              void perform(() => api.post<void>(endpoint + '/' + campaign._id + '/state', { status }), status === 'paused' ? 'Campaign paused.' : 'Campaign resumed.');
            }}>{campaign.status === 'paused' ? 'Resume' : 'Pause'}</button>}
          </div>}
        </>}
      </div>
      {campaign && <div className={styles.campaignPreview}>
        <h3>Email preview</h3>
        <p><strong>{campaign.subject}</strong></p>
        {unsaved && <p className={styles.campaignNote}>Save the draft to refresh the preview.</p>}
        {campaign.status === 'draft' && <form className={styles.formFields} onSubmit={event => {
          event.preventDefault();
          const email = testEmail.trim();
          if (!email || busy || unsaved || !overview?.configured || !campaign.offerValid) return;
          void perform(() => api.post<void>(endpoint + '/' + campaign._id + '/test', { email }),
            'Test email accepted for ' + email + '. Check your inbox or junk folder.', false);
        }}>
          <label>Test recipient email<input type="email" autoComplete="email" value={testEmail} maxLength={254} required
            onChange={event => setTestEmail(event.target.value)} /></label>
          <div className={styles.actions}>
            <button className={styles.secondary} type="submit" disabled={busy || !testEmail.trim() || !!unsaved || !overview?.configured || !campaign.offerValid}>Send test</button>
          </div>
        </form>}
        <iframe title={campaign.name + ' email preview'} className={styles.previewFrame} sandbox="" referrerPolicy="no-referrer" srcDoc={preview} />
      </div>}
    </div>
    {!!overview?.notices.length && <details className={styles.campaignNotices}>
      <summary>Unsubscribe notifications</summary>
      <ul>{overview.notices.map(item => <li key={item._id}>{date.format(new Date(item.at))} · Removed from {item.campaigns.join(', ')}</li>)}</ul>
    </details>}
  </section>;
}
