// Faithful port of mineflayer 4.39 bot.findBlocks (lib/plugins/blocks.js):
// octahedron section walk, palette pre-check, then bot.blockAt() on every
// cell of a matching section. Used to profile the production cost.
'use strict'
const { Vec3 } = require('vec3')
const { OctahedronIterator } = require('prismarine-world').iterators
module.exports = function findBlocks (bot, options) {
  const ids = Array.isArray(options.matching) ? options.matching : [options.matching]
  const matcher = b => b !== null && ids.indexOf(b.type) >= 0
  const point = (options.point || bot.entity.position).floored()
  const maxDistance = options.maxDistance || 16
  const count = options.count || 1
  const start = new Vec3(Math.floor(point.x / 16), Math.floor(point.y / 16), Math.floor(point.z / 16))
  const it = new OctahedronIterator(start, Math.ceil((maxDistance + 8) / 16))
  const visited = new Set()
  let blocks = []; let startedLayer = 0; let next = start
  while (next) {
    const column = bot.world.getColumn(next.x, next.z)
    const sectionY = next.y + Math.abs(bot.game.minY >> 4)
    if (sectionY >= 0 && sectionY < (bot.game.height >> 4) && column && !visited.has(next.toString())) {
      const section = column.sections[sectionY]
      let inPalette = !!section
      if (section && section.palette) inPalette = section.palette.some(s => ids.includes(bot.registry.blocksByStateId[s]?.id))
      if (inPalette) {
        const begin = new Vec3(next.x * 16, sectionY * 16 + bot.game.minY, next.z * 16); const c = begin.clone()
        for (c.x = begin.x; c.x < begin.x + 16; c.x++) for (c.y = begin.y; c.y < begin.y + 16; c.y++) for (c.z = begin.z; c.z < begin.z + 16; c.z++) {
          if (matcher(bot.blockAt(c)) && c.distanceTo(point) <= maxDistance) blocks.push(c.clone())
        }
      }
      visited.add(next.toString())
    }
    if (startedLayer !== it.apothem && blocks.length >= count) break
    startedLayer = it.apothem
    next = it.next()
  }
  blocks.sort((a, b) => a.distanceTo(point) - b.distanceTo(point))
  return blocks.slice(0, count)
}
