// Muse Minecraft 渲染資料錄製器 v1
// 連本機 viewer socket (127.0.0.1:3008)，錄區塊/實體/位置/方塊更新/彈幕/狀態，
// 未來離線餵回 viewer client 從零重渲染。不是影片。
// 分段 10 分鐘 gzip；區塊以內容 hash 去重存 chunks/；配額滾動刪最舊分段。
const { io } = require('socket.io-client')
const fs = require('fs')
const zlib = require('zlib')
const crypto = require('crypto')
const http = require('http')

const BASE = process.env.REPLAY_DIR || '/srv/minecraft/replay'
const SEG_DIR = BASE + '/segments'
const CHUNK_DIR = BASE + '/chunks'
const QUEUE_DIR = BASE + '/upload-queue'
const SEG_MS = Number(process.env.SEGMENT_MS || 600000)
const QUOTA = Number(process.env.QUOTA_BYTES || 1200 * 1024 * 1024) // 1.2GB 滾動
for (const d of [SEG_DIR, CHUNK_DIR, QUEUE_DIR]) fs.mkdirSync(d, { recursive: true })

let gz = null, ws = null, segStart = 0, segName = '', segEvents = 0, lastDeaths = null, lastAdv = null
const lastEntity = new Map()
const seenEntity = new Set()
let botPos = null

function openSegment () {
  segStart = Date.now()
  segName = new Date(segStart).toISOString().replace(/[:.]/g, '-')
  gz = zlib.createGzip({ level: 6 })
  ws = fs.createWriteStream(`${SEG_DIR}/${segName}.jsonl.gz`)
  gz.pipe(ws)
  segEvents = 0
  write('meta', { startedAt: new Date(segStart).toISOString(), format: 'replay-v1', version: '1.21.4' })
  console.log('[replay] segment', segName)
}
function write (ev, data) {
  if (!gz) return
  gz.write(JSON.stringify({ t: Date.now() - segStart, ev, data }) + '\n')
  segEvents++
}
function closeSegment () {
  if (!gz) return
  const name = segName; const events = segEvents; const g = gz; gz = null
  g.end()
  ws.on('finish', () => {
    const file = `${SEG_DIR}/${name}.jsonl.gz`
    let size = 0; try { size = fs.statSync(file).size } catch (e) {}
    // 上傳佇列 manifest（Google Drive 未連接，只排隊不假裝上傳）
    fs.writeFileSync(`${QUEUE_DIR}/${name}.json`, JSON.stringify({ file, size, events, status: 'pending-drive-not-connected', queuedAt: new Date().toISOString() }))
    console.log('[replay] closed', name, size, 'bytes', events, 'events')
    enforceQuota()
  })
}
function dirSize (dir) {
  let s = 0
  for (const f of fs.readdirSync(dir)) { try { s += fs.statSync(dir + '/' + f).size } catch (e) {} }
  return s
}
function enforceQuota () {
  let total = dirSize(SEG_DIR) + dirSize(CHUNK_DIR)
  if (total <= QUOTA) return
  const segs = fs.readdirSync(SEG_DIR).filter(f => f.endsWith('.gz')).sort()
  for (const f of segs) {
    if (total <= QUOTA) break
    const p = SEG_DIR + '/' + f
    try { total -= fs.statSync(p).size; fs.unlinkSync(p); console.log('[replay] quota delete', f) } catch (e) {}
  }
}
setInterval(() => { closeSegment(); openSegment() }, SEG_MS)

function onChunk (data) {
  // 區塊去重：內容 hash 存一次，分段只記參照
  const hash = crypto.createHash('sha256').update(data.chunk).digest('hex').slice(0, 24)
  const p = `${CHUNK_DIR}/${hash}.gz`
  if (!fs.existsSync(p)) fs.writeFileSync(p, zlib.gzipSync(Buffer.from(data.chunk), { level: 6 }))
  write('loadChunk', { x: data.x, z: data.z, chunkHash: hash })
}
function onEntity (data) {
  if (data.delete) { seenEntity.delete(data.id); return write('entity', data) }
  if (!data.pos) return
  const now = Date.now()
  if (now - (lastEntity.get(data.id) || 0) < 200) return // 5Hz 節流，插值重渲染
  lastEntity.set(data.id, now)
  const p = data.pos
  const pos = [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100, Math.round(p.z * 100) / 100]
  if (seenEntity.has(data.id)) write('entity', { id: data.id, pos, yaw: data.yaw, pitch: data.pitch })
  else { seenEntity.add(data.id); write('entity', { id: data.id, name: data.name, username: data.username, pos, w: data.width, h: data.height }) }
}

function connect () {
  const socket = io('http://127.0.0.1:3008', { transports: ['websocket'], reconnection: true, reconnectionDelay: 3000 })
  socket.on('connect', () => console.log('[replay] connected viewer socket'))
  socket.on('version', v => write('version', v))
  socket.on('position', d => { botPos = d.pos; write('position', d) })
  socket.on('loadChunk', onChunk)
  socket.on('unloadChunk', d => write('unloadChunk', d))
  socket.on('blockUpdate', d => write('blockUpdate', d))
  socket.on('entity', onEntity)
  socket.on('primitive', d => write('primitive', d))
  socket.on('danmaku', d => { write('danmaku', d); index('danmaku', d) })
  socket.on('disconnect', () => console.log('[replay] disconnected, will reconnect'))
}
function index (type, data) {
  fs.appendFileSync(BASE + '/index.jsonl', JSON.stringify({ ts: new Date().toISOString(), type, segment: segName, data }) + '\n')
}
// 狀態 1Hz：死亡/成就變化進索引
setInterval(() => {
  http.get('http://127.0.0.1:3008/status.json', res => {
    let b = ''; res.on('data', c => b += c); res.on('end', () => {
      try {
        const s = JSON.parse(b)
        write('status', { health: s.health, food: s.food, pos: s.pos, goal: s.goal, timeOfDay: s.timeOfDay, deaths: s.deaths, advancements: s.advancements, heldSlot: s.heldSlot, hotbar: s.hotbar })
        if (lastDeaths !== null && s.deaths > lastDeaths) index('death', { deaths: s.deaths, pos: s.pos })
        const adv = s.advancements && (s.advancements.done ?? s.advancements.count)
        if (lastAdv !== null && adv > lastAdv) index('advancement', { done: adv })
        lastDeaths = s.deaths; lastAdv = adv
      } catch (e) {}
    })
  }).on('error', () => {})
}, 1000)

openSegment()
connect()
process.on('SIGTERM', () => { closeSegment(); setTimeout(() => process.exit(0), 500) })
