/* JT Abuja Attendance Portal: service worker
   - app files: network first, cached copy when offline
   - fonts and CDN libraries: cached after first load
   - Apps Script backend: never cached */
const VERSION = 'jt-v3-8';
const SHELL = ['./', 'index.html', 'style.css', 'theme.css', 'lock.css', 'screens.css', 'js/core.js', 'js/lock.js', 'js/desk.js', 'js/members.js', 'js/pages.js', 'js/net.js', 'js/features.js', 'js/history.js', 'theme.js', 'shell.js', 'sheets.js', 'polish.js', 'extras.js', 'tour.js', 'icons.css',
  'site.webmanifest', 'jt.png', 'assets/jt-logo.svg', 'assets/jt-letters.svg', 'assets/crest-for-light.png',
  'assets/crest-for-dark.png', 'assets/icon-192.png', 'assets/icon-512.png'];
const CDN = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com', 'cdn.jsdelivr.net'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (url.origin === location.origin) {
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then(r => r || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
  } else if (CDN.includes(url.hostname)) {
    e.respondWith(caches.open(VERSION).then(c => c.match(req).then(hit => {
      const net = fetch(req).then(res => { if (res.ok || res.type === 'opaque') c.put(req, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    })));
  }
});
