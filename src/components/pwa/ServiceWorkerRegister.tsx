'use client';

import { useEffect } from 'react';

// Registers /sw.js so the app can be installed and shows an offline page.
// Only in production builds: in `next dev` cached chunks would get in the way
// of hot reload. Set NEXT_PUBLIC_ENABLE_SW=true to try it in development.
export default function ServiceWorkerRegister() {
  useEffect(() => {
    const enabled = process.env.NODE_ENV === 'production' || process.env.NEXT_PUBLIC_ENABLE_SW === 'true';
    if (!('serviceWorker' in navigator)) return;

    if (!enabled) {
      // Development: remove a worker left over from a production run on the same
      // localhost, so cached chunks don't hide code changes.
      navigator.serviceWorker.getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .then(() => (typeof caches !== 'undefined' ? caches.keys() : []))
        .then((keys) => Promise.all(keys.filter((k) => k.startsWith('wa-')).map((k) => caches.delete(k))))
        .catch(() => {});
      return;
    }

    const register = () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((error) => {
        console.warn('Service worker registration failed:', error);
      });
    };

    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
  }, []);

  return null;
}
