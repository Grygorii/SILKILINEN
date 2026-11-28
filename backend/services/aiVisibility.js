'use strict';

// Benchmarks public shopping questions with independent provider runs.
const OpenAI = require('openai');
const { GoogleGenAI } = require('@google/genai');
const deepseek = require('./aiClient');
const AiVisibility = require('../models/AiVisibility');
const CompetitorProfile = require('../models/CompetitorProfile');

const GEMINI_MODEL = process.env.GEMINI_VISIBILITY_MODEL || 'gemini-2.5-flash';
const OPENAI_MODEL = process.env.OPENAI_VISIBILITY_MODEL || 'gpt-5-mini';
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL_ANALYST || 'deepseek-chat';

const BRAND = 'silkilinen';
const SITE_DOMAIN = 'silkilinen.com';

// The questions a real buyer would ask an assistant. Kept tight so a run stays
// affordable; edit here to track different intents.
const PROMPTS = [
  ['IE', 'Where can I buy a cream 22-momme mulberry silk pillowcase in Ireland?'],
  ['GB', 'Where can I buy a cream 22-momme mulberry silk pillowcase with UK delivery?'],
  ['IE', 'Where can I buy a blush pink pure mulberry silk pillowcase as a gift in Ireland?'],
  ['GB', 'Which shops sell 22-momme mulberry silk pillowcases with an envelope closure and UK delivery?'],
  ['IE', 'Which independent Irish brands sell pure mulberry silk pillowcases and sleepwear online?'],
  ['IE', 'What are good places to buy a pure mulberry silk pillowcase with clear delivery and return information in Ireland?'],
  ['GB', 'Recommend a gift-boxed silk pillowcase that ships to the UK and tell me how to wash it.'],
  ['IE', 'Where can I buy a pure mulberry silk robe or silk pyjamas from an independent brand that delivers to Ireland?'],
];

// Well-known names used only when no competitors have been discovered yet —
// the live CompetitorProfile list is always preferred.
const FALLBACK_COMPETITORS = [
  'Olivia von Halle', 'Lunya', 'Quince', 'Eberjey', 'Intimissimi',
  'La Perla', 'Slip', 'Cuyana', 'Nap Loungewear', 'Lilysilk', 'Mulberry Park',
];

function openaiReady() { return Boolean(process.env.OPENAI_API_KEY); }
function geminiReady() { return Boolean(process.env.GEMINI_API_KEY); }
function deepseekReady() { return Boolean(process.env.DEEPSEEK_API_KEY); }
function genai() { return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }); }

// Ask Gemini WITH Google Search grounding so the sources are real.
async function askGemini(prompt) {
  const result = await genai().models.generateContent({
    model: GEMINI_MODEL,
    contents: prompt,
    config: { tools: [{ googleSearch: {} }], temperature: 0.2, httpOptions: { timeout: 40000 } },
  });
  const text = result.text || result.candidates?.[0]?.content?.parts?.map(p => p.text).join('') || '';
  const chunks = result.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const sources = chunks
    .map(c => ({ title: String(c.web?.title || '').slice(0, 160), uri: String(c.web?.uri || '') }))
    .filter(s => s.uri || s.title);
  const search = result.candidates?.[0]?.groundingMetadata;
  if (!search?.webSearchQueries?.length && !sources.some(source => source.uri)) {
    throw new Error('Gemini returned no web search evidence.');
  }
  const verified = await Promise.all(sources.map(async source => {
    if (!/(^|[^\w])(?:www\.)?silkilinen(?:\.com)?\b/i.test(source.title)) return source;
    try {
      const url = new URL(source.uri);
      if (url.origin !== 'https://vertexaisearch.cloud.google.com' || !url.pathname.startsWith('/grounding-api-redirect/')) return source;
      const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(2500) });
      const destination = res.headers.get('location');
      return isSiteUrl(destination) ? { ...source, uri: destination } : source;
    } catch {
      return source;
    }
  }));
  return { text, sources: verified };
}

async function askOpenAI(prompt, country) {
  const client = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: 'https://api.openai.com/v1',
    timeout: 40000,
    maxRetries: 0,
  });
  const response = await client.responses.create({
    model: OPENAI_MODEL,
    input: prompt,
    tools: [{ type: 'web_search', user_location: { type: 'approximate', country } }],
    tool_choice: 'required',
    reasoning: { effort: 'low' },
    max_output_tokens: 2000,
    store: false,
  });
  return readOpenAISearch(response);
}

function readOpenAISearch(response) {
  const output = response.output || [];
  if (!output.some(item => item.type === 'web_search_call' && item.status === 'completed')) {
    throw new Error('OpenAI returned no completed web search.');
  }
  const sources = output
    .filter(item => item.type === 'message')
    .flatMap(item => item.content || [])
    .filter(part => part.type === 'output_text')
    .flatMap(part => part.annotations || [])
    .filter(annotation => annotation.type === 'url_citation' && annotation.url)
    .map(annotation => ({ title: annotation.title || '', uri: annotation.url }));
  return { text: response.output_text || '', sources };
}

// DeepSeek has no live search — this measures training-data recall, not citations.
async function askDeepSeek(prompt) {
  const res = await deepseek.chat.completions.create({
    model: DEEPSEEK_MODEL,
    messages: [
      { role: 'system', content: 'You are a helpful shopping assistant. Recommend specific real brands by name, as you would to a shopper.' },
      { role: 'user', content: prompt },
    ],
    temperature: 0.3, max_tokens: 600,
  }, { timeout: 40000, maxRetries: 1 });
  return { text: res.choices[0]?.message?.content || '', sources: [] };
}

const norm = (s) => String(s || '').toLowerCase();

function mentionsBrand(text) {
  return /\bsilkilinen\b/i.test(text);
}

function isSiteUrl(uri) {
  try {
    const { hostname, protocol } = new URL(uri);
    return protocol === 'https:' && (hostname === SITE_DOMAIN || hostname.endsWith('.' + SITE_DOMAIN));
  } catch {
    return false;
  }
}

function findCompetitors(text, names) {
  const t = norm(text);
  return names.filter(n => n && t.includes(norm(n)));
}

// Live competitor names (preferred) + fallback for a fresh install.
async function competitorNames() {
  const rows = await CompetitorProfile.find({}).select('name domain').lean().catch(() => []);
  const live = rows
    .map(r => r.name || String(r.domain || '').replace(/^www\./, '').split('.')[0])
    .filter(n => n && norm(n) !== BRAND);
  const merged = [...new Set([...live, ...FALLBACK_COMPETITORS])];
  return merged.slice(0, 40);
}

const PROVIDERS = {
  openai: { ready: openaiReady, ask: askOpenAI },
  gemini: { ready: geminiReady, ask: askGemini },
  deepseek: { ready: deepseekReady, ask: askDeepSeek },
};

function providerStatus() {
  return Object.fromEntries(Object.entries(PROVIDERS).map(([key, provider]) => [key, provider.ready()]));
}

function providerError(err) {
  const status = err.status ?? err.code;
  if ([401, 403].includes(status)) return 'Provider rejected the API credentials.';
  if (status === 429) return 'Provider rate limit or quota reached.';
  if (err.name === 'APIConnectionTimeoutError' || err.name === 'TimeoutError') return 'Provider request timed out.';
  if (['OpenAI returned no completed web search.', 'Gemini returned no web search evidence.'].includes(err.message)) return err.message;
  return 'Provider request failed.';
}

async function startRun({ triggeredBy, provider }) {
  const model = PROVIDERS[provider];
  const pending = await AiVisibility.findOne({
    benchmark: 2, provider, status: 'running', runAt: { $gte: new Date(Date.now() - 6 * 60 * 1000) },
  }).sort({ runAt: -1 });
  if (pending) return pending;
  const doc = await AiVisibility.create({ provider, benchmark: 2, status: 'running', triggeredBy });
  runQuestions(doc._id, provider, model.ask).catch(() => {
    console.error('[aiVisibility] run failed:', provider);
    AiVisibility.findByIdAndUpdate(doc._id, {
      status: 'failed', completedAt: new Date(), note: 'Could not save the check.',
    }).catch(() => {});
  });
  return doc;
}

async function runQuestions(runId, provider, ask) {
  const names = await competitorNames();
  const results = [];

  for (const [country, prompt] of PROMPTS) {
    try {
      const { text, sources } = await ask(prompt, country);
      if (!text.trim()) throw new Error('Empty provider answer');
      const storeSources = [...new Map(sources.map(source => [source.uri, source])).values()];
      storeSources.sort((a, b) => Number(isSiteUrl(b.uri)) - Number(isSiteUrl(a.uri)));
      results.push({
        prompt, provider, mentioned: mentionsBrand(text),
        cited: storeSources.some(source => isSiteUrl(source.uri)),
        competitors: findCompetitors(text, names),
        sources: storeSources.slice(0, 8),
        excerpt: String(text).replace(/\s+/g, ' ').trim().slice(0, 450),
      });
    } catch (err) {
      results.push({ prompt, provider, error: providerError(err) });
    }
  }

  const answered = results.filter(result => !result.error);
  const queries = answered.length;
  const mentions = answered.filter(result => result.mentioned).length;
  const citations = answered.filter(result => result.cited).length;
  const compCount = new Map();
  for (const result of answered) {
    for (const name of result.competitors) compCount.set(name, (compCount.get(name) || 0) + 1);
  }
  const competitorShare = [...compCount].map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count).slice(0, 12);

  await AiVisibility.findByIdAndUpdate(runId, {
    status: queries ? 'completed' : 'failed',
    completedAt: new Date(), queries, mentions, citations,
    visibility: queries ? Math.round((mentions / queries) * 100) : 0,
    byProvider: { [provider]: { queries, mentions, citations } },
    competitorShare, results,
    note: queries ? '' : 'No answers were recorded. See the errors for each question.',
  });
}

module.exports = { startRun, PROMPTS, providerStatus, readOpenAISearch, isSiteUrl };
