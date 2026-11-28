'use client';

import { useId, useState, type FormEvent } from 'react';
import { useCart } from '@/context/CartContext';
import { ApiError } from '@/lib/api';
import { emailBasket } from '@/lib/basketApi';
import { basketCopy } from '@/lib/basketCopy';
import type { PageLocale } from '@/lib/i18n';
import styles from './CartPanel.module.css';

export default function EmailBasketForm({ locale }: { locale: PageLocale }) {
  const { cart, deliveryPreference } = useCart();
  const labels = basketCopy[locale];
  const id = useId();
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'failed' | 'wait'>('idle');

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === 'sending') return;
    setStatus('sending');
    try {
      await emailBasket(email.trim(), cart, deliveryPreference, locale);
      setStatus('sent');
      setEmail('');
    } catch (error) {
      setStatus(error instanceof ApiError && error.status === 429 ? 'wait' : 'failed');
    }
  }

  return (
    <details className={styles.emailBasket}>
      <summary>{labels.emailAction}</summary>
      {status !== 'sent' && <form onSubmit={send}>
        <label htmlFor={id}>{labels.emailLabel}</label>
        <div className={styles.emailFields}>
          <input id={id} type="email" autoComplete="email" maxLength={254} required
            value={email} onChange={event => setEmail(event.target.value)} />
          <button type="submit" disabled={status === 'sending'}>{status === 'sending' ? labels.sending : labels.send}</button>
        </div>
      </form>}
      <p className={styles.basketStatus} role="status">
        {status === 'sent' ? labels.sent : status === 'wait' ? labels.wait : status === 'failed' ? labels.sendFailed : ''}
      </p>
    </details>
  );
}
