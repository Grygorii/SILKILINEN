const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const User = require('../models/User');
const { fromAddress, sendTracked } = require('./emailDelivery');
const { SILK_CARE } = require('./emailCatalog');
const { sign: signUnsub } = require('../utils/unsubscribeSign');
const { getNotice, emailNoticeMessage } = require('./storeNotice');
const { getSiteSettings } = require('./siteSettings');
const { SITE_URL, siteUrl } = require('../config/site');
const { SUPPORTED: CURRENCIES } = require('./exchangeRates');

// Money formatter for an order. The customer sees what they actually paid (the
// charge currency); admin always sees EUR (canonical for the books). Amounts are
// stored in EUR, so we convert with the order's recorded exchange rate.
function orderMoney(order, isAdmin) {
  if (isAdmin) return (eur) => `€${(Number(eur) || 0).toFixed(2)}`;
  const cur = String(order.displayCurrency || 'EUR').toUpperCase();
  const sym = (CURRENCIES[cur] && CURRENCIES[cur].symbol) || '€';
  const rate = Number(order.exchangeRate) || 1;
  return (eur) => `${sym}${((Number(eur) || 0) * rate).toFixed(2)}`;
}

// Editable business details / welcome offer, read at send time so a change in
// admin (Business & offers) flows into the emails too — and the welcome email's
// "% off" always matches the discount the signup actually issues.
const supportEmail = () => getSiteSettings().supportEmail;
const brandLocation = () => getSiteSettings().brandLocation;
const offerPct = () => getSiteSettings().welcomeOfferPercent;
const offerCode = () => getSiteSettings().welcomeOfferCode;

// Escape HTML-special characters in user-supplied strings before interpolating into email templates.
function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shortId(mongoId) {
  return String(mongoId).slice(-8).toUpperCase();
}

function customerUnsubscribeLink(customerId) {
  if (!customerId) return '';
  const backend = process.env.BACKEND_URL || 'https://silkilinen-production.up.railway.app';
  const customer = String(customerId);
  return `${backend}/api/customers/unsubscribe?cid=${Buffer.from(customer).toString('base64url')}&sig=${signUnsub(customer, 'customer')}`;
}

function marketingHeaders(unsubscribeLink) {
  return unsubscribeLink
    ? { 'List-Unsubscribe': `<${unsubscribeLink}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
    : undefined;
}

function buildItemsRows(items, m) {
  return items.map(item => `
    <tr>
      <td style="padding:12px 0;border-bottom:1px solid #eae8e3;">
        <span style="font-family:Georgia,serif;font-size:15px;color:#1a1916;">${esc(item.name)}</span>
        ${item.colour || item.size
    ? `<br><span style="font-size:12px;color:#8a8680;">${[item.colour, item.size].filter(Boolean).map(esc).join(' / ')}</span>`
    : ''}
      </td>
      <td style="padding:12px 0;border-bottom:1px solid #eae8e3;text-align:center;font-size:13px;color:#5a5650;white-space:nowrap;">× ${item.quantity}</td>
      <td style="padding:12px 0;border-bottom:1px solid #eae8e3;text-align:right;font-size:14px;color:#1a1916;white-space:nowrap;">${m(item.price * item.quantity)}</td>
    </tr>
  `).join('');
}

function formatAddress(addr) {
  if (!addr) return '—';
  return [addr.line1, addr.line2, addr.city, addr.state, addr.postalCode, addr.country]
    .filter(Boolean)
    .map(esc)
    .join(', ');
}

function buildHtml({ order, isAdmin, notice = '' }) {
  const id = shortId(order._id);
  const itemsSubtotal = order.subtotal ?? order.items.reduce((s, i) => s + i.price * i.quantity, 0);
  const shippingCost = order.shippingCost || 0;
  const discountAmount = order.discountAmount || 0;
  const grandTotal = order.total ?? (itemsSubtotal - discountAmount + shippingCost);
  const m = orderMoney(order, isAdmin); // EUR for admin; the charge currency for the customer
  const firstName = order.customerName ? esc(order.customerName.split(' ')[0]) : 'there';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
</head>
<body style="margin:0;padding:0;background:#f0ede8;font-family:Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede8;padding:40px 16px;">
    <tr>
      <td align="center">
        <table cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">

          <!-- Header -->
          <tr>
            <td style="background:#1a1916;padding:32px 40px;text-align:center;">
              <p style="margin:0;font-family:Georgia,serif;font-size:22px;font-weight:400;letter-spacing:6px;color:#faf8f4;">SILKILINEN</p>
              <p style="margin:8px 0 0;font-size:10px;letter-spacing:2.5px;text-transform:uppercase;color:#7a7670;">Silk &amp; Linen Intimates</p>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="background:#faf8f4;padding:40px 40px 32px;">
              <p style="margin:0 0 12px;font-family:Georgia,serif;font-size:26px;font-weight:400;color:#1a1916;">
                ${isAdmin ? `New order #${id}` : 'Thank you for your order'}
              </p>
              <p style="margin:0 0 32px;font-size:13px;color:#5a5650;line-height:1.8;">
                ${isAdmin
    ? `A new order has been placed by ${esc(order.customerName || order.customerEmail || 'a customer')}.`
    : `Hi ${firstName}, your order is confirmed. We'll send a shipping update once your items are on their way.`
  }
              </p>

              ${!isAdmin && notice ? `
                <p style="margin:0 0 24px;padding:14px;background:#f0ede8;color:#1a1916;font-size:15px;line-height:1.5;">
                  ${esc(notice)}
                </p>` : ''}

              <!-- Order number pill -->
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:32px;background:#f0ede8;border-radius:2px;">
                <tr>
                  <td style="padding:14px 20px;">
                    <span style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#8a8680;">Order</span>
                    <span style="font-size:14px;color:#1a1916;font-weight:500;margin-left:12px;">#${id}</span>
                  </td>
                </tr>
              </table>

              <!-- Items -->
              <p style="margin:0 0 14px;font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#8a8680;">Items ordered</p>
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
                ${buildItemsRows(order.items, m)}
              </table>

              <!-- Totals -->
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:32px;">
                <tr>
                  <td style="padding:8px 0;font-size:13px;color:#5a5650;">Items subtotal</td>
                  <td style="padding:8px 0;font-size:13px;color:#1a1916;text-align:right;">${m(itemsSubtotal)}</td>
                </tr>
                ${discountAmount > 0 ? `
                <tr>
                  <td style="padding:8px 0;font-size:13px;color:#5a5650;">Discount${order.discountCode ? ` (${order.discountCode})` : ''}</td>
                  <td style="padding:8px 0;font-size:13px;color:#2d7d47;text-align:right;">−${m(discountAmount)}</td>
                </tr>` : ''}
                ${shippingCost > 0 || order.shippingMethod ? `
                <tr>
                  <td style="padding:8px 0;font-size:13px;color:#5a5650;">Shipping${order.shippingMethod ? ` (${esc(order.shippingMethod)})` : ''}</td>
                  <td style="padding:8px 0;font-size:13px;color:#1a1916;text-align:right;">${shippingCost === 0 ? 'Free' : m(shippingCost)}</td>
                </tr>` : ''}
                <tr>
                  <td style="padding:14px 0 0;font-size:15px;color:#1a1916;border-top:1px solid #eae8e3;"><strong>Total</strong></td>
                  <td style="padding:14px 0 0;font-size:15px;color:#1a1916;font-weight:600;text-align:right;border-top:1px solid #eae8e3;">${m(grandTotal)}</td>
                </tr>
              </table>

              <!-- Shipping address -->
              <p style="margin:0 0 10px;font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#8a8680;">Shipping to</p>
              <p style="margin:0;font-size:13px;color:#1a1916;line-height:1.7;">${formatAddress(order.shippingAddress)}</p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background:#f0ede8;padding:24px 40px;text-align:center;">
              <p style="margin:0 0 6px;font-size:12px;color:#8a8680;">Questions? Email us at <a href="mailto:${supportEmail()}" style="color:#1a1916;text-decoration:underline;">${supportEmail()}</a></p>
              <p style="margin:0;font-size:11px;color:#aca8a2;">${brandLocation()} &nbsp;·&nbsp; Worldwide shipping</p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildOrderConfirmation(order, notice = '') {
  const id = shortId(order._id);
  return {
    to: order.customerEmail,
    subject: `Your SILKILINEN order #${id} is confirmed`,
    html: buildHtml({ order, isAdmin: false, notice }),
  };
}

function buildAdminOrderNotification(order, recipient = process.env.ADMIN_EMAIL) {
  const id = shortId(order._id);
  return {
    to: recipient,
    subject: `New order #${id} — €${(order.total || 0).toFixed(2)}`,
    html: buildHtml({ order, isAdmin: true }),
  };
}

function buildMagicLink({ email, link }) {
  return {
    to: email,
    subject: 'Sign in to your SILKILINEN account',
    html: `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f0ede8;font-family:Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede8;padding:40px 16px;">
<tr><td align="center">
<table cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;">
<tr><td style="background:#1a1916;padding:32px 40px;text-align:center;">
<p style="margin:0;font-family:Georgia,serif;font-size:22px;font-weight:400;letter-spacing:6px;color:#faf8f4;">SILKILINEN</p>
<p style="margin:8px 0 0;font-size:10px;letter-spacing:2.5px;text-transform:uppercase;color:#7a7670;">Silk &amp; Linen Intimates</p>
</td></tr>
<tr><td style="background:#faf8f4;padding:48px 40px;text-align:center;">
<p style="margin:0 0 16px;font-family:Georgia,serif;font-size:26px;font-weight:400;color:#1a1916;">Your sign-in link</p>
<p style="margin:0 0 36px;font-size:13px;color:#5a5650;line-height:1.8;">Click the button below to sign in. This link expires in 15 minutes and can only be used once.</p>
<a href="${link}" style="display:inline-block;background:#1a1916;color:#faf8f4;text-decoration:none;padding:14px 36px;font-size:12px;letter-spacing:2px;text-transform:uppercase;">Sign in to your account</a>
<p style="margin:36px 0 0;font-size:11px;color:#8a8680;">If you didn't request this, you can safely ignore this email.</p>
</td></tr>
<tr><td style="background:#f0ede8;padding:24px 40px;text-align:center;">
<p style="margin:0;font-size:11px;color:#aca8a2;">${brandLocation()} &nbsp;·&nbsp; ${supportEmail()}</p>
</td></tr>
</table></td></tr></table></body></html>`,
  };
}

function buildWelcome({ email, firstName }) {
  // HTML-escape like every sibling template — firstName can come straight from a
  // Google OAuth given_name claim, which is attacker-controlled at signup.
  const name = esc(firstName || 'there');
  return {
    to: email,
    subject: 'Welcome to SILKILINEN — a gift for you',
    html: `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f0ede8;font-family:Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede8;padding:40px 16px;">
<tr><td align="center">
<table cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;">
<tr><td style="background:#1a1916;padding:32px 40px;text-align:center;">
<p style="margin:0;font-family:Georgia,serif;font-size:22px;font-weight:400;letter-spacing:6px;color:#faf8f4;">SILKILINEN</p>
<p style="margin:8px 0 0;font-size:10px;letter-spacing:2.5px;text-transform:uppercase;color:#7a7670;">Silk &amp; Linen Intimates</p>
</td></tr>
<tr><td style="background:#faf8f4;padding:48px 40px;">
<p style="margin:0 0 16px;font-family:Georgia,serif;font-size:26px;font-weight:400;color:#1a1916;">Welcome, ${name}</p>
<p style="margin:0 0 24px;font-size:13px;color:#5a5650;line-height:1.8;">Thank you for joining SILKILINEN. We're an Irish silk and linen brand based in Donegal, choosing pure natural fibres for the pieces closest to your skin — made to be worn, felt, and loved.</p>
<p style="margin:0 0 36px;font-size:13px;color:#5a5650;line-height:1.8;">As a welcome gift, use code <strong style="color:#1a1916;letter-spacing:1px;">${offerCode()}</strong> at checkout for ${offerPct()}% off your first order.</p>
<a href="${siteUrl('/shop')}" style="display:inline-block;background:#1a1916;color:#faf8f4;text-decoration:none;padding:14px 36px;font-size:12px;letter-spacing:2px;text-transform:uppercase;">Shop the collection</a>
</td></tr>
<tr><td style="background:#f0ede8;padding:24px 40px;text-align:center;">
<p style="margin:0;font-size:11px;color:#aca8a2;">${brandLocation()} &nbsp;·&nbsp; ${supportEmail()}</p>
</td></tr>
</table></td></tr></table></body></html>`,
  };
}

// Win-back reminder (#15) — gentle "we miss you" nudge to lapsed customers,
// reminding them the existing 10% welcome offer is still available. No new
// code minted (founder choice). Only send to customers who haven't already
// redeemed SILK10 — the caller filters those out.
function buildWinbackReminder({ email, firstName, customerId }) {
  const name = firstName || 'there';
  // Every marketing message must carry an opt-out — GDPR Art. 21(2) and PECR.
  // The audience was already gated on marketingConsent, but a recipient had no
  // way to withdraw it short of writing to us. Scoped signature so the link
  // cannot be replayed against the cart-recovery unsubscribe.
  const unsubLink = customerUnsubscribeLink(customerId);
  return {
    to: email,
    headers: marketingHeaders(unsubLink),
    subject: `We saved your spot — ${offerPct()}% off when you’re ready`,
    html: `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f0ede8;font-family:Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede8;padding:40px 16px;">
<tr><td align="center">
<table cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;">
<tr><td style="background:#1a1916;padding:32px 40px;text-align:center;">
<p style="margin:0;font-family:Georgia,serif;font-size:22px;font-weight:400;letter-spacing:6px;color:#faf8f4;">SILKILINEN</p>
<p style="margin:8px 0 0;font-size:10px;letter-spacing:2.5px;text-transform:uppercase;color:#7a7670;">Silk &amp; Linen Intimates</p>
</td></tr>
<tr><td style="background:#faf8f4;padding:48px 40px;">
<p style="margin:0 0 16px;font-family:Georgia,serif;font-size:26px;font-weight:400;color:#1a1916;">We’ve missed you, ${esc(name)}</p>
<p style="margin:0 0 24px;font-size:13px;color:#5a5650;line-height:1.8;">It’s been a little while. We're still here in Donegal with the same considered silk and linen pieces you know — and a few quiet new ones have arrived since you last visited.</p>
<p style="margin:0 0 36px;font-size:13px;color:#5a5650;line-height:1.8;">If you’d like to treat yourself, your <strong style="color:#1a1916;letter-spacing:1px;">${offerCode()}</strong> code is still good for ${offerPct()}% off whenever you’re ready.</p>
<a href="${siteUrl('/shop')}" style="display:inline-block;background:#1a1916;color:#faf8f4;text-decoration:none;padding:14px 36px;font-size:12px;letter-spacing:2px;text-transform:uppercase;">See what's new</a>
</td></tr>
<tr><td style="background:#f0ede8;padding:24px 40px;text-align:center;">
<p style="margin:0;font-size:11px;color:#aca8a2;">${brandLocation()} &nbsp;·&nbsp; ${supportEmail()}</p>
${unsubLink ? `<p style="margin:8px 0 0;font-size:11px;color:#aca8a2;"><a href="${unsubLink}" style="color:#aca8a2;">Unsubscribe from offers</a></p>` : ''}
</td></tr>
</table></td></tr></table></body></html>`,
  };
}

function buildWishlistReminder({ email, firstName, customerId, product, offer }) {
  if (!email || !product || !offer) return null;
  const name = esc(firstName || 'there');
  const productName = esc(product.name || 'a piece you saved');
  const code = esc(offer.code);
  const percent = Number.isFinite(Number(offer.percent)) ? Number(offer.percent) : 0;
  const minimumOrderValue = Math.max(0, Number(offer.minimumOrderValue) || 0);
  const expiry = offer.validUntil && !Number.isNaN(new Date(offer.validUntil).getTime())
    ? new Date(offer.validUntil).toLocaleDateString('en-IE', { day: 'numeric', month: 'long', year: 'numeric' })
    : null;
  const minimumOrderNote = `${minimumOrderValue ? ` on orders of €${minimumOrderValue.toFixed(2)} or more` : ''}${expiry ? `. Offer valid until ${expiry}` : ''}`;
  const productPath = product.slug ? `/product/${encodeURIComponent(product.slug)}` : '/wishlist';
  const unsubLink = customerUnsubscribeLink(customerId);

  return {
    to: email,
    subject: `A piece you saved — ${percent}% off when you’re ready`,
    headers: marketingHeaders(unsubLink),
    html: `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f0ede8;font-family:Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede8;padding:40px 16px;"><tr><td align="center">
<table cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;">
<tr><td style="background:#1a1916;padding:32px 40px;text-align:center;"><p style="margin:0;font-family:Georgia,serif;font-size:22px;font-weight:400;letter-spacing:6px;color:#faf8f4;">SILKILINEN</p><p style="margin:8px 0 0;font-size:10px;letter-spacing:2.5px;text-transform:uppercase;color:#7a7670;">Silk &amp; Linen Intimates</p></td></tr>
<tr><td style="background:#faf8f4;padding:48px 40px;"><p style="margin:0 0 16px;font-family:Georgia,serif;font-size:26px;font-weight:400;color:#1a1916;">Still thinking of this piece?</p><p style="margin:0 0 24px;font-size:13px;color:#5a5650;line-height:1.8;">Hi ${name}, you saved <strong style="color:#1a1916;">${productName}</strong> a little while ago. If it still feels right, use <strong style="color:#1a1916;letter-spacing:1px;">${code}</strong> for ${percent}% off${minimumOrderNote}.</p><a href="${siteUrl(productPath)}" style="display:inline-block;background:#1a1916;color:#faf8f4;text-decoration:none;padding:14px 36px;font-size:12px;letter-spacing:2px;text-transform:uppercase;">View the piece</a><p style="margin:32px 0 0;font-size:12px;color:#8a8680;line-height:1.7;">This is a one-time reminder about an item you saved. No pressure — we will not send another reminder for it.</p></td></tr>
<tr><td style="background:#f0ede8;padding:24px 40px;text-align:center;"><p style="margin:0;font-size:11px;color:#aca8a2;">${brandLocation()} &nbsp;·&nbsp; ${supportEmail()}</p>${unsubLink ? `<p style="margin:8px 0 0;font-size:11px;color:#aca8a2;"><a href="${unsubLink}" style="color:#aca8a2;">Unsubscribe from offers</a></p>` : ''}</td></tr>
</table></td></tr></table></body></html>`,
  };
}

// The contact form is transactional correspondence, not a marketing capture:
// it goes only to the studio inbox and uses the visitor's validated address as
// Reply-To. No customer or newsletter record is created anywhere on this path.
function buildContactMessage({ name, email, message }, to = process.env.ADMIN_EMAIL || supportEmail()) {
  const replyTo = String(email || '').trim().toLowerCase();
  const recipient = String(to || '').trim();

  if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyTo)) return null;

  const safeName = esc(name || 'Website visitor');
  const safeEmail = esc(replyTo);
  const safeMessage = esc(message || '').replace(/\r?\n/g, '<br>');
  return {
    to: recipient,
    replyTo,
    subject: 'New message from the SILKILINEN contact page',
    html: `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f0ede8;font-family:Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede8;padding:40px 16px;"><tr><td align="center">
<table cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
<tr><td style="background:#1a1916;padding:28px 36px;text-align:center;"><p style="margin:0;font-family:Georgia,serif;font-size:20px;letter-spacing:5px;color:#faf8f4;">SILKILINEN</p></td></tr>
<tr><td style="background:#faf8f4;padding:36px;"><p style="margin:0 0 22px;font-family:Georgia,serif;font-size:24px;color:#1a1916;">A new website message</p><p style="margin:0 0 8px;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#8a8680;">From</p><p style="margin:0 0 24px;font-size:14px;line-height:1.7;color:#1a1916;"><strong>${safeName}</strong><br><a href="mailto:${safeEmail}" style="color:#1a1916;">${safeEmail}</a></p><p style="margin:0 0 8px;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#8a8680;">Message</p><p style="margin:0;font-size:14px;line-height:1.75;color:#1a1916;">${safeMessage}</p></td></tr>
</table></td></tr></table></body></html>`,
  };
}

function buildStatusHtml({ order, heading, body, trackingBlock }) {
  const id = shortId(order._id);
  const firstName = order.customerName ? esc(order.customerName.split(' ')[0]) : 'there';
  const FRONTEND = SITE_URL;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f0ede8;font-family:Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede8;padding:40px 16px;">
<tr><td align="center">
<table cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
<tr><td style="background:#1a1916;padding:32px 40px;text-align:center;">
<p style="margin:0;font-family:Georgia,serif;font-size:22px;font-weight:400;letter-spacing:6px;color:#faf8f4;">SILKILINEN</p>
<p style="margin:8px 0 0;font-size:10px;letter-spacing:2.5px;text-transform:uppercase;color:#7a7670;">Silk &amp; Linen Intimates</p>
</td></tr>
<tr><td style="background:#faf8f4;padding:40px 40px 32px;">
<p style="margin:0 0 12px;font-family:Georgia,serif;font-size:26px;font-weight:400;color:#1a1916;">${heading}</p>
<p style="margin:0 0 28px;font-size:13px;color:#5a5650;line-height:1.8;">Hi ${firstName}, ${body}</p>
<table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;background:#f0ede8;border-radius:2px;">
<tr><td style="padding:14px 20px;">
<span style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#8a8680;">Order</span>
<span style="font-size:14px;color:#1a1916;font-weight:500;margin-left:12px;">#${id}</span>
</td></tr>
</table>
${trackingBlock || ''}
<a href="${FRONTEND}/account/orders" style="display:inline-block;background:#1a1916;color:#faf8f4;text-decoration:none;padding:14px 36px;font-size:12px;letter-spacing:2px;text-transform:uppercase;">View your order</a>
</td></tr>
<tr><td style="background:#f0ede8;padding:24px 40px;text-align:center;">
<p style="margin:0 0 6px;font-size:12px;color:#8a8680;">Questions? <a href="mailto:${supportEmail()}" style="color:#1a1916;text-decoration:underline;">${supportEmail()}</a></p>
<p style="margin:0;font-size:11px;color:#aca8a2;">${brandLocation()} &nbsp;·&nbsp; Worldwide shipping</p>
</td></tr>
</table></td></tr></table></body></html>`;
}

function buildProcessingEmail(order) {
  const id = shortId(order._id);
  return {
    to: order.customerEmail,
    subject: `Your SILKILINEN order #${id} is being prepared`,
    html: buildStatusHtml({
      order,
      heading: "We're preparing your order",
      body: "your order is now being carefully prepared and packed. We'll email you again once it's on its way.",
    }),
  };
}

function buildShippedEmail(order) {
  const id = shortId(order._id);
  const trackingBlock = (order.trackingNumber || order.trackingUrl) ? `
<table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;border:1px solid #eae8e3;border-radius:2px;">
<tr><td style="padding:16px 20px;">
<p style="margin:0 0 6px;font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#8a8680;">Tracking</p>
${order.carrier ? `<p style="margin:0 0 4px;font-size:13px;color:#5a5650;">${order.carrier}</p>` : ''}
${order.trackingUrl
    ? `<a href="${order.trackingUrl}" style="font-size:14px;color:#1a1916;font-weight:500;">${order.trackingNumber || 'Track your package →'}</a>`
    : `<p style="margin:0;font-size:14px;color:#1a1916;font-weight:500;">${order.trackingNumber}</p>`}
${order.estimatedDelivery ? `<p style="margin:8px 0 0;font-size:12px;color:#8a8680;">Est. delivery: ${new Date(order.estimatedDelivery).toDateString()}</p>` : ''}
</td></tr>
</table>` : '';
  return {
    to: order.customerEmail,
    subject: `Your SILKILINEN order #${id} is on its way`,
    html: buildStatusHtml({
      order,
      heading: 'Your order is on its way',
      body: 'your order has been dispatched and is heading your way.',
      trackingBlock,
    }),
  };
}


function buildCancelledEmail(order) {
  const id = shortId(order._id);
  return {
    to: order.customerEmail,
    subject: `Your SILKILINEN order #${id} has been cancelled`,
    html: buildStatusHtml({
      order,
      heading: 'Your order has been cancelled',
      body: 'your order has been cancelled. If a refund is due, it will appear in your account within 5–10 business days. Please contact us if you have any questions.',
    }),
  };
}

function buildNewsletterWelcome({ email, code, validUntil, unsubscribeToken }) {
  const FRONTEND = SITE_URL;
  const expires = validUntil
    ? new Date(validUntil).toLocaleDateString('en-IE', { day: 'numeric', month: 'long', year: 'numeric' })
    : '30 days';
  const unsubLink = unsubscribeToken
    ? `${process.env.BACKEND_URL || 'https://silkilinen-production.up.railway.app'}/api/newsletter/unsubscribe/${unsubscribeToken}`
    : `${FRONTEND}/unsubscribe`;

  return {
    to: email,
    subject: `Welcome to SILKILINEN — your ${offerPct()}% off is inside`,
    html: `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f0ede8;font-family:Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede8;padding:40px 16px;">
<tr><td align="center">
<table cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;">
<tr><td style="background:#1a1916;padding:32px 40px;text-align:center;">
<p style="margin:0;font-family:Georgia,serif;font-size:22px;font-weight:400;letter-spacing:6px;color:#faf8f4;">SILKILINEN</p>
<p style="margin:8px 0 0;font-size:10px;letter-spacing:2.5px;text-transform:uppercase;color:#7a7670;">Silk &amp; Linen Intimates</p>
</td></tr>
<tr><td style="background:#faf8f4;padding:48px 40px;">
<p style="margin:0 0 16px;font-family:Georgia,serif;font-size:26px;font-weight:400;color:#1a1916;">Welcome.</p>
<p style="margin:0 0 24px;font-size:13px;color:#5a5650;line-height:1.8;">Thank you for joining us. We're a small Irish brand based in Donegal, working in silk and linen, in considered batches.</p>
<p style="margin:0 0 28px;font-size:13px;color:#5a5650;line-height:1.8;">Your first order has ${offerPct()}% off. Use this code at checkout:</p>
<table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
<tr><td style="background:#f0ede8;border-left:3px solid #1a1916;padding:20px 24px;text-align:center;">
<p style="margin:0;font-family:Georgia,serif;font-size:28px;letter-spacing:6px;font-weight:600;color:#1a1916;">${esc(code)}</p>
<p style="margin:8px 0 0;font-size:12px;color:#8a8680;letter-spacing:1px;">${offerPct()}% off · 1 use · valid until ${expires}</p>
</td></tr>
</table>
<a href="${FRONTEND}/shop" style="display:inline-block;background:#1a1916;color:#faf8f4;text-decoration:none;padding:14px 36px;font-size:12px;letter-spacing:2px;text-transform:uppercase;">Shop the collection</a>
<p style="margin:40px 0 0;font-size:13px;color:#5a5650;line-height:1.8;">Slowly,<br>SILKILINEN<br><a href="mailto:${supportEmail()}" style="color:#1a1916;">${supportEmail()}</a></p>
</td></tr>
<tr><td style="background:#f0ede8;padding:20px 40px;text-align:center;">
<p style="margin:0;font-size:11px;color:#aca8a2;">${brandLocation()} &nbsp;·&nbsp; Worldwide shipping &nbsp;·&nbsp; <a href="${unsubLink}" style="color:#aca8a2;">Unsubscribe</a></p>
</td></tr>
</table></td></tr></table></body></html>`,
  };
}

function buildDropAHint({ recipientName, recipientEmail, senderName, message, productName, productUrl, productImage, price }) {

  // Escape all user-supplied strings before HTML interpolation.
  const safeRecipientName = esc(recipientName);
  const safeSenderName = esc(senderName);
  const safeMessage = esc(message);
  const safeProductName = esc(productName);
  // For URL attributes: only allow http(s) URLs — blocks javascript: and data: URL injection.
  const safeProductUrl = (typeof productUrl === 'string' && /^https?:\/\//i.test(productUrl)) ? productUrl : '#';
  const safeProductImage = (typeof productImage === 'string' && /^https?:\/\//i.test(productImage)) ? productImage : '';

  const greeting = recipientName ? `Hi ${safeRecipientName},` : 'Hello,';
  const imageBlock = safeProductImage
    ? `<tr><td style="padding:0 0 24px;text-align:center;"><img src="${safeProductImage}" alt="${safeProductName}" style="max-width:280px;width:100%;height:auto;display:block;margin:0 auto;" /></td></tr>`
    : '';
  const messageBlock = message
    ? `<tr><td style="padding:0 0 28px;"><p style="font-size:14px;color:#5a5650;line-height:1.8;font-style:italic;border-left:3px solid #e0ddd7;padding-left:16px;margin:0;">"${safeMessage}"</p></td></tr>`
    : '';

  return {
    to: recipientEmail,
    subject: `${safeSenderName} thinks you'd love this`,
    html: `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f0ede8;font-family:Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede8;padding:40px 16px;">
<tr><td align="center">
<table cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;">
<tr><td style="background:#1a1916;padding:28px 40px;text-align:center;">
<p style="margin:0;font-family:Georgia,serif;font-size:20px;font-weight:400;letter-spacing:6px;color:#faf8f4;">SILKILINEN</p>
</td></tr>
<tr><td style="background:#faf8f4;padding:48px 40px 40px;">
<table width="100%" cellpadding="0" cellspacing="0">
<tr><td style="padding:0 0 20px;">
<p style="margin:0;font-size:14px;color:#5a5650;line-height:1.8;">${greeting}</p>
<p style="margin:12px 0 0;font-size:14px;color:#5a5650;line-height:1.8;">${safeSenderName} thought you might love this:</p>
</td></tr>
${imageBlock}
<tr><td style="padding:0 0 8px;">
<p style="margin:0;font-family:Georgia,serif;font-size:22px;font-weight:400;color:#1a1916;">${safeProductName}</p>
</td></tr>
<tr><td style="padding:0 0 24px;">
<p style="margin:0;font-size:18px;color:#1a1916;">€${Number(price).toFixed(2)}</p>
</td></tr>
${messageBlock}
<tr><td style="padding:0 0 36px;">
<a href="${safeProductUrl}" style="display:inline-block;background:#1a1916;color:#faf8f4;text-decoration:none;padding:16px 40px;font-size:11px;letter-spacing:2.5px;text-transform:uppercase;">VIEW PRODUCT</a>
</td></tr>
<tr><td>
<p style="margin:0;font-size:13px;color:#8a8680;line-height:1.8;">Slowly,<br>SILKILINEN</p>
</td></tr>
</table>
</td></tr>
<tr><td style="background:#f0ede8;padding:20px 40px;text-align:center;">
<p style="margin:0;font-size:11px;color:#aca8a2;">${brandLocation()} &nbsp;·&nbsp; Worldwide shipping</p>
</td></tr>
</table>
</td></tr></table>
</body></html>`,
  };
}

const SUBJECTS = {
  1: 'You left something behind',
  2: 'Still thinking it over?',
  3: 'Last chance — your silk pieces are waiting',
};

const HEADLINES = {
  1: 'You left something behind',
  2: 'Still thinking it over?',
  3: 'Your silk pieces are still here',
};

const INTROS = {
  1: name => `Hi ${name}, it looks like you left something in your cart. We've held it for you — it's just waiting.`,
  2: name => `Hi ${name}, we noticed you haven't completed your order yet. No rush — but we wanted to make sure you didn't forget.`,
  3: name => `Hi ${name}, this is your final reminder about the piece(s) you were considering. We'd love to see them find their home with you.`,
};

// Accepts a Cart (abandoned-cart recovery) or any object with { _id, email,
// items }. `customerName` is optional — carts don't carry one.
function buildCartRecoveryEmail(cart, seq) {
  const email = cart.email || cart.customerEmail;

  const FRONTEND = SITE_URL;
  const BACKEND  = process.env.BACKEND_URL  || 'https://silkilinen-production.up.railway.app';

  const firstName = cart.customerName ? esc(cart.customerName.split(' ')[0]) : 'there';
  const subject   = SUBJECTS[seq] || SUBJECTS[1];
  const headline  = HEADLINES[seq] || HEADLINES[1];
  const intro     = (INTROS[seq] || INTROS[1])(esc(firstName));

  // Resume link — go to the product page of the first item if we have an ID, else the shop
  const firstProductId = cart.items?.[0]?.productId;
  const resumeLink = firstProductId
    ? `${FRONTEND}/product/${firstProductId}`
    : `${FRONTEND}/shop`;

  // One-click unsubscribe — encode the cart ID in base64url and HMAC-sign it so
  // the link can't be forged or guessed for another shopper's cart.
  const oidToken = Buffer.from(String(cart._id)).toString('base64url');
  const unsubLink = `${BACKEND}/api/cart-recovery/unsubscribe?oid=${oidToken}&sig=${signUnsub(cart._id)}`;

  const itemRows = (cart.items || []).map(item => `
    <tr>
      <td style="padding:12px 0;border-bottom:1px solid #eae8e3;">
        <span style="font-family:Georgia,serif;font-size:15px;color:#1a1916;">${esc(item.name)}</span>
        ${item.colour || item.size
    ? `<br><span style="font-size:12px;color:#8a8680;">${[item.colour, item.size].filter(Boolean).map(esc).join(' / ')}</span>`
    : ''}
      </td>
      <td style="padding:12px 0;border-bottom:1px solid #eae8e3;text-align:center;font-size:13px;color:#5a5650;white-space:nowrap;">× ${item.quantity || 1}</td>
      <td style="padding:12px 0;border-bottom:1px solid #eae8e3;text-align:right;font-size:14px;color:#1a1916;white-space:nowrap;">€${(item.price * (item.quantity || 1)).toFixed(2)}</td>
    </tr>
  `).join('');

  const subtotal = (cart.items || []).reduce((s, i) => s + i.price * (i.quantity || 1), 0);

  return {
    to: email,
    subject,
    headers: { 'List-Unsubscribe': `<${unsubLink}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    html: `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f0ede8;font-family:Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede8;padding:40px 16px;">
<tr><td align="center">
<table cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;">
<tr><td style="background:#1a1916;padding:32px 40px;text-align:center;">
<p style="margin:0;font-family:Georgia,serif;font-size:22px;font-weight:400;letter-spacing:6px;color:#faf8f4;">SILKILINEN</p>
<p style="margin:8px 0 0;font-size:10px;letter-spacing:2.5px;text-transform:uppercase;color:#7a7670;">Silk &amp; Linen Intimates</p>
</td></tr>
<tr><td style="background:#faf8f4;padding:40px 40px 32px;">
<p style="margin:0 0 16px;font-family:Georgia,serif;font-size:26px;font-weight:400;color:#1a1916;">${esc(headline)}</p>
<p style="margin:0 0 32px;font-size:13px;color:#5a5650;line-height:1.8;">${intro}</p>
<p style="margin:0 0 14px;font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#8a8680;">Your cart</p>
<table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:20px;">
${itemRows}
<tr>
  <td colspan="2" style="padding:14px 0 0;font-size:13px;color:#5a5650;border-top:1px solid #eae8e3;">Subtotal</td>
  <td style="padding:14px 0 0;font-size:15px;color:#1a1916;font-weight:600;text-align:right;border-top:1px solid #eae8e3;">€${subtotal.toFixed(2)}</td>
</tr>
</table>
<a href="${resumeLink}" style="display:inline-block;background:#1a1916;color:#faf8f4;text-decoration:none;padding:16px 40px;font-size:11px;letter-spacing:2.5px;text-transform:uppercase;margin-bottom:32px;">Shop now</a>
<p style="margin:0;font-size:13px;color:#8a8680;line-height:1.8;">Slowly,<br>SILKILINEN</p>
</td></tr>
<tr><td style="background:#f0ede8;padding:20px 40px;text-align:center;">
<p style="margin:0 0 6px;font-size:12px;color:#8a8680;">Questions? <a href="mailto:${supportEmail()}" style="color:#1a1916;text-decoration:underline;">${supportEmail()}</a></p>
<p style="margin:0;font-size:11px;color:#aca8a2;">${brandLocation()} &nbsp;·&nbsp; <a href="${unsubLink}" style="color:#aca8a2;text-decoration:underline;">Unsubscribe</a></p>
</td></tr>
</table>
</td></tr></table>
</body></html>`,
  };
}

const basketEmailCopy = {
  en: { subject: 'Your saved SILKILINEN basket', action: 'Open my basket', intro: 'Your basket is ready to open for 7 days. Prices and availability are checked when you return.' },
  de: { subject: 'Ihr gespeicherter SILKILINEN-Warenkorb', action: 'Warenkorb öffnen', intro: 'Ihr Warenkorb ist 7 Tage lang verfügbar. Preise und Verfügbarkeit werden bei Ihrer Rückkehr geprüft.' },
  fr: { subject: 'Votre panier SILKILINEN sauvegardé', action: 'Ouvrir mon panier', intro: 'Votre panier est disponible pendant 7 jours. Les prix et la disponibilité sont vérifiés à votre retour.' },
  it: { subject: 'Il tuo carrello SILKILINEN salvato', action: 'Apri il mio carrello', intro: 'Il tuo carrello è disponibile per 7 giorni. Prezzi e disponibilità vengono verificati al tuo ritorno.' },
  es: { subject: 'Tu cesta SILKILINEN guardada', action: 'Abrir mi cesta', intro: 'Tu cesta está disponible durante 7 días. Comprobaremos los precios y la disponibilidad cuando vuelvas.' },
};

function buildSavedBasket({ email, link, locale = 'en' }) {
  const { subject, action, intro } = basketEmailCopy[locale] || basketEmailCopy.en;
  return {
    to: email, subject,
    text: intro + '\n\n' + action + ': ' + link,
    html: `<!DOCTYPE html><html lang="${esc(locale)}"><head><meta charset="utf-8"></head><body style="background:#f0ede8;font-family:Arial,sans-serif;padding:28px 16px;color:#2a2218">
<div style="max-width:500px;margin:auto;padding:32px;background:#faf8f4">
<p style="font-family:Georgia,serif;letter-spacing:3px">SILKILINEN</p>
<h1 style="font:26px Georgia,serif">${esc(subject)}</h1>
<p style="line-height:1.6">${esc(intro)}</p>
<p><a href="${esc(link)}" style="display:inline-block;padding:12px 20px;background:#1a1916;color:#fff;text-decoration:none">${esc(action)}</a></p>
</div></body></html>`,
  };
}

// The buyer chooses whether to confirm receipt, leave a review or ask for help.
function buildReviewRequest({ order, confirmUrl, reviewUrl }) {
  const id = shortId(order._id);
  const help = supportEmail();
  const subject = `Has your SILKILINEN order #${id} arrived?`;
  return {
    to: order.customerEmail.trim(),
    replyTo: help,
    subject,
    text: [
      'We’re checking in on your order from Donegal.',
      `Confirm you received it: ${confirmUrl}`,
      `Leave a product review if you’ve had a chance to try it: ${reviewUrl}`,
      `Still waiting or need help? Reply to this email or contact ${help}.`,
    ].join('\n\n'),
    html: `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:28px 16px;background:#faf8f4;color:#2a2218;font-family:Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;"><tr><td>
    <p style="font:600 18px Georgia,serif;letter-spacing:2px;margin:0 0 24px;">SILKILINEN</p>
    <h1 style="font:400 30px/1.15 Georgia,serif;margin:0 0 16px;">Has your order arrived?</h1>
    <p style="font-size:15px;line-height:1.65;margin:0 0 22px;">We’re checking in on order #${id}, sent from Donegal.</p>
    <p style="margin:0 0 20px;"><a href="${esc(confirmUrl)}" style="display:inline-block;padding:14px 20px;background:#2a2218;color:#faf8f4;text-decoration:none;">Confirm receipt</a></p>
    <p style="font-size:15px;line-height:1.65;margin:0 0 18px;">If you’ve had a chance to try your pieces, you’re welcome to <a href="${esc(reviewUrl)}" style="color:inherit;">leave a product review</a>.</p>
    <p style="font-size:14px;line-height:1.65;margin:0;">Still waiting or need help? Reply to this email or contact <a href="mailto:${esc(help)}" style="color:inherit;">${esc(help)}</a>.</p>
  </td></tr></table>
</td></tr></table></body></html>`,
  };
}

// Weekly "state of the store" digest to the founder — the top priorities from
// the advisor, so the dashboard reaches out instead of waiting to be opened.
const DIGEST_PRIORITY = {
  high:        { bg: '#f8d7da', color: '#721c24', label: 'DO NOW' },
  medium:      { bg: '#fff3cd', color: '#856404', label: 'SOON' },
  low:         { bg: '#e2e3e5', color: '#383d41', label: 'LATER' },
  opportunity: { bg: '#d4edda', color: '#155724', label: 'OPPORTUNITY' },
};

function buildAdvisorDigest({ recommendations = [], generatedAt } = {}, recipient = process.env.ADMIN_EMAIL) {

  const dateStr = new Date(generatedAt || Date.now()).toLocaleDateString('en-IE', { day: 'numeric', month: 'long', year: 'numeric' });
  // Three, not eight. The digest's job is to be acted on once a week, and a
  // list long enough to skim is a list long enough to postpone. The rest stay
  // in the admin, where the founder goes when they have time to work a queue.
  const top = recommendations.slice(0, 3);
  const remaining = Math.max(0, recommendations.length - top.length);

  const rows = top.length
    ? top.map(r => {
        const p = DIGEST_PRIORITY[r.priority] || DIGEST_PRIORITY.low;
        return `
      <tr><td style="padding:16px 0;border-bottom:1px solid #eae8e3;">
        <span style="display:inline-block;padding:2px 8px;font-size:10px;font-weight:700;letter-spacing:0.5px;border-radius:3px;background:${p.bg};color:${p.color};">${p.label}</span>
        <span style="font-size:11px;color:#8a8680;text-transform:uppercase;letter-spacing:0.5px;margin-left:8px;">${esc(r.category)}</span>
        <p style="margin:8px 0 4px;font-family:Georgia,serif;font-size:16px;color:#1a1916;">${esc(r.title)}</p>
        <p style="margin:0 0 6px;font-size:13px;color:#5a5650;line-height:1.6;">${esc(r.why)}</p>
        <p style="margin:0;font-size:13px;color:#1a1916;line-height:1.6;"><em>→ ${esc(r.action)}</em></p>
      </td></tr>`;
      }).join('')
    : `<tr><td style="padding:24px 0;text-align:center;font-size:14px;color:#5a5650;">Nothing pressing this week — catalogue, content and reviews are in good shape.</td></tr>`;

  // Say what was withheld. A digest that silently truncates trains the reader to
  // believe three is all there was, and the next long queue arrives as a
  // surprise.
  const moreRow = remaining > 0
    ? `<tr><td style="padding:14px 0 0;font-size:13px;color:#5a5650;">
         ${remaining} more ${remaining === 1 ? 'item is' : 'items are'} waiting in the admin — these three are the ones worth this week.
       </td></tr>`
    : '';

  return {
    to: recipient,
    subject: `SILKILINEN — your weekly priorities (${dateStr})`,
    html: `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f0ede8;font-family:Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede8;padding:40px 16px;">
<tr><td align="center">
<table cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
<tr><td style="background:#1a1916;padding:32px 40px;text-align:center;">
<p style="margin:0;font-family:Georgia,serif;font-size:22px;letter-spacing:6px;color:#faf8f4;">SILKILINEN</p>
<p style="margin:8px 0 0;font-size:10px;letter-spacing:2.5px;text-transform:uppercase;color:#7a7670;">Weekly priorities</p>
</td></tr>
<tr><td style="background:#faf8f4;padding:40px;">
<p style="margin:0 0 8px;font-family:Georgia,serif;font-size:24px;color:#1a1916;">What to do next</p>
<p style="margin:0 0 24px;font-size:13px;color:#8a8680;">${dateStr} · top ${top.length} action${top.length === 1 ? '' : 's'}</p>
<table width="100%" cellpadding="0" cellspacing="0">${rows}${moreRow}</table>
</td></tr>
<tr><td style="background:#f0ede8;padding:24px 40px;text-align:center;">
<p style="margin:0;font-size:11px;color:#aca8a2;">Generated from your live store data · silkilinen.com/admin</p>
</td></tr>
</table></td></tr></table></body></html>`,
  };
}

// Back in stock. Deliberately plain and short: the customer asked for exactly
// this one thing, so the email's whole job is to say the piece is available and
// get out of the way. No cross-sell — that would read as a newsletter and blunt
// the one message they opted in for.
function buildBackInStock({ email, product, size, colour }) {

  if (!email || !product) return null;
  const variant = [colour, size].filter(Boolean).join(' / ');
  const url = `${SITE_URL}/product/${product.slug || product._id}`;
  const img = product.images?.[0]?.url || product.image || '';

  return {
      to: email,
      subject: `Back in stock: ${product.name}`,
      html: `
        <div style="font-family:Georgia,serif;max-width:520px;margin:0 auto;padding:32px 24px;color:#2A2218;background:#FAF8F4">
          <p style="font-size:11px;letter-spacing:2.5px;text-transform:uppercase;color:#6B6358;margin:0 0 24px">SILKILINEN</p>
          ${img ? `<img src="${esc(img)}" alt="${esc(product.name)}" style="width:100%;max-width:472px;display:block;margin:0 0 24px" />` : ''}
          <h1 style="font-size:28px;font-weight:300;margin:0 0 12px;line-height:1.2">It&rsquo;s back.</h1>
          <p style="font-size:15px;line-height:1.6;color:#6B6358;margin:0 0 8px">
            ${esc(product.name)}${variant ? ` &mdash; ${esc(variant)}` : ''} is available again.
          </p>
          <p style="font-size:13px;line-height:1.6;color:#6B6358;margin:0 0 28px">
            Our pieces are made in small runs, so it may not stay long.
          </p>
          <a href="${url}" style="display:inline-block;padding:15px 32px;background:#2A2218;color:#FAF8F4;text-decoration:none;font-size:12px;letter-spacing:2.5px;text-transform:uppercase">View the piece</a>
          <p style="font-size:11px;color:#6B6358;margin:32px 0 0">
            You asked to be told when this returned. This is the only email you&rsquo;ll get about it.
          </p>
        </div>`,
  };
}

function buildSilkCare({ email, marketingCustomerId }) {
  const help = supportEmail();
  const careUrl = siteUrl('/care-guide');
  const shopUrl = siteUrl('/shop?utm_source=silkilinen&utm_medium=email&utm_campaign=silk_care');
  const unsubscribe = customerUnsubscribeLink(marketingCustomerId);
  const tips = [
    ['Start with the care label.', 'If it says hand wash, use cool water and a small amount of silk-safe detergent. Gently swish the fabric.'],
    ['Blot with a clean towel.', 'Roll the piece in the towel and press gently to lift excess water without twisting the fabric.'],
    ['Air-dry in the shade.', 'Lay the piece flat or hang it as the label directs, away from direct sun and heat.'],
  ];
  const fact = 'Momme is a measure of silk fabric weight. A higher number means a heavier fabric of the same size.';
  const text = [
    'A little care for your silk',
    'Here are three simple steps to keep handy for wash day.',
    ...tips.map(([heading, line]) => heading + ' ' + line),
    fact,
    'Read the silk care guide: ' + careUrl,
    'Have a care question or still waiting for your order? Reply to this email or contact ' + help + '.',
    ...(unsubscribe ? ['Explore the shop: ' + shopUrl, 'Unsubscribe from offers: ' + unsubscribe] : []),
  ].join('\n\n');
  const tipRows = tips.map(([heading, line]) =>
    '<li style="padding:0 0 12px"><strong>' + esc(heading) + '</strong> ' + esc(line) + '</li>'
  ).join('');
  const shop = unsubscribe
    ? '<p style="margin:24px 0 0;border-top:1px solid #e4ded5;padding-top:16px">If you feel like finding another piece, <a style="color:inherit" href="' + esc(shopUrl) + '">explore the shop</a>.</p>'
    : '';
  const footer = unsubscribe
    ? '<p style="margin:8px 0 0"><a style="color:inherit" href="' + esc(unsubscribe) + '">Unsubscribe from offers</a></p>'
    : '';

  return {
    to: email,
    replyTo: help,
    subject: SILK_CARE.subject,
    headers: marketingHeaders(unsubscribe),
    text,
    html: '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
      '<body style="margin:0;padding:24px 12px;background:#f0ede8;font-family:Arial,sans-serif;color:#2a2218">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background:#faf8f4">' +
      '<tr><td style="padding:22px;text-align:center;background:#1a1916;color:#faf8f4;font:20px Georgia,serif;letter-spacing:5px">SILKILINEN</td></tr>' +
      '<tr><td style="padding:30px;font:15px/1.65 Arial,sans-serif">' +
      '<h1 style="font:normal 29px Georgia,serif;margin:0 0 14px">A little care for your silk</h1>' +
      '<p style="margin:0 0 18px">Here are three simple steps to keep handy for wash day.</p>' +
      '<ol style="margin:0 0 16px;padding-left:22px">' + tipRows + '</ol>' +
      '<p style="padding:12px 14px;background:#f0ede8;margin:0 0 20px">' + esc(fact) + '</p>' +
      '<a style="display:inline-block;padding:11px 17px;background:#2a2218;color:#faf8f4;text-decoration:none" href="' + esc(careUrl) + '">Read the silk care guide</a>' +
      '<p style="margin:24px 0 0">Have a care question or still waiting for your order? Reply to this email or contact <a style="color:inherit" href="mailto:' + esc(help) + '">' + esc(help) + '</a>.</p>' +
      shop + '</td></tr><tr><td style="text-align:center;padding:16px;font:12px/1.4 Arial,sans-serif;background:#f0ede8">SILKILINEN' + footer +
      '</td></tr></table></td></tr></table></body></html>',
  };
}

function buildBackupAlert(err, to, occurredAt = new Date()) {
  return {
    to,
    subject: '[SILKILINEN] Nightly backup FAILED',
    text: 'The nightly Mongo backup failed at ' + occurredAt.toISOString() + '\n\nError: ' + err.message + '\n\nStack:\n' + (err.stack || '(none)'),
  };
}

function emailParagraphs(body) {
  return body.split(/\r?\n\s*\r?\n/).map(paragraph =>
    '<p style="margin:0 0 18px">' + esc(paragraph).replace(/\r?\n/g, '<br>') + '</p>'
  ).join('');
}

function buildCustomEmail({ subject, body }, to, footer = '') {
  const paragraphs = emailParagraphs(body);
  return {
    to,
    subject,
    text: body,
    html: '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
      '<body style="margin:0;padding:28px 16px;background:#f0ede8"><table role="presentation" width="100%"><tr><td align="center">' +
      '<table role="presentation" width="100%" style="max-width:560px;border-collapse:collapse"><tr><td style="padding:28px;background:#1a1916;color:#faf8f4;text-align:center;font:22px Georgia,serif;letter-spacing:5px">SILKILINEN</td></tr>' +
      '<tr><td style="padding:36px;background:#faf8f4;color:#2a2218;font:15px/1.7 Arial,sans-serif">' + paragraphs +
      footer + '<p style="margin:28px 0 0;font-size:12px">SILKILINEN</p>' +
      '</td></tr></table></td></tr></table></body></html>',
  };
}

function campaignImage(value) {
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.origin !== 'https://res.cloudinary.com' || !/^\/[^/]+\/image\/upload\//.test(url.pathname)) return '';
    url.pathname = url.pathname.replace('/image/upload/', '/image/upload/c_fill,w_256,h_220,f_jpg,q_auto:good/');
    return url.href;
  } catch {
    return '';
  }
}

function campaignCards(cards, christmas) {
  if (!cards.length) return '';
  const accent = christmas ? '#702d38' : '#2a2218';
  return '<h2 style="margin:28px 0 12px;font:normal 24px Georgia,serif;color:' + accent + '">' +
    (christmas ? 'Silk gifts to unwrap' : 'Explore the collection') + '</h2>' +
    cards.map(card => {
      const image = campaignImage(card.image);
      return '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 10px;border:1px solid #ead8c4;background:#fffaf4"><tr>' +
        (image ? '<td width="112" valign="top" style="padding:8px 0 8px 8px"><a href="' + esc(card.url) +
          '" style="text-decoration:none"><img src="' + esc(image) + '" width="112" height="96" alt="' + esc(card.alt || card.name) +
          '" style="width:100%;height:auto;display:block;border:0;color:#6b6358;font:11px Arial,sans-serif"></a></td>' : '') +
        '<td valign="middle" style="padding:12px 14px"><p style="margin:0 0 7px;color:#2a2218;font:normal 17px Georgia,serif">' +
        esc(card.name) + '</p><a style="color:' + accent + ';font:600 13px Arial,sans-serif" href="' +
        esc(card.url) + '">View gift →</a></td></tr></table>';
    }).join('');
}

function christmasCampaignHtml(body, offer, offerTerms, cards, footer) {
  const preheader = 'A note from Sabreena in Donegal, with a little thank-you for shopping with me.';
  const banner = offer ? '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f9efe5;border:1px solid #ead5bd"><tr>' +
    '<td style="padding:16px 17px;color:#732a39"><p style="margin:0 0 4px;font:normal 21px Georgia,serif">A little thank-you · ' +
    esc(offer.value) + '% off with ' + esc(offer.code) + '</p><p style="margin:0;color:#574737;font:13px/1.6 Arial,sans-serif">' +
    esc('Enter the code at checkout.' + offerTerms) + '</p></td></tr></table>' : '';
  const foil = esc(siteUrl('/email/christmas-gold-foil'));
  // The GIF opens and ends on the same still artwork. Clients with reduced-motion CSS get the PNG.
  const motionStyles = '<style>@media (prefers-reduced-motion:reduce){' +
    '.christmas-foil-animated{display:none!important}' +
    '.christmas-foil-still{display:block!important;max-height:none!important}}</style>';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    motionStyles + '</head><body style="margin:0;padding:22px 10px;background:#f0ebe3"><div style="display:none;max-height:0;overflow:hidden;mso-hide:all">' +
    esc(preheader) + '</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;border-collapse:collapse">' +
    '<tr><td align="center" bgcolor="#263a30" style="padding:23px 16px 27px;border-top:4px solid #822d3d;border-bottom:2px solid #c8a16c;color:#fff7e9">' +
    '<p style="margin:0;color:#f9e3bd;font:600 12px Arial,sans-serif;letter-spacing:.22em">SILKILINEN</p>' +
    '<p aria-hidden="true" style="margin:8px 0 4px;text-align:center;line-height:1">' +
    '<img class="christmas-foil-animated" src="' + foil + '.gif" width="172" height="38" alt="" ' +
    'style="display:block;width:172px;height:38px;margin:0 auto;border:0">' +
    '<!--[if !mso]><!--><img class="christmas-foil-still" src="' + foil + '.png" width="172" height="38" alt="" ' +
    'style="display:none;max-height:0;overflow:hidden;width:172px;height:38px;margin:0 auto;border:0;mso-hide:all"><!--<![endif]--></p>' +
    '<h1 style="margin:0 0 8px;color:#fff7e9;font:normal 32px/1.15 Georgia,serif">Christmas wishes from Donegal</h1>' +
    '<p style="margin:0;color:#f9e3bd;font:italic 16px/1.45 Georgia,serif">A note from Sabreena</p></td></tr>' +
    '<tr><td bgcolor="#fffbf5" style="padding:25px 22px;color:#2a2218;font:15px/1.65 Arial,sans-serif">' +
    emailParagraphs(body) + banner + cards + footer + '</td></tr></table></td></tr></table></body></html>';
}

function buildCampaignEmail(campaign, { to, jobId, offer, products = [], test = false } = {}) {
  const christmas = campaign.presentation === 'christmas';
  function tracked(path, item) {
    const url = new URL(siteUrl(path));
    if (test) return url.href;
    url.searchParams.set('utm_source', 'newsletter');
    url.searchParams.set('utm_medium', 'email');
    url.searchParams.set('utm_campaign', campaign.campaignKey);
    if (item) url.searchParams.set('utm_content', item);
    return url.href;
  }
  const shop = tracked('/shop');
  const cards = products.map(item => ({ ...item, url: tracked('/product/' + encodeURIComponent(item.slug), item.slug) }));
  const cardHtml = campaignCards(cards, christmas);
  const unsub = jobId && !test
    ? (process.env.BACKEND_URL || 'https://silkilinen-production.up.railway.app') +
      '/api/campaign-unsubscribe?id=' + jobId + '&sig=' + signUnsub(String(jobId), 'campaign-email')
    : '#';
  const offerTerms = offer ? (offer.minOrderValue ? ' Minimum order €' + offer.minOrderValue.toFixed(2) + '.' : '') +
    (offer.maxUsesPerCustomer === 1 && offer.redemptionType !== 'unlimited' ? ' One use per customer.' : '') : '';
  const offerLine = offer ? 'Use ' + offer.code + ' for ' + offer.value + '% off at checkout.' + offerTerms : '';
  const body = [campaign.body, offerLine].filter(Boolean).join('\n\n');
  const footer = '<p style="margin:24px 0"><a href="' + esc(shop) +
    '" style="display:inline-block;padding:12px 22px;background:' + (christmas ? '#702d38' : '#2a2218') +
    ';color:#faf8f4;text-decoration:none;border-radius:3px">' +
    (christmas ? 'Explore Christmas gifts' : 'Shop SILKILINEN') + '</a></p>' +
    '<p style="font-size:12px;color:#6b6358">' + esc(brandLocation()) + ' · ' + esc(supportEmail()) +
    (test ? '<br><span style="text-decoration:underline">Unsubscribe from offers</span></p>'
      : '<br><a style="color:inherit" href="' + esc(unsub) + '">Unsubscribe from offers</a></p>');
  const message = christmas
    ? {
      subject: campaign.subject,
      to,
      from: 'Sabreena at SILKILINEN <' + fromAddress().trim().replace(/^.*<([^<>]+)>$/, '$1') + '>',
      replyTo: supportEmail(),
      html: christmasCampaignHtml(campaign.body, offer, offerTerms, cardHtml, footer),
    }
    : buildCustomEmail({ subject: campaign.subject, body }, to, cardHtml + footer);
  const productLinks = cards.map(item => item.name + ': ' + item.url);
  const unsubscribeText = test ? 'Unsubscribe link disabled for this test.' : 'Unsubscribe from offers: ' + unsub;
  return {
    ...message,
    subject: test ? '[TEST] ' + message.subject : message.subject,
    text: [body, ...productLinks, 'Shop SILKILINEN: ' + shop, unsubscribeText, supportEmail()].join('\n\n'),
    headers: marketingHeaders(jobId && !test ? unsub : ''),
  };
}

// Keep the original template builders independent from the transport. Previews
// render those same builders with sample data and never reach the provider.
function getBuiltInPreview(key, { shopping = false } = {}) {
  const email = 'customer@example.com';
  const studio = 'studio@example.com';
  const product = { name: 'Silk Brief', slug: 'silk-brief' };
  const customerId = '0123456789abcdef01234567';
  const order = {
    _id: '0123456789abcdef00a1b2c3', customerName: 'Aoife Murphy', customerEmail: email,
    shippingAddress: { line1: '12 Sample Lane', city: 'Letterkenny', country: 'Ireland' },
    items: [{ name: product.name, colour: 'Ivory', size: 'M', quantity: 1, price: 48 }],
    total: 53, shippingCost: 5, carrier: 'An Post', trackingNumber: 'SAMPLE123IE', trackingUrl: 'https://example.com/track',
  };
  const person = { email, firstName: 'Aoife', customerId };
  const previews = {
    'order-confirmation': () => buildOrderConfirmation(order),
    'admin-order': () => buildAdminOrderNotification(order, studio),
    'magic-link': () => buildMagicLink({ email, link: 'https://example.com/sign-in' }),
    'account-welcome': () => buildWelcome(person),
    'winback': () => buildWinbackReminder(person),
    'wishlist-reminder': () => buildWishlistReminder({ ...person, product, offer: { code: offerCode(), percent: offerPct() } }),
    'contact-message': () => buildContactMessage({ email, name: 'Aoife Murphy', message: 'Could you help me choose the right size?' }, studio),
    'order-processing': () => buildProcessingEmail(order),
    'order-shipped': () => buildShippedEmail(order),
    'order-cancelled': () => buildCancelledEmail(order),
    'newsletter-welcome': () => buildNewsletterWelcome({ email, code: 'SILK-EXAMPLE' }),
    'drop-a-hint': () => buildDropAHint({ recipientName: 'Aoife', recipientEmail: email, senderName: 'Maeve', message: 'I thought of you when I saw this.', productName: product.name, productUrl: 'https://example.com/product', price: 48 }),
    'basket-saved': () => buildSavedBasket({ email, link: 'https://example.com/restore-basket#sample' }),
    'cart-recovery-1': () => buildCartRecoveryEmail(order, 1),
    'cart-recovery-2': () => buildCartRecoveryEmail(order, 2),
    'cart-recovery-3': () => buildCartRecoveryEmail(order, 3),
    'review-request': () => buildReviewRequest({ order, confirmUrl: 'https://example.com/receipt', reviewUrl: 'https://example.com/review' }),
    [SILK_CARE.key]: () => buildSilkCare({ email, marketingCustomerId: shopping ? customerId : null }),
    'advisor-digest': () => buildAdvisorDigest({ recommendations: [{ priority: 'medium', category: 'Catalogue', title: 'Check new product listings', why: 'Make sure the latest pieces are easy to discover.', action: 'Review the catalogue in the admin.' }] }, studio),
    'back-in-stock': () => buildBackInStock({ email, product, size: 'M', colour: 'Ivory' }),
    'backup-failed': () => buildBackupAlert({ message: 'Example backup error', stack: 'Example stack trace' }, studio),
  };
  return previews[key]();
}

async function submitBuiltIn(key, message, options) {
  if (!message) return null;
  return sendTracked(key, message, options);
}

function orderSender(key, build) {
  return async order => Boolean(await submitBuiltIn(key, build(order), { orderId: order._id }));
}

async function sendOrderConfirmation(order) {
  // A settings outage must never prevent a paid customer's receipt.
  let notice = '';
  try { notice = emailNoticeMessage(await getNotice()); } catch { /* send receipt without optional notice */ }
  return Boolean(await submitBuiltIn('order-confirmation', buildOrderConfirmation(order, notice), { orderId: order._id }));
}
const sendProcessingEmail = orderSender('order-processing', buildProcessingEmail);
const sendShippedEmail = orderSender('order-shipped', buildShippedEmail);
const sendCancelledEmail = orderSender('order-cancelled', buildCancelledEmail);

async function sendAdminOrderNotification(order) {
  if (!process.env.RESEND_API_KEY) return;

  // Fetch current admins so changes to the admin roster take effect on the next order.
  const admins = await User.find({ role: 'admin' }).select('email').lean();
  const recipients = new Set(
    [process.env.ADMIN_EMAIL, ...admins.map(admin => admin.email)]
      .map(email => email?.trim().toLowerCase())
      .filter(Boolean),
  );
  const results = await Promise.allSettled([...recipients].map(async (recipient, index) => {
    const recipientKey = createHash('sha256').update(recipient).digest('hex');
    const message = buildAdminOrderNotification(order, recipient);
    const options = { idempotencyKey: `admin-order/${order._id}/${recipientKey}` };
    try {
      return await submitBuiltIn('admin-order', message, options);
    } catch (error) {
      if (error.code !== 'rate_limit_exceeded') throw error;
      await delay(1100 + 500 * index);
      return submitBuiltIn('admin-order', message, options);
    }
  }));
  const failed = results.filter(result => result.status === 'rejected').length;
  if (failed) throw new Error(`New-order email failed for ${failed} admin recipient(s)`);
}
async function sendMagicLink(input) { await submitBuiltIn('magic-link', buildMagicLink(input)); }
async function sendWelcome(input) { await submitBuiltIn('account-welcome', buildWelcome(input)); }
async function sendNewsletterWelcome(input) { await submitBuiltIn('newsletter-welcome', buildNewsletterWelcome(input)); }
async function sendWinbackReminder(input) { return Boolean(await submitBuiltIn('winback', buildWinbackReminder(input))); }
async function sendWishlistReminder(input) { return submitBuiltIn('wishlist-reminder', buildWishlistReminder(input)); }
async function sendContactMessage(input) { return Boolean(await submitBuiltIn('contact-message', buildContactMessage(input))); }
async function sendDropAHint(input) { return Boolean(await submitBuiltIn('drop-a-hint', buildDropAHint(input))); }
async function sendAdvisorDigest(input) { return Boolean(await submitBuiltIn('advisor-digest', buildAdvisorDigest(input))); }
async function sendBackInStock(input) { return Boolean(await submitBuiltIn('back-in-stock', buildBackInStock(input))); }
async function sendSavedBasket(input) {
  return Boolean(await submitBuiltIn('basket-saved', buildSavedBasket(input), { idempotencyKey: 'saved-basket/' + input.basketId }));
}
async function sendCartRecoveryEmail(cart, seq) {
  const step = [1, 2, 3].includes(seq) ? seq : 1;
  return Boolean(await submitBuiltIn('cart-recovery-' + step, buildCartRecoveryEmail(cart, step)));
}
async function sendReviewRequest(input) {
  return Boolean(await submitBuiltIn('review-request', buildReviewRequest(input), { idempotencyKey: 'order-receipt/' + input.order._id }));
}
async function sendBackupFailure(err, recipient) {
  return Boolean(await submitBuiltIn('backup-failed', buildBackupAlert(err, recipient), { emergency: true }));
}

module.exports = {
  buildCampaignEmail,
  buildCustomEmail, buildSilkCare, getBuiltInPreview, sendBackupFailure, sendBackInStock, sendOrderConfirmation,
  sendAdminOrderNotification, sendMagicLink, sendWelcome, sendNewsletterWelcome, sendProcessingEmail,
  sendShippedEmail, sendCancelledEmail, sendDropAHint, sendCartRecoveryEmail, sendSavedBasket, sendWinbackReminder,
  sendWishlistReminder, sendContactMessage, sendReviewRequest, sendAdvisorDigest,
};
