/* Turf GC — service worker.
   Estrategia: RED PRIMERO (la app se redeploya todos los dias, no queremos
   servir programas viejos). El cache es solo el paracaidas: si el celular no
   tiene senal (hipodromo), abre igual con lo ultimo que vio.
   Lo de Supabase (cross-origin) NO se toca: pasa derecho. */
const CACHE = 'turfgc-v1';
const SHELL = [
  './',
  './index.html',
  './guia.html',
  './revistas.html',
  './padres_debut.json',
  './manifest.webmanifest',
  './icon-192.png',
  './apple-touch-icon.png',
];
const TIMEOUT = 5000;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.allSettled(SHELL.map((u) => c.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase y demas: derecho

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), TIMEOUT);
      const res = await fetch(req, { signal: ctrl.signal });
      clearTimeout(t);
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') {
        const idx = await cache.match('./index.html');
        if (idx) return idx;
      }
      throw err;
    }
  })());
});
