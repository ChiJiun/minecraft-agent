// [Muse render-fidelity] prismarine-viewer 1.33 viewer/lib/models.js 的修改版（只在瀏覽器 web worker 內跑）
// 對照原版 1.21.4 修正：
//  - 生態域染色改用 1.21.4 colormap 算出的表（原本是 1.16.2 表，新生態域退回預設綠），並做原版 5x5 生態域混色
//  - 面向明暗固定值：上 1.0、下 0.5、南北 0.8、東西 0.6（原版 Level.getShade），shade:false 的元素不套
//  - 環境光遮蔽改原版曲線（遮擋方塊亮度 0.2，四點平均：1 / 0.8 / 0.6 / 0.4；原本 1 / 0.75 / 0.5 / 0.25 過暗）
//  - 平滑光照：每個頂點算天空光/方塊光（四點平均，遮擋格取中心光），輸出 light 屬性給前端 lightmap shader
//  - 世界高度改依 chunk 的 minY/worldHeight（1.18+ 的 y<0 不再被當成世界外）
const { Vec3 } = require('vec3')

const tintTable = require('./tints-1.21.4.json')

function tintToGl (tint) {
  const r = (tint >> 16) & 0xff
  const g = (tint >> 8) & 0xff
  const b = tint & 0xff
  return [r / 255, g / 255, b / 255]
}

const TINT = { grass: {}, foliage: {}, water: {} }
for (const kind of Object.keys(TINT)) {
  for (const [name, c] of Object.entries(tintTable[kind])) TINT[kind][name] = tintToGl(c)
}
const TINT_DEFAULT = { grass: tintToGl(tintTable.default.grass), foliage: tintToGl(tintTable.default.foliage), water: tintToGl(tintTable.default.water) }
const TINT_CONSTANT = {}
for (const [name, c] of Object.entries(tintTable.constant)) TINT_CONSTANT[name] = tintToGl(c)
// 紅石線依強度（原版 RedStoneWireBlock.COLORS）
const REDSTONE = []
for (let i = 0; i <= 15; i++) {
  const f = i / 15
  const r = f * 0.6 + (f > 0 ? 0.4 : 0.3)
  const g = Math.max(0, Math.min(1, f * f * 0.7 - 0.5))
  const b = Math.max(0, Math.min(1, f * f * 0.6 - 0.7))
  REDSTONE.push([r, g, b])
}

// 原版 biomeBlendRadius 預設 2（5x5）
const BLEND_RADIUS = 2
function blendedTint (world, kind, x, y, z, cache) {
  const key = kind + ((x & 255) * 65536 + (z & 255) * 256 + ((y >> 2) & 255))
  const hit = cache.get(key)
  if (hit) return hit
  let r = 0; let g = 0; let b = 0; let n = 0
  for (let dz = -BLEND_RADIUS; dz <= BLEND_RADIUS; dz++) {
    for (let dx = -BLEND_RADIUS; dx <= BLEND_RADIUS; dx++) {
      const name = world.getBiomeName(x + dx, y, z + dz)
      if (name === null) continue
      const c = TINT[kind][name] || TINT_DEFAULT[kind]
      r += c[0]; g += c[1]; b += c[2]; n++
    }
  }
  const out = n ? [r / n, g / n, b / n] : TINT_DEFAULT[kind]
  cache.set(key, out)
  return out
}

function blockTint (world, block, cursor, cache) {
  const name = block.name
  if (name === 'redstone_wire') return REDSTONE[parseInt(block.getProperties().power, 10) || 0]
  if (TINT_CONSTANT[name]) return TINT_CONSTANT[name]
  if (name.endsWith('_stem') && !name.startsWith('attached')) {
    const age = parseInt(block.getProperties().age, 10) || 0 // 原版 StemBlock 依 age 漸變
    return [age * 32 / 255, (255 - age * 8) / 255, age * 4 / 255]
  }
  if (name.includes('leaves') || name === 'vine') return blendedTint(world, 'foliage', cursor.x, cursor.y, cursor.z, cache)
  if (name === 'water' || name === 'bubble_column' || name === 'water_cauldron') return blendedTint(world, 'water', cursor.x, cursor.y, cursor.z, cache)
  return blendedTint(world, 'grass', cursor.x, cursor.y, cursor.z, cache)
}

// 原版 Level.getShade：上 1.0、下 0.5、南北 0.8、東西 0.6
function faceShade (dir) {
  if (dir[1] > 0.5) return 1.0
  if (dir[1] < -0.5) return 0.5
  if (Math.abs(dir[0]) > 0.5) return 0.6
  return 0.8
}

// 原版 getShadeBrightness：完整碰撞方塊 0.2（玻璃類 TransparentBlock 例外 1.0）
function aoShade (block) {
  if (!block || !block.isCube) return 1.0
  if (block.name.includes('glass')) return 1.0
  return 0.2
}

// 以 section 為單位的光照快取（座標 sx-2..sx+17）
function makeLightCache (sx, sy, sz, world) {
  const arr = new Int16Array(20 * 20 * 20).fill(-2)
  return function lightAt (x, y, z) {
    const lx = x - sx + 2; const ly = y - sy + 2; const lz = z - sz + 2
    if (lx < 0 || ly < 0 || lz < 0 || lx >= 20 || ly >= 20 || lz >= 20) return world.getLight(x, y, z)
    const i = (ly * 20 + lz) * 20 + lx
    let v = arr[i]
    if (v === -2) { v = world.getLight(x, y, z); arr[i] = v }
    return v
  }
}

const elemFaces = {
  up: {
    dir: [0, 1, 0],
    mask1: [1, 1, 0],
    mask2: [0, 1, 1],
    corners: [
      [0, 1, 1, 0, 1],
      [1, 1, 1, 1, 1],
      [0, 1, 0, 0, 0],
      [1, 1, 0, 1, 0]
    ]
  },
  down: {
    dir: [0, -1, 0],
    mask1: [1, 1, 0],
    mask2: [0, 1, 1],
    corners: [
      [1, 0, 1, 0, 1],
      [0, 0, 1, 1, 1],
      [1, 0, 0, 0, 0],
      [0, 0, 0, 1, 0]
    ]
  },
  east: {
    dir: [1, 0, 0],
    mask1: [1, 1, 0],
    mask2: [1, 0, 1],
    corners: [
      [1, 1, 1, 0, 0],
      [1, 0, 1, 0, 1],
      [1, 1, 0, 1, 0],
      [1, 0, 0, 1, 1]
    ]
  },
  west: {
    dir: [-1, 0, 0],
    mask1: [1, 1, 0],
    mask2: [1, 0, 1],
    corners: [
      [0, 1, 0, 0, 0],
      [0, 0, 0, 0, 1],
      [0, 1, 1, 1, 0],
      [0, 0, 1, 1, 1]
    ]
  },
  north: {
    dir: [0, 0, -1],
    mask1: [1, 0, 1],
    mask2: [0, 1, 1],
    corners: [
      [1, 0, 0, 0, 1],
      [0, 0, 0, 1, 1],
      [1, 1, 0, 0, 0],
      [0, 1, 0, 1, 0]
    ]
  },
  south: {
    dir: [0, 0, 1],
    mask1: [1, 0, 1],
    mask2: [0, 1, 1],
    corners: [
      [0, 0, 1, 0, 1],
      [1, 0, 1, 1, 1],
      [0, 1, 1, 0, 0],
      [1, 1, 1, 1, 0]
    ]
  }
}

function getLiquidRenderHeight (world, block, type) {
  if (!block || block.type !== type) return 1 / 9
  if (block.metadata === 0) { // source block
    const blockAbove = world.getBlock(block.position.offset(0, 1, 0))
    if (blockAbove && blockAbove.type === type) return 1
    return 8 / 9
  }
  return ((block.metadata >= 8 ? 8 : 7 - block.metadata) + 1) / 9
}


function renderLiquid (world, cursor, texture, type, block, water, attr, ctx) {
  const heights = []
  for (let z = -1; z <= 1; z++) {
    for (let x = -1; x <= 1; x++) {
      heights.push(getLiquidRenderHeight(world, world.getBlock(cursor.offset(x, 0, z)), type))
    }
  }
  const cornerHeights = [
    Math.max(Math.max(heights[0], heights[1]), Math.max(heights[3], heights[4])),
    Math.max(Math.max(heights[1], heights[2]), Math.max(heights[4], heights[5])),
    Math.max(Math.max(heights[3], heights[4]), Math.max(heights[6], heights[7])),
    Math.max(Math.max(heights[4], heights[5]), Math.max(heights[7], heights[8]))
  ]
  // 原版 LiquidBlockRenderer：光照取本格與上一格較大者
  let l0 = ctx.lightAt(cursor.x, cursor.y, cursor.z)
  const l1 = ctx.lightAt(cursor.x, cursor.y + 1, cursor.z)
  if (l0 < 0) l0 = 15 * 16
  const sky = Math.max(l0 >> 4, l1 >= 0 ? l1 >> 4 : 0) / 15
  const blk = Math.max(l0 & 15, l1 >= 0 ? l1 & 15 : 0) / 15
  const baseTint = water ? blockTint(world, block, cursor, ctx.tintCache) : [1, 1, 1]

  for (const face in elemFaces) {
    const { dir, corners } = elemFaces[face]
    const isUp = dir[1] === 1

    const neighbor = world.getBlock(cursor.offset(...dir))
    if (!neighbor) continue
    if (neighbor.type === type) continue
    if ((neighbor.isCube && !isUp) || neighbor.material === 'plant' || neighbor.getProperties().waterlogged) continue
    if (neighbor.position.y < ctx.minY) continue

    const m = faceShade(dir)
    const tint = [baseTint[0] * m, baseTint[1] * m, baseTint[2] * m]

    const u = texture.u
    const v = texture.v
    const su = texture.su
    const sv = texture.sv

    for (const pos of corners) {
      const height = cornerHeights[pos[2] * 2 + pos[0]]
      attr.t_positions.push(
        (pos[0] ? 1 : 0) + (cursor.x & 15) - 8,
        (pos[1] ? height : 0) + (cursor.y & 15) - 8,
        (pos[2] ? 1 : 0) + (cursor.z & 15) - 8)
      attr.t_normals.push(...dir)
      attr.t_uvs.push(pos[3] * su + u, pos[4] * sv * (pos[1] ? 1 : height) + v)
      attr.t_colors.push(tint[0], tint[1], tint[2])
      attr.t_light.push(sky, blk)
    }
  }
}

function vecadd3 (a, b) {
  if (!b) return a
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

function vecsub3 (a, b) {
  if (!b) return a
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

function matmul3 (matrix, vector) {
  if (!matrix) return vector
  return [
    matrix[0][0] * vector[0] + matrix[0][1] * vector[1] + matrix[0][2] * vector[2],
    matrix[1][0] * vector[0] + matrix[1][1] * vector[1] + matrix[1][2] * vector[2],
    matrix[2][0] * vector[0] + matrix[2][1] * vector[1] + matrix[2][2] * vector[2]
  ]
}

function matmulmat3 (a, b) {
  const te = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]

  const a11 = a[0][0]; const a12 = a[1][0]; const a13 = a[2][0]
  const a21 = a[0][1]; const a22 = a[1][1]; const a23 = a[2][1]
  const a31 = a[0][2]; const a32 = a[1][2]; const a33 = a[2][2]

  const b11 = b[0][0]; const b12 = b[1][0]; const b13 = b[2][0]
  const b21 = b[0][1]; const b22 = b[1][1]; const b23 = b[2][1]
  const b31 = b[0][2]; const b32 = b[1][2]; const b33 = b[2][2]

  te[0][0] = a11 * b11 + a12 * b21 + a13 * b31
  te[1][0] = a11 * b12 + a12 * b22 + a13 * b32
  te[2][0] = a11 * b13 + a12 * b23 + a13 * b33

  te[0][1] = a21 * b11 + a22 * b21 + a23 * b31
  te[1][1] = a21 * b12 + a22 * b22 + a23 * b32
  te[2][1] = a21 * b13 + a22 * b23 + a23 * b33

  te[0][2] = a31 * b11 + a32 * b21 + a33 * b31
  te[1][2] = a31 * b12 + a32 * b22 + a33 * b32
  te[2][2] = a31 * b13 + a32 * b23 + a33 * b33

  return te
}

function buildRotationMatrix (axis, degree) {
  const radians = degree / 180 * Math.PI
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)

  const axis0 = { x: 0, y: 1, z: 2 }[axis]
  const axis1 = (axis0 + 1) % 3
  const axis2 = (axis0 + 2) % 3

  const matrix = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0]
  ]

  matrix[axis0][axis0] = 1
  matrix[axis1][axis1] = cos
  matrix[axis1][axis2] = -sin
  matrix[axis2][axis1] = +sin
  matrix[axis2][axis2] = cos

  return matrix
}


function renderElement (world, cursor, element, doAO, attr, globalMatrix, globalShift, block, ctx) {
  const cullIfIdentical = block.name.indexOf('glass') >= 0
  const lightAt = ctx.lightAt

  for (const face in element.faces) {
    const eFace = element.faces[face]
    const { corners, mask1, mask2 } = elemFaces[face]
    const dir = matmul3(globalMatrix, elemFaces[face].dir)

    if (eFace.cullface) {
      const neighbor = world.getBlock(cursor.plus(new Vec3(...dir)))
      if (!neighbor) continue
      if (cullIfIdentical && neighbor.type === block.type) continue
      if (!neighbor.transparent && neighbor.isCube) continue
      if (neighbor.position.y < ctx.minY) continue
    }

    const minx = element.from[0]
    const miny = element.from[1]
    const minz = element.from[2]
    const maxx = element.to[0]
    const maxy = element.to[1]
    const maxz = element.to[2]

    const u = eFace.texture.u
    const v = eFace.texture.v
    const su = eFace.texture.su
    const sv = eFace.texture.sv

    const ndx = Math.floor(attr.positions.length / 3)

    let tint = [1, 1, 1]
    if (eFace.tintindex !== undefined && eFace.tintindex === 0) {
      tint = blockTint(world, block, cursor, ctx.tintCache)
    }
    const shade = element.shade === false ? 1.0 : faceShade(dir)

    // UV rotation
    const r = eFace.rotation || 0
    const uvcs = Math.cos(r * Math.PI / 180)
    const uvsn = -Math.sin(r * Math.PI / 180)

    let localMatrix = null
    let localShift = null

    if (element.rotation) {
      localMatrix = buildRotationMatrix(
        element.rotation.axis,
        element.rotation.angle
      )

      localShift = vecsub3(
        element.rotation.origin,
        matmul3(
          localMatrix,
          element.rotation.origin
        )
      )
    }

    // 平面光照（非 AO 模型，如花草、火把）：貼邊面取外側格，否則取本格
    let flatSky = 1; let flatBlk = 0
    if (!doAO) {
      let l = eFace.cullface ? lightAt(cursor.x + dir[0], cursor.y + dir[1], cursor.z + dir[2]) : lightAt(cursor.x, cursor.y, cursor.z)
      if (l < 0) l = lightAt(cursor.x, cursor.y, cursor.z)
      if (l < 0) l = 15 * 16
      flatSky = (l >> 4) / 15; flatBlk = (l & 15) / 15
    }
    // 平滑光照中心點：面外側那格
    let centerL = 0; let centerShade = 1
    if (doAO) {
      const cx = cursor.x + dir[0]; const cy = cursor.y + dir[1]; const cz = cursor.z + dir[2]
      centerL = lightAt(cx, cy, cz)
      const cb = world.getBlock(new Vec3(cx, cy, cz))
      centerShade = aoShade(cb)
      if (centerL <= 0) {
        // 外側是實心（內面）或未載入：退回本格光照
        const own = lightAt(cursor.x, cursor.y, cursor.z)
        if (own > centerL) centerL = own
      }
      if (centerL < 0) centerL = 15 * 16
    }

    const aos = []
    for (const pos of corners) {
      let vertex = [
        (pos[0] ? maxx : minx),
        (pos[1] ? maxy : miny),
        (pos[2] ? maxz : minz)
      ]

      vertex = vecadd3(matmul3(localMatrix, vertex), localShift)
      vertex = vecadd3(matmul3(globalMatrix, vertex), globalShift)
      vertex = vertex.map(v => v / 16)

      attr.positions.push(
        vertex[0] + (cursor.x & 15) - 8,
        vertex[1] + (cursor.y & 15) - 8,
        vertex[2] + (cursor.z & 15) - 8
      )

      attr.normals.push(...dir)

      const baseu = (pos[3] - 0.5) * uvcs - (pos[4] - 0.5) * uvsn + 0.5
      const basev = (pos[3] - 0.5) * uvsn + (pos[4] - 0.5) * uvcs + 0.5
      attr.uvs.push(baseu * su + u, basev * sv + v)

      let bright = shade
      if (doAO) {
        const dx = pos[0] * 2 - 1
        const dy = pos[1] * 2 - 1
        const dz = pos[2] * 2 - 1
        const cornerDir = matmul3(globalMatrix, [dx, dy, dz])
        const side1Dir = matmul3(globalMatrix, [dx * mask1[0], dy * mask1[1], dz * mask1[2]])
        const side2Dir = matmul3(globalMatrix, [dx * mask2[0], dy * mask2[1], dz * mask2[2]])
        const p1 = [cursor.x + side1Dir[0], cursor.y + side1Dir[1], cursor.z + side1Dir[2]]
        const p2 = [cursor.x + side2Dir[0], cursor.y + side2Dir[1], cursor.z + side2Dir[2]]
        const pc = [cursor.x + cornerDir[0], cursor.y + cornerDir[1], cursor.z + cornerDir[2]]
        const s1 = aoShade(world.getBlock(new Vec3(p1[0], p1[1], p1[2])))
        const s2 = aoShade(world.getBlock(new Vec3(p2[0], p2[1], p2[2])))
        let l1 = lightAt(p1[0], p1[1], p1[2])
        let l2 = lightAt(p2[0], p2[1], p2[2])
        let sc; let lc
        if (s1 < 1 && s2 < 1) { // 兩側都擋：角落沿用側邊（原版）
          sc = s1; lc = l1
        } else {
          sc = aoShade(world.getBlock(new Vec3(pc[0], pc[1], pc[2])))
          lc = lightAt(pc[0], pc[1], pc[2])
        }
        // 原版 blend：值為 0（實心格）的樣本用中心光照代替
        if (l1 <= 0) l1 = centerL
        if (l2 <= 0) l2 = centerL
        if (lc <= 0) lc = centerL
        const ao = (s1 + s2 + sc + centerShade) * 0.25
        aos.push(ao)
        bright = shade * ao
        attr.light.push(
          ((l1 >> 4) + (l2 >> 4) + (lc >> 4) + (centerL >> 4)) / 60,
          ((l1 & 15) + (l2 & 15) + (lc & 15) + (centerL & 15)) / 60)
      } else {
        attr.light.push(flatSky, flatBlk)
      }

      attr.colors.push(tint[0] * bright, tint[1] * bright, tint[2] * bright)
    }

    if (doAO && aos[0] + aos[3] >= aos[1] + aos[2]) {
      attr.indices.push(
        ndx, ndx + 3, ndx + 2,
        ndx, ndx + 1, ndx + 3
      )
    } else {
      attr.indices.push(
        ndx, ndx + 1, ndx + 2,
        ndx + 2, ndx + 1, ndx + 3
      )
    }
  }
}

function getSectionGeometry (sx, sy, sz, world, blocksStates) {
  const attr = {
    sx: sx + 8,
    sy: sy + 8,
    sz: sz + 8,
    positions: [],
    normals: [],
    colors: [],
    uvs: [],
    light: [],
    t_positions: [],
    t_normals: [],
    t_colors: [],
    t_uvs: [],
    t_light: [],
    indices: []
  }
  const column = world.getColumn(Math.floor(sx / 16) * 16, Math.floor(sz / 16) * 16)
  const ctx = {
    minY: world.minY(column),
    lightAt: makeLightCache(sx, sy, sz, world),
    tintCache: new Map()
  }

  const cursor = new Vec3(0, 0, 0)
  for (cursor.y = sy; cursor.y < sy + 16; cursor.y++) {
    for (cursor.z = sz; cursor.z < sz + 16; cursor.z++) {
      for (cursor.x = sx; cursor.x < sx + 16; cursor.x++) {
        const block = world.getBlock(cursor)
        if (block.variant === undefined) {
          block.variant = getModelVariants(block, blocksStates)
        }

        for (const variant of block.variant) {
          if (!variant || !variant.model) continue

          if (block.name === 'water') {
            renderLiquid(world, cursor, variant.model.textures.particle, block.type, block, true, attr, ctx)
          } else if (block.name === 'lava') {
            renderLiquid(world, cursor, variant.model.textures.particle, block.type, block, false, attr, ctx)
          } else {
            let globalMatrix = null
            let globalShift = null

            for (const axis of ['x', 'y', 'z']) {
              if (axis in variant) {
                if (!globalMatrix) globalMatrix = buildRotationMatrix(axis, -variant[axis])
                else globalMatrix = matmulmat3(globalMatrix, buildRotationMatrix(axis, -variant[axis]))
              }
            }

            if (globalMatrix) {
              globalShift = [8, 8, 8]
              globalShift = vecsub3(globalShift, matmul3(globalMatrix, globalShift))
            }

            for (const element of variant.model.elements) {
              renderElement(world, cursor, element, variant.model.ao, attr, globalMatrix, globalShift, block, ctx)
            }
          }
        }
      }
    }
  }

  let ndx = attr.positions.length / 3
  for (let i = 0; i < attr.t_positions.length / 12; i++) {
    attr.indices.push(
      ndx, ndx + 1, ndx + 2,
      ndx + 2, ndx + 1, ndx + 3,
      // back face
      ndx, ndx + 2, ndx + 1,
      ndx + 2, ndx + 3, ndx + 1
    )
    ndx += 4
  }

  attr.positions.push(...attr.t_positions)
  attr.normals.push(...attr.t_normals)
  attr.colors.push(...attr.t_colors)
  attr.uvs.push(...attr.t_uvs)
  attr.light.push(...attr.t_light)

  delete attr.t_positions
  delete attr.t_normals
  delete attr.t_colors
  delete attr.t_uvs
  delete attr.t_light

  attr.positions = new Float32Array(attr.positions)
  attr.normals = new Float32Array(attr.normals)
  attr.colors = new Float32Array(attr.colors)
  attr.uvs = new Float32Array(attr.uvs)
  attr.light = new Float32Array(attr.light)

  return attr
}

function parseProperties (properties) {
  if (typeof properties === 'object') { return properties }

  const json = {}
  for (const prop of properties.split(',')) {
    const [key, value] = prop.split('=')
    json[key] = value
  }
  return json
}

function matchProperties (block, properties) {
  if (!properties) { return true }

  properties = parseProperties(properties)
  const blockProps = block.getProperties()
  if (properties.OR) {
    return properties.OR.some((or) => matchProperties(block, or))
  }
  for (const prop in blockProps) {
    if (typeof properties[prop] === 'string' && !properties[prop].split('|').some((value) => value === blockProps[prop] + '')) {
      return false
    }
  }
  return true
}

function getModelVariants (block, blockStates) {
  // air, cave_air, void_air and so on...
  if (block.name.includes('air')) return []
  const state = blockStates[block.name] ?? blockStates.missing_texture
  if (!state) return []
  if (state.variants) {
    for (const [properties, variant] of Object.entries(state.variants)) {
      if (!matchProperties(block, properties)) continue
      if (variant instanceof Array) return [variant[0]]
      return [variant]
    }
  }
  if (state.multipart) {
    const parts = state.multipart.filter(multipart => matchProperties(block, multipart.when))
    let variants = []
    for (const part of parts) {
      if (part.apply instanceof Array) {
        variants = [...variants, ...part.apply]
      } else {
        variants = [...variants, part.apply]
      }
    }

    return variants
  }

  return []
}


module.exports = { getSectionGeometry }
