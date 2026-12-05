const CACHE_PREFIX = "bento-transfer-";
const CACHE_NAME = "bento-transfer-v11";

const LOCAL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icon.svg",
  "./icon-192.png",
  "./icon-512.png",
  "../shared/bento-core.css",
  "../shared/bento-core.js"
];

const CDN_LIBS = [
  "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js",
  "https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js",
  "https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js"
];

async function cacheAsset(cache, url) {
  try {
    const res = await fetch(url, { cache: "reload" });
    if (res && (res.status === 200 || res.type === "opaque")) {
      await cache.put(url, res);
      return;
    }
  } catch (e) {}
  try {
    const req = new Request(url, { mode: "no-cors" });
    const res = await fetch(req);
    if (res && (res.status === 200 || res.type === "opaque")) {
      await cache.put(url, res);
    }
  } catch (e) {}
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(LOCAL_ASSETS.map((url) => cache.add(url).catch(() => cacheAsset(cache, url))));
      await Promise.allSettled(CDN_LIBS.map((url) => cacheAsset(cache, url)));
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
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

  if (/broker\.emqx\.io|test\.mosquitto\.org/i.test(url)) {
    return;
  }

  const isHtml =
    event.request.mode === "navigate" ||
    event.request.destination === "document" ||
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
