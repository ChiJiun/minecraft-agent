const EventEmitter = require('events')
const { WorldView } = require('../viewer')

module.exports = (bot, { viewDistance = 6, firstPerson = false, port = 3000, prefix = '' }) => {
  const express = require('express')

  const app = express()
  const http = require('http').createServer(app)

  const io = require('socket.io')(http, { path: prefix + '/socket.io', transports: ['websocket', 'polling'] })

  // [Duet patch] 視角切換 + HUD status
  // 預設模式（全域）由啟動參數決定；每位觀眾可用 cookie duet_view=first|third 各自切換
  let firstPersonState = firstPerson
  function statusData () {
    const slots = []
    for (let i = 36; i <= 44; i++) {
      const it = bot.inventory ? bot.inventory.slots[i] : null
      slots.push(it ? { name: it.name, count: it.count } : null)
    }
    const inv = {}
    if (bot.inventory) for (const i of bot.inventory.items()) inv[i.name] = (inv[i.name] || 0) + i.count
    const p = bot.entity ? bot.entity.position : { x: 0, y: 0, z: 0 }
    return {
      health: bot.health, food: bot.food, oxygen: bot.oxygenLevel, inWater: (() => { try { const b = bot.blockAt(bot.entity.position.offset(0, 1.62, 0)); return !!b && (b.name === 'water' || b.name === 'bubble_column') } catch { return false } })(),
      xpLevel: bot.experience ? bot.experience.level : 0,
      xpProgress: bot.experience ? bot.experience.progress : 0,
      pos: { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) },
      goal: bot.duetGoal || '',
      offhand: bot.duetOffhand || null,
      heldSlot: bot.quickBarSlot,
      hotbar: slots,
      inventory: inv,
      timeOfDay: bot.time ? bot.time.timeOfDay : null,
      survivalDays: bot.museSurvival ? bot.museSurvival.survivalDays : null, worldDay: bot.museSurvival ? bot.museSurvival.worldDay : (bot.time ? Math.floor(bot.time.age / 24000) + 1 : null), playDays: bot.museSurvival ? bot.museSurvival.playDays : null, // SURVIVED_CURRENT_LIFE_V1:單條命存活天數,死亡歸零;playDays累積遊玩天數
      advancements: bot.museAdvancements ? { done: bot.museAdvancements.done || [], doneCount: bot.museAdvancements.doneCount, total: bot.museAdvancements.total, byTab: bot.museAdvancements.byTab, recent: bot.museAdvancements.recent } : null, // ADV_PANEL_COUNT_V1:成就面板計數資料來源(原status無此欄,面板永遠fallback 6)
      firstPersonDefault: firstPersonState, viewers: sockets.length, maxViewers: MAX_VIEWERS
    }
  }
  app.get(prefix + '/view-mode', (req, res) => {
    res.json({ firstPerson: firstPersonState, mode: firstPersonState ? 'first-person' : 'third-person' })
  })
  app.get(prefix + '/toggle-view', (req, res) => {
    firstPersonState = !firstPersonState
    console.log('[viewer] 預設視角切換為', firstPersonState ? '第一人稱' : '第三人稱')
    res.json({ firstPerson: firstPersonState, mode: firstPersonState ? 'first-person' : 'third-person' })
  })
  app.get(prefix + '/status.json', (req, res) => res.json(statusData()))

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
    console.log(`[viewer用量] 線上觀眾=${sockets.length}/${MAX_VIEWERS} 累計約出站=${(approxBytesOut/1048576).toFixed(1)}MB`)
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
      const send = () => socket.emit('duet-status', statusData())
      send()
      const timer = setInterval(send, 500)
      socket.on('disconnect', () => clearInterval(timer))
      return
    }
    const ip = (socket.handshake.headers['cf-connecting-ip'] ||
      (socket.handshake.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
      socket.handshake.address || 'unknown')
    if (sockets.length >= MAX_VIEWERS || (ipCounts[ip] || 0) >= MAX_PER_IP) {
      console.log('[viewer] 拒絕新觀眾（已滿或同IP過多）目前', sockets.length)
      socket.emit('duet-full', { viewers: sockets.length, maxViewers: MAX_VIEWERS })
      setTimeout(() => socket.disconnect(true), 500)
      return
    }
    ipCounts[ip] = (ipCounts[ip] || 0) + 1
    socket.emit('version', bot.version)
    sockets.push(socket)

    // 每位觀眾各自的視角：cookie duet_view 優先，否則用預設
    const cookie = (socket.handshake.headers && socket.handshake.headers.cookie) || ''
    const m = cookie.match(/duet_view=(first|third)/)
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

  http.listen(port, () => {
    console.log(`Prismarine viewer web server running on *:${port}`)
  })

  bot.viewer.close = () => {
    http.close()
    for (const socket of sockets) socket.disconnect()
  }
}
