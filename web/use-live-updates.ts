import { useEffect } from 'react';

export function useLiveUpdates(path: string | undefined, refresh: () => void, fallbackMs = 4000) {
  useEffect(() => {
    if (!path) return;
    const stream = typeof EventSource === 'undefined' ? undefined : new EventSource(path);
    stream?.addEventListener('open', refresh);
    stream?.addEventListener('change', refresh);

    const fallback = setInterval(() => {
      if (!document.hidden && stream?.readyState !== 1) refresh();
    }, fallbackMs);
    // Reconcile time-based deadlines and changes written by a separate process.
    const reconcile = setInterval(() => {
      if (!document.hidden && stream?.readyState === 1) refresh();
    }, 15_000);
    const onVisible = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stream?.close();
      clearInterval(fallback);
      clearInterval(reconcile);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [path, refresh, fallbackMs]);
}
