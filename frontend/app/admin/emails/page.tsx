'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, Eye, Mail, Pause, Play, Plus, X } from 'lucide-react';
import AdminLayout from '@/components/AdminLayout';
import { api } from '@/lib/api';
import styles from './page.module.css';
import CampaignsPanel from './CampaignsPanel';
import InboxPanel from './InboxPanel';

const endpoint = '/api/admin/emails';
const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const numberFormat = new Intl.NumberFormat('en-GB');

type Counts = { sent: number; failed: number; scheduled: number };
type Fields = { name: string; process: string; subject: string; body: string; trigger: string; delayHours: number };
type Template = {
  key: string; kind: 'built-in' | 'custom'; enabled: boolean; name: string; process: string; counts: Counts;
  timing?: string; order?: number; followUp?: boolean; pauseImpact?: string; wasEnabled?: boolean;
} & Partial<Pick<Fields, 'subject' | 'body' | 'trigger' | 'delayHours'>>;
type Summary = { templates: Template[]; configured: boolean; campaignCounts?: Counts; campaignUnread?: number };
type Preview = { subject: string; html?: string; text?: string };
type Activity = {
  _id: string; key: string; process: string; recipient?: string; subject: string; occurredAt: string; dueAt?: string;
  status: 'sent' | 'failed' | 'scheduled' | 'cancelled'; providerId?: string; failure?: string;
};
type ActivityPage = { activity: Activity[]; total: number; pages: number };
type Panel = { mode: 'preview' | 'edit' | 'send'; key: string } | { mode: 'new' };
const statuses = { sent: 'Accepted', failed: 'Failed', scheduled: 'Scheduled', cancelled: 'Cancelled' };

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

function templateStatus(template: Template) {
  if (template.enabled) return 'Active';
  return template.kind === 'custom' && !template.wasEnabled ? 'Draft' : 'Paused';
}

function timingLabel(template: Template, all: Template[]) {
  if (template.timing) return template.timing;
  if (!template.trigger) return 'Manual send';
  const trigger = all.find(item => item.key === template.trigger)?.name || 'order email';
  const delay = template.delayHours || 0;
  return delay ? delay + (delay === 1 ? ' hour after ' : ' hours after ') + trigger : 'After ' + trigger;
}

function sequence(templates: Template[]) {
  const system = templates.filter(template => template.kind === 'built-in').sort((a, b) => (a.order || 0) - (b.order || 0));
  const custom = templates.filter(template => template.kind === 'custom').sort((a, b) => (a.delayHours || 0) - (b.delayHours || 0));
  const anchors = new Set(system.map(template => template.key));
  return [
    ...system.flatMap(template => [template, ...custom.filter(item => item.trigger === template.key)]),
    ...custom.filter(template => !template.trigger || !anchors.has(template.trigger)),
  ];
}

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className={styles.dialog} onClose={close} aria-labelledby="email-dialog-title">
      <header className={styles.dialogHeader}>
        <h2 id="email-dialog-title">{title}</h2>
        <button type="button" className={styles.iconButton} aria-label="Close dialog" onClick={close}><X size={20} /></button>
      </header>
      {children}
    </dialog>
  );
}

function PreviewPanel({ template, onEdit }: { template: Template; onEdit: () => void }) {
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState('');
  const [width, setWidth] = useState<'desktop' | 'mobile'>('desktop');
  const [shopping, setShopping] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const path = endpoint + '/' + template.key + '/preview' + (shopping ? '?variant=opted-in' : '');
    api.get<Preview>(path, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setPreview(data); }).catch(cause => { if (!controller.signal.aborted) setError(message(cause)); });
    return () => controller.abort();
  }, [template.key, shopping]);

  function chooseVariant(next: boolean) {
    if (next === shopping) return;
    setPreview(undefined);
    setError('');
    setShopping(next);
  }

  const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; form-action \'none\'; base-uri \'none\'">';
  const document = preview?.html?.replace(/<head>/i, '<head>' + csp) || (preview?.html ? csp + preview.html : '');
  return (
    <div className={styles.dialogBody}>
      {template.key === 'silk-care' && <div className={styles.segment} role="group" aria-label="Email variant">
        <button type="button" aria-pressed={!shopping} onClick={() => chooseVariant(false)}>Care only</button>
        <button type="button" aria-pressed={shopping} onClick={() => chooseVariant(true)}>With shopping link</button>
      </div>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {!preview && !error && <p role="status">Loading preview…</p>}
      {preview && <>
        <div className={styles.previewDetails}>
          <div><span className={styles.caption}>Subject</span><strong>{preview.subject}</strong></div>
          {preview.html && <div className={styles.segment} aria-label="Preview width">
            <button type="button" aria-pressed={width === 'desktop'} onClick={() => setWidth('desktop')}>Desktop</button>
            <button type="button" aria-pressed={width === 'mobile'} onClick={() => setWidth('mobile')}>Mobile</button>
          </div>}
        </div>
        {template.kind === 'built-in' && <p className={styles.muted}>Sample recipient and order details. Preview links are inactive.</p>}
        {preview.html
          ? <iframe title={template.name + ' email preview'} className={styles.previewFrame} data-width={width} sandbox="" referrerPolicy="no-referrer" srcDoc={document} />
          : <pre className={styles.plainPreview}>{preview.text}</pre>}
      </>}
      <div className={styles.formActions}>
        <button type="button" className={styles.secondary} onClick={onEdit}>{template.kind === 'built-in' ? 'Change process' : 'Edit email'}</button>
      </div>
    </div>
  );
}

function EditPanel({ template, initialProcess, processes, triggers, onSaved }: {
  template?: Template; initialProcess: string; processes: string[]; triggers: Template[]; onSaved: (key: string) => void;
}) {
  const [fields, setFields] = useState<Fields>({
    name: template?.name || '', process: template?.process || initialProcess, subject: template?.subject || '',
    body: template?.body || '', trigger: template?.trigger || '', delayHours: template?.delayHours || 0,
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const builtIn = template?.kind === 'built-in';

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const result = !template ? await api.post<{ key: string }>(endpoint, fields)
        : builtIn ? await api.patch<{ key: string }>(endpoint + '/' + template.key, { process: fields.process })
        : await api.put<{ key: string }>(endpoint + '/' + template.key, fields);
      onSaved(result.key);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className={styles.dialogBody}>
      <div className={styles.formFields}>
        {!builtIn && <label>Email name<input required maxLength={80} value={fields.name} onChange={e => setFields({ ...fields, name: e.target.value })} /></label>}
        <label>Process name<input required maxLength={80} list="email-process-names" value={fields.process} onChange={e => setFields({ ...fields, process: e.target.value })} placeholder="Choose a process or type a new name" /></label>
        <datalist id="email-process-names">{processes.map(process => <option key={process} value={process} />)}</datalist>
        {!builtIn && <>
          <label>Subject<input required maxLength={180} value={fields.subject} onChange={e => setFields({ ...fields, subject: e.target.value })} /></label>
          <label>Message<textarea required rows={8} maxLength={10000} value={fields.body} onChange={e => setFields({ ...fields, body: e.target.value })} /></label>
          <div className={styles.formRow}>
            <label>Send when<select value={fields.trigger} onChange={e => setFields({ ...fields, trigger: e.target.value })}>
              <option value="">Manually</option>
              {triggers.map(trigger => <option value={trigger.key} key={trigger.key}>After {trigger.name.toLowerCase()}</option>)}
            </select></label>
            {fields.trigger && <label>Delay in hours<input required type="number" min={0} max={720} step={1} value={fields.delayHours} onChange={e => setFields({ ...fields, delayHours: Number(e.target.value) })} /></label>}
          </div>
          {fields.trigger && <p className={styles.muted}>Use order-related copy. The follow-up goes to the customer on future orders after the selected email is accepted. Queued emails keep their saved copy and time.</p>}
        </>}
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.formActions}><button className={styles.primary} disabled={saving}>{saving ? 'Saving…' : template ? 'Save changes' : 'Save draft'}</button></div>
    </form>
  );
}

function SendPanel({ template, onSent }: { template: Template; onSent: () => void }) {
  const [recipient, setRecipient] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const requestId = useRef('');

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!requestId.current) requestId.current = crypto.randomUUID();
    setError('');
    setSending(true);
    try {
      await api.post(endpoint + '/' + template.key + '/send', { recipient, requestId: requestId.current });
      onSent();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={send} className={styles.dialogBody}>
      <p className={styles.muted}>{template.subject}</p>
      <div className={styles.formFields}><label>Recipient email<input type="email" required maxLength={254} value={recipient} onChange={e => {
        requestId.current = '';
        setRecipient(e.target.value);
      }} placeholder="name@example.com" /></label></div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.formActions}><button type="submit" className={styles.primary} disabled={sending}>{sending ? 'Sending…' : 'Send this email'}</button></div>
    </form>
  );
}

export default function AdminEmailsPage() {
  return <Suspense fallback={<p>Loading emails…</p>}><EmailRoute /></Suspense>;
}

function EmailRoute() {
  const folder = useSearchParams().get('folder');
  const initialFolder = folder === 'unread' || folder === 'inbox' ? folder : undefined;
  return <Emails key={initialFolder || 'default'} initialFolder={initialFolder} />;
}

function Emails({ initialFolder }: { initialFolder?: 'unread' | 'inbox' }) {
  const [summary, setSummary] = useState<Summary>();
  const [rows, setRows] = useState<ActivityPage>();
  const [view, setView] = useState<'processes' | 'activity' | 'campaigns' | 'inbox'>(initialFolder ? 'inbox' : 'processes');
  const [process, setProcess] = useState('');
  const [days, setDays] = useState('30');
  const [key, setKey] = useState('');
  const [status, setStatus] = useState('');
  const [recipientInput, setRecipientInput] = useState('');
  const [recipient, setRecipient] = useState('');
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [panel, setPanel] = useState<Panel>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [activityError, setActivityError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api.get<Summary>(endpoint + '?days=' + days, { signal: controller.signal })
      .then(data => { setSummary(data); setError(''); })
      .catch(cause => { if (!controller.signal.aborted) setError(message(cause)); });
    return () => controller.abort();
  }, [days, reload]);

  useEffect(() => {
    if (view !== 'activity') return;
    const controller = new AbortController();
    const query = new URLSearchParams({ days, key, status, recipient, page: String(page) });
    api.get<ActivityPage>(endpoint + '/activity?' + query, { signal: controller.signal })
      .then(data => { setRows(data); setActivityError(''); })
      .catch(cause => { if (!controller.signal.aborted) setActivityError(message(cause)); });
    return () => controller.abort();
  }, [view, days, key, status, recipient, page, reload]);

  const templates = summary?.templates || [];
  const processes = [...new Set(templates.map(template => template.process))];
  const activeProcess = processes.includes(process) ? process : processes[0] || '';
  const steps = sequence(templates.filter(template => template.process === activeProcess));
  const totals = templates.reduce((sum, { counts }) => ({
    sent: sum.sent + counts.sent, failed: sum.failed + counts.failed, scheduled: sum.scheduled + counts.scheduled,
  }), summary?.campaignCounts || { sent: 0, failed: 0, scheduled: 0 });
  const selected = panel && panel.mode !== 'new' ? templates.find(template => template.key === panel.key) : undefined;

  function openActivity(templateKey = '', activityStatus = '') {
    setKey(templateKey);
    setStatus(activityStatus);
    setPage(1);
    setRows(undefined);
    setReload(value => value + 1);
    setView('activity');
  }

  async function toggle(template: Template) {
    const caution = template.enabled ? template.pauseImpact
      : template.trigger ? 'Enable this follow-up for future orders? Any queued sends for this email can also resume.' : '';
    if (caution && !window.confirm(caution)) return;
    setBusy(template.key);
    setError('');
    setNotice('');
    try {
      await api.patch(endpoint + '/' + template.key, { enabled: !template.enabled });
      setSummary(current => current && ({ ...current, templates: current.templates.map(item => item.key === template.key
        ? { ...item, enabled: !item.enabled, wasEnabled: item.wasEnabled || !item.enabled } : item) }));
      setNotice(template.name + (template.enabled ? ' paused.' : ' enabled.'));
      setReload(value => value + 1);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy('');
    }
  }

  function saved(emailKey: string) {
    setPanel({ mode: 'preview', key: emailKey });
    setNotice(panel?.mode === 'new' ? 'Draft saved.' : 'Email updated.');
    setReload(value => value + 1);
  }

  return (
    <AdminLayout>
      <div className={styles.page}>
        <header className={styles.header}>
          <div><h1>Emails</h1><p>Review what SILKILINEN sends, when it sends, and who receives it.</p></div>
          <button type="button" className={styles.primary} onClick={() => setPanel({ mode: 'new' })} disabled={!summary}><Plus size={16} /> New email</button>
        </header>

        {error && <p role="alert" className={styles.error}>{error} <button type="button" className={styles.textButton} onClick={() => setReload(value => value + 1)}>Retry</button></p>}
        {notice && <p role="status" className={styles.notice}>{notice}</p>}
        {!summary && !error && <p role="status">Loading emails…</p>}
        {summary && <>
          {!summary.configured && <p className={styles.notice}>Resend is currently unavailable. You can still manage and preview drafts.</p>}
          <div className={styles.overview}>
            <div className={styles.stats}>
              <button type="button" onClick={() => openActivity('', 'sent')}><span>Accepted by Resend</span><strong>{numberFormat.format(totals.sent)}</strong></button>
              <button type="button" onClick={() => openActivity('', 'failed')}><span>Failed</span><strong>{numberFormat.format(totals.failed)}</strong></button>
              <button type="button" onClick={() => openActivity('', 'scheduled')}><span>Scheduled</span><strong>{numberFormat.format(totals.scheduled)}</strong></button>
            </div>
            <label className={styles.range}>History range<select value={days} onChange={e => { setDays(e.target.value); setPage(1); }}>
              <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="all">All recorded time</option>
            </select></label>
          </div>

          <nav className={styles.tabs} aria-label="Email views">
            <button type="button" aria-pressed={view === 'processes'} onClick={() => setView('processes')}>Processes</button>
            <button type="button" aria-pressed={view === 'campaigns'} onClick={() => setView('campaigns')}>
              Campaigns{summary?.campaignUnread ? ' (' + summary.campaignUnread + ')' : ''}
            </button>
            <button type="button" aria-pressed={view === 'inbox'} onClick={() => setView('inbox')}>Inbox</button>
            <button type="button" aria-pressed={view === 'activity'} onClick={() => setView('activity')}>Send history</button>
          </nav>

          {view === 'inbox' && <InboxPanel initialFolder={initialFolder} />}
          {view === 'campaigns' && <CampaignsPanel onRead={() => setReload(n => n + 1)}
            onActivity={() => { setKey('marketing-campaign'); setPage(1); setView('activity'); }} />}
          {view === 'processes' && <section className={styles.workspace} aria-labelledby="email-process-title">
            <div className={styles.processPicker} aria-label="Email processes">
              {processes.map(name => <button type="button" key={name} aria-pressed={name === activeProcess} onClick={() => setProcess(name)}>{name}</button>)}
            </div>
            <div className={styles.sectionHeader}><div><h2 id="email-process-title">{activeProcess}</h2><p>Trigger timeline</p></div></div>
            <ol className={styles.timeline} aria-label={activeProcess + ' email timeline'}>
              {steps.map((template, index) => <li key={template.key}>
                <button type="button" className={styles.step} data-active={template.enabled} onClick={() => setPanel({ mode: 'preview', key: template.key })}>
                  <span>{timingLabel(template, templates)}</span><strong>{template.name}</strong>
                </button>
                {index < steps.length - 1 && <ArrowRight size={16} className={styles.arrow} aria-hidden="true" />}
              </li>)}
            </ol>
            <div className={styles.templateList}>
              {steps.map(template => <article key={template.key} className={styles.template}>
                <div className={styles.templateName}><Mail size={18} aria-hidden="true" /><div><h3>{template.name}</h3><p>{timingLabel(template, templates)}</p></div></div>
                <span className={styles.status} data-status={template.enabled ? 'sent' : 'cancelled'}>{templateStatus(template)}</span>
                <button type="button" className={styles.textButton} onClick={() => openActivity(template.key)}>{numberFormat.format(template.counts.sent)} accepted</button>
                <div className={styles.actions}>
                  <button type="button" className={styles.secondary} onClick={() => setPanel({ mode: 'preview', key: template.key })}><Eye size={15} /> Preview</button>
                  <button type="button" className={styles.secondary} onClick={() => setPanel({ mode: 'edit', key: template.key })}>{template.kind === 'custom' ? 'Edit' : 'Move'}</button>
                  {template.kind === 'custom' && template.enabled && summary.configured && <button type="button" className={styles.secondary} onClick={() => setPanel({ mode: 'send', key: template.key })}>Send</button>}
                  <button type="button" className={styles.secondary} onClick={() => void toggle(template)} disabled={Boolean(busy)}>
                    {template.enabled ? <Pause size={14} /> : <Play size={14} />}{template.enabled ? 'Pause' : 'Enable'}
                  </button>
                </div>
              </article>)}
            </div>
          </section>}

          {view === 'activity' && <section className={styles.workspace} aria-labelledby="email-history-title">
            <div className={styles.sectionHeader}><div><h2 id="email-history-title">Send history</h2><p>Recipient, subject, and status for every recorded email.</p></div></div>
            <div className={styles.filters}>
              <label>Email type<select value={key} onChange={e => { setKey(e.target.value); setPage(1); }}><option value="">All emails</option>
                <option value="marketing-campaign">Campaigns</option>
                {templates.map(template => <option key={template.key} value={template.key}>{template.name}</option>)}
              </select></label>
              <label>Status<select value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option>
                {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></label>
              <form className={styles.search} onSubmit={e => { e.preventDefault(); setRecipient(recipientInput.trim()); setPage(1); }}>
                <label>Recipient email<input type="search" maxLength={254} placeholder="name@example.com" value={recipientInput} onChange={e => setRecipientInput(e.target.value)} /></label>
                <button type="submit" className={styles.secondary}>Search</button>
              </form>
            </div>
            {activityError && <p role="alert" className={styles.error}>{activityError}</p>}
            {!rows && !activityError && <p role="status">Loading send history…</p>}
            {rows && (rows.activity.length ? <div className={styles.tableScroll}><table>
              <thead><tr><th scope="col">Date and time</th><th scope="col">Recipient</th><th scope="col">Email</th><th scope="col">Status</th></tr></thead>
              <tbody>{rows.activity.map(item => <tr key={item._id}>
                <td>{dateFormat.format(new Date(item.status === 'scheduled' && item.dueAt ? item.dueAt : item.occurredAt))}</td>
                <td>{item.recipient || 'Removed'}</td>
                <td><strong>{item.subject}</strong><span>{item.process}</span></td>
                <td><span className={styles.status} data-status={item.status}>{statuses[item.status]}</span>{item.failure && <span>{item.failure.replaceAll('_', ' ')}</span>}</td>
              </tr>)}</tbody>
            </table></div> : <p className={styles.empty}>No email activity matches these filters.</p>)}
            {rows && rows.pages > 1 && <div className={styles.pagination}>
              <span>Page {page} of {rows.pages} · {rows.total} emails</span>
              <button type="button" className={styles.secondary} onClick={() => setPage(value => value - 1)} disabled={page <= 1}>Previous</button>
              <button type="button" className={styles.secondary} onClick={() => setPage(value => value + 1)} disabled={page >= rows.pages}>Next</button>
            </div>}
            <p className={styles.historyNote}>This history starts when email tracking is enabled. For earlier sends and delivery events, <a href="https://resend.com/emails" target="_blank" rel="noreferrer">open Resend</a>.</p>
          </section>}
        </>}

        {(panel?.mode === 'new' || (panel?.mode === 'edit' && selected)) &&
          <Dialog key={panel.mode + (selected?.key || '')} title={panel.mode === 'new' ? 'New email' : selected?.kind === 'built-in' ? 'Move ' + selected.name : 'Edit ' + selected?.name} close={() => setPanel(undefined)}>
            <EditPanel template={selected} initialProcess={activeProcess} processes={processes} triggers={templates.filter(template => template.followUp)} onSaved={saved} />
          </Dialog>}
        {panel?.mode === 'preview' && selected && <Dialog key={'preview-' + selected.key} title={selected.name} close={() => setPanel(undefined)}>
          <PreviewPanel template={selected} onEdit={() => setPanel({ mode: 'edit', key: selected.key })} />
        </Dialog>}
        {panel?.mode === 'send' && selected && <Dialog key={'send-' + selected.key} title={'Send ' + selected.name} close={() => setPanel(undefined)}>
          <SendPanel template={selected} onSent={() => {
            setPanel(undefined);
            setNotice('Email accepted by Resend.');
            setReload(value => value + 1);
            openActivity(selected.key, 'sent');
          }} />
        </Dialog>}
      </div>
    </AdminLayout>
  );
}
