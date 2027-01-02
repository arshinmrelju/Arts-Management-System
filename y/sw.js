// Service worker for the PRC Arts OS PWA.
// Strategy:
// - HTML navigation: network-first with offline cache fallback.
// - Same-origin static assets: stale-while-revalidate.
// - Never intercept Firestore/Firebase API calls or non-GET requests.
const VERSION = "v75";
const STATIC_CACHE = `ams-pwa-static-${VERSION}`;
const RUNTIME_CACHE = `ams-pwa-runtime-${VERSION}`;
const OFFLINE_URL = "/offline";

const PRECACHE_URLS = [
  "/",
  "/student",
  "/leaderboard",
  "/appeal",
  "/certificate",
  "/offline",
  "/manifest.webmanifest",
  "/manifests/student.webmanifest",
  "/manifests/student-english.webmanifest",
  "/manifests/student-economics.webmanifest",
  "/manifests/student-history.webmanifest",
  "/manifests/student-microbiology.webmanifest",
  "/manifests/student-tourism.webmanifest",
  "/manifests/student-journalism.webmanifest",
  "/manifests/student-biochemistry.webmanifest",
  "/manifests/student-commerce.webmanifest",
  "/manifests/admin.webmanifest",
  "/manifests/coreadmin.webmanifest",
  "/manifests/stagemanager.webmanifest",
  "/manifests/developer.webmanifest",
  "/manifests/leaderboard.webmanifest",
  "/manifests/appeal.webmanifest",
  "/manifests/certificate.webmanifest",
  "/assets/core/pwa.css",
  "/assets/core/pwa.js",
  "/assets/pwa/icon-192.png",
  "/assets/pwa/icon-512.png",
  "/assets/pwa/maskable-512.png",
  "/assets/pwa/apple-touch-icon.png"
];

const STUDENT_ROUTES = new Set([
  "/english",
  "/economics",
  "/history",
  "/microbiology",
  "/tourism",
  "/travel-and-tourism",
  "/journalism",
  "/journalism-and-mass-communication",
  "/biochemistry",
  "/commerce"
]);

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      await cache.addAll(PRECACHE_URLS.map((url) => new Request(url, { cache: "reload" })));
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("ams-pwa-") && key !== STATIC_CACHE && key !== RUNTIME_CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

function isCacheableAsset(pathname) {
  if (pathname.endsWith(".webmanifest")) return true;
  if (pathname.startsWith("/assets/")) return true;
  return /\.(?:css|js|png|jpe?g|svg|webp|ico|woff2?)$/i.test(pathname);
}

async function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function offlineResponse() {
  return new Response(
    "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Offline | PRC Arts</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b091a;color:#fff;font-family:system-ui,sans-serif;text-align:center;padding:24px}div{max-width:360px}p{color:#cbd5e1;line-height:1.6}</style></head><body><div><h1>You're offline</h1><p>Reconnect to the internet and try again.</p></div></body></html>",
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
  );
}

async function handleNavigation(request) {
  try {
    const response = await fetchWithTimeout(request, 6000);
    if (response && response.ok) {
      const cache = await caches.open(RUNTIME_CACHE);
      await cache.put(request, response.clone());
    }
    if (response) return response;
  } catch (error) {
    // Fall through to the offline cache below.
  }

  const cached = await caches.match(request);
  if (cached) return cached;

  const url = new URL(request.url);
  const path = url.pathname;

  const candidates = [];
  if (path === "/index.html") candidates.push("/");
  if (path.endsWith(".html")) {
    candidates.push(path.slice(0, -".html".length) || "/");
  }
  if (
    path.startsWith("/student/") ||
    path.startsWith("/dept/") ||
    STUDENT_ROUTES.has(path)
  ) {
    candidates.push("/student");
  }

  for (const candidate of candidates) {
    const fallback = await caches.match(candidate);
    if (fallback) return fallback;
  }

  const offline = await caches.match(OFFLINE_URL);
  return offline || offlineResponse();
}

function staleWhileRevalidate(request, event) {
  const cachePromise = caches.open(RUNTIME_CACHE);
  const cachedPromise = cachePromise.then((cache) => cache.match(request));

  const networkUpdate = fetch(request)
    .then(async (response) => {
      if (response && response.ok) {
        const cache = await cachePromise;
        await cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => null);

  event.waitUntil(networkUpdate.then(() => undefined));

  return (async () => {
    const cached = await cachedPromise;
    if (cached) return cached;
    const fresh = await networkUpdate;
    if (fresh) return fresh;
    return new Response("", { status: 504, statusText: "Offline" });
  })();
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/sw.js" || url.pathname.startsWith("/__/")) return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (isCacheableAsset(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request, event));
  }
});
