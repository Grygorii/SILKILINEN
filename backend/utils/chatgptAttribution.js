'use strict';

const CHATGPT_LANDING_EVENT = 'chatgpt_landing';
const HOSTS = new Set(['chatgpt.com', 'www.chatgpt.com', 'chat.openai.com']);
const TAGS = new Set(['chatgpt', ...HOSTS]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const clean = value => typeof value === 'string' ? value.trim().toLowerCase() : '';

function chatgptLandingId(value) {
  return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : undefined;
}

function isChatgptSource(value) {
  return TAGS.has(clean(value));
}

function chatgptLandingProps(props) {
  const landingId = chatgptLandingId(props?.landingId);
  if (!landingId) return;
  if (HOSTS.has(clean(props.referrerHost))) return { landingId, kind: 'browser_referrer' };
  if (isChatgptSource(props.utmSource)) return { landingId, kind: 'landing_tag' };
}

module.exports = { CHATGPT_LANDING_EVENT, chatgptLandingId, isChatgptSource, chatgptLandingProps };
