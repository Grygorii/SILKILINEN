'use client';

import { useState } from 'react';
import { Copy } from 'lucide-react';
import { toast } from '@/lib/adminToast';
import { orderDeliveryAddress, type ShippingAddress } from '@/lib/orderDelivery';
import styles from './OrderDeliveryAddress.module.css';

function selectAddress(field: HTMLTextAreaElement | null) {
  field?.focus();
  field?.select();
}

export default function OrderDeliveryAddress({ address, customerName, reference, compact = false }: {
  address: ShippingAddress | null;
  customerName?: string | null;
  reference: string;
  compact?: boolean;
}) {
  const { recipient, lines, locality, copyText } = orderDeliveryAddress(address, customerName);
  const [showManualCopy, setShowManualCopy] = useState(false);

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(copyText);
      setShowManualCopy(false);
      toast('Delivery address copied.');
    } catch {
      setShowManualCopy(true);
    }
  }

  return (
    <div className={styles.address}>
      {recipient && <strong className={styles.recipient}>{recipient}</strong>}
      {lines.length === 0 ? <span className={styles.locality}>No delivery address</span>
        : compact ? <span className={styles.locality}>{locality || lines[0]}</span>
          : <div className={styles.lines}>{lines.map((line, index) => <div key={index}>{line}</div>)}</div>}
      {copyText && <button
        type="button"
        className={styles.copy}
        aria-label={'Copy address for order ' + reference}
        onClick={event => { event.stopPropagation(); void copyAddress(); }}
      ><Copy size={13} aria-hidden="true" /> Copy address</button>}
      {showManualCopy && copyText && (
        <label className={styles.manual}>
          Copy the selected address
          <textarea
            ref={selectAddress}
            value={copyText}
            readOnly
            rows={Math.min(7, lines.length + 1)}
            onClick={event => event.stopPropagation()}
          />
        </label>
      )}
    </div>
  );
}
