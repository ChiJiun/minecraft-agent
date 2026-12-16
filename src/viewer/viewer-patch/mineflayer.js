const EventEmitter = require('events')
const { WorldView } = require('../viewer')

module.exports = (bot, { viewDistance = 6, firstPerson = false, port = 3000, prefix = '' }) => {
  const express = require('express')

  const app = express()
  const http = require('http').createServer(app)

  const io = require('socket.io')(http, { path: prefix + '/socket.io', transports: ['websocket', 'polling'] })

  // [Muse patch] 視角切換 + HUD status
  // 預設模式（全域）由啟動參數決定；每位觀眾可用 cookie muse_view=first|third 各自切換
  let firstPersonState = firstPerson
  function statusData () {
    const slots = []
    for (let i = 36; i <= 44; i++) {
      const it = bot.inventory ? bot.inventory.slots[i] : null
      slots.push(it ? { name: it.name, count: it.count } : null)
    }
    const allSlots = []
    for (let i = 0; i <= 45; i++) {
      const it = bot.inventory ? bot.inventory.slots[i] : null
      allSlots.push(it ? { name: it.name, count: it.count, displayName: it.displayName, durabilityUsed: it.durabilityUsed || 0, maxDurability: it.maxDurability || null } : null)
    }
    let biome = null
    try { const b = bot.blockAt(bot.entity.position); biome = b && b.biome ? (b.biome.name || b.biome.displayName || (b.biome.id != null ? "biome#" + b.biome.id : null)) : null } catch (e) {}
    const inv = {}
    if (bot.inventory) for (const i of bot.inventory.items()) inv[i.name] = (inv[i.name] || 0) + i.count
    const p = bot.entity ? bot.entity.position : { x: 0, y: 0, z: 0 }
    return {
      health: bot.health, food: bot.food, oxygen: bot.oxygenLevel, inWater: (() => { try { const b = bot.blockAt(bot.entity.position.offset(0, 1.62, 0)); return !!b && (b.name === 'water' || b.name === 'bubble_column') } catch { return false } })(),
      xpLevel: bot.experience ? bot.experience.level : 0,
      xpProgress: bot.experience ? bot.experience.progress : 0,
      pos: { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) },
      goal: bot.museGoal || '',
      goalDisplay: bot.museGoalDisplay || null, // HUD_GOAL_HIERARCHY_V1 structured Main/Stage/Current/Step/Pending
      advancements: bot.museAdvancements || null,
      digging: bot.museDigging ? { x: bot.museDigging.x, y: bot.museDigging.y, z: bot.museDigging.z, name: bot.museDigging.name,
        progress: Math.min(1, (Date.now() - bot.museDigging.startedAt) / Math.max(1, bot.museDigging.durationMs)) } : null,
      yaw: bot.entity ? bot.entity.yaw : null, pitch: bot.entity ? bot.entity.pitch : null,
      heldSlot: bot.quickBarSlot,
      hotbar: slots,
      slots: allSlots,
      offhand: bot.museOffhand || null,
      biome,
      inventory: inv,
      timeOfDay: bot.time ? bot.time.timeOfDay : null,
      survivalDays: bot.museSurvival ? bot.museSurvival.survivalDays : null, worldDay: bot.museSurvival ? bot.museSurvival.worldDay : (bot.time ? Math.floor(bot.time.age / 24000) + 1 : null), playDays: bot.museSurvival ? bot.museSurvival.playDays : null, // SURVIVED_CURRENT_LIFE_V1:單條命存活天數,死亡歸零;playDays累積遊玩天數
      firstPersonDefault: firstPersonState, viewers: sockets.length, maxViewers: MAX_VIEWERS
    }
  }
  app.get(prefix + '/view-mode', (req, res) => {
    res.json({ firstPerson: firstPersonState, mode: firstPersonState ? 'first-person' : 'third-person' })
  })
  app.get(prefix + '/toggle-view', (req, res) => {
    firstPersonState = !firstPersonState
    console.log('[viewer] default view switched to', firstPersonState ? 'First person' : 'Third person')
    res.json({ firstPerson: firstPersonState, mode: firstPersonState ? 'first-person' : 'third-person' })
  })
  app.get(prefix + '/status.json', (req, res) => res.json(statusData()))

  // [彈幕] 觀眾留言：只儲存與廣播給其他觀眾，絕不傳給 bot、不控制遊戲
  const dmFs = require('fs')
  const DM_FILE = '/srv/minecraft/bot/danmaku.jsonl'
  const DM_MAX_LEN = 60
  const DM_BANNED = ['Fuck your mother','fuck you','Damn it','Damn it','Fuck','Fucking annoying','Moron','Idiot','fuck','shit','bitch','nigger','porn','gambling','Casino','Add on Line','Add on Line','DM me','http://','https://','www.','.com','.tw','.net','discord.gg','t.me/']
  const dmRecent = []
  try {
    const lines = dmFs.readFileSync(DM_FILE, 'utf8').trim().split('\n').slice(-50)
    for (const l of lines) { try { dmRecent.push(JSON.parse(l)) } catch (e) {} }
  } catch (e) {}
  const dmRate = new Map() // ip -> [timestamps]
  function dmClean (s, max) {
    return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, max)
  }
  const dmGlobal = []
  app.post(prefix + '/danmaku', express.json({ limit: '2kb' }), (req, res) => {
    const ip = req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '?'
    const now = Date.now()
    while (dmGlobal.length && now - dmGlobal[0] > 60000) dmGlobal.shift()
    if (dmGlobal.length >= 60) return res.status(429).json({ ok: false, error: 'Chat too lively, post later' })
    // cookie 識別防出口 IP 輪替繞過頻率限制
    let dmId = ((req.headers.cookie || '').match(/dm_id=([a-z0-9]{8,32})/) || [])[1]
    if (!dmId) {
      dmId = Math.random().toString(36).slice(2, 14)
      res.setHeader('Set-Cookie', 'dm_id=' + dmId + '; Path=/; Max-Age=31536000; SameSite=Lax')
    }
    const rateKey = dmId // cookie為主鍵，IP輪替繞不過；IP另計
    const hits = (dmRate.get(rateKey) || []).filter(t => now - t < 60000)
    const ipHits = (dmRate.get('ip:' + ip) || []).filter(t => now - t < 60000)
    if (ipHits.length >= 20) return res.status(429).json({ ok: false, error: 'At most 10 per minute' })
    if (hits.length && now - hits[hits.length - 1] < 3000) return res.status(429).json({ ok: false, error: 'Too fast, post again in 3 seconds' })
    if (hits.length >= 10) return res.status(429).json({ ok: false, error: 'At most 10 per minute' })
    const text = dmClean(req.body && req.body.text, DM_MAX_LEN)
    const name = dmClean(req.body && req.body.name, 16) || 'viewer'
    if (!text) return res.status(400).json({ ok: false, error: 'comment cannot be blank' })
    const lower = text.toLowerCase()
    if (DM_BANNED.some(w => lower.includes(w))) return res.status(400).json({ ok: false, error: 'comment contains disallowed content' })
    hits.push(now); dmRate.set(rateKey, hits); ipHits.push(now); dmRate.set('ip:' + ip, ipHits); dmGlobal.push(now)
    if (dmRate.size > 500) for (const [k, v] of dmRate) if (!v.length || now - v[v.length - 1] > 120000) dmRate.delete(k)
    const msg = { ts: now, name, text }
    dmRecent.push(msg); if (dmRecent.length > 50) dmRecent.shift()
    try {
      dmFs.appendFileSync(DM_FILE, JSON.stringify(msg) + '\n')
      const st = dmFs.statSync(DM_FILE)
      if (st.size > 5 * 1024 * 1024) { // 5MB 輪替，保留最近一半供審計分析
        const keep = dmFs.readFileSync(DM_FILE, 'utf8').split('\n').slice(-2000).join('\n')
        dmFs.writeFileSync(DM_FILE, keep)
      }
    } catch (e) { console.log('[chat] Save failed', e.message) }
    io.emit('danmaku', msg)
    res.json({ ok: true, msg })
  })
  app.get(prefix + '/danmaku.json', (req, res) => {
    const since = Number(req.query.since || 0)
    res.json({ messages: dmRecent.filter(m => m.ts > since) })
  })

  // [Muse patch] 真實客戶端 HLS 串流（同 port 3007，觀眾上限保護）
  const streamIps = new Map()
  app.use(prefix + '/stream', (req, res, next) => {
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '?'
    const now = Date.now()
    for (const [k, t] of streamIps) if (now - t > 30000) streamIps.delete(k)
    if (!streamIps.has(ip) && streamIps.size >= 20) return res.status(503).send('full')
    streamIps.set(ip, now)
    res.setHeader('Cache-Control', req.path.endsWith('.m3u8') ? 'no-cache' : 'public, max-age=30')
    next()
  }, express.static('/srv/minecraft/bot/stream'))
  // MuseCam supervisor 自動啟動（已在跑就不重複）
  try {
    const fs = require('fs')
    const pidFile = '/srv/minecraft/cam/supervisor.pid'
    let alive = false
    try { const pid = Number(fs.readFileSync(pidFile, 'utf8')); process.kill(pid, 0); alive = true } catch (e) {}
    if (!alive && process.env.CAM_AUTOSTART !== '0') {
      const child = require('child_process').spawn('/bin/sh', ['/srv/minecraft/cam/start-cam.sh'],
        { detached: true, stdio: 'ignore', env: { HOME: '$HOME', PATH: '/usr/local/bin:/usr/bin:/bin' } })
      fs.writeFileSync(pidFile, String(child.pid))
      child.unref()
      console.log('[cam] MuseCam supervisor started pid', child.pid)
    }
  } catch (e) { console.log('[cam] autostart failed', e.message) }

  // 靜態資源長快取（首次載入改善）；index.html 不快取確保拿到新 HUD
  app.use((req, res, next) => {
    if (/\.(png|js|json)$/.test(req.path) && !req.path.endsWith('/status.json')) {
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable')
    } else if (req.path === '/' || req.path.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache')
    }
    next()
  })
  const { setupRoutes } = require('./common')
  setupRoutes(app, prefix)

  const sockets = []
  const MAX_VIEWERS = Number(process.env.MAX_VIEWERS || 20)
  const MAX_PER_IP = Number(process.env.MAX_PER_IP || 3)
  const ipCounts = {}
  let approxBytesOut = 0
  setInterval(() => {
    console.log(`[viewer usage] online viewers=${sockets.length}/${MAX_VIEWERS} cumulative approx outbound=${(approxBytesOut/1048576).toFixed(1)}MB`)
  }, 300000)
  const primitives = {}

  bot.viewer = new EventEmitter()

  bot.viewer.erase = (id) => {
    delete primitives[id]
    for (const socket of sockets) socket.emit('primitive', { id })
  }
  bot.viewer.drawBoxGrid = (id, start, end, color = 'aqua') => {
    primitives[id] = { type: 'boxgrid', id, start, end, color }
    for (const socket of sockets) socket.emit('primitive', primitives[id])
  }
  bot.viewer.drawLine = (id, points, color = 0xff0000) => {
    primitives[id] = { type: 'line', id, points, color }
    for (const socket of sockets) socket.emit('primitive', primitives[id])
  }
  bot.viewer.drawPoints = (id, points, color = 0xff0000, size = 5) => {
    primitives[id] = { type: 'points', id, points, color, size }
    for (const socket of sockets) socket.emit('primitive', primitives[id])
  }

  io.on('connection', (socket) => {
    // HUD 專用連線：只送 status，不建立 WorldView（省區塊流量）
    if (socket.handshake.query && socket.handshake.query.hud === '1') {
      const send = () => socket.emit('muse-status', statusData())
      send()
      const timer = setInterval(send, 500)
      socket.on('disconnect', () => clearInterval(timer))
      return
    }
    const ip = (socket.handshake.headers['cf-connecting-ip'] ||
      (socket.handshake.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
      socket.handshake.address || 'unknown')
    if (sockets.length >= MAX_VIEWERS || (ipCounts[ip] || 0) >= MAX_PER_IP) {
      console.log('[viewer] Rejecting new viewer (full or too many from same IP) current', sockets.length)
      socket.emit('muse-full', { viewers: sockets.length, maxViewers: MAX_VIEWERS })
      setTimeout(() => socket.disconnect(true), 500)
      return
    }
    ipCounts[ip] = (ipCounts[ip] || 0) + 1
    socket.emit('version', bot.version)
    sockets.push(socket)

    // 每位觀眾各自的視角：cookie muse_view 優先，否則用預設
    const cookie = (socket.handshake.headers && socket.handshake.headers.cookie) || ''
    const m = cookie.match(/muse_view=(first|third)/)
    const socketFirstPerson = true // 永遠帶 pitch，視角由 client 本機瞬間切換

    const effectiveViewDistance = sockets.length > 15 ? Math.min(viewDistance, 4) : viewDistance // 人多時降視距省流量
    const worldView = new WorldView(bot.world, effectiveViewDistance, bot.entity.position, socket)
    worldView.init(bot.entity.position)

    worldView.on('blockClicked', (block, face, button) => {
      bot.viewer.emit('blockClicked', block, face, button)
    })

    for (const id in primitives) socket.emit('primitive', primitives[id])

    function botPosition () {
      const packet = { pos: bot.entity.position, yaw: bot.entity.yaw, addMesh: true }
      if (socketFirstPerson) packet.pitch = bot.entity.pitch
      approxBytesOut += 120
      socket.emit('position', packet)
      worldView.updatePosition(bot.entity.position)
    }

    bot.on('move', botPosition)
    worldView.listenToBot(bot)
    socket.on('disconnect', () => {
      ipCounts[ip] = Math.max(0, (ipCounts[ip] || 1) - 1)
      bot.removeListener('move', botPosition)
      worldView.removeListenersFromBot(bot)
      sockets.splice(sockets.indexOf(socket), 1)
    })
  })

  http.listen(port, process.env.VIEWER_HOST || undefined, () => {
    console.log(`Prismarine viewer web server running on *:${port}`)
  })

  bot.viewer.close = () => {
    http.close()
    for (const socket of sockets) socket.disconnect()
  }
}
