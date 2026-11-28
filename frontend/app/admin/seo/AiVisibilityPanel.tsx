'use client';

import { useState, useEffect, useCallback } from 'react';
import type { CSSProperties } from 'react';
import { toast } from '@/lib/adminToast';

const API = process.env.NEXT_PUBLIC_API_URL + '/api/admin/ai-visibility';
const PROVIDERS = {
  openai: 'ChatGPT web search',
  gemini: 'Gemini web search',
  deepseek: 'DeepSeek recall',
} as const;
type Provider = keyof typeof PROVIDERS;
type Counts = { queries: number; mentions: number; citations: number };
type Result = {
  prompt: string; provider: Provider; mentioned: boolean; cited: boolean;
  competitors: string[]; sources: { title?: string; uri?: string }[]; excerpt?: string; error?: string;
};
type Run = Counts & {
  _id: string; runAt: string; status: 'running' | 'completed' | 'failed';
  provider?: Provider; benchmark?: number; byProvider?: Partial<Record<Provider, Counts>>;
  results?: Result[]; note?: string;
};
type Summary = { providers: Record<Provider, boolean>; promptCount: number; now: number; runs: Run[] };

const muted = 'var(--color-ink-muted)';
const border = '1px solid var(--color-line)';
const panel: CSSProperties = { border, background: 'var(--admin-surface)', padding: '12px 16px' };
const button: CSSProperties = { ...panel, font: 'inherit', cursor: 'pointer' };

async function fetchVisibility<T>(path = '', options?: RequestInit): Promise<T> {
  const res = await fetch(API + path, { credentials: 'include', ...options });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error || 'Could not load AI Search.');
  }
  return res.json();
}

function sourceUrl(uri?: string) {
  try {
    return uri && new URL(uri).protocol === 'https:' ? uri : undefined;
  } catch {
    return undefined;
  }
}

export default function AiVisibilityPanel() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [provider, setProvider] = useState<Provider>('openai');
  const [detail, setDetail] = useState<Run | null>(null);
  const [starting, setStarting] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const refresh = useCallback(() => fetchVisibility<Summary>().then(
    data => {
      setSummary(data);
      setLoadError(false);
    },
    () => setLoadError(true),
  ), []);

  useEffect(() => { void refresh(); }, [refresh]);
  const runs = summary?.runs || [];
  const forProvider = (run: Run, key: Provider) => run.provider === key || Boolean(run.byProvider?.[key]);
  const latest = runs.find(run => forProvider(run, provider));
  const pending = runs.some(run => run.status === 'running' && (summary?.now || 0) - Date.parse(run.runAt) < 6 * 60_000);
  const selectedId = latest?._id;
  const selectedStatus = latest?.status;

  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => { void refresh(); }, 5000);
    return () => clearInterval(timer);
  }, [pending, refresh]);

  useEffect(() => {
    if (!selectedId || selectedStatus === 'running') return;
    const controller = new AbortController();
    fetchVisibility<Run>('/' + selectedId, { signal: controller.signal })
      .then(setDetail)
      .catch(() => { if (!controller.signal.aborted) toast('Could not load answer details.', 'error'); });
    return () => controller.abort();
  }, [selectedId, selectedStatus]);

  async function check() {
    setStarting(true);
    try {
      const run = await fetchVisibility<Run>('/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      });
      setSummary(previous => previous && ({
        ...previous, runs: [run, ...previous.runs.filter(item => item._id !== run._id)],
      }));
      void refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not start the check.', 'error');
    } finally {
      setStarting(false);
    }
  }

  const run = detail?._id === selectedId ? detail : null;
  const results = run?.results?.filter(result => result.provider === provider) || [];
  const completed = results.filter(result => !result.error);
  const competitors = new Map<string, number>();
  for (const result of completed) {
    for (const name of result.competitors || []) competitors.set(name, (competitors.get(name) || 0) + 1);
  }
  const ranking = [...competitors].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const checking = selectedStatus === 'running' && Boolean(latest && (summary?.now || 0) - Date.parse(latest.runAt) < 6 * 60_000);

  return (
    <section style={{ display: 'grid', gap: 16, fontSize: 13 }}>
      <p style={{ color: muted, margin: 0, maxWidth: 760 }}>
        Check whether shoppers asking about silk pillowcases and sleepwear see Silkilinen in AI answers.
        ChatGPT results use the OpenAI web-search API and can differ from the ChatGPT app.
      </p>
      {loadError && <p role="status">AI Search could not load. <button style={button} onClick={refresh}>Retry</button></p>}
      {!summary && !loadError && <p role="status">Loading AI Search…</p>}
      {summary && (
        <>
          <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
            {(Object.keys(PROVIDERS) as Provider[]).map(key => {
              const saved = runs.find(item => item.status === 'completed' && forProvider(item, key));
              const counts = saved?.byProvider?.[key];
              return (
                <button key={key} onClick={() => setProvider(key)} aria-pressed={provider === key}
                  style={{ ...button, textAlign: 'left', outline: provider === key ? '2px solid var(--color-ink)' : undefined, outlineOffset: -2 }}>
                  <strong>{PROVIDERS[key]}</strong>
                  <span style={{ display: 'block', color: muted, marginTop: 5 }}>
                    {counts && saved?.benchmark === 2 ? `${counts.mentions}/${counts.queries} answers named Silkilinen`
                      : counts ? 'Historical results available' : 'No results yet'}
                  </span>
                  {!summary.providers[key] && <span style={{ display: 'block', color: muted }}>Setup required</span>}
                </button>
              );
            })}
          </div>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
            <button onClick={check} disabled={starting || checking || !summary.providers[provider]} style={button}>
              {starting || checking ? 'Checking…' : `Check ${PROVIDERS[provider]}`}
            </button>
            {!summary.providers[provider] ? (
              <span style={{ color: muted }}>Set <code>{provider === 'openai' ? 'OPENAI' : provider.toUpperCase()}_API_KEY</code> on the Railway API service.</span>
            ) : <span style={{ color: muted }}>{summary.promptCount} shopper questions per check</span>}
          </div>
        </>
      )}
      {checking && <p role="status">The check is running. Results update here automatically.</p>}
      {latest?.status === 'running' && !checking && <p role="status">This check timed out. You can start a new one.</p>}
      {run && (
        <>
          <div style={panel}>
            <strong>{PROVIDERS[provider]}</strong>
            <span style={{ marginLeft: 12, color: muted }}>{new Date(run.runAt).toLocaleString()}</span>
            <p style={{ margin: '8px 0 0' }}>
              {completed.length} of {results.length} questions answered · {completed.filter(item => item.mentioned).length} named Silkilinen
              {provider !== 'deepseek' && ` · ${completed.filter(item => item.cited).length} ${run.benchmark === 2 ? 'with a verified Silkilinen citation' : 'with a historical citation signal'}`}
            </p>
            {run.benchmark !== 2 && <p style={{ color: muted, marginBottom: 0 }}>Historical benchmark with a different question set and citation rules.</p>}
            {run.note && <p style={{ color: muted, marginBottom: 0 }}>{run.note}</p>}
          </div>
          {ranking.length > 0 && (
            <p style={{ margin: 0 }}><strong>Other brands named</strong> · {ranking.map(([name, count]) => `${name} (${count})`).join(', ')}</p>
          )}
          {results.map(result => (
            <details key={result.prompt} style={panel}>
              <summary style={{ cursor: 'pointer' }}>
                {result.prompt}{' '}
                <span style={{ color: muted }}>
                  · {result.error ? 'Check failed' : result.mentioned ? 'Silkilinen named' : 'Silkilinen absent'}
                  {!result.error && result.cited && (run.benchmark === 2 ? ' · Site cited' : ' · Citation signal')}
                </span>
              </summary>
              {result.error ? <p>{result.error}</p> : (
                <>
                  {result.excerpt && <p>{result.excerpt}</p>}
                  {result.competitors?.length > 0 && <p>Other brands · {result.competitors.join(', ')}</p>}
                  {result.sources?.length > 0 && <ul style={{ margin: '8px 0' }}>
                    {result.sources.map((source, index) => {
                      const href = sourceUrl(source.uri);
                      return <li key={index}>{href ? <a href={href} target="_blank" rel="noopener noreferrer">{source.title || href}</a> : source.title}</li>;
                    })}
                  </ul>}
                </>
              )}
            </details>
          ))}
        </>
      )}
    </section>
  );
}
