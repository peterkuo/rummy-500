'use strict';

// Keep the blank file for this page even if a newer worker takes over mid-session.
const offlineLink = document.getElementById('offline');
if (offlineLink?.href && 'caches' in window && navigator.serviceWorker && URL.createObjectURL) {
  navigator.serviceWorker.ready.then(async ({ scope }) => {
    const name = installedMode ? 'manual' : 'browser';
    const response = await caches.match(offlineLink.href, {
      cacheName: 'webapp:' + scope + ':' + name, ignoreSearch: true
    });
    if (!response?.ok) return;
    const file = await response.blob();
    if ((await file.text()).includes("const RELEASE = '" + RELEASE + "';")) {
      offlineLink.setAttribute('href', URL.createObjectURL(file));
    }
  }).catch(() => {});
}

// Both Ctrl+S / Cmd+S and the touch target save the same clean, static document.
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.altKey || event.shiftKey ||
      event.ctrlKey === event.metaKey || event.key.toLowerCase() !== 's') return;
  const link = document.getElementById('offline');
  if (!link || !event.cancelable) return;
  event.preventDefault();
  if (!event.repeat) link.click();
});
