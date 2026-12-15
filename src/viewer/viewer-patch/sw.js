// Muse Minecraft 直播 service worker v2 (LOADING_CACHE_V1, 2026-12-15)
// v1 只快取 shell 且 network-first，worker.js(63MB)/blocksStates(12MB) 每次重下，
// 是暖快取 loading 仍約 27 秒的主因。v2：重資產 cache-first（版本路徑/長快取保護更新），
// shell 與 socket.io.js stale-while-revalidate，導航 network-first 保留「更新中」頁。
// v3 (RENDER_FIDELITY_V1)：worker.js 換成原版光照版。worker.js 在這裡 cache-first 且不背景重抓，
// 不換 CACHE 名稱的話已快取舊 worker 的觀眾永遠拿不到新版；換名稱後 activate 會清掉 v2。
const CACHE = 'muse-mc-shell-v3'
const SHELL = ['/', '/index.js?v=20261215rf1', '/socket.io/socket.io.js']
// 路徑含版本或由 front.js 給長快取的重資產：cache-first，背景 revalidate 更新
const HEAVY = [/^\/worker\.js$/, /^\/blocksStates\/[\w.]+\.json$/, /^\/textures\//, /\.png$/]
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
function cacheFirst (e, refreshInBackground) {
  return caches.open(CACHE).then(cache => cache.match(e.request).then(hit => {
    if (hit && !refreshInBackground) return hit // 重資產不背景重抓:4 個 worker 同時 revalidate 63MB 會塞爆載入
    const refresh = fetch(e.request).then(r => {
      if (r.ok) cache.put(e.request, r.clone()).catch(() => {})
      return r
    }).catch(() => hit)
    return hit || refresh
  }))
}
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return
  const url = new URL(e.request.url)
  if (url.origin !== self.location.origin) return
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request).then(r => {
        if (r.ok) {
          const copy = r.clone()
          caches.open(CACHE).then(c => c.put('/', copy)).catch(() => {})
          return r
        }
        return caches.match('/').then(cached => cached ||
          new Response(UPDATING_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))
      }).catch(() => caches.match('/').then(cached => cached ||
        new Response(UPDATING_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })))
    )
    return
  }
  // 即時資料不快取
  if (/^\/(status\.json|danmaku|socket\.io\/|stream\/|view-mode)/.test(url.pathname) &&
      url.pathname !== '/socket.io/socket.io.js') return
  if (HEAVY.some(re => re.test(url.pathname))) { e.respondWith(cacheFirst(e, false)); return }
  if (SHELL.some(p => url.pathname + url.search === p || url.pathname === p)) {
    e.respondWith(cacheFirst(e, true))
  }
})
