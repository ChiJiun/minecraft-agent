/* global postMessage self */
// [Muse render-fidelity] prismarine-viewer 1.33 viewer/lib/worker.js 的修改版
// 加上：1.18+ 全高度（y<0 與 y>=256 的 section 主執行緒不會派工，這裡自己補）、light 屬性傳回。

if (!global.self) {
  // If we are in a node environement, we need to fake some env variables
  /* eslint-disable no-eval */
  const r = eval('require') // yeah I know bad spooky eval, booouh
  const { parentPort } = r('worker_threads')
  global.self = parentPort
  global.postMessage = (value, transferList) => { parentPort.postMessage(value, transferList) }
  global.performance = r('perf_hooks').performance
}

const { Vec3 } = require('vec3')
const { World } = require('./world')
const { getSectionGeometry } = require('./models')

let blocksStates = null
let world = null

function sectionKey (x, y, z) {
  return `${x},${y},${z}`
}

const dirtySections = {}

function setSectionDirty (pos, value = true) {
  const x = Math.floor(pos.x / 16) * 16
  const y = Math.floor(pos.y / 16) * 16
  const z = Math.floor(pos.z / 16) * 16
  const chunk = world.getColumn(x, z)
  const key = sectionKey(x, y, z)
  if (!value) {
    delete dirtySections[key]
    postMessage({ type: 'sectionFinished', key })
  } else if (chunk && chunk.sections[Math.floor((y - world.minY(chunk)) / 16)]) {
    dirtySections[key] = value
  } else {
    postMessage({ type: 'sectionFinished', key })
  }
}

// 主執行緒（WorldRenderer）只派 y=0..255 的 section，且依 (sx+sy+sz) mod 4 分給 4 個 worker。
// 從收到的第一個 dirty 推出自己是第幾個 worker，世界高度其餘部分由對應的 worker 自己補派工。
const NUM_WORKERS = 4
let myIndex = -1
const pendingColumns = []
function mod (x, n) { return ((x % n) + n) % n }
function extraSectionYs (chunk) {
  const ys = []
  const minY = world.minY(chunk); const maxY = world.maxY(chunk)
  for (let y = minY; y < maxY; y += 16) if (y < 0 || y >= 256) ys.push(y)
  return ys
}
function markExtra (cx, cz) {
  const chunk = world && world.getColumn(cx, cz)
  if (!chunk) return
  for (const y of extraSectionYs(chunk)) {
    if (mod(cx / 16 + y / 16 + cz / 16, NUM_WORKERS) !== myIndex) continue
    if (chunk.sections[Math.floor((y - world.minY(chunk)) / 16)]) dirtySections[sectionKey(cx, y, cz)] = true
  }
}
function flushPendingColumns () {
  if (myIndex < 0 || !world) return
  while (pendingColumns.length) {
    const [x, z] = pendingColumns.shift()
    markExtra(x, z)
    markExtra(x - 16, z); markExtra(x + 16, z); markExtra(x, z - 16); markExtra(x, z + 16)
  }
}

self.onmessage = ({ data }) => {
  if (data.type === 'version') {
    world = new World(data.version)
  } else if (data.type === 'blockStates') {
    blocksStates = data.json
  } else if (data.type === 'dirty') {
    if (myIndex < 0) myIndex = mod(Math.floor(data.x / 16) + Math.floor(data.y / 16) + Math.floor(data.z / 16), NUM_WORKERS)
    const loc = new Vec3(data.x, data.y, data.z)
    setSectionDirty(loc, data.value)
  } else if (data.type === 'chunk') {
    world.addColumn(data.x, data.z, data.chunk)
    pendingColumns.push([data.x, data.z])
  } else if (data.type === 'unloadChunk') {
    const chunk = world.getColumn(data.x, data.z)
    if (chunk && myIndex >= 0) {
      // 主執行緒卸載只清 y=0..255 的 mesh：送空 geometry 讓它清掉其餘高度的舊 mesh
      for (const y of extraSectionYs(chunk)) {
        if (mod(data.x / 16 + y / 16 + data.z / 16, NUM_WORKERS) !== myIndex) continue
        const key = sectionKey(data.x, y, data.z)
        delete dirtySections[key]
        const empty = { sx: data.x + 8, sy: y + 8, sz: data.z + 8, positions: new Float32Array(0), normals: new Float32Array(0), colors: new Float32Array(0), uvs: new Float32Array(0), light: new Float32Array(0), indices: [] }
        postMessage({ type: 'geometry', key, geometry: empty })
      }
    }
    world.removeColumn(data.x, data.z)
  } else if (data.type === 'blockUpdate') {
    const loc = new Vec3(data.pos.x, data.pos.y, data.pos.z).floored()
    world.setBlockStateId(loc, data.stateId)
  } else if (data.type === 'reset') {
    world = null
    blocksStates = null
    pendingColumns.length = 0
  }
}

setInterval(() => {
  if (world === null || blocksStates === null) return
  flushPendingColumns()
  const sections = Object.keys(dirtySections)

  if (sections.length === 0) return
  // console.log(sections.length + ' dirty sections')

  // const start = performance.now()
  for (const key of sections) {
    let [x, y, z] = key.split(',')
    x = parseInt(x, 10)
    y = parseInt(y, 10)
    z = parseInt(z, 10)
    const chunk = world.getColumn(x, z)
    if (chunk && chunk.sections[Math.floor((y - world.minY(chunk)) / 16)]) {
      delete dirtySections[key]
      const geometry = getSectionGeometry(x, y, z, world, blocksStates)
      const transferable = [geometry.positions.buffer, geometry.normals.buffer, geometry.colors.buffer, geometry.uvs.buffer, geometry.light.buffer]
      postMessage({ type: 'geometry', key, geometry }, transferable)
    }
    postMessage({ type: 'sectionFinished', key })
  }
  // const time = performance.now() - start
  // console.log(`Processed ${sections.length} sections in ${time} ms (${time / sections.length} ms/section)`)
}, 50)
