const CACHE_NAME = 'mario-classic-v1.1.0';
const CORE_ASSETS = [
    './',
    './index.html',
    './version.json',
    './css/style.css',
    './js/constants.js',
    './js/storage.js',
    './js/audio.js',
    './js/sprites.js',
    './js/entities.js',
    './js/levels.js',
    './js/engine.js',
    './js/updater.js',
    './js/ui.js',
    './js/main.js'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).catch(() => {})
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
        ).then(() => self.clients.claim())
    );
});

self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    // Always try network first for version.json so update checks are fresh
    if (req.url.includes('version.json')) {
        event.respondWith(
            fetch(req, { cache: 'no-store' }).catch(() => caches.match(req))
        );
        return;
    }

    // Network-first with cache fallback for core assets
    event.respondWith(
        fetch(req)
            .then((res) => {
                if (res && res.status === 200 && res.type === 'basic') {
                    const copy = res.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
                }
                return res;
            })
            .catch(() => caches.match(req))
    );
});
