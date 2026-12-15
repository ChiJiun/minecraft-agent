// [Muse render-fidelity] prismarine-viewer 1.33 viewer/lib/world.js 的修改版（只在瀏覽器 web worker 內跑）
// 加上：光照讀取（天空光/方塊光）、世界高度範圍、生態域名稱查詢、方塊更新後的光照過期修補。
const Chunks = require('prismarine-chunk')
const mcData = require('minecraft-data')
const { Vec3 } = require('vec3')

function columnKey (x, z) {
  return `${x},${z}`
}

function posInChunk (pos) {
  pos = pos.floored()
  pos.x &= 15
  pos.z &= 15
  return pos
}

function isCube (shapes) {
  if (!shapes || shapes.length !== 1) return false
  const shape = shapes[0]
  return shape[0] === 0 && shape[1] === 0 && shape[2] === 0 && shape[3] === 1 && shape[4] === 1 && shape[5] === 1
}

function columnHasLight (column) {
  const s = column.skyLightSections
  if (!s) return false
  for (let i = 0; i < s.length; i++) if (s[i]) return true
  return false
}

const NEIGHBORS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]

class World {
  constructor (version) {
    this.Chunk = Chunks(version)
    this.columns = {}
    this.blockCache = {}
    this.data = mcData(version)
    this.biomeCache = this.data.biomes
    // 方塊更新後 server 送的光照更新 viewer 收不到：記下改過的位置，光照改用鄰格推估
    this.staleLight = new Map()
  }

  addColumn (x, z, json) {
    const chunk = this.Chunk.fromJson(json)
    chunk.__museHasLight = columnHasLight(chunk)
    this.columns[columnKey(x, z)] = chunk
    // 整個 column 重送時光照是新的
    if (this.staleLight.size) {
      for (const k of [...this.staleLight.keys()]) {
        const [sx, , sz] = k.split(',').map(Number)
        if (Math.floor(sx / 16) * 16 === x && Math.floor(sz / 16) * 16 === z) this.staleLight.delete(k)
      }
    }
    return chunk
  }

  removeColumn (x, z) {
    delete this.columns[columnKey(x, z)]
  }

  getColumn (x, z) {
    return this.columns[columnKey(x, z)]
  }

  minY (column) {
    return column && column.minY !== undefined ? column.minY : 0
  }

  maxY (column) {
    return this.minY(column) + (column && column.worldHeight !== undefined ? column.worldHeight : 256)
  }

  setBlockStateId (pos, stateId) {
    const key = columnKey(Math.floor(pos.x / 16) * 16, Math.floor(pos.z / 16) * 16)

    const column = this.columns[key]
    // null column means chunk not loaded
    if (!column) return false

    column.setBlockStateId(posInChunk(pos.floored()), stateId)
    const p = pos.floored()
    this.staleLight.set(`${p.x},${p.y},${p.z}`, true)
    if (this.staleLight.size > 4096) this.staleLight.delete(this.staleLight.keys().next().value)

    return true
  }

  getBlock (pos) {
    const key = columnKey(Math.floor(pos.x / 16) * 16, Math.floor(pos.z / 16) * 16)

    const column = this.columns[key]
    // null column means chunk not loaded
    if (!column) return null

    const loc = pos.floored()
    const locInChunk = posInChunk(loc)
    const stateId = (loc.y < this.minY(column) || loc.y >= this.maxY(column)) ? 0 : column.getBlockStateId(locInChunk)

    if (!this.blockCache[stateId]) {
      const b = column.getBlock(locInChunk)
      b.isCube = isCube(b.shapes)
      this.blockCache[stateId] = b
    }

    const block = this.blockCache[stateId]
    block.position = loc
    block.biome = this.biomeCache[column.getBiome(locInChunk)]
    if (block.biome === undefined) {
      block.biome = this.biomeCache[1]
    }
    return block
  }

  // 生態域名稱（x,y,z 為整數世界座標）；chunk 未載入回傳 null
  getBiomeName (x, y, z) {
    const column = this.columns[columnKey(Math.floor(x / 16) * 16, Math.floor(z / 16) * 16)]
    if (!column) return null
    const b = this.biomeCache[column.getBiome(new Vec3(x & 15, y, z & 15))]
    return b ? b.name : null
  }

  _rawLight (column, x, y, z) {
    if (!column.__museHasLight) return 15 * 16 // server 沒送光照：當作全亮，避免整片黑
    if (y >= this.maxY(column)) return 15 * 16
    if (y < this.minY(column)) return 0
    const p = new Vec3(x & 15, y, z & 15)
    return column.getSkyLight(p) * 16 + column.getBlockLight(p)
  }

  // 回傳 sky*16+block；chunk 未載入回傳 -1
  getLight (x, y, z) {
    const column = this.columns[columnKey(Math.floor(x / 16) * 16, Math.floor(z / 16) * 16)]
    if (!column) return -1
    if (this.staleLight.size && this.staleLight.has(`${x},${y},${z}`)) return this._staleEstimate(x, y, z)
    return this._rawLight(column, x, y, z)
  }

  // 被改過的位置：取六鄰格最大光照 -1（方塊本身發光取 emitLight），近似原版光照傳播
  _staleEstimate (x, y, z) {
    let sky = 0; let blk = 0
    const block = this.getBlock(new Vec3(x, y, z))
    if (block && block.emitLight) blk = block.emitLight
    for (const [dx, dy, dz] of NEIGHBORS) {
      const nx = x + dx; const ny = y + dy; const nz = z + dz
      const column = this.columns[columnKey(Math.floor(nx / 16) * 16, Math.floor(nz / 16) * 16)]
      if (!column || this.staleLight.has(`${nx},${ny},${nz}`)) continue
      const l = this._rawLight(column, nx, ny, nz)
      const s = l >> 4; const b = l & 15
      // 天空光往下傳不衰減（原版 15 直下）
      sky = Math.max(sky, dy === 1 && s === 15 ? 15 : s - 1)
      blk = Math.max(blk, b - 1)
    }
    return Math.max(0, sky) * 16 + Math.max(0, blk)
  }
}

module.exports = { World }
