'use client';

import { useState, useEffect } from 'react';
import AdminLayout from '@/components/AdminLayout';
import { toast } from '@/lib/adminToast';
import Link from 'next/link';
import styles from './page.module.css';

const API = process.env.NEXT_PUBLIC_API_URL;

type AdminUser = {
  _id: string;
  email: string;
  role: string;
  createdAt: string;
};

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-IE', {
    day: 'numeric', month: 'short', year: 'numeric',
  });
}

const ADVANCED_TOOLS = [
  {
    href: '/admin/settings/advanced/site-audit',
    title: 'Site Audit',
    description: 'Automated checks for navigation, user journeys, and data consistency',
  },
  {
    href: '/admin/settings/advanced/ai-models',
    title: 'AI Models',
    description: 'Manage brand model profiles and generate reference photos',
  },
];

export default function SettingsPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string>('');
  const [loadingUsers, setLoadingUsers] = useState(true);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');

  useEffect(() => {
    fetch(`${API}/api/users`, { credentials: 'include' })
      .then(res => res.json())
      .then(data => {
        setUsers(data.users ?? []);
        setCurrentUserId(data.currentUserId ?? '');
        setLoadingUsers(false);
      })
      .catch(() => setLoadingUsers(false));
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');

    if (password.length < 8) {
      setFormError('Password must be at least 8 characters');
      return;
    }
    if (password !== confirmPassword) {
      setFormError('Passwords do not match');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`${API}/api/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error || 'Failed to create user');
        return;
      }
      setUsers(prev => [...prev, data]);
      setEmail('');
      setPassword('');
      setConfirmPassword('');
      setFormSuccess(`Admin account created for ${data.email}`);
    } catch {
      setFormError('Something went wrong');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(user: AdminUser) {
    if (!confirm(`Delete ${user.email}? This cannot be undone.`)) return;
    try {
      const res = await fetch(`${API}/api/users/${user._id}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        toast(data.error || 'Failed to delete user', 'error');
        return;
      }
      setUsers(prev => prev.filter(u => u._id !== user._id));
    } catch {
      toast('Something went wrong', 'error');
    }
  }

  return (
    <AdminLayout active="settings">
      <div className={styles.header}>
        <h2>Settings</h2>
        <Link href="/admin/settings/store-notice">Store Notices — manage customer announcements</Link>
      </div>

      {/* ── Admin users ── */}
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Admin users</h3>

        {loadingUsers ? (
          <p className={styles.muted}>Loading…</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Created</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {users.map(user => (
                  <tr key={user._id}>
                    <td>
                      {user.email}
                      {user._id === currentUserId && (
                        <span className={styles.youBadge}>you</span>
                      )}
                    </td>
                    <td>{user.role}</td>
                    <td>{user.createdAt ? formatDate(user.createdAt) : '—'}</td>
                    <td className={styles.actionCell}>
                      {user._id !== currentUserId && (
                        <button
                          className={styles.deleteBtn}
                          onClick={() => handleDelete(user)}
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ── Create new admin ── */}
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Add admin user</h3>

        <form onSubmit={handleCreate} className={styles.form}>
          {formError && <p className={styles.error}>{formError}</p>}
          {formSuccess && <p className={styles.success}>{formSuccess}</p>}

          <div className={styles.fields}>
            <div className={styles.field}>
              <label>Email</label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="name@example.com"
                required
              />
            </div>
            <div className={styles.field}>
              <label>Password</label>
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Min. 8 characters"
                required
              />
            </div>
            <div className={styles.field}>
              <label>Confirm password</label>
              <input
                type="password"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="Repeat password"
                required
              />
            </div>
          </div>

          <button type="submit" className={styles.submitBtn} disabled={saving}>
            {saving ? 'Creating…' : 'Create admin account'}
          </button>
        </form>
      </section>

      {/* ── Advanced tools ── */}
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Advanced</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12, marginTop: 4 }}>
          {ADVANCED_TOOLS.map(tool => (
            <Link key={tool.href} href={tool.href} style={{ textDecoration: 'none' }}>
              <div style={{
                border: '1px solid var(--admin-line)',
                background: 'var(--admin-surface)',
                padding: '18px 20px',
                transition: 'box-shadow 0.2s',
              }}>
                <p style={{ fontSize: 13, fontWeight: 500, color: 'var(--admin-ink)', marginBottom: 4 }}>{tool.title}</p>
                <p style={{ fontSize: 12, color: 'var(--admin-ink-muted)', lineHeight: 1.5 }}>{tool.description}</p>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* ── Data hygiene ── */}
      <DataHygieneCard />
    </AdminLayout>
  );
}

// Removes crawler visits recorded before the tracking proxy's User-Agent
// filter existed. Those sessions (Google data-centre cities, never bought
// anything) inflate "Direct" traffic and drag the conversion rate to ~0%
// until they age out of the 30-day window — this clears them immediately.
function DataHygieneCard() {
  const [preview, setPreview] = useState<{ count: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    fetch(`${API}/api/admin/maintenance/bot-visits`, { credentials: 'include' })
      .then(r => (r.ok ? r.json() : null))
      .then(setPreview)
      .catch(() => {});
  }, []);

  async function purge() {
    if (!confirm('Remove the recorded crawler visits? Real customer sessions (anything that placed an order) are never touched.')) return;
    setBusy(true);
    try {
      const res = await fetch(`${API}/api/admin/maintenance/purge-bot-visits`, {
        method: 'POST', credentials: 'include', headers: { 'X-CSRF-Token': '1' },
      });
      const data = await res.json();
      if (!res.ok) { toast(data.error || 'Purge failed.', 'error'); return; }
      toast(`Removed ${data.deleted} crawler visit(s). Dashboard traffic is now honest.`);
      setDone(true);
      setPreview(p => (p ? { ...p, count: 0 } : p));
    } catch {
      toast('Network error.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>Data hygiene</h3>
      <div style={{ border: '1px solid var(--admin-line)', background: 'var(--admin-surface)', padding: '18px 20px', maxWidth: 560 }}>
        <p style={{ fontSize: 13, fontWeight: 500, color: 'var(--admin-ink)', marginBottom: 4 }}>Crawler traffic clean-up</p>
        <p style={{ fontSize: 12, color: 'var(--admin-ink-muted)', lineHeight: 1.6, marginBottom: 12 }}>
          Googlebot visits recorded before the bot filter (data-centre cities like San Jose and Mountain View)
          inflate &ldquo;Direct&rdquo; traffic and hold conversion at 0%. Removing them makes the dashboard reflect
          real shoppers immediately. Sessions that placed an order are never removed.
        </p>
        {preview && !done && (
          <p style={{ fontSize: 12, color: 'var(--admin-ink)', marginBottom: 12 }}>
            Found <strong>{preview.count}</strong> crawler visit(s) out of {preview.total} recorded.
          </p>
        )}
        <button
          onClick={purge}
          disabled={busy || done || !preview || preview.count === 0}
          style={{
            fontSize: 13, padding: '9px 16px', cursor: busy || done ? 'default' : 'pointer',
            border: '1px solid var(--admin-ink)', background: 'var(--admin-ink)', color: 'var(--admin-surface)',
            opacity: busy || done || (preview && preview.count === 0) ? 0.5 : 1,
          }}
        >
          {done ? 'Cleaned ✓' : busy ? 'Removing…' : preview && preview.count === 0 ? 'Nothing to clean' : 'Remove crawler visits'}
        </button>
      </div>
    </section>
  );
}
