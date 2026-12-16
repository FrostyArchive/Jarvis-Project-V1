/* J.A.R.V.I.S. service worker: keeps the app shell available with no network. */
const VERSION = "jarvis-shell-v4";
const CORE_ASSETS = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/icon-180.png",
];

// The build emits hashed JS/CSS/font files, so read them out of index.html (and the fonts
// out of the CSS) instead of hard-coding names here. Without this, a first visit followed
// by going offline would restore the page shell but not its scripts, styles or fonts.
async function precache(cache) {
  await Promise.allSettled(CORE_ASSETS.map((asset) => cache.add(asset)));
  try {
    const response = await fetch("/index.html", { cache: "no-store" });
    if (!response.ok) return;
    const html = await response.text();
    const assets = new Set();
    for (const match of html.matchAll(/(?:src|href)="(\/[^"#?]+)"/g)) {
      const path = match[1];
      if (path.startsWith("//") || path === "/sw.js") continue;
      assets.add(path);
    }

    // Fonts and images referenced from CSS are hashed as well; collect them from each stylesheet.
    for (const cssPath of [...assets]) {
      if (!cssPath.endsWith(".css")) continue;
      const cssResponse = await fetch(cssPath, { cache: "no-store" });
      if (!cssResponse.ok) continue;
      const css = await cssResponse.text();
      for (const match of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
        const ref = match[1];
        if (ref.startsWith("data:") || ref.startsWith("//")) continue;
        const resolved = new URL(ref, new URL(cssPath, self.location.origin)).pathname;
        if (resolved.startsWith("/")) assets.add(resolved);
      }
    }

    await Promise.allSettled([...assets].map((asset) => cache.add(asset)));
  } catch {
    // Best effort: runtime caching below still fills the cache as the app is used.
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then(precache)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Never intercept model downloads or API calls: they are not same-origin.
  if (url.origin !== self.location.origin) return;

  // Some static hosts add "Vary: Origin". The precache fetch has no Origin header while
  // module scripts and stylesheets do, so matching with Vary would miss the cached shell.
  // Every entry here is same-origin and keyed by URL, so it is safe to ignore Vary.
  const MATCH = { ignoreVary: true };

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          if (response.ok) caches.open(VERSION).then((cache) => cache.put("/index.html", copy));
          return response;
        })
        .catch(async () => (await caches.match("/index.html", MATCH)) || (await caches.match("/", MATCH)) || Response.error()),
    );
    return;
  }

  event.respondWith(
    caches.match(request, MATCH).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    }),
  );
});
