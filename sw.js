const CACHE_PREFIX = "bentokit-hub-";
const CACHE_NAME = "bentokit-hub-v5";
const MAP_TILE_CACHE = "bento-gps-tiles-v1";

const HUB_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icon.svg",
  "./icon-192.png",
  "./icon-512.png",
  "./shared/bento-core.css",
  "./shared/bento-core.js"
];

const SUB_APPS = [
  "./shared/bento-core.css",
  "./shared/bento-core.js",
  "./pdf/",
  "./pdf/index.html",
  "./pdf/manifest.json",
  "./pdf/icon.svg",
  "./pdf/icon-192.png",
  "./pdf/icon-512.png",
  "./folio/",
  "./folio/index.html",
  "./folio/manifest.json",
  "./folio/icon.svg",
  "./folio/icon-192.png",
  "./folio/icon-512.png",
  "./scaner/",
  "./scaner/index.html",
  "./scaner/manifest.json",
  "./scaner/icon.svg",
  "./scaner/icon-192.png",
  "./scaner/icon-512.png",
  "./claves/",
  "./claves/index.html",
  "./claves/manifest.json",
  "./claves/icon.svg",
  "./claves/icon-192.png",
  "./claves/icon-512.png",
  "./notas/",
  "./notas/index.html",
  "./notas/manifest.json",
  "./notas/icon.svg",
  "./notas/icon-192.png",
  "./notas/icon-512.png",
  "./gps/",
  "./gps/index.html",
  "./gps/manifest.json",
  "./gps/icon.svg",
  "./gps/icon-192.png",
  "./gps/icon-512.png",
  "./voz/",
  "./voz/index.html",
  "./voz/manifest.json",
  "./voz/icon.svg",
  "./voz/icon-192.png",
  "./voz/icon-512.png",
  "./transfer/",
  "./transfer/index.html",
  "./transfer/manifest.json",
  "./transfer/icon.svg",
  "./transfer/icon-192.png",
  "./transfer/icon-512.png",
  "./count/",
  "./count/index.html",
  "./count/manifest.json",
  "./count/icon.svg",
  "./count/icon-192.png",
  "./count/icon-512.png",
  "./nutri/",
  "./nutri/index.html",
  "./nutri/manifest.json",
  "./nutri/icon.svg",
  "./nutri/icon-192.png",
  "./nutri/icon-512.png",
  "./music/",
  "./music/index.html",
  "./music/manifest.json",
  "./music/icon.svg",
  "./music/icon-192.png",
  "./music/icon-512.png",
  "./music/style.css",
  "./music/app.js",
  "./calc/",
  "./calc/index.html",
  "./calc/manifest.json",
  "./calc/icon.svg",
  "./calc/icon-192.png",
  "./calc/icon-512.png",
  "./split/",
  "./split/index.html",
  "./split/manifest.json",
  "./split/icon.svg",
  "./split/icon-192.png",
  "./split/icon-512.png"
];

const EXTERNAL_LIBS = [
  "https://cdn.jsdelivr.net/npm/@cantoo/pdf-lib@2.5.0/dist/pdf-lib.min.js",
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js",
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js",
  "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js",
  "https://cdn.jsdelivr.net/npm/docx-preview@0.3.3/dist/docx-preview.min.js",
  "https://cdn.jsdelivr.net/npm/docx@8.5.0/build/index.umd.js",
  "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js",
  "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js",
  "https://docs.opencv.org/4.8.0/opencv.js",
  "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js",
  "https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
  "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css",
  "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js",
  "https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js",
  "https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js"
];

async function cacheExternal(cache, url) {
  try {
    const res = await fetch(url, { cache: "reload" });
    if (res && (res.status === 200 || res.type === "opaque")) {
      await cache.put(url, res);
      return;
    }
  } catch (e) {}
  try {
    const res = await fetch(new Request(url, { mode: "no-cors" }));
    if (res && (res.status === 200 || res.type === "opaque")) {
      await cache.put(url, res);
    }
  } catch (e) {}
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(HUB_ASSETS.map((u) => cache.add(u).catch(() => {})));
      await Promise.allSettled(SUB_APPS.map((u) => cache.add(u).catch(() => {})));
      await Promise.allSettled(EXTERNAL_LIBS.map((u) => cacheExternal(cache, u)));
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) =>
            (k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME) ||
            k === "bentokit-unified-v3" ||
            k === "bento-app-cache-v1"
          )
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

function fetchWithTimeout(req, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    fetch(req).then((r) => { clearTimeout(t); resolve(r); }, (err) => { clearTimeout(t); reject(err); });
  });
}

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = event.request.url;

  if (/invidious|piped|audius|googlevideo|youtube\.com|youtu\.be|spotify\.com|broker\.emqx\.io|test\.mosquitto\.org/i.test(url)) {
    return;
  }

  if (url.includes("tile.openstreetmap.org") || url.includes("tile.opentopomap.org")) {
    event.respondWith(
      caches.open(MAP_TILE_CACHE).then(async (tileCache) => {
        const cachedTile = await tileCache.match(event.request);
        if (cachedTile) return cachedTile;
        try {
          const netRes = await fetch(event.request);
          if (netRes && (netRes.status === 200 || netRes.type === "opaque")) {
            tileCache.put(event.request, netRes.clone());
          }
          return netRes;
        } catch (e) {
          return cachedTile || Response.error();
        }
      })
    );
    return;
  }

  if (url.includes("openfoodfacts.org")) {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return res;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  const isHtml =
    event.request.mode === "navigate" ||
    event.request.destination === "document" ||
    event.request.destination === "iframe" ||
    url.endsWith("/") ||
    url.endsWith(".html");

  if (isHtml) {
    event.respondWith(
      fetchWithTimeout(event.request, 3000)
        .then((networkRes) => {
          if (networkRes && networkRes.status === 200) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return networkRes;
        })
        .catch(async () => {
          return (
            (await caches.match(event.request, { ignoreSearch: true })) ||
            (await caches.match("./index.html"))
          );
        })
    );
    return;
  }

  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => {
      const fetchPromise = fetch(event.request)
        .then((networkRes) => {
          if (networkRes && (networkRes.status === 200 || networkRes.type === "opaque")) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return networkRes;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
