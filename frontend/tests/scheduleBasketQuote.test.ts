import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scheduleBasketQuote } from '@/lib/scheduleBasketQuote';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('basket delivery estimate recovery', () => {
  it('times out a stalled request without modern AbortSignal helpers', async () => {
    vi.stubGlobal('AbortSignal', {});
    const success = vi.fn(), failure = vi.fn();
    let signal: AbortSignal | undefined;
    let resolve!: (value: string) => void;
    scheduleBasketQuote(s => { signal = s; return new Promise<string>(r => { resolve = r; }); }, success, failure);
    await vi.advanceTimersByTimeAsync(150);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(signal?.aborted).toBe(true);
    expect(failure).toHaveBeenCalledTimes(1);
    resolve('late');
    await Promise.resolve();
    expect(success).not.toHaveBeenCalled();
  });

  it('clears the deadline after a successful quote', async () => {
    const success = vi.fn(), failure = vi.fn();
    scheduleBasketQuote(async () => 'quote', success, failure);
    await vi.advanceTimersByTimeAsync(10_150);
    expect(success).toHaveBeenCalledWith('quote');
    expect(failure).not.toHaveBeenCalled();
  });

  it('surfaces a network error once and permits a later retry', async () => {
    const success = vi.fn(), failure = vi.fn();
    scheduleBasketQuote(async () => { throw Error('network'); }, success, failure);
    await vi.advanceTimersByTimeAsync(150);
    expect(failure).toHaveBeenCalledTimes(1);
    scheduleBasketQuote(async () => 'retry', success, failure);
    await vi.advanceTimersByTimeAsync(10_150);
    expect(success).toHaveBeenCalledWith('retry');
    expect(failure).toHaveBeenCalledTimes(1);
  });

  it('silently cancels a stale quote and clears its deadline', async () => {
    const success = vi.fn(), failure = vi.fn();
    let signal: AbortSignal | undefined;
    let resolve!: (value: string) => void;
    const cancel = scheduleBasketQuote(s => { signal = s; return new Promise<string>(r => { resolve = r; }); }, success, failure);
    await vi.advanceTimersByTimeAsync(150);
    cancel();
    expect(signal?.aborted).toBe(true);
    resolve('stale');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(success).not.toHaveBeenCalled();
    expect(failure).not.toHaveBeenCalled();
  });

  it('cancels the debounce before starting a request', async () => {
    const request = vi.fn(async () => 'quote');
    scheduleBasketQuote(request, vi.fn(), vi.fn())();
    await vi.advanceTimersByTimeAsync(10_150);
    expect(request).not.toHaveBeenCalled();
  });
});
