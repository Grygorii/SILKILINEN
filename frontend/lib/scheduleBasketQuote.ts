// Keep the bag responsive even in browsers without AbortSignal.any/timeout.
// Cancellation is silent; a real failure or deadline exposes the existing Retry UI.
export function scheduleBasketQuote<T>(
  request: (signal: AbortSignal) => Promise<T>,
  onSuccess: (value: T) => void,
  onFailure: () => void,
): () => void {
  const controller = new AbortController();
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let finished = false;

  function fail() {
    if (finished) return;
    finished = true;
    clearTimeout(deadline);
    controller.abort();
    onFailure();
  }

  const debounce = setTimeout(() => {
    deadline = setTimeout(fail, 10_000);
    void (async () => {
      try {
        const value = await request(controller.signal);
        if (finished) return;
        finished = true;
        clearTimeout(deadline);
        onSuccess(value);
      } catch {
        fail();
      }
    })();
  }, 150);

  return () => {
    finished = true;
    clearTimeout(debounce);
    clearTimeout(deadline);
    controller.abort();
  };
}
