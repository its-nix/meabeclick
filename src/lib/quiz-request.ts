/** Bound a request without AbortSignal.any(), which Safari 16.4 lacks. */
export async function withQuizTimeout<T>(
  parent: AbortSignal, milliseconds: number, run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const request = new AbortController();
  const abort = () => request.abort();
  if (parent.aborted) abort();
  else parent.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, milliseconds);
  try {
    return await run(request.signal);
  } finally {
    clearTimeout(timer);
    parent.removeEventListener('abort', abort);
  }
}
