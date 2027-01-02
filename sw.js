// Service Worker per Calcolo Tariffa VR - PWA Offline Support
const CACHE_NAME = 'vr-app-shell-v80';
const ASSETS_TO_CACHE = [
  './',
  './index.html'
];
const TELEGRAM_SDK_URL = 'https://telegram.org/js/telegram-web-app.js';
// Rete lenta: oltre questo tempo si usa la copia salvata, se presente
const NETWORK_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // L'SDK di Telegram è facoltativo: se non è raggiungibile l'installazione prosegue comunque
      cache.add(new Request(TELEGRAM_SDK_URL, { mode: 'no-cors' })).catch(() => {});
      return cache.addAll(ASSETS_TO_CACHE);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

function matchCached(request) {
  return caches.match(request).then((cachedResponse) => {
    if (cachedResponse) return cachedResponse;
    // Solo la pagina dell'app può essere sostituita dalla copia salvata (non il manuale o altri file)
    const path = new URL(request.url).pathname;
    const isAppPage = path.endsWith('/') || path.endsWith('/index.html');
    return (request.mode === 'navigate' && isAppPage) ? caches.match('./index.html') : undefined;
  });
}

// Network-First con copia salvata in caso di rete assente, lenta o server in errore
function networkFirst(event) {
  const request = event.request;
  const network = fetch(request).then((networkResponse) => {
    // Le risposte 'opaque' (SDK di Telegram) non espongono lo stato ma sono riutilizzabili
    if (networkResponse && (networkResponse.status === 200 || networkResponse.type === 'opaque')) {
      const responseToCache = networkResponse.clone();
      event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.put(request, responseToCache)).catch(() => {})
      );
    }
    return networkResponse;
  });
  event.waitUntil(network.catch(() => {}));

  let timer;
  const slowFallback = new Promise((resolve) => {
    timer = setTimeout(() => {
      matchCached(request).then((cachedResponse) => {
        if (cachedResponse) resolve(cachedResponse);
      });
    }, NETWORK_TIMEOUT_MS);
  });

  const networkOrCache = network.then(
    (response) => (response.status >= 500)
      ? matchCached(request).then((cachedResponse) => cachedResponse || response)
      : response,
    (error) => matchCached(request).then((cachedResponse) => {
      if (cachedResponse) return cachedResponse;
      throw error;
    })
  );

  return Promise.race([networkOrCache, slowFallback]).finally(() => clearTimeout(timer));
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  // Le chiamate esterne (API Google Apps Script) vanno direttamente alla rete
  if (url.origin !== self.location.origin && event.request.url !== TELEGRAM_SDK_URL) {
    return;
  }

  event.respondWith(networkFirst(event));
});
