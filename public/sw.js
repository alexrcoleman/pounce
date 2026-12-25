const CACHE_NAME = "pounce-offline-v27";
const GAME_ASSET_MANIFEST_URL = "/game-assets.json";
const OFFLINE_PAGES = ["/", "/offline", "/lan"];
const SLOW_NAVIGATION_PATH = "/__pounce/slow-loading";
const SLOW_NAVIGATION_DELAY_MS = 3000;
const SLOW_NAVIGATION_MAX_WAIT_MS = 60000;
const slowNavigations = new Map();

self.addEventListener("install", (event) => {
  event.waitUntil(cacheAppShell());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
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

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(navigate(event, url));
    return;
  }

  if (url.pathname === "/api/socketio/health") {
    event.respondWith(fetch(request));
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (
    url.pathname === GAME_ASSET_MANIFEST_URL ||
    url.pathname === "/manifest.webmanifest" ||
    url.pathname.endsWith(".svg") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".webp") ||
    url.pathname.endsWith(".wav") ||
    url.pathname.endsWith(".woff2")
  ) {
    event.respondWith(networkFirst(request, { cache: "reload" }));
    return;
  }

  event.respondWith(networkFirst(request));
});

async function navigate(event, url) {
  const { request } = event;
  const cache = await caches.open(CACHE_NAME);
  if (url.pathname === SLOW_NAVIGATION_PATH) {
    return slowLoadingPage(url, await cache.match("/offline"));
  }

  // The loading page is the referrer of the follow-up navigation. Its ID
  // connects that navigation to its original fetch without changing the URL.
  const referrer = request.referrer && new URL(request.referrer);
  const pending =
    referrer?.origin === url.origin && referrer.pathname === SLOW_NAVIGATION_PATH
      ? slowNavigations.get(referrer.searchParams.get("id"))
      : undefined;

  if (url.pathname === "/offline") {
    if (pending) {
      pending.controller.abort();
      pending.finish();
    }
    const offline = await cache.match("/offline");
    if (offline) {
      return offline;
    }
  }
  if (pending?.target === url.href) {
    try {
      return (
        (await pending.response) ||
        (await cache.match(request)) ||
        Response.redirect(pending.loadingUrl)
      );
    } finally {
      pending.finish();
    }
  }
  if (url.pathname === "/lan") {
    return cacheFirst(request);
  }

  const controller = new AbortController();
  const response = fetch(request, { signal: controller.signal })
    .then((result) => {
      if (result.ok) {
        event.waitUntil(cache.put(request, result.clone()).catch(() => {}));
      }
      return result;
    })
    .catch(() => undefined);

  let delay;
  const slow = new Promise((resolve) => {
    delay = setTimeout(() => resolve(true), SLOW_NAVIGATION_DELAY_MS);
  });
  const isSlow = await Promise.race([slow, response.then(() => false)]);
  clearTimeout(delay);
  if (!isSlow) {
    return (await response) || cachedOrFallback(cache, request, "/offline");
  }

  const id = crypto.randomUUID();
  const loadingUrl = new URL(SLOW_NAVIGATION_PATH, url.origin);
  loadingUrl.searchParams.set("id", id);
  loadingUrl.searchParams.set("next", url.href);
  // Keep the worker alive between serving the loading page and resuming its fetch.
  event.waitUntil(new Promise((resolve) => {
    const finish = () => {
      clearTimeout(expiry);
      slowNavigations.delete(id);
      resolve();
    };
    const expiry = setTimeout(() => {
      controller.abort();
      finish();
    }, SLOW_NAVIGATION_MAX_WAIT_MS);
    slowNavigations.set(id, {
      target: url.href,
      loadingUrl: loadingUrl.href,
      response,
      controller,
      finish,
    });
  }));
  return Response.redirect(loadingUrl);
}

function slowLoadingPage(url, offline) {
  let target = new URL("/", url.origin);
  try {
    const next = new URL(url.searchParams.get("next"));
    if (next.origin === url.origin && next.pathname !== SLOW_NAVIGATION_PATH) {
      target = next;
    }
  } catch {
    // Use the home page if the loading URL is opened without a valid target.
  }
  const waiting =
    slowNavigations.get(url.searchParams.get("id"))?.target === target.href;
  const targetHref = target.href.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  return new Response(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0a4624">
<title>Pounce | Loading</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
    padding: 24px; box-sizing: border-box; background: #0a4624;
    color: #2e261e; font: 1rem system-ui, sans-serif; }
  main { width: min(100%, 360px); box-sizing: border-box; padding: 24px;
    text-align: center; background: #fbf4e5; border-radius: 8px;
    box-shadow: 0 22px 60px #0004; }
  h1 { font-size: 1.25rem; margin: 0; }
  p { margin: 8px 0 20px; color: #6a5b4d; }
  a { display: inline-block; padding: 10px 16px; border-radius: 6px;
    font-weight: 700; color: #0a4624; }
  a[hidden] { display: none; }
  .offline { background: #0b6d2d; color: white; text-decoration: none; }
</style>
<main>
  <h1>${waiting ? "Pounce is taking longer to load" : "Pounce couldn't load"}</h1>
  <p>${waiting ? "Still trying to connect…" : "Check your connection and try again."}</p>
  ${offline ? '<a class="offline" href="/offline">Continue offline</a>' : ""}
  <a id="online" href="${targetHref}">Try again</a>
</main>
<script>
  const online = document.getElementById("online");
  const offline = document.querySelector(".offline");
  const detail = document.querySelector("p");
  const resumeKey = "pounce::slowNavigation";
  let choseOffline = false;
  const target = new URL(online.href);
  target.hash = location.hash;
  online.href = target.href;

  // Prevent repeated automatic retries if the browser hides the referrer.
  let alreadyTried = false;
  try {
    const previous = JSON.parse(sessionStorage.getItem(resumeKey));
    alreadyTried = previous?.url === target.href && Date.now() - previous.time < 10000;
    sessionStorage.setItem(resumeKey, JSON.stringify({ url: target.href, time: Date.now() }));
  } catch {}

  function clearAttempt() {
    try { sessionStorage.removeItem(resumeKey); } catch {}
  }
  online.addEventListener("click", clearAttempt);
  offline?.addEventListener("click", () => {
    choseOffline = true;
    clearAttempt();
  });

  if (${waiting} && !alreadyTried) {
    online.hidden = true;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!choseOffline) location.replace(target);
    }));
  } else if (${waiting}) {
    detail.textContent = "Check your connection and try again.";
  }
</script>
</html>`, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "same-origin",
    },
  });
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  const response = await fetch(request);
  if (response.ok) {
    cache.put(request, response.clone());
  }
  return response;
}

async function cacheAppShell() {
  const cache = await caches.open(CACHE_NAME);
  const urls = new Set(await fetchGameAssetUrls(cache));

  await Promise.all(
    OFFLINE_PAGES.map(async (page) => {
      try {
        const response = await fetch(page, { cache: "reload" });
        if (response.ok) {
          await cache.put(page, response.clone());
          collectSameOriginAssets(await response.text()).forEach((url) =>
            urls.add(url)
          );
        }
      } catch (error) {
        console.warn("Unable to cache app shell page", page, error);
      }
    })
  );

  // Links between the pages can add the HTML we just cached.
  OFFLINE_PAGES.forEach((page) => urls.delete(page));
  await Promise.all(
    Array.from(urls).map(async (url) => {
      try {
        const immutable = url.startsWith("/_next/static/");
        if (immutable && (await cache.match(url))) {
          return;
        }
        // Let the HTTP cache satisfy assets already prefetched by Next.
        const response = await fetch(url, {
          cache: immutable ? "default" : "reload",
        });
        if (response.ok) {
          await cache.put(url, response);
        }
      } catch (error) {
        console.warn("Unable to cache app shell asset", url, error);
      }
    })
  );
}

async function fetchGameAssetUrls(cache) {
  try {
    const response = await fetch(GAME_ASSET_MANIFEST_URL, { cache: "reload" });
    if (!response.ok) {
      return [];
    }

    await cache.put(GAME_ASSET_MANIFEST_URL, response.clone());
    return getGameAssetUrls(await response.json());
  } catch (error) {
    console.warn("Unable to cache game asset manifest", error);
    return [];
  }
}

function getGameAssetUrls(manifest) {
  manifest = manifest || {};
  const urls = [];
  if (Array.isArray(manifest.offline)) {
    manifest.offline.forEach((url) => {
      if (typeof url === "string") {
        urls.push(url);
      }
    });
  }

  if (Array.isArray(manifest.preload)) {
    manifest.preload.forEach((asset) => {
      if (asset && typeof asset.href === "string") {
        urls.push(asset.href);
      }
    });
  }

  if (Array.isArray(manifest.prefetch)) {
    manifest.prefetch.forEach((asset) => {
      if (asset && typeof asset.href === "string") {
        urls.push(asset.href);
      }
    });
  }

  const faceCards = manifest.faceCards || {};
  ["red", "black"].forEach((color) => {
    ["jack", "queen", "king"].forEach((rank) => {
      const href = faceCards[color] && faceCards[color][rank];
      if (typeof href === "string") {
        urls.push(href);
      }
    });
  });

  return urls;
}

function collectSameOriginAssets(html) {
  const urls = [];
  const assetPattern = /(?:href|src)="([^"]+)"/g;
  let match;
  while ((match = assetPattern.exec(html)) != null) {
    try {
      const url = new URL(match[1], self.location.origin);
      if (url.origin === self.location.origin) {
        urls.push(url.pathname + url.search);
      }
    } catch (error) {
      // Ignore malformed URLs in generated markup.
    }
  }
  return urls;
}

async function networkFirst(request, fetchOptions) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request, fetchOptions);
    if (response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    return cachedOrFallback(cache, request);
  }
}

async function cachedOrFallback(cache, request, fallbackUrl) {
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  if (fallbackUrl) {
    const fallback = await cache.match(fallbackUrl);
    if (fallback) {
      return fallback;
    }
  }
  return cache.match("/");
}
