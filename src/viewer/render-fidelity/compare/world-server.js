// 本機對照用的合成 1.21.4 世界：地形、四種生態域、樹、水池、玻璃、地下火把房、y<0 深板岩房，
// 含正確的天空光/方塊光。用 prismarine-viewer 的 socket 協定送給網頁，取代真正的 bot。
// 用法: node world-server.js <port> <前端 html> <worker.js>
//   GET /scene?name=day|forest|cave|deep|sunset|night 切換鏡頭與時間
'use strict'
const path = require('path')
const http = require('http')
const express = require('express')
const REPO = path.resolve(__dirname, '../../../..')
const reqRepo = (m) => require(require.resolve(m, { paths: [REPO] }))
let mcData
try { mcData = require(require.resolve('minecraft-data', { paths: [path.dirname(require.resolve('mineflayer/package.json', { paths: [REPO] }))] })) } catch (e) { mcData = reqRepo('minecraft-data') }
const registry = mcData('1.21.4')
const Chunk = reqRepo('prismarine-chunk')(registry)
const { Vec3 } = reqRepo('vec3')

const [port, htmlFile, workerFile] = [Number(process.argv[2] || 3101), process.argv[3], process.argv[4]]
const PV_PUBLIC = path.join(path.dirname(require.resolve('prismarine-viewer/package.json', { paths: [REPO] })), 'public')

// ---------- 世界 ----------
const R = 6 // 區塊半徑：x,z ∈ [-96, 96)
const X0 = -R * 16; const SX = R * 32; const Y0 = -64; const SY = 384
const idx = (x, y, z) => ((x - X0) * SX + (z - X0)) * SY + (y - Y0)
const state = new Int32Array(SX * SX * SY)
const inside = (x, y, z) => x >= X0 && x < X0 + SX && z >= X0 && z < X0 + SX && y >= Y0 && y < Y0 + SY
const S = (name, props) => {
  const b = registry.blocksByName[name]
  if (!props) return b.defaultState
  // 依 states 順序算 stateId
  let id = b.minStateId; let mul = 1
  for (let i = b.states.length - 1; i >= 0; i--) {
    const st = b.states[i]
    const vals = st.type === 'bool' ? ['true', 'false'] : st.type === 'int' ? Array.from({ length: st.num_values }, (_, k) => String(k + (st.values ? Number(st.values[0]) : 0))) : st.values
    const want = props[st.name] !== undefined ? String(props[st.name]) : null
    let vi = want == null ? 0 : vals.indexOf(want)
    if (want == null) { const d = b.defaultState - b.minStateId; vi = Math.floor(d / mul) % vals.length }
    id += vi * mul; mul *= vals.length
  }
  return id
}
const B = {
  air: 0, grass: S('grass_block'), dirt: S('dirt'), stone: S('stone'), deepslate: S('deepslate'), bedrock: S('bedrock'),
  water: S('water'), sand: S('sand'), glass: S('glass'), torch: S('torch'), shortGrass: S('short_grass'),
  oakLog: S('oak_log'), oakLeaves: S('oak_leaves', { persistent: true, distance: 1 }),
  birchLog: S('birch_log'), birchLeaves: S('birch_leaves', { persistent: true, distance: 1 }),
  spruceLog: S('spruce_log'), spruceLeaves: S('spruce_leaves', { persistent: true, distance: 1 }),
  cobble: S('cobblestone'), planks: S('oak_planks'), poppy: S('poppy')
}
const set = (x, y, z, s) => { if (inside(x, y, z)) state[idx(x, y, z)] = s }
const get = (x, y, z) => inside(x, y, z) ? state[idx(x, y, z)] : 0

const POND = { x: 14, z: -26, r: 9 }
function height (x, z) {
  const d = Math.hypot(x - POND.x, z - POND.z)
  let h = 66 + 3 * Math.sin(x / 13) + 2.5 * Math.cos(z / 9) + 1.5 * Math.sin((x + z) / 7)
  if (d < POND.r + 4) h = Math.min(h, 60 + Math.max(0, d - POND.r) * 1.5)
  return Math.round(h)
}
const biomeAt = (x, z) => (x < 0 ? (z < 0 ? 'plains' : 'birch_forest') : (z < 0 ? 'forest' : 'taiga'))
const hash = (x, z) => { let h = (x * 374761393 + z * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }

for (let x = X0; x < X0 + SX; x++) {
  for (let z = X0; z < X0 + SX; z++) {
    const h = height(x, z)
    set(x, -64, z, B.bedrock)
    for (let y = -63; y < 0; y++) set(x, y, z, B.deepslate)
    for (let y = 0; y <= h - 4; y++) set(x, y, z, B.stone)
    const nearPond = Math.hypot(x - POND.x, z - POND.z) < POND.r + 2.5
    for (let y = h - 3; y < h; y++) set(x, y, z, nearPond ? B.sand : B.dirt)
    set(x, h, z, nearPond ? B.sand : B.grass)
    for (let y = h + 1; y <= 63; y++) set(x, y, z, B.water)
    if (!nearPond && h >= 64 && hash(x, z) < 0.12) set(x, h + 1, z, hash(z, x) < 0.1 ? B.poppy : B.shortGrass)
  }
}
function tree (x, z, kind) {
  const h = height(x, z)
  if (h < 64) return
  const log = B[kind + 'Log']; const leaves = B[kind + 'Leaves']
  const top = h + (kind === 'spruce' ? 7 : 5)
  for (let y = top - 3; y <= top + 1; y++) {
    const r = kind === 'spruce' ? Math.max(0, Math.round((top + 1 - y) * 0.6)) : (y >= top ? 1 : 2)
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      if (r === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2 && hash(x + dx, z + dz + y) < 0.5) continue
      if (get(x + dx, y, z + dz) === B.air || get(x + dx, y, z + dz) === B.shortGrass) set(x + dx, y, z + dz, leaves)
    }
  }
  if (kind === 'spruce') set(x, top + 2, z, leaves)
  for (let y = h + 1; y < top; y++) set(x, y, z, log)
  set(x, h, z, B.dirt)
}
for (let x = X0 + 4; x < X0 + SX - 4; x += 7) {
  for (let z = X0 + 4; z < X0 + SX - 4; z += 7) {
    const tx = x + Math.floor(hash(x, z) * 4); const tz = z + Math.floor(hash(z, x) * 4)
    const b = biomeAt(tx, tz)
    if (Math.hypot(tx - POND.x, tz - POND.z) < POND.r + 4) continue
    if (Math.abs(tx) < 6 && Math.abs(tz) < 6) continue
    if (b === 'plains' && hash(tx, tz) > 0.12) continue
    tree(tx, tz, b === 'birch_forest' ? 'birch' : b === 'taiga' ? 'spruce' : 'oak')
  }
}
// 玻璃小屋（平原）
{
  const gx = -14; const gz = -14; const gy = height(gx, gz) + 1
  for (let dx = 0; dx < 4; dx++) for (let dz = 0; dz < 4; dz++) for (let dy = 0; dy < 4; dy++) {
    const edge = dx === 0 || dx === 3 || dz === 0 || dz === 3 || dy === 3
    set(gx + dx, gy + dy, gz + dz, edge ? B.glass : B.air)
  }
}
// 地下火把房（封閉，只有火把光）
function room (x0, y0, z0, w, hgt, d, wall) {
  for (let x = x0 - 1; x <= x0 + w; x++) for (let z = z0 - 1; z <= z0 + d; z++) for (let y = y0 - 1; y <= y0 + hgt; y++) {
    const shell = x === x0 - 1 || x === x0 + w || z === z0 - 1 || z === z0 + d || y === y0 - 1 || y === y0 + hgt
    set(x, y, z, shell ? wall : B.air)
  }
  set(x0 + Math.floor(w / 2), y0, z0 + Math.floor(d / 2), B.torch)
}
room(-44, 44, 30, 12, 5, 9, B.stone)
for (let x = -44; x < -32; x += 3) set(x, 44, 30, B.cobble) // 地板一點變化
room(30, -30, 30, 12, 5, 9, B.deepslate)

// ---------- 光照 ----------
const sky = new Uint8Array(state.length); const blk = new Uint8Array(state.length)
const opacityOf = new Map(); const emitOf = new Map()
const blockOfState = (s) => registry.blocksByStateId[s]
function opacity (s) {
  let v = opacityOf.get(s)
  if (v === undefined) { const b = blockOfState(s); v = b ? b.filterLight : 0; opacityOf.set(s, v) }
  return v
}
function emit (s) {
  let v = emitOf.get(s)
  if (v === undefined) { const b = blockOfState(s); v = b ? b.emitLight : 0; emitOf.set(s, v) }
  return v
}
const queue = new Int32Array(state.length)
function propagate (arr, qn) {
  let head = 0; let tail = qn
  const coords = (i) => { const y = i % SY; const r = (i - y) / SY; const z = r % SX; const x = (r - z) / SX; return [x + X0, y + Y0, z + X0] }
  while (head < tail) {
    const i = queue[head++]; const l = arr[i]
    if (l <= 1) continue
    const [x, y, z] = coords(i)
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const nx = x + dx; const ny = y + dy; const nz = z + dz
      if (!inside(nx, ny, nz)) continue
      const j = idx(nx, ny, nz); const op = opacity(state[j])
      if (op >= 15) continue
      const nl = l - Math.max(1, op)
      if (nl > arr[j]) { arr[j] = nl; queue[tail++] = j }
    }
  }
}
{
  let qn = 0
  for (let x = X0; x < X0 + SX; x++) {
    for (let z = X0; z < X0 + SX; z++) {
      let l = 15
      for (let y = Y0 + SY - 1; y >= Y0; y--) {
        const i = idx(x, y, z); const op = opacity(state[i])
        if (op >= 15) l = 0; else if (op > 0) l = Math.max(0, l - op)
        sky[i] = l
        if (l > 0) queue[qn++] = i
      }
    }
  }
  propagate(sky, qn)
  qn = 0
  for (let i = 0; i < state.length; i++) { const e = emit(state[i]); if (e) { blk[i] = e; queue[qn++] = i } }
  propagate(blk, qn)
}

// ---------- 區塊 ----------
const columns = []
for (let cx = -R; cx < R; cx++) {
  for (let cz = -R; cz < R; cz++) {
    const col = new Chunk({ minY: -64, worldHeight: 384 })
    const p = new Vec3(0, 0, 0)
    for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
      const x = cx * 16 + lx; const z = cz * 16 + lz
      for (let y = Y0; y < Y0 + SY; y++) {
        const i = idx(x, y, z)
        p.set(lx, y, lz)
        if (state[i]) col.setBlockStateId(p, state[i])
        col.setSkyLight(p, sky[i])
        if (blk[i]) col.setBlockLight(p, blk[i])
      }
    }
    const bid = registry.biomesByName[biomeAt(cx * 16 + 8, cz * 16 + 8)].id
    for (let lx = 0; lx < 16; lx += 4) for (let lz = 0; lz < 16; lz += 4) for (let y = Y0; y < Y0 + SY; y += 4) {
      p.set(lx, y, lz); col.setBiome(p, registry.biomesByName[biomeAt(cx * 16 + lx, cz * 16 + lz)].id || bid)
    }
    columns.push({ x: cx * 16, z: cz * 16, chunk: col.toJson() })
  }
}

// ---------- 鏡頭 ----------
// prismarine-viewer: yaw 0 看 -z（北），yaw +π/2 看 -x（西）；pitch 正值往上
const eye = (x, z) => height(x, z) + 1
const SCENES = {
  overview: { pos: { x: 0.5, y: 120, z: 0.5 }, yaw: 0, pitch: -1.45, time: 6000 },
  day: { pos: { x: -26.5, y: eye(-27, -2), z: -1.5 }, yaw: -0.55, pitch: -0.12, time: 6000 }, // 平原：玻璃屋、湖
  forest: { pos: { x: 6.5, y: eye(6, -15) + 6, z: -14.5 }, yaw: 2.72, pitch: -0.3, time: 6000 }, // 四種生態域交界
  pond: { pos: { x: 14.5, y: eye(14, -11) + 2, z: -10.5 }, yaw: 0, pitch: -0.35, time: 6000 },
  cave: { pos: { x: -42.5, y: 44, z: 37.5 }, yaw: -0.91, pitch: -0.15, time: 6000 }, // 封閉石頭房，只有火把
  deep: { pos: { x: 32.5, y: -30, z: 37.5 }, yaw: -0.79, pitch: -0.15, time: 6000 }, // y=-30 深板岩房
  sunset: { pos: { x: 2.5, y: eye(2, -2) + 3, z: -2.5 }, yaw: Math.PI / 2, pitch: 0.05, time: 12300 },
  night: { pos: { x: -26.5, y: eye(-27, -2), z: -1.5 }, yaw: -0.55, pitch: -0.12, time: 18000 }
}
let scene = SCENES.day; let sceneName = 'day'

// ---------- 伺服器 ----------
const app = express()
const server = http.createServer(app)
const io = reqRepo('socket.io')(server, { path: '/socket.io' })
app.get('/', (req, res) => res.sendFile(path.resolve(htmlFile)))
app.get('/index.html', (req, res) => res.sendFile(path.resolve(htmlFile)))
app.get('/index.js', (req, res) => res.sendFile(path.join(__dirname, 'out/index.js')))
app.get('/worker.js', (req, res) => res.sendFile(path.resolve(workerFile)))
app.use(express.static(PV_PUBLIC, { index: false }))
app.get('/status.json', (req, res) => res.json({
  pos: scene.pos, yaw: scene.yaw, pitch: scene.pitch, timeOfDay: scene.time,
  biome: biomeAt(Math.floor(scene.pos.x), Math.floor(scene.pos.z)), health: 20, food: 20, digging: false, goal: ''
}))
app.get('/view-mode', (req, res) => res.json({ firstPerson: true }))
app.get('/scene', (req, res) => {
  sceneName = String(req.query.name); scene = SCENES[sceneName] || SCENES.day
  sendPos(io)
  res.json({ scene: sceneName, ...scene })
})
function sendPos (target) {
  for (let k = 0; k < 3; k++) target.emit('position', { pos: scene.pos, yaw: scene.yaw, pitch: scene.pitch, addMesh: false })
}
io.on('connection', (socket) => {
  if (socket.handshake.query && socket.handshake.query.hud) return // HUD 通道不送世界
  socket.emit('version', '1.21.4')
  // 先送鏡頭附近的區塊，跟 viewer 一樣由近到遠
  const c = scene.pos
  const sorted = columns.slice().sort((a, b) => Math.hypot(a.x + 8 - c.x, a.z + 8 - c.z) - Math.hypot(b.x + 8 - c.x, b.z + 8 - c.z))
  const ccx = Math.floor(c.x / 16); const ccz = Math.floor(c.z / 16)
  for (const col of sorted) if (Math.abs(col.x / 16 - ccx) <= 5 && Math.abs(col.z / 16 - ccz) <= 5) socket.emit('loadChunk', col) // bot.js viewDistance 5
  sendPos(socket)
  const t = setInterval(() => sendPos(socket), 200)
  socket.on('disconnect', () => clearInterval(t))
})
server.listen(port, () => console.log(`world-server :${port} html=${htmlFile} worker=${workerFile} columns=${columns.length}`))
