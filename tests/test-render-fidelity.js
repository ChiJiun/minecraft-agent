// RENDER_FIDELITY_V1: 絲滑模式 mesh 產生器（src/viewer/render-fidelity/worker-src）對齊原版 1.21.4：
// 每頂點天空光/方塊光、原版面向明暗 (上1 下0.5 南北0.8 東西0.6)、AO 曲線 (1/0.8/0.6/0.4)、
// 1.21.4 生態域染色、y<0 也有 mesh。另檢查前端模組有載入順序與原版公式。
'use strict'
const assert = require('assert'); const fs = require('fs'); const path = require('path'); const Module = require('module')
const ROOT = path.join(__dirname, '..')
const RF = path.join(ROOT, 'src/viewer/render-fidelity')
// worker 打包時 minecraft-data 用 bot（mineflayer）那份；測試照做
let MCDATA
try { MCDATA = path.dirname(require.resolve('minecraft-data/package.json', { paths: [path.dirname(require.resolve('mineflayer/package.json'))] })) } catch (e) { MCDATA = path.dirname(require.resolve('minecraft-data/package.json')) }
const origResolve = Module._resolveFilename
Module._resolveFilename = function (req, ...rest) { return origResolve.call(this, req === 'minecraft-data' ? MCDATA : req, ...rest) }

// worker-src 引用 prismarine-viewer 原本的 viewer/lib 檔案：組一個暫存資料夾
const os = require('os')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-test-'))
const PVLIB = path.join(path.dirname(require.resolve('prismarine-viewer/package.json')), 'viewer/lib')
for (const f of fs.readdirSync(PVLIB)) if (f.endsWith('.js') || f.endsWith('.json')) fs.copyFileSync(path.join(PVLIB, f), path.join(tmp, f))
for (const f of ['models.js', 'world.js']) fs.copyFileSync(path.join(RF, 'worker-src', f), path.join(tmp, f))
fs.copyFileSync(path.join(RF, 'tints-1.21.4.json'), path.join(tmp, 'tints-1.21.4.json'))
// 讓暫存檔的 require 找得到 repo 的 node_modules
process.env.NODE_PATH = path.join(ROOT, 'node_modules'); Module._initPaths()

const registry = require(MCDATA)('1.21.4')
const Chunk = require('prismarine-chunk')(registry)
const { Vec3 } = require('vec3')
const { World } = require(path.join(tmp, 'world.js'))
const { getSectionGeometry } = require(path.join(tmp, 'models.js'))
const blocksStates = JSON.parse(fs.readFileSync(path.join(path.dirname(require.resolve('prismarine-viewer/package.json')), 'public/blocksStates/1.21.4.json'), 'utf8'))

// 一個 column：y=64 一層石頭平台，平台上 (5,65,5) 一顆石頭做 AO；y=-20 一顆深板岩；(10,65,10) 橡樹葉
const S = (n) => registry.blocksByName[n].defaultState
const col = new Chunk({ minY: -64, worldHeight: 384 })
const p = (x, y, z) => new Vec3(x, y, z)
for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
  col.setBlockStateId(p(x, 64, z), S('stone'))
  for (let y = -64; y < 320; y++) col.setSkyLight(p(x, y, z), y > 64 ? 15 : 0)
}
col.setBlockStateId(p(5, 65, 5), S('stone'))
col.setBlockStateId(p(10, 65, 10), registry.blocksByName.oak_leaves.minStateId) // persistent 等狀態不影響染色
col.setBlockStateId(p(3, -20, 3), S('deepslate'))
col.setSkyLight(p(3, -19, 3), 0); col.setBlockLight(p(3, -19, 3), 7) // 深板岩上方方塊光 7
const forest = registry.biomesByName.forest.id
for (let x = 0; x < 16; x += 4) for (let z = 0; z < 16; z += 4) for (let y = -64; y < 320; y += 4) col.setBiome(p(x, y, z), forest)

const world = new World('1.21.4')
// 四周也放 column（空的、全亮）讓 5x5 染色混合與鄰格查詢有資料
for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) {
  if (cx === 0 && cz === 0) { world.addColumn(0, 0, col.toJson()); continue }
  const c = new Chunk({ minY: -64, worldHeight: 384 })
  for (let x = 0; x < 16; x += 4) for (let z = 0; z < 16; z += 4) for (let y = -64; y < 320; y += 4) c.setBiome(p(x, y, z), forest)
  world.addColumn(cx * 16, cz * 16, c.toJson())
}

// 找出某個方塊（中心點）某一面（法線）的 4 個頂點；每個面是連續 4 個頂點
function face (g, cx, cy, cz, nx, ny, nz) {
  const fx = cx + nx * 0.5; const fy = cy + ny * 0.5; const fz = cz + nz * 0.5
  for (let q = 0; q < g.positions.length / 3; q += 4) {
    if (g.normals[q * 3] !== nx || g.normals[q * 3 + 1] !== ny || g.normals[q * 3 + 2] !== nz) continue
    const vs = []
    for (let i = q; i < q + 4; i++) {
      vs.push({ x: g.positions[i * 3] + g.sx, y: g.positions[i * 3 + 1] + g.sy, z: g.positions[i * 3 + 2] + g.sz, c: [g.colors[i * 3], g.colors[i * 3 + 1], g.colors[i * 3 + 2]], l: [g.light[i * 2], g.light[i * 2 + 1]] })
    }
    const m = (k) => vs.reduce((a, v) => a + v[k], 0) / 4
    if (Math.abs(m('x') - fx) < 1e-4 && Math.abs(m('y') - fy) < 1e-4 && Math.abs(m('z') - fz) < 1e-4) return vs
  }
  return []
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.011, `${msg}: ${a} ≠ ${b}`)

const g = getSectionGeometry(0, 64, 0, world, blocksStates)
assert.ok(g.light instanceof Float32Array && g.light.length === g.positions.length / 3 * 2, 'light attribute: vec2 per vertex')

// 平台頂面 (8.5, 64.5, 8.5)，周圍空曠：明暗 1、AO 1、天空光 15
const top = face(g, 8.5, 64.5, 8.5, 0, 1, 0).filter(v => v.y === 65)
assert.strictEqual(top.length, 4, 'top face has 4 verts')
for (const v of top) { near(v.c[0], 1, 'open top face shade×ao'); near(v.l[0], 1, 'sky light 15/15'); near(v.l[1], 0, 'block light 0') }

// 石頭 (5,65,5) 側面：東西 0.6、南北 0.8、底面不畫（被平台擋）
const east = face(g, 5.5, 65.5, 5.5, 1, 0, 0).filter(v => v.x === 6)
const north = face(g, 5.5, 65.5, 5.5, 0, 0, -1).filter(v => v.z === 5)
assert.strictEqual(east.length, 4); assert.strictEqual(north.length, 4)
// 側面上緣頂點沒被擋：AO=1；下緣貼地：原版 AO 曲線一側被擋 → (1+1+0.2+... ) 實際值 0.8 或 0.6
const eTop = east.filter(v => v.y === 66); const eBot = east.filter(v => v.y === 65)
for (const v of eTop) near(v.c[0], 0.6, 'east face shade 0.6')
for (const v of north.filter(v => v.y === 66)) near(v.c[0], 0.8, 'north face shade 0.8')
for (const v of eBot) assert.ok(v.c[0] < 0.6 - 0.05, 'east face bottom edge darker by AO')

// 平台頂面緊貼石頭的頂點：一側被擋 → AO 0.8（原版 (1+1+0.2+1)/4 = 0.8）；兩側＋角 → 0.4
const aoVerts = face(g, 6.5, 64.5, 5.5, 0, 1, 0).filter(v => v.y === 65 && v.x === 6)
assert.ok(aoVerts.length === 2, 'verts next to the stone')
for (const v of aoVerts) near(v.c[0], 0.8, 'vanilla AO one side')
const aoLevels = new Set()
for (const v of face(g, 4.5, 64.5, 4.5, 0, 1, 0).concat(face(g, 6.5, 64.5, 6.5, 0, 1, 0)).filter(v => v.y === 65)) aoLevels.add(v.c[0].toFixed(2))
assert.ok([...aoLevels].every(a => ['1.00', '0.80', '0.60', '0.40'].includes(a)), 'AO levels only 1/0.8/0.6/0.4, got ' + [...aoLevels])

// 1.21.4 森林葉子色 #59AE30（舊 viewer 用 1.16.2 表，新版生態域會變預設色）
const leafTop = face(g, 10.5, 65.5, 10.5, 0, 1, 0).filter(v => v.y === 66)
assert.ok(leafTop.length >= 4, 'leaves top face')
near(leafTop[0].c[0], 0x59 / 255, 'forest foliage r'); near(leafTop[0].c[1], 0xAE / 255, 'forest foliage g'); near(leafTop[0].c[2], 0x30 / 255, 'forest foliage b')

// y<0：舊 viewer 主執行緒只派 y=0..255，worker 也用錯誤的 section 索引；新版要能產生 mesh 且有方塊光
const gd = getSectionGeometry(0, -32, 0, world, blocksStates)
const ds = face(gd, 3.5, -19.5, 3.5, 0, 1, 0).filter(v => v.y === -19)
assert.strictEqual(ds.length, 4, 'deepslate top face at y=-20 is meshed')
for (const v of ds) { near(v.l[1], 7 / 15, 'block light 7 below y=0'); near(v.l[0], 0, 'no sky light') }

// worker.js：額外 section（y<0 / y≥256）自己派工、light buffer 一起 transfer
const workerSrc = fs.readFileSync(path.join(RF, 'worker-src/worker.js'), 'utf8')
assert.ok(/flushPendingColumns/.test(workerSrc) && /geometry\.light\.buffer/.test(workerSrc), 'worker handles extra sections + transfers light')

// 前端：68 在 70 前、在 index.js 前；原版公式
const manifest = fs.readFileSync(path.join(ROOT, 'src/frontend/MANIFEST.txt'), 'utf8').split('\n').map(s => s.trim())
assert.ok(manifest.indexOf('src/js/68-vanilla-render.js.html') !== -1 && manifest.indexOf('src/js/68-vanilla-render.js.html') < manifest.indexOf('src/js/70-fidelity-steve.js.html'), 'MANIFEST order')
const fe = fs.readFileSync(path.join(ROOT, 'src/frontend/js/68-vanilla-render.js.html'), 'utf8')
const js = fe.replace(/^\s*<script>/, '').replace(/<\/script>\s*$/, '')
const sandbox = { window: {}, Worker: undefined }
new Function('window', 'Worker', js)(sandbox.window, undefined)
const V = sandbox.window.__museVanilla
near(V.celestialAngle(6000), 0, 'noon celestial angle'); near(V.celestialAngle(18000), 0.5, 'midnight')
near(V.skyDarken(0), 1, 'noon sky darken'); near(V.skyDarken(0.5), 0.2, 'night sky darken')
const plains = V.skyAndFog(6000, 'plains', 32).sky
near(plains[0], 0x78 / 255, 'plains sky r'); near(plains[1], 0xA7 / 255, 'plains sky g'); near(plains[2], 0xFF / 255, 'plains sky b')
const fullSky = V.lightmap(1, 0, { skyFactor: 1, blockFactor: 1.5, ambient: 0, gamma: 0.5, skyLightColor: [1, 1, 1] })
assert.ok(fullSky.every(c => c > 0.975 && c < 0.99), 'full sky light at noon ≈ 0.98 (vanilla)')
const dark = V.lightmap(0, 0, { skyFactor: 1, blockFactor: 1.5, ambient: 0, gamma: 0.5, skyLightColor: [1, 1, 1] })
assert.ok(dark.every(c => c > 0.09 && c < 0.11), 'light 0 at brightness 50% ≈ 0.10 (vanilla)')
const fog = V.terrainFog(5); assert.strictEqual(fog.far, 80); assert.strictEqual(fog.near, 72)

fs.rmSync(tmp, { recursive: true, force: true })
console.log('RENDER_FIDELITY_V1 PASS')
