// Muse Minecraft 直播 service worker：快取外殼，重新部署 502 時顯示「更新中」自動重試
const CACHE = 'muse-mc-shell-v1'
const SHELL = ['/', '/index.js?v=20261213k', '/socket.io/socket.io.js']
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()))
})
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()))
})
const UPDATING_HTML = '<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Muse Minecraft 直播</title>' +
  '<style>body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;' +
  'background:#101418;color:#fff;font-family:sans-serif;gap:14px;text-align:center;padding:20px;box-sizing:border-box}' +
  '.spin{font-size:44px;animation:r 1.6s linear infinite}@keyframes r{to{transform:rotate(360deg)}}</style></head>' +
  '<body><div class="spin">🔄</div><div style="font-size:22px">更新中，自動重連…</div>' +
  '<div style="opacity:.75;font-size:15px">直播正在重新部署，好了會自動回來，不需手動刷新</div>' +
  '<script>setInterval(function(){fetch("/",{cache:"no-store"}).then(function(r){if(r.ok)location.reload()}).catch(function(){})},4000)</' + 'script></body></html>'
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request).then(r => {
        if (r.ok) {
          const copy = r.clone()
          caches.open(CACHE).then(c => c.put('/', copy)).catch(() => {})
          return r
        }
        // 502/503 部署中：優先回快取外殼（頁內橫幅顯示更新中），無快取回更新中頁
        return caches.match('/').then(cached => cached ||
          new Response(UPDATING_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))
      }).catch(() => caches.match('/').then(cached => cached ||
        new Response(UPDATING_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })))
    )
    return
  }
  // 靜態外殼資源：網路優先，失敗回快取
  if (SHELL.some(p => url.pathname + url.search === p || url.pathname === p)) {
    e.respondWith(fetch(e.request).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {}) }
      return r
    }).catch(() => caches.match(e.request)))
  }
})
