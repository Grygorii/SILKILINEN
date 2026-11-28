const SILK_CARE = { key: 'silk-care', trigger: 'review-request', delayDays: 7, subject: 'A little care for your SILKILINEN silk' };

const catalog = {
  'order-confirmation': { name: 'Order confirmation', process: 'Order journey', timing: 'Payment confirmed', order: 10, followUp: true },
  'order-processing': { name: 'Order being prepared', process: 'Order journey', timing: 'Marked as processing', order: 20, followUp: true },
  'order-shipped': { name: 'Shipping update', process: 'Order journey', timing: 'Marked as shipped', order: 30, followUp: true },
  'review-request': { name: 'Delivery and review check-in', process: 'Order journey', timing: '21 days after shipping', order: 40 },
  [SILK_CARE.key]: { name: 'Silk care follow-up', process: 'Order journey', timing: SILK_CARE.delayDays + ' days after delivery check-in', order: 45 },
  'order-cancelled': { name: 'Order cancellation', process: 'Order journey', timing: 'If the order is cancelled', order: 50, followUp: true },
  'magic-link': { name: 'Account sign-in link', process: 'Customer account', timing: 'When a sign-in link is requested', order: 10, pauseImpact: 'Customers using an email sign-in link will be unable to sign in while this email is paused.' },
  'account-welcome': { name: 'Account welcome', process: 'Customer account', timing: 'When an account is first created', order: 20 },
  'newsletter-welcome': { name: 'Newsletter welcome', process: 'Newsletter', timing: 'New subscription', order: 10 },
  'basket-saved': { name: 'Saved basket link', process: 'Basket', timing: 'When a shopper requests a copy of their basket', order: 10 },
  'cart-recovery-1': { name: 'First cart reminder', process: 'Abandoned cart', timing: '4 hours after cart activity', order: 10 },
  'cart-recovery-2': { name: 'Second cart reminder', process: 'Abandoned cart', timing: '24 hours after cart activity', order: 20 },
  'cart-recovery-3': { name: 'Final cart reminder', process: 'Abandoned cart', timing: '72 hours after cart activity', order: 30 },
  'wishlist-reminder': { name: 'Wishlist reminder', process: 'Product interest', timing: '7 days after an eligible wishlist save', order: 10 },
  'back-in-stock': { name: 'Back in stock', process: 'Product interest', timing: 'Requested item returns to stock', order: 20 },
  'drop-a-hint': { name: 'Drop a hint', process: 'Product interest', timing: 'When a shopper shares a hint', order: 30, pauseImpact: 'Shoppers will be unable to send a product hint while this email is paused.' },
  'winback': { name: 'Win-back offer', process: 'Customer retention', timing: 'Manually started by an admin', order: 10 },
  'contact-message': { name: 'Website contact message', process: 'Studio notifications', timing: 'Contact form submitted', order: 10, pauseImpact: 'The contact form will be unable to forward messages while this email is paused.' },
  'admin-order': { name: 'New order alert', process: 'Studio notifications', timing: 'Payment confirmed', order: 20 },
  'advisor-digest': { name: 'Weekly priorities digest', process: 'Studio notifications', timing: 'Weekly', order: 30 },
  'backup-failed': { name: 'Backup failure alert', process: 'Studio notifications', timing: 'If the nightly backup fails', order: 40, pauseImpact: 'A backup failure can still send an emergency alert if the database is unreachable.' },
};

const followUps = new Map(Object.entries(catalog).filter(([, entry]) => entry.followUp));

module.exports = { catalog, followUps, SILK_CARE };
