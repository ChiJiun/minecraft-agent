// FAST_FIND_V1: drop-in replacement for mineflayer bot.findBlocks.
//
// Profiling (tests/harness/bench-hotspots.js) showed mineflayer's
// findBlocks builds a Block object via bot.blockAt() for every cell of
// every section whose palette might match: ~4096 allocations per section.
// writeStateSnapshot alone (11 block types, r=32) cost ~300 ms of
// synchronous main-thread time every 5 s at a shoreline, and ore / log
// searches (r=48..64) cost ~100 ms per call inside task loops.
//
// This version walks the same octahedron of sections in the same order,
// keeps the same palette pre-check and the same "finish the layer" stop
// rule, but compares raw state ids (no Block objects). Results are
// identical; matcher functions and useExtraInfo fall back to the original.
'use strict'
const { Vec3 } = require('vec3')
const { OctahedronIterator } = require('prismarine-world').iterators

function stateSetFor (registry, ids) {
  const set = new Set()
  for (const id of ids) {
    const b = registry.blocks[id]
    if (!b) continue
    const lo = b.minStateId ?? b.defaultState; const hi = b.maxStateId ?? b.defaultState
    for (let s = lo; s <= hi; s++) set.add(s)
  }
  return set
}

function findBlocksFast (bot, options) {
  const ids = Array.isArray(options.matching) ? options.matching : [options.matching]
  const states = stateSetFor(bot.registry, ids)
  const point = (options.point || bot.entity.position).floored()
  const maxDistance = options.maxDistance || 16
  const max2 = maxDistance * maxDistance
  const count = options.count || 1
  const minY = bot.game.minY; const totalSections = bot.game.height >> 4; const secOff = Math.abs(minY >> 4)
  const start = new Vec3(Math.floor(point.x / 16), Math.floor(point.y / 16), Math.floor(point.z / 16))
  const it = new OctahedronIterator(start, Math.ceil((maxDistance + 8) / 16))
  const visited = new Set()
  const local = new Vec3(0, 0, 0)
  let blocks = []; let startedLayer = 0; let next = start
  while (next) {
    const key = next.x + ',' + next.y + ',' + next.z
    const column = bot.world.getColumn(next.x, next.z)
    const sectionY = next.y + secOff
    if (sectionY >= 0 && sectionY < totalSections && column && !visited.has(key)) {
      visited.add(key)
      const section = column.sections[sectionY]
      let candidate = !!section
      if (section && section.palette) candidate = section.palette.some(s => states.has(s))
      if (candidate) {
        const bx = next.x * 16; const by = sectionY * 16 + minY; const bz = next.z * 16
        for (let x = 0; x < 16; x++) {
          const dx = bx + x - point.x
          for (let y = 0; y < 16; y++) {
            const dy = by + y - point.y; const dxy = dx * dx + dy * dy
            if (dxy > max2) continue
            for (let z = 0; z < 16; z++) {
              const dz = bz + z - point.z
              if (dxy + dz * dz > max2) continue
              local.set(x, by + y, z)
              if (states.has(column.getBlockStateId(local))) blocks.push(new Vec3(bx + x, by + y, bz + z))
            }
          }
        }
      }
    }
    if (startedLayer !== it.apothem && blocks.length >= count) break
    startedLayer = it.apothem
    next = it.next()
  }
  blocks.sort((a, b) => a.distanceTo(point) - b.distanceTo(point))
  if (blocks.length > count) blocks = blocks.slice(0, count)
  return blocks
}

// Install on a live bot. Only numeric / numeric-array matchers without
// useExtraInfo take the fast path; everything else uses the original.
function installFastFindBlocks (bot) {
  if (!bot || bot.__fastFindBlocks || typeof bot.findBlocks !== 'function') return false
  const original = bot.findBlocks.bind(bot)
  bot.findBlocks = (options = {}) => {
    const m = options.matching
    const numeric = typeof m === 'number' || (Array.isArray(m) && m.every(x => typeof x === 'number'))
    if (!numeric || options.useExtraInfo || !bot.world?.getColumn || !bot.game) return original(options)
    try { return findBlocksFast(bot, options) } catch { return original(options) }
  }
  bot.__fastFindBlocks = true
  return true
}

module.exports = { findBlocksFast, installFastFindBlocks }
