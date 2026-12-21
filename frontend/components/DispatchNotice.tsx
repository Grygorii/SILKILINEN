'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { noticeMessage, type StoreNotice } from '@/lib/storeNotice';

const API = process.env.NEXT_PUBLIC_API_URL;
const NoticeContext = createContext<StoreNotice | null>(null);

// One polling loop per storefront session, not one per alert or route. Poll while
// visible so settings changes and Ireland-midnight expiry take effect without
// rebuilding the website or reducing the ISR interval of every shop page.
export function StoreNoticeProvider({ children }: { children: React.ReactNode }) {
  const [notice, setNotice] = useState<StoreNotice | null>(null);
  useEffect(() => {
    let active = true;
    let request: AbortController | null = null;
    async function refresh() {
      if (document.visibilityState === 'hidden') return;
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const response = await fetch(`${API}/api/settings/store-notice`, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) return;
        const data = await response.json();
        if (active && !controller.signal.aborted) setNotice(data);
      } catch { /* Preserve the last known notice; date checks still expire it. */ }
    }
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => { active = false; request?.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  return <NoticeContext.Provider value={notice}>{children}</NoticeContext.Provider>;
}

export default function DispatchNotice({ placement = 'page' }: { placement?: 'page' | 'cart' }) {
  const notice = useContext(NoticeContext);
  const pathname = usePathname();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, 15000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);
  const message = noticeMessage(notice, pathname, placement, now);
  if (!message) return null;
  return (
    <aside aria-label="Store notice" style={{ background: 'var(--color-line)', color: 'var(--color-ink)', textAlign: 'center', padding: '12px 5%', fontSize: 15, lineHeight: 1.45, fontWeight: 500, flexShrink: 0, overflowWrap: 'anywhere' }}>
      {message}
    </aside>
  );
}
