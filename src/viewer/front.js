// mc-viewer 前置服務（架構拆分 2026-12-13）
// 對外 port 3007 由本服務持有，bot 的 prismarine-viewer 改聽 127.0.0.1:3008。
// bot 重啟時：靜態頁、HLS 真實串流、彈幕、status 快取都由本服務繼續供應，直播不黑；
// socket.io（世界資料）代理到 bot，bot 回來後前端既有重連邏輯自動接上。
// 回滾：停用 mc-viewer/mc-cam + 移除 mc-bot drop-in split.conf + 重啟 mc-bot。
const http = require('http')
const net = require('net')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const zlib = require('zlib')

const PORT = Number(process.env.VIEWER_FRONT_PORT || 3007)
const BOT_HOST = '127.0.0.1'
const BOT_PORT = Number(process.env.BOT_VIEWER_PORT || 3008)
const PUBLIC_DIR = process.env.VIEWER_PUBLIC_DIR || '/srv/minecraft/bot/node_modules/prismarine-viewer/public'
const STREAM_DIR = '/srv/minecraft/bot/stream'
const DM_FILE = '/srv/minecraft/bot/danmaku.jsonl'
const DM_REPLY_TOKEN_FILE = '/srv/minecraft/viewer/reply-token' // 官方回覆授權 token（600），審查 worker 經 reply.sh 帶 header 呼叫

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t', '.txt': 'text/plain', '.wasm': 'application/wasm' }

// LOADING_CACHE_V1 (2026-12-15): blocksStates 12MB 原本 no-cache,每位觀眾每次全量重下+解析,
// 是暖快取 loading 27s 主因。路徑含遊戲版本 (blocksStates/1.21.4.json) 可安全 immutable 長快取,
// 版本升級路徑自然改變。worker.js 無版本號: 1 天 max-age + SWR 背景更新,不卡 loading 也不鎖死舊版。
// sw.js/index.html 必須 no-cache,否則 service worker/頁面更新被 immutable 鎖住 (舊版 sw.js 曾被當 .js immutable)。
function staticCacheControl (rel) {
  if (rel === '/sw.js' || rel === '/index.html' || rel === '/') return 'no-cache'
  if (/^\/blocksStates\/[\w.]+\.json$/.test(rel)) return 'public, max-age=31536000, immutable'
  if (rel === '/worker.js') return 'public, max-age=86400, stale-while-revalidate=604800'
  if (/\.(png|js)$/.test(rel)) return 'public, max-age=604800, immutable'
  if (/\.json$/.test(rel)) return 'public, max-age=86400, stale-while-revalidate=604800'
  return 'no-cache'
}
// 大檔 gzip 預壓 (非同步,啟動後背景做,不阻塞): origin 直連/tunnel 無 Cloudflare brotli 時
// blocksStates 12MB->約0.5MB、worker.js 63MB->約2MB。Cloudflare 路徑則靠上面的長快取變 HIT。
const gzCache = new Map()
function precompress (file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return
    const hit = gzCache.get(file)
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return
    fs.readFile(file, (e2, buf) => {
      if (e2) return
      zlib.gzip(buf, { level: 6 }, (e3, gz) => {
        if (!e3) gzCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, gz })
      })
    })
  })
}
for (const f of ['worker.js', 'index.js', 'blocksStates/1.21.4.json']) precompress(path.join(PUBLIC_DIR, f))
function sendFile (res, file, cache, req) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('not found') }
    const etag = '"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"'
    const headers = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': cache, ETag: etag, Vary: 'Accept-Encoding' }
    if (req && req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end() }
    const gz = gzCache.get(file)
    const acceptsGzip = req && /\bgzip\b/.test(req.headers['accept-encoding'] || '')
    if (gz && gz.mtimeMs === st.mtimeMs && gz.size === st.size && acceptsGzip && st.size > 65536) {
      res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': gz.gz.length })
      return res.end(gz.gz)
    }
    if (st.size > 65536 && /\.(js|json|html)$/.test(file)) precompress(file)
    res.writeHead(200, { ...headers, 'Content-Length': st.size })
    fs.createReadStream(file).pipe(res)
  })
}
function safeJoin (dir, urlPath) {
  const p = path.normalize(path.join(dir, urlPath))
  return p.startsWith(dir) ? p : null
}

// ---- 流量保護（公開發文防暴增，2026-12-14）----
// 絲滑模式 bot 端硬上限 20 人/單IP 3 人；此層再擋連線與請求洪水，避免超額者持續拉串流或打爆前置服務。
const MAX_STREAM_IPS = Number(process.env.MAX_STREAM_IPS || 12) // 真實串流約2.1Mbps/人，12人滿載約25Mbps、月推估8.1TB<10TB
const MAX_WS = Number(process.env.MAX_WS || 60)
const MAX_WS_PER_IP = Number(process.env.MAX_WS_PER_IP || 6)
const REQ_PER_IP_MIN = Number(process.env.REQ_PER_IP_MIN || 900)
const REQ_GLOBAL_MIN = Number(process.env.REQ_GLOBAL_MIN || 12000)
function clientIp (req) {
  return req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '?'
}
const rateBuckets = new Map()
function rateOk (key, limit, windowMs) {
  const now = Date.now()
  let arr = rateBuckets.get(key) || []
  arr = arr.filter(t => now - t < windowMs)
  if (arr.length >= limit) { rateBuckets.set(key, arr); return false }
  arr.push(now); rateBuckets.set(key, arr)
  if (rateBuckets.size > 5000) for (const [k, v] of rateBuckets) if (!v.length || now - v[v.length - 1] > windowMs) rateBuckets.delete(k)
  return true
}
function tooMany (res) {
  res.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '5', 'Cache-Control': 'no-store' })
  res.end('Busy right now, please retry shortly')
}

// ---- 彈幕（自 bot viewer 搬移，邏輯不變；前端以輪詢 danmaku.json 取得）----
const DM_BANNED = ['幹你娘', '幹你', '靠北', '靠腰', '機掰', '雞掰', '白癡', '智障', 'fuck', 'shit', 'bitch', 'nigger', 'porn', '賭博', '娛樂城', '加賴', '加line', '私訊我', 'http://', 'https://', 'www.', '.com', '.tw', '.net', 'discord.gg', 't.me/']
const dmRecent = []
try {
  for (const l of fs.readFileSync(DM_FILE, 'utf8').trim().split('\n').slice(-500)) {
    try { dmRecent.push(JSON.parse(l)) } catch (e) {}
  }
} catch (e) {}
const dmRate = new Map()
const dmGlobal = []
const dmClean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, max)
// 官方回覆補原留言快照，讓觀眾看得出在回哪則（歷史訊息即時補齊，新回覆存檔時一併寫入）
function dmEnrich (m) {
  if (!m.official || !m.replyTo || m.replyToName) return m
  const orig = dmRecent.find(x => x.ts === m.replyTo && !x.official)
  return orig ? { ...m, replyToName: orig.name, replyToText: orig.text } : m
}
// SSE 即時推送：留言/官方回覆一寫入就推前端，取代 3 秒輪詢（輪詢保留備援）
const dmStreamClients = new Set()
const dmStreamPerIp = new Map()
function dmBroadcast (msg) {
  const line = 'data: ' + JSON.stringify(dmEnrich(msg)) + '\n\n'
  for (const c of dmStreamClients) { try { c.write(line) } catch (e) { dmStreamClients.delete(c) } }
}
function handleDanmakuStream (req, res) {
  const ip = clientIp(req)
  if (dmStreamClients.size >= 60 || (dmStreamPerIp.get(ip) || 0) >= 6) return tooMany(res)
  const since = Number(new URL(req.url, 'http://x').searchParams.get('since') || 0)
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
  res.write('retry: 2000\n\n')
  for (const m of dmRecent.filter(m => m.ts > since)) res.write('data: ' + JSON.stringify(dmEnrich(m)) + '\n\n')
  dmStreamClients.add(res); dmStreamPerIp.set(ip, (dmStreamPerIp.get(ip) || 0) + 1)
  const hb = setInterval(() => { try { res.write(': hb\n\n') } catch (e) {} }, 25000)
  req.on('close', () => { clearInterval(hb); dmStreamClients.delete(res); dmStreamPerIp.set(ip, Math.max(0, (dmStreamPerIp.get(ip) || 1) - 1)) })
}
function handleDanmakuPost (req, res) {
  let body = ''
  req.on('data', c => { body += c; if (body.length > 2048) req.destroy() })
  req.on('end', () => {
    let data = {}
    try { data = JSON.parse(body) } catch (e) {}
    const ip = clientIp(req)
    const now = Date.now()
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)) }
    while (dmGlobal.length && now - dmGlobal[0] > 60000) dmGlobal.shift()
    if (dmGlobal.length >= 60) return json(429, { ok: false, error: 'Chat is busy, please try again shortly' })
    let dmId = ((req.headers.cookie || '').match(/dm_id=([a-z0-9]{8,32})/) || [])[1]
    if (!dmId) {
      dmId = Math.random().toString(36).slice(2, 14)
      res.setHeader('Set-Cookie', 'dm_id=' + dmId + '; Path=/; Max-Age=31536000; SameSite=Lax')
    }
    const hits = (dmRate.get(dmId) || []).filter(t => now - t < 60000)
    const ipHits = (dmRate.get('ip:' + ip) || []).filter(t => now - t < 60000)
    if (ipHits.length >= 20) return json(429, { ok: false, error: 'Maximum 10 messages per minute' })
    if (hits.length && now - hits[hits.length - 1] < 3000) return json(429, { ok: false, error: 'Too fast, please wait 3 seconds before posting again' })
    if (hits.length >= 10) return json(429, { ok: false, error: 'Maximum 10 messages per minute' })
    const text = dmClean(data.text, 60)
    const name = dmClean(data.name, 16) || 'Viewer'
    if (/^(muse|duet|官方|muse官方|官方回覆)$/i.test(name.replace(/\s/g, ''))) return json(400, { ok: false, error: 'This nickname is reserved for official use' })
    if (!text) return json(400, { ok: false, error: 'Message cannot be empty' })
    if (DM_BANNED.some(w => text.toLowerCase().includes(w))) return json(400, { ok: false, error: 'Message contains disallowed content' })
    hits.push(now); dmRate.set(dmId, hits); ipHits.push(now); dmRate.set('ip:' + ip, ipHits); dmGlobal.push(now)
    if (dmRate.size > 500) for (const [k, v] of dmRate) if (!v.length || now - v[v.length - 1] > 120000) dmRate.delete(k)
    const msg = { ts: now, name, text }
    dmRecent.push(msg); if (dmRecent.length > 500) dmRecent.shift()
    try {
      fs.appendFileSync(DM_FILE, JSON.stringify(msg) + '\n')
      if (fs.statSync(DM_FILE).size > 5 * 1024 * 1024) {
        fs.writeFileSync(DM_FILE, fs.readFileSync(DM_FILE, 'utf8').split('\n').slice(-2000).join('\n'))
      }
    } catch (e) { console.log('[danmaku] save failed', e.message) }
    dmBroadcast(msg)
    json(200, { ok: true, msg })
  })
}

// ---- 官方回覆（審查 Muse 回覆觀眾；token 授權，防觀眾冒充）----
const dmOfficialTimes = []
function handleDanmakuReply (req, res) {
  let body = ''
  req.on('data', c => { body += c; if (body.length > 2048) req.destroy() })
  req.on('end', () => {
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)) }
    let expected = ''
    try { expected = fs.readFileSync(DM_REPLY_TOKEN_FILE, 'utf8').trim() } catch (e) {}
    const given = String(req.headers['x-dm-reply-token'] || '')
    const ok = expected.length >= 32 && given.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))
    if (!ok) return json(401, { ok: false, error: 'unauthorized' })
    let data = {}
    try { data = JSON.parse(body) } catch (e) {}
    const now = Date.now()
    while (dmOfficialTimes.length && now - dmOfficialTimes[0] > 60000) dmOfficialTimes.shift()
    if (dmOfficialTimes.length >= 30) // 官方 token 授權，爆量回覆不被 6/分卡住（reply.sh 另限 2 秒間隔）
    if (dmOfficialTimes.length >= 30) return json(429, { ok: false, error: 'Official replies are too frequent, please try again shortly' })
    const text = dmClean(data.text, 80)
    if (!text) return json(400, { ok: false, error: 'Reply cannot be empty' })
    if (DM_BANNED.some(w => text.toLowerCase().includes(w))) return json(400, { ok: false, error: 'Reply contains disallowed content' })
    const replyTo = Number(data.replyTo) > 0 ? Number(data.replyTo) : null
    const source = data.source === 'game' ? 'game' : 'review'
    const orig = replyTo ? dmRecent.find(x => x.ts === replyTo && !x.official) : null
    const msg = { ts: now, name: 'Muse', text, official: true, source, replyTo, ...(orig ? { replyToName: orig.name, replyToText: orig.text } : {}) }
    dmOfficialTimes.push(now)
    dmRecent.push(msg); if (dmRecent.length > 500) dmRecent.shift()
    try { fs.appendFileSync(DM_FILE, JSON.stringify(msg) + '\n') } catch (e) { console.log('[danmaku] official reply save failed', e.message) }
    dmBroadcast(msg)
    json(200, { ok: true, msg })
  })
}

// ---- HLS 串流（觀眾上限保護同原邏輯）----
const streamIps = new Map()
function handleStream (req, res, urlPath) {
  const ip = clientIp(req)
  const now = Date.now()
  for (const [k, t] of streamIps) if (now - t > 30000) streamIps.delete(k)
  if (!rateOk('stream:' + ip, 360, 60000)) return tooMany(res) // 約3個真實串流分頁/IP
  if (!streamIps.has(ip) && streamIps.size >= MAX_STREAM_IPS) { res.writeHead(503, { 'Retry-After': '10', 'Cache-Control': 'no-store' }); return res.end('full') }
  streamIps.set(ip, now)
  const file = safeJoin(STREAM_DIR, urlPath.slice('/stream'.length))
  if (!file) { res.writeHead(403); return res.end() }
  sendFile(res, file, urlPath.endsWith('.m3u8') ? 'no-cache' : 'public, max-age=30')
}

// ---- status 快取：bot 重啟期間供應最後一份，HUD 不消失 ----
let statusCache = null
let statusCacheAt = 0
let statusBotOkAt = 0 // RENDER_FIX_V1:bot 最後成功回應時刻,快取供應時標 stale 供前端判重連
// 死亡次數即時同步：bot metrics 在 memory.json，依 mtime 快取合併進 status（資訊格顯示）
// RENDER_FIX_V1:死亡數單調不減+持久化。bot memory 曾損壞歸零(43->0),顯示取
// max(memory metrics, bot deaths-floor.json, 本服務持久快取),永不倒退。
const DEATHS_PERSIST = '/srv/minecraft/viewer/deaths-cache.json'
let deathsCache = null
try { const d = JSON.parse(fs.readFileSync(DEATHS_PERSIST, 'utf8')); if (typeof d.deaths === 'number') deathsCache = d.deaths } catch (e) {}
let deathsMtime = 0
function readDeaths () {
  try {
    const st = fs.statSync('/srv/minecraft/bot/memory.json')
    if (st.mtimeMs !== deathsMtime) {
      deathsMtime = st.mtimeMs
      let cand = null
      try { const m = JSON.parse(fs.readFileSync('/srv/minecraft/bot/memory.json', 'utf8')); if (m && m.metrics && typeof m.metrics.deaths === 'number') cand = m.metrics.deaths } catch (e) {}
      try { const f = JSON.parse(fs.readFileSync('/srv/minecraft/bot/deaths-floor.json', 'utf8')); if (typeof f.deaths === 'number') cand = Math.max(cand || 0, f.deaths) } catch (e) {}
      if (cand != null && (deathsCache == null || cand > deathsCache)) {
        deathsCache = cand
        try { const tmp = DEATHS_PERSIST + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ deaths: deathsCache, at: Date.now() })); fs.renameSync(tmp, DEATHS_PERSIST) } catch (e) {}
      }
    }
  } catch (e) {}
  return deathsCache
}
function withDeaths (body) {
  const d = readDeaths()
  if (d == null || !body) return body
  try { const o = JSON.parse(body); o.deaths = d; return JSON.stringify(o) } catch (e) { return body }
}
// token 狀態：token-guard 同步 token-status.json，合併進 status 供直播橫幅。
// 同步逾 90 分鐘未更新＝Muse 端已停（沒 token 時沒人能同步），升級 critical 顯示暫停規劃。
let tokenCache = null
let tokenMtime = 0
function readToken () {
  try {
    const st = fs.statSync('/srv/minecraft/viewer/token-status.json')
    if (st.mtimeMs !== tokenMtime) {
      tokenMtime = st.mtimeMs
      tokenCache = JSON.parse(fs.readFileSync('/srv/minecraft/viewer/token-status.json', 'utf8'))
    }
  } catch (e) {}
  if (!tokenCache) return null
  const t = { ...tokenCache }
  if (t.updatedAt && Date.now() - t.updatedAt > 90 * 60 * 1000 && t.mode !== 'critical') {
    t.mode = 'critical'; t.stale = true
  }
  return t
}
function withExtras (body) {
  body = withDeaths(body)
  const t = readToken()
  if (!t || !body) return body
  try { const o = JSON.parse(body); o.token = t; return JSON.stringify(o) } catch (e) { return body }
}
function handleStatus (req, res) {
  if (statusCache && Date.now() - statusCacheAt < 1000) {
    const stale = Date.now() - statusBotOkAt > 3000
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', ...(stale ? { 'X-Status-Stale': '1' } : {}) })
    return res.end(statusCache)
  }
  const preq = http.get({ host: BOT_HOST, port: BOT_PORT, path: '/status.json', timeout: 2000 }, pres => {
    let body = ''
    pres.on('data', c => { body += c })
    pres.on('end', () => {
      if (pres.statusCode === 200 && body) { statusCache = withExtras(body); statusCacheAt = Date.now(); statusBotOkAt = Date.now() }
      const stale = Date.now() - statusBotOkAt > 3000
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', ...(stale ? { 'X-Status-Stale': '1' } : {}) })
      res.end(statusCache || body || '{}')
    })
  })
  preq.on('timeout', () => preq.destroy(new Error('timeout')))
  preq.on('error', () => {
    res.writeHead(statusCache ? 200 : 502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', 'X-Status-Stale': '1' })
    res.end(statusCache || '{"error":"bot restarting"}')
  })
}

// ---- 其餘請求代理到 bot viewer（socket.io polling 等）----
function proxyHttp (req, res, attempt = 0) {
  // RENDER_FIX_V1:bot 重啟空窗 socket.io polling handshake 直接 502 噴 console 且重連退避拉長;
  // GET 握手在 front 內重試最多 ~15s 等 bot 回來,POST 不重試避免重複送。
  const headers = { ...req.headers, host: BOT_HOST + ':' + BOT_PORT }
  const retryable = req.method === 'GET' && req.url.startsWith('/socket.io/')
  const preq = http.request({ host: BOT_HOST, port: BOT_PORT, path: req.url, method: req.method, headers }, pres => {
    res.writeHead(pres.statusCode, pres.headers)
    pres.pipe(res)
  })
  preq.on('error', () => {
    if (retryable && attempt < 30 && !res.headersSent && !res.destroyed) return setTimeout(() => proxyHttp(req, res, attempt + 1), 500)
    if (!res.headersSent) res.writeHead(502); res.end('bot restarting')
  })
  if (attempt === 0) req.pipe(preq); else preq.end()
}

const server = http.createServer((req, res) => {
  const ip = clientIp(req)
  if (!rateOk('req:' + ip, REQ_PER_IP_MIN, 60000) || !rateOk('req:global', REQ_GLOBAL_MIN, 60000)) return tooMany(res)
  const urlPath = decodeURIComponent(req.url.split('?')[0])
  if (urlPath === '/toggle-view') { res.writeHead(403); return res.end('read-only') } // 公開控制端點封閉
  if (urlPath === '/status.json') return handleStatus(req, res)
  if (urlPath === '/danmaku/reply' && req.method === 'POST') return handleDanmakuReply(req, res)
  if (urlPath === '/danmaku' && req.method === 'POST') return handleDanmakuPost(req, res)
  if (urlPath === '/danmaku/stream') return handleDanmakuStream(req, res)
  if (urlPath === '/danmaku.json') {
    const since = Number(new URL(req.url, 'http://x').searchParams.get('since') || 0)
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' })
    return res.end(JSON.stringify({ messages: dmRecent.filter(m => m.ts > since).map(dmEnrich) }))
  }
  if (urlPath.startsWith('/stream/')) return handleStream(req, res, urlPath)
  if (urlPath.startsWith('/socket.io/') || urlPath === '/view-mode') return proxyHttp(req, res)
  // 靜態頁面與素材
  const rel = urlPath === '/' ? '/index.html' : urlPath
  const file = safeJoin(PUBLIC_DIR, rel)
  if (!file) { res.writeHead(403); return res.end() }
  const cache = staticCacheControl(rel)
  fs.stat(file, (err, st) => {
    if (!err && st.isFile()) return sendFile(res, file, cache, req)
    proxyHttp(req, res) // 非靜態檔交給 bot（相容未知路徑）
  })
})

// websocket 升級代理（socket.io）：總量與單IP硬上限，含 HUD 連線，避免繞過 bot 觀眾上限
let wsCount = 0
const wsPerIp = new Map()
server.on('upgrade', (req, socket, head) => {
  const ip = clientIp(req)
  if (wsCount >= MAX_WS || (wsPerIp.get(ip) || 0) >= MAX_WS_PER_IP || !rateOk('ws:' + ip, 30, 60000)) {
    socket.write('HTTP/1.1 503 Service Unavailable\r\nRetry-After: 10\r\nConnection: close\r\n\r\nfull')
    return socket.end()
  }
  wsCount++; wsPerIp.set(ip, (wsPerIp.get(ip) || 0) + 1)
  let released = false
  const release = () => { if (released) return; released = true; wsCount = Math.max(0, wsCount - 1); wsPerIp.set(ip, Math.max(0, (wsPerIp.get(ip) || 1) - 1)) }
  socket.on('close', release); socket.on('error', release)
  // RENDER_FIX_V1:bot 重啟空窗 upgrade 直接 destroy 變 Cloudflare 502;改在 front 內
  // 重試連上游最多 ~20s,握手請求先扣住,bot 回來即接通,前端不噴 502 不退避。
  let upstream = null
  let settled = false
  const deadline = Date.now() + 20000
  const tryConnect = () => {
    if (settled || socket.destroyed) return
    upstream = net.connect(BOT_PORT, BOT_HOST, () => {
      settled = true
      let raw = req.method + ' ' + req.url + ' HTTP/1.1\r\n'
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const k = req.rawHeaders[i]
        raw += k + ': ' + (k.toLowerCase() === 'host' ? BOT_HOST + ':' + BOT_PORT : req.rawHeaders[i + 1]) + '\r\n'
      }
      upstream.write(raw + '\r\n')
      if (head && head.length) upstream.write(head)
      upstream.pipe(socket)
      socket.pipe(upstream)
    })
    upstream.on('error', () => {
      if (!settled && Date.now() < deadline && !socket.destroyed) return setTimeout(tryConnect, 500)
      socket.destroy()
    })
  }
  tryConnect()
  socket.on('error', () => { settled = true; if (upstream) upstream.destroy() })
})

server.maxConnections = 300
server.headersTimeout = 10000
server.requestTimeout = 30000
server.keepAliveTimeout = 5000
server.listen(PORT, () => console.log('[mc-viewer] front on :' + PORT + ' -> bot viewer ' + BOT_HOST + ':' + BOT_PORT))
