// INFO_CACHE_V1: info memory is the cache - every sighting/opening/state change is written
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
globalThis.executionFeedbackSummary = require('./harness/extract').globalDecl('executionFeedbackSummary') // test harness: bot.js helper the extracted code calls
assert(src.includes('INFO_CACHE_V1'))
for (const n of ['recordChestSeen', 'recordChestRemoved', 'infoBackfill', 'INFO_CONTAINERS', 'INFO_BEDS', 'INFO_RESOURCE_BLOCKS']) assert(src.includes(n), n)
// roadside chest opening must record contents (the historical leak)
const salvage = src.slice(src.indexOf('async function salvageLootContainer'), src.indexOf('async function opportunisticCollect'))
assert(salvage.includes('recordChestContents(pt'), 'salvage records chest contents')
assert(salvage.includes('recordChestRemoved(pt)'), 'reclaimed chest marked removed')
// scan caches containers/beds/hostiles
const scan = src.slice(src.indexOf('function scanInfoResources'), src.indexOf('async function salvageLootContainer'))
assert(scan.includes("recordPlaceMemory('containers'") && scan.includes("recordPlaceMemory('beds'") && scan.includes("recordPlaceMemory('dangers', e.name"), 'scan categories')
// strategy contents retained after retrieval as stale cache
assert(!src.includes('sd.deposited && !sd.retrievedAt && sd.contents'), 'retrieved strategy contents not dropped')
// buildInfoMemory exposes beds/containers/dangers counts + task skill
let memory = { places: { beds: [{ what: 'white_bed', pos: [1, 64, 1], at: Date.now() }], containers: [{ what: 'chest', pos: [2, 64, 2], at: Date.now() }], dangers: [{ what: 'zombie', pos: [3, 64, 3], at: Date.now() }], chests: [{ x: 4, y: 64, z: 4, contents: { coal: 7 }, contentsAt: Date.now() }] }, metrics: {} }
let bot = { entity: { position: { x: 0, y: 64, z: 0, distanceTo: () => 99 } }, health: 20, food: 20, oxygenLevel: 20, inventory: { slots: [] }, entities: {}, time: { age: 0, timeOfDay: 6000 }, game: { dimension: 'overworld' } }
const inv = () => []; const isNight = () => false; const readAdvancements = () => null
const HOSTILES = ['zombie']; const ANIMALS = []; const currentGoal = 'test'; const taskQueue = [{ id: 'gatherWood' }]; const currentSkill = 'gatherWood'; const taskCommit = null
const writeAtomic = () => {}; const nearbyBlocksCached = () => null; const foodReserve = () => null
const chestEntriesMerged = () => memory.places.chests; const allChestContents = () => ({ coal: 7 })
const a = src.indexOf('const INFO_FILE'); const b = src.indexOf('// RENDER_FIX_V1', a)
eval(src.slice(a, b))
const info = buildInfoMemory()
assert(info.beds.length === 1 && info.containers.length === 1 && info.dangers.length === 1, JSON.stringify(info.counts))
assert(info.counts.chestsKnownContents === 1 && info.counts.beds === 1 && info.counts.dangers === 1)
assert(info.tasks.skill === 'gatherWood' && info.tasks.queue[0] === 'gatherWood')
console.log('test-info-cache PASS counts=' + JSON.stringify(info.counts))
