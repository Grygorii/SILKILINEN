'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { localeFromPathname } from '@/lib/i18n';

const messages = {
  en: 'Orders placed now will ship from 10 January 2027. Delivery times start at dispatch.',
  de: 'Wir versenden neue Bestellungen ab dem 10. Januar 2027. Die Lieferzeit beginnt mit dem Versand.',
  fr: 'Expédition des commandes à partir du 10 janvier 2027. Les délais de livraison courent à partir de l’expédition.',
  it: 'Spediremo gli ordini dal 10 gennaio 2027. I tempi di consegna decorrono dalla spedizione.',
  es: 'Enviaremos los pedidos a partir del 10 de enero de 2027. Los plazos de entrega cuentan desde el envío.',
};

// Midnight in Ireland after the first dispatch day.
const end = Date.parse('2027-01-11T00:00:00Z');

export default function DispatchNotice() {
  const locale = localeFromPathname(usePathname());
  const [active, setActive] = useState(() => Date.now() < end);
  useEffect(() => {
    const remaining = end - Date.now();
    const timer = window.setTimeout(() => setActive(false), Math.max(0, remaining));
    return () => window.clearTimeout(timer);
  }, []);

  if (!active) return null;
  return (
    <aside style={{ background: 'var(--color-line)', color: 'var(--color-ink)', textAlign: 'center', padding: '12px 5%', fontSize: 15, lineHeight: 1.45, fontWeight: 500 }}>
      {messages[locale]}
    </aside>
  );
}
