'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import sanitizeHtml from 'sanitize-html';
import { api, ApiError } from '@/lib/api';
import styles from './page.module.css';

const endpoint = '/api/admin/email-inbox';
const mailbox = 'hello@silkilinen.com';
const resendInbox = 'https://resend.com/inboxes/' + mailbox;
const formats = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const folders = { inbox: 'Inbox', unread: 'Unread', sent: 'Sent', archive: 'Archive' } as const;

type Filter = keyof typeof folders;
type Page<T> = { entries: T[]; next: string | null };
type Thread = {
  id: string; subject: string; from: string; to: string[]; folder: string;
  emailCount: number; read: boolean; receivedAt: string;
};
type Mail = {
  id: string; subject?: string; direction: 'inbound' | 'outbound'; from: string; to: string[]; replyTo: string[];
  text: string; html: string; receivedAt: string; attachments: string[];
};
type Inbox = Page<Thread> & { unread: number; lastReceived: string | null };

function date(value: string) {
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? '' : formats.format(time);
}

function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : 'The inbox could not be updated.';
}

function merge<T extends { id: string }>(older: T[], newer: T[]) {
  return [...new Map([...older, ...newer].map(item => [item.id, item])).values()];
}

function Conversation({ thread, onRead, onReply }: {
  thread: Thread; onRead: (read: boolean) => void; onReply: () => void;
}) {
  const path = endpoint + '/' + thread.id;
  const [messages, setMessages] = useState<Page<Mail>>();
  const [cursor, setCursor] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState<Mail>();
  const [subject, setSubject] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const attempt = useRef<{ subject: string; text: string; messageId: string; key: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const query = cursor ? '?' + new URLSearchParams({ after: cursor }) : '';
    api.get<Page<Mail>>(path + query, { signal: controller.signal }).then(page => {
      if (controller.signal.aborted) return;
      setMessages(current => cursor && current ? { ...page, entries: merge(current.entries, page.entries) } : page);
      setLoading(false);
    }).catch(cause => {
      if (controller.signal.aborted) return;
      setError(errorMessage(cause));
      setLoading(false);
    });
    return () => controller.abort();
  }, [path, cursor, revision]);

  function refresh() {
    setLoading(true);
    setError('');
    setCursor(undefined);
    setRevision(n => n + 1);
  }

  async function markRead() {
    setBusy(true);
    setError('');
    try {
      await api.patch(path, { read: !thread.read });
      onRead(!thread.read);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || !subject.trim() || !draft.trim() || busy) return;
    const title = subject.trim();
    const text = draft.trim();
    if (attempt.current?.subject !== title || attempt.current.text !== text || attempt.current.messageId !== target.id) {
      attempt.current = { subject: title, text, messageId: target.id, key: crypto.randomUUID() };
    }
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      await api.post(path + '/messages/' + target.id + '/reply', { subject: title, text, requestId: attempt.current.key });
      attempt.current = null;
      setTarget(undefined);
      setDraft('');
      setFeedback('Reply accepted by Resend.');
      refresh();
      onReply();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return <section className={styles.inboxThread} aria-label="Email conversation">
    <header className={styles.inboxThreadHeader}>
      <h3>{thread.subject || '(No subject)'}</h3>
      <div className={styles.inboxActions}>
        <button type="button" className={styles.secondary} disabled={busy} onClick={() => void markRead()}>
          {thread.read ? 'Mark unread' : 'Mark read'}
        </button>
        <a className={styles.textButton} href={resendInbox + '/' + thread.id} target="_blank" rel="noreferrer">Open in Resend</a>
      </div>
    </header>
    {error && <p role="alert" className={styles.error}>{error}{' '}
      <button className={styles.textButton} type="button" onClick={refresh}>Refresh thread</button>
    </p>}
    {feedback && <p role="status" className={styles.notice}>{feedback}</p>}
    {loading && <p role="status" className={styles.muted}>Loading messages…</p>}
    {messages?.entries.map(mail => <article key={mail.id} className={styles.inboxMessage}>
      <header>
        <strong>{mail.direction === 'outbound' ? 'Sent by ' + mailbox : mail.from}</strong>
        <time dateTime={mail.receivedAt}>{date(mail.receivedAt)}</time>
      </header>
      {mail.direction === 'outbound' && <p className={styles.muted}>To {mail.to.join(', ')}</p>}
      {mail.subject && (mail.direction === 'outbound' || mail.subject !== thread.subject) &&
        <p className={styles.muted}>Subject: {mail.subject}</p>}
      {mail.text.trim()
        ? <div className={styles.inboxBody}>{mail.text}</div>
        : <div className={styles.inboxBody} dangerouslySetInnerHTML={{ __html: sanitizeHtml(mail.html, {
          allowedTags: ['p', 'br', 'div', 'span', 'ul', 'ol', 'li', 'blockquote', 'strong', 'em', 'pre', 'code'],
          allowedAttributes: {},
        }) }} />}
      {!!mail.attachments.length && <p className={styles.muted}>Attachments in Resend · {mail.attachments.join(', ')}</p>}
      {mail.direction === 'inbound' && !target && <button type="button" className={styles.textButton} onClick={() => {
        setFeedback('');
        const original = mail.subject?.trim() || thread.subject.trim();
        setSubject(!original ? 'Inbox reply' : /^re\s*:/i.test(original) || original.length > 1996 ? original : 'Re: ' + original);
        setTarget(mail);
      }}>Reply</button>}
    </article>)}
    {messages?.next && <button type="button" className={styles.secondary} disabled={loading}
      onClick={() => { setLoading(true); setError(''); setCursor(messages.next ?? undefined); }}>Load newer messages</button>}
    {target && <form className={styles.formFields} onSubmit={send}>
      <p className={styles.muted}>From {mailbox} · To {target.replyTo.length ? target.replyTo.join(', ') : target.from}</p>
      <label>Subject<input type="text" name="subject" required value={subject} maxLength={2000}
        disabled={busy} onChange={event => setSubject(event.target.value)} /></label>
      <label>Reply<textarea autoFocus rows={5} required value={draft} maxLength={20000}
        disabled={busy} onChange={event => setDraft(event.target.value)} /></label>
      <div className={styles.inboxActions}>
        <button type="button" className={styles.secondary} disabled={busy} onClick={() => {
          setTarget(undefined); setDraft('');
        }}>Cancel</button>
        <button className={styles.primary} type="submit" disabled={busy || !subject.trim() || !draft.trim()}>{busy ? 'Sending…' : 'Send reply'}</button>
      </div>
    </form>}
  </section>;
}

type Outgoing = { _id: string; recipient?: string; subject: string; occurredAt: string };
type SentDetail = { event: string; text: string; html: string; from: string };

function SentMessage({ item }: { item: Outgoing }) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<SentDetail>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    api.get<SentDetail>(endpoint + '/outgoing/' + item._id, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setDetail(result); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [open, item._id]);

  return <article>
    <button type="button" className={styles.inboxRow} style={{ width: '100%' }}
      aria-expanded={open} onClick={() => { setOpen(!open); setFailed(false); }}>
      <strong>{item.subject}</strong>
      <span>{item.recipient}</span>
      <time dateTime={item.occurredAt}>{date(item.occurredAt)}</time>
      <span>{detail?.event ? 'Resend · ' + detail.event.replaceAll('_', ' ') : 'Accepted by Resend'}</span>
    </button>
    {open && <div className={styles.inboxMessage}>
      {failed ? <p role="alert">Message details unavailable. Close and reopen to retry.</p>
        : !detail ? <p role="status">Loading message…</p>
        : <>
          <p className={styles.muted}>From {detail.from}</p>
          {detail.text.trim() ? <div className={styles.inboxBody}>{detail.text}</div>
            : detail.html ? <div className={styles.inboxBody} dangerouslySetInnerHTML={{ __html: sanitizeHtml(detail.html, {
              allowedTags: ['p', 'br', 'strong', 'em', 'div', 'table', 'tr', 'td', 'li', 'ul'], allowedAttributes: {},
            }) }} /> : <p>Content unavailable.</p>}
        </>}
    </div>}
  </article>;
}

function OutgoingMessages() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ activity: Outgoing[]; pages: number }>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api.get<{ activity: Outgoing[]; pages: number }>(
      '/api/admin/emails/activity?days=all&status=sent&excludeReplies=1&page=' + page,
      { signal: controller.signal },
    ).then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(cause => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [page]);

  return <>
    <h3>Outgoing emails</h3>
    {error ? <p role="alert">{error}</p> : !data ? <p role="status">Loading sent emails…</p> :
      <div className={styles.inboxList}>
        {data.activity.map(item => <SentMessage key={item._id} item={item} />)}
        {!data.activity.length && <p>No outgoing emails recorded.</p>}
      </div>}
    {data && data.pages > 1 && <div className={styles.inboxActions}>
      <button type="button" className={styles.secondary} disabled={page === 1} onClick={() => { setData(undefined); setPage(page - 1); }}>Newer</button>
      <span>{page} / {data.pages}</span>
      <button type="button" className={styles.secondary} disabled={page >= data.pages} onClick={() => { setData(undefined); setPage(page + 1); }}>Older</button>
    </div>}
  </>;
}

export default function InboxPanel({ initialFolder = 'inbox' }: { initialFolder?: Filter }) {
  const [filter, setFilter] = useState<Filter>(initialFolder);
  const [revision, setRevision] = useState(0);
  const [cursor, setCursor] = useState<string>();
  const [inbox, setInbox] = useState<Inbox>();
  const [selected, setSelected] = useState<Thread>();
  const [loading, setLoading] = useState(true);
  const [connectionMissing, setConnectionMissing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ filter });
    if (cursor) query.set('after', cursor);
    api.get<Inbox>(endpoint + '?' + query, { signal: controller.signal }).then(page => {
      if (controller.signal.aborted) return;
      window.dispatchEvent(new CustomEvent('admin-inbox-count', { detail: page.unread }));
      setInbox(current => cursor && current ? { ...page, entries: merge(current.entries, page.entries) } : page);
      setLoading(false);
    }).catch(cause => {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiError && (cause.data as { code?: string } | null)?.code === 'inbox_disconnected') {
        setConnectionMissing(true);
      } else setError(errorMessage(cause));
      setLoading(false);
    });
    return () => controller.abort();
  }, [filter, cursor, revision]);

  function refresh() {
    setLoading(true);
    setError('');
    setConnectionMissing(false);
    setCursor(undefined);
    setRevision(n => n + 1);
  }

  return <section className={styles.workspace} aria-labelledby="admin-inbox-title">
    <div className={styles.sectionHeader}>
      <div><h2 id="admin-inbox-title">Customer inbox</h2><p>{mailbox}</p></div>
      <div className={styles.inboxActions}>
        <button type="button" className={styles.secondary} onClick={refresh} disabled={loading}>Refresh</button>
        <a className={styles.textButton} href={resendInbox} target="_blank" rel="noreferrer">Open in Resend</a>
      </div>
    </div>
      <nav className={styles.processPicker} aria-label="Inbox folders">
        {(Object.keys(folders) as Filter[]).map(folder => <button key={folder} type="button"
          aria-pressed={folder === filter} onClick={() => {
            if (folder === filter) return;
            setFilter(folder); setSelected(undefined); setInbox(undefined); refresh();
          }}>{folders[folder]}</button>)}
      </nav>
    {filter === 'sent' && <>
      <OutgoingMessages key={revision} />
      <h3>Conversation replies</h3>
    </>}
    {connectionMissing ? <p className={styles.notice}>Admin inbox access is pending. You can read and reply in Resend.</p> : <>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {inbox && filter !== 'sent' && <p className={styles.muted}>
        {inbox.unread} unread {inbox.unread === 1 ? 'conversation' : 'conversations'}
        {inbox.lastReceived ? ' · Last received ' + date(inbox.lastReceived) : ''}
      </p>}
      {loading && <p role="status" className={styles.muted}>Loading conversations…</p>}
      {!!inbox?.entries.length && <div className={styles.inboxGrid}>
        <div className={styles.inboxList} aria-label="Conversations">
          {inbox.entries.map(item => <button key={item.id} type="button" aria-pressed={selected?.id === item.id}
            className={styles.inboxRow} onClick={() => {
              if (selected?.id !== item.id) setSelected(item);
            }}>
            <strong>{item.subject || '(No subject)'}</strong>
            <span>{item.folder === 'sent' && item.to.length ? item.to.join(', ') : item.from || mailbox}</span>
            <time dateTime={item.receivedAt}>{date(item.receivedAt)}</time>
            <span>{item.read ? '' : 'Unread · '}{item.emailCount} {item.emailCount === 1 ? 'message' : 'messages'}</span>
          </button>)}
          {inbox.next && <button type="button" className={styles.secondary} disabled={loading}
            onClick={() => { setLoading(true); setError(''); setCursor(inbox.next ?? undefined); }}>Load older conversations</button>}
        </div>
        {selected ? <Conversation key={selected.id} thread={selected} onRead={read => {
          setSelected(current => current && ({ ...current, read }));
          if (filter === 'unread' && read) setSelected(undefined);
          refresh();
        }} onReply={refresh} /> : <p className={styles.empty}>Select a conversation to read or reply.</p>}
      </div>}
      {inbox && !loading && !inbox.entries.length && <p className={styles.empty}>No conversations in this view.</p>}
    </>}
  </section>;
}

