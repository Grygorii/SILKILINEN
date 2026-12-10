import type { PageLocale } from '@/lib/i18n';
import { HOLIDAY_DISPATCH_ACTIVE, holidayDispatchCopy } from '@/lib/holidayDispatch';
import styles from './HolidayDispatchNotice.module.css';

export default function HolidayDispatchNotice({ locale = 'en' }: { locale?: PageLocale }) {
  if (!HOLIDAY_DISPATCH_ACTIVE) return null;
  const { title, message, transit } = holidayDispatchCopy[locale];
  return (
    <aside className={styles.notice} aria-label={title} data-holiday-dispatch="">
      <strong>{title}</strong>
      <p>{message} {transit}</p>
    </aside>
  );
}
