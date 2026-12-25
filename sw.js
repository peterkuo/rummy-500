// Browser worker checks must never change the user's installed app release.
const prefix = 'webapp:' + self.registration.scope + ':';
const installed = prefix + 'manual';
const files = [
  './', './index.html', './style.css', './version.js', './locales.js',
  './qr.js', './poker-cards.js', './mental-poker.js', './p2p-net.js',
  './rummy500-core.js', './rummy500-ai.js', './app.js',
  './site.js', './download.js', './versions.js', './offline.html',
  './manifest.webmanifest', './LICENSE',
  './icons/app-180.png', './icons/app-192.png', './icons/app-512.png'
];

async function versionOf(response) {
  if (!response?.ok) throw Error('Missing version');
  const match = /^const RELEASE = 'v(\d+)';$/.exec((await response.text()).trim());
  if (!match) throw Error('Invalid version');
  return Number(match[1]);
}

function installFiles(cache) {
  return cache.addAll(files.map(url => new Request(url, { cache: 'reload' })));
}

const browser = prefix + 'browser';
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

const pending = new Map();
function refresh(name, check) {
  if (pending.has(name)) return pending.get(name);
  const task = (async () => {
    const cache = await caches.open(name);
    const saved = await cache.match('./version.js');
    if (saved) {
      const current = await versionOf(saved);
      if (!check) return current;
      const latest = await versionOf(await fetch('./version.js', { cache: 'no-store' }));
      const preview = /^http:\/\/(127\.0\.0\.1|localhost):/.test(self.registration.scope);
      if (latest < current || (!preview && latest === current)) return current;
    }
    await installFiles(cache);
    return versionOf(await cache.match('./version.js'));
  })();
  pending.set(name, task);
  return task.finally(() => pending.delete(name));
}

self.addEventListener('message', event => {
  const port = event.ports[0];
  if (event.data === 'check-and-update' && port) {
    event.waitUntil(refresh(installed, true).then(n => port.postMessage(n), () => port.postMessage(null)));
  } else if (event.data === 'prime-browser' || event.data === 'prime-installed') {
    const name = event.data === 'prime-browser' ? browser : installed;
    event.waitUntil(refresh(name, false).catch(() => {}));
  }
});

const htmlHeaders = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' };
function launch() {
  return new Response('<!doctype html><meta charset="utf-8"><script>' +
    'const url=new URL(location.href);' +
    'const app=navigator.standalone||matchMedia("(display-mode: standalone), (display-mode: minimal-ui)").matches;' +
    'const fromList=url.searchParams.get("from")==="webApps";' +
    'url.searchParams.set("__launch",(app&&!fromList)?"installed":"browser");location.replace(url.href);' +
    '</script>', { headers: htmlHeaders });
}

async function openPage(name) {
  let timer;
  try {
    await Promise.race([refresh(name, name === browser), new Promise(resolve => {
      timer = setTimeout(resolve, 3500);
    })]);
  } catch { /* Offline or incomplete download. Keep the last complete copy. */ }
  finally { clearTimeout(timer); }
  let key = name;
  let page = await caches.match('./index.html', { cacheName: key });
  if (!page) {
    key = name === browser ? installed : browser;
    page = await caches.match('./index.html', { cacheName: key });
  }
  if (!page) return fetch('./index.html', { cache: 'no-store' });

  const tag = key === browser ? 'browser' : 'installed';
  const clean = '<script>{const launchURL=new URL(location.href);launchURL.searchParams.delete("__launch");launchURL.searchParams.delete("from");' +
    'history.replaceState(history.state,"",launchURL.href);}</script>';
  const html = (await page.text()).replace('<head>', '<head>' + clean)
    .replace(/(src|href)="(\.\/[^"?]+)"/g, '$1="$2?__assets=' + tag + '"');
  return new Response(html, { headers: htmlHeaders });
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  const url = new URL(request.url);
  const file = './' + url.pathname.slice(new URL(self.registration.scope).pathname.length);
  if (request.mode === 'navigate' && (file === './' || file === './index.html')) {
    const mode = url.searchParams.get('__launch');
    const fromList = url.searchParams.get('from') === 'webApps';
    event.respondWith((mode === 'installed' && !fromList) ? openPage(installed) :
      (mode === 'browser' || fromList) ? openPage(browser) : launch());
    return;
  }
  if (!files.includes(file)) return;
  event.respondWith((async () => {
    const name = url.searchParams.get('__assets') === 'installed' ? installed : browser;
    const hit = await caches.match(file, { cacheName: name }) ||
      await caches.match(file, { cacheName: name === browser ? installed : browser });
    if (!hit) return fetch(request);
    if (!['script', 'style'].includes(request.destination)) return hit;
    const headers = new Headers(hit.headers);
    headers.set('Cache-Control', 'no-store');
    headers.delete('Content-Encoding');
    headers.delete('Content-Length');
    return new Response(hit.body, { headers });
  })());
});
