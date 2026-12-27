/**
 * service-worker.js — Offline-first cache for Padikkum Thunai.
 * Precaches the app shell, all JS modules, PDF.js, mammoth.js, Tesseract.js + eng/tam data,
 * Vosk-browser + small English model, and the 5,200-word offline dictionary.
 */

const CACHE_NAME = 'padikkum-thunai-v7';

const PRECACHE_URLS = [
  './',
  './index.html',
  './tutor.html',
  './tutor-manifest.json',
  './styles.css',
  './app.js',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './js/storage.js',
  './js/tts.js',
  './js/documents.js',
  './js/reader.js',
  './js/wordhelp.js',
  './js/vision.js',
  './js/voice.js',
  './libs/dictionary.json',
  './libs/pdfjs/pdf.min.mjs',
  './libs/pdfjs/pdf.worker.min.mjs',
  './libs/mammoth/mammoth.browser.min.js',
  './libs/tesseract/tesseract.min.js',
  './libs/tesseract/worker.min.js',
  './libs/tesseract/tesseract-core-simd-lstm.wasm.js',
  './libs/tesseract/tesseract-core-simd-lstm.wasm',
  './libs/tesseract/tesseract-core-lstm.wasm.js',
  './libs/tesseract/tesseract-core-lstm.wasm',
  './libs/tesseract/tesseract-core-simd.wasm.js',
  './libs/tesseract/tesseract-core-simd.wasm',
  './libs/tesseract/tesseract-core.wasm.js',
  './libs/tesseract/tesseract-core.wasm',
  './libs/tessdata/eng.traineddata.gz',
  './libs/tessdata/tam.traineddata.gz',
  './libs/vosk/vosk.js',
  './libs/vosk/vosk-model-small-en-us-0.15.tar.gz'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
      .then(async () => {
        const allClients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
        for (const client of allClients) {
          client.postMessage({ type: 'OFFLINE_READY' });
        }
      })
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Never intercept cross-origin APIs (Gemini, Claude, online Dictionary API)
  if (url.origin !== self.location.origin) {
    return;
  }

  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;

      return fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => {
          if (request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('Offline resource unavailable', { status: 503 });
        });
    })
  );
});
