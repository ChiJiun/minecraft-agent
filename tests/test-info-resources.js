// INFO_RESOURCES_V1: workstations/structures/crops/water in info memory + old record format
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const root = path.join(__dirname, '..')
const src = fs.readFileSync(path.join(root, 'src/bot/bot.js'), 'utf8')
globalThis.executionFeedbackSummary = require('./harness/extract').globalDecl('executionFeedbackSummary') // test harness: bot.js helper the extracted code calls
assert(src.includes('INFO_RESOURCES_V1'))
assert(src.includes('scanInfoResources'))
for (const n of ['enchanting_table', 'blast_furnace', 'spawner', 'mossy_cobblestone', 'end_portal_frame', 'sweet_berry_bush', 'water']) assert(src.includes(n), n)
// extract buildInfoMemory list logic via evaluating the INFO section with stubs
const a = src.indexOf('const INFO_FILE'); const b = src.indexOf('// RENDER_FIX_V1', a)
assert(a > 0 && b > a)
let memory = { places: {
  resources: [{ what: 'iron_ore', pos: [17, 46, 909], at: Date.now() }],
  herds: [{ what: 'cow', pos: [1, 64, 2], at: Date.now() }],
  danger: [{ what: 'spawner', pos: [3, 40, 4], at: Date.now() }],
  village: [{ what: 'villager', pos: [5, 64, 6], at: Date.now() }],
  workstations: [{ name: 'enchanting_table', x: 10, y: 64, z: 10, seenAt: Date.now() }, { what: 'furnace', pos: [11, 64, 10], at: Date.now() }],
  structures: [{ what: 'mossy_cobblestone', pos: [20, 60, 20], at: Date.now() }],
  crops: [{ what: 'wheat', pos: [12, 64, 12], at: Date.now() }],
  water: [{ what: 'water', pos: [13, 63, 12], at: Date.now() }]
}, metrics: {} }
let bot = { entity: { position: { x: 0, y: 64, z: 0, distanceTo: () => 99 } }, health: 20, food: 20, oxygenLevel: 20, inventory: { slots: [] }, entities: {}, time: { age: 0, timeOfDay: 6000 }, game: { dimension: 'overworld' } }
const inv = () => []; const isNight = () => false; const readAdvancements = () => null
const HOSTILES = []; const ANIMALS = ['cow']; const currentGoal = 'test'; const taskQueue = []
const writeAtomic = () => {}; const nearbyBlocksCached = () => null; const foodReserve = () => null
eval(src.slice(a, b))
const info = buildInfoMemory()
assert.strictEqual(info.version, 5) // info-memory schema v5 (SUBGOAL_STALE_SYNC_V1, e99d5dc)
assert(info.resources.some(e => e.name === 'iron_ore' && e.x === 17), 'old pos format resources')
assert(info.animals.some(e => e.name === 'cow'), 'herds alias')
assert(info.dangers.some(e => e.name === 'spawner'), 'danger alias')
assert(info.villages.some(e => e.name === 'villager'), 'village alias')
assert(info.workstations.some(e => e.name === 'enchanting_table'))
assert(info.workstations.some(e => e.name === 'furnace'))
assert(info.structures.some(e => e.name === 'mossy_cobblestone'))
assert(info.crops.some(e => e.name === 'wheat'))
assert(info.water.some(e => e.name === 'water'))
assert(info.counts.workstations === 2 && info.counts.structures === 1)
console.log('test-info-resources PASS counts=' + JSON.stringify(info.counts))
