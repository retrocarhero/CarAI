export function registerServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

  // Never run the offline cache Service Worker in Vite dev mode — it caches stale HMR modules.
  // Also actively clean up any previously registered dev SW and its caches.
  if (import.meta.env.DEV) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((reg) => reg.unregister())))
      .catch(() => {});

    if ('caches' in window) {
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((k) => k.startsWith('plateintel-') || k.startsWith('carai-'))
              .map((k) => caches.delete(k)),
          ),
        )
        .catch(() => {});
    }
    return;
  }

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('[Car AI] Service worker registration skipped:', err);
    });
  });
}
