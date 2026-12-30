// Versione dell'app: cambiala (v2, v3…) a ogni modifica, così tutti i telefoni prendono i file nuovi.
const V = "busta-v28";
const SHELL = ["./", "index.html", "app.js", "firebase-config.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V && x !== "busta-lib").map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const r = e.request; if (r.method !== "GET") return;
  const u = new URL(r.url);
  if (u.origin !== location.origin) {
    // librerie e font: prima la copia salvata, poi la rete
    if (/fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|www\.gstatic\.com\/firebasejs/.test(r.url))
      e.respondWith(caches.match(r).then(m => m || fetch(r).then(res => { const cp = res.clone(); caches.open("busta-lib").then(c => c.put(r, cp)); return res; })));
    return;
  }
  if (u.pathname.startsWith("/api/")) return;
  const key = r.mode === "navigate" ? "index.html" : r;
  // prima la rete (versione aggiornata), con poco campo la copia salvata
  e.respondWith(fetch(r).then(res => { if (res && res.ok) { const cp = res.clone(); caches.open(V).then(c => c.put(key, cp)); } return res; })
    .catch(() => caches.match(key, { ignoreSearch: r.mode === "navigate" })));
});
