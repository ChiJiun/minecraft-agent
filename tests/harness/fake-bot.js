// Headless fake bot backed by a real prismarine-world, for profiling the
// synchronous hot paths (findLandCandidates / digIn scan / pathfinder A* /
// findBlocks) without a Minecraft server. Terrain: ocean for x < 0
// (stone<=40, water 41..62), land for x >= 0 (stone<=60, dirt 61..63,
// grass 64), plus a 1x1 dirt pillar in the ocean at (-6, 41..66, 0) that
// is unreachable without digging/placing.
'use strict'
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const VERSION = '1.21.4'
// Use mineflayer's own minecraft-data so prismarine-chunk's version table matches.
const mcData = require(require.resolve('minecraft-data', { paths: [require.resolve('mineflayer')] }))
const registry = require('prismarine-registry')(VERSION)
Object.assign(registry, { version: mcData(VERSION).version })
const Chunk = require('prismarine-chunk')(registry)
const World = require('prismarine-world')(registry)
const Block = require('prismarine-block')(registry)

const B = n => registry.blocksByName[n].id
function generate (cx, cz) {
  const chunk = new Chunk({ minY: -64, worldHeight: 384 })
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
    const wx = cx * 16 + x, wz = cz * 16 + z
    const ocean = wx < 0
    for (let y = -64; y <= 70; y++) {
      let id = B('air')
      if (y <= (ocean ? 40 : 60)) id = B('stone')
      else if (ocean && y <= 62) id = B('water')
      else if (!ocean && y <= 63) id = B('dirt')
      else if (!ocean && y === 64) id = B('grass_block')
      if (wx === -6 && wz === 0 && y > 40 && y <= 66) id = B('dirt')
      // sparse ores: present in nearly every stone section palette, rare in cells
      if (id === B('stone') && ((wx * 73856093) ^ (y * 19349663) ^ (wz * 83492791)) % 1009 === 0) id = y < 0 ? B('deepslate_iron_ore') : B('iron_ore')
      if (!ocean && y === 65 && ((wx * 31 + wz * 17) % 23 === 0)) id = B('oak_log')
      if (id !== B('air')) chunk.setBlockStateId(new Vec3(x, y, z), registry.blocks[id].defaultState)
      chunk.setSkyLight(new Vec3(x, y, z), y > 62 ? 15 : 0)
    }
  }
  return chunk
}

async function createFakeBot ({ pos = new Vec3(-20.5, 62, 0.5), chunkRadius = 6 } = {}) {
  const world = new World(generate)
  const bot = new EventEmitter()
  bot.version = VERSION
  bot.registry = registry
  bot.world = world.sync
  bot.entity = { position: pos.clone(), velocity: new Vec3(0, 0, 0), yaw: 0, pitch: 0, onGround: true, height: 1.8, width: 0.6, isInWater: false }
  bot.entities = {}
  bot.game = { dimension: 'overworld', minY: -64, height: 384 }
  bot.inventory = { slots: new Array(46).fill(null), items: () => [] }
  bot.health = 20; bot.food = 20; bot.oxygenLevel = 20
  bot.controlState = {}
  bot.setControlState = (k, v) => { bot.controlState[k] = v }
  bot.clearControlStates = () => { bot.controlState = {} }
  bot.supportFeature = () => false
  bot.heldItem = null
  bot.blockAt = (p, extra = true) => world.sync.getBlock(p)
  bot.lookAt = async () => {}
  bot.look = async () => {}
  bot.findBlocks = (opts) => require('./find-blocks')(bot, opts)
  const cx0 = Math.floor(pos.x / 16), cz0 = Math.floor(pos.z / 16)
  for (let dx = -chunkRadius; dx <= chunkRadius; dx++) for (let dz = -chunkRadius; dz <= chunkRadius; dz++) await world.getColumn(cx0 + dx, cz0 + dz)
  return bot
}
module.exports = { createFakeBot, registry, Vec3, Block }
