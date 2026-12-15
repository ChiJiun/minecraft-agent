// INFO_EVENT_MUTATION_V1: info memory adds/removes/updates with actions
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('INFO_EVENT_MUTATION_V1'))
assert(src.includes("bot.on('blockUpdate'") && src.includes('applyInfoBlockMutation(oldName, newName, pt)'))
assert(src.includes('pruneInfoPlacesNearby()'))
let memory = { places: { chests: [{ x: 1, y: 64, z: 1, contents: { coal: 7 } }], containers: [{ name: 'chest', what: 'chest', x: 1, y: 64, z: 1 }], workstations: [{ name: 'crafting_table', what: 'crafting_table', x: 2, y: 64, z: 2 }], beds: [{ name: 'white_bed', what: 'white_bed', x: 3, y: 64, z: 3 }], animals: [{ name: 'cow', what: 'cow', x: 5, y: 64, z: 5 }] },
  chest: { x: 1, y: 64, z: 1 }, chestContents: { coal: 7 }, tableHome: { x: 2, y: 64, z: 2 }, bed: { x: 3, y: 64, z: 3 } }
let bot = { entity: { position: { x: 0, y: 64, z: 0 } }, blockAt: pt => ({ name: pt.x === 9 ? 'furnace' : 'air' }) }
const saveMemory = () => {}; const touchInfoMemory = () => {}
const recordChestSeen = pos => { memory.places.chests.push({ x: pos.x, y: pos.y, z: pos.z, seenAt: Date.now() }) }
const recordChestRemoved = pos => { const e = memory.places.chests.find(c => c.x === pos.x && c.y === pos.y && c.z === pos.z); if (e) { e.contents = {}; e.removedAt = Date.now() } }
const INFO_PLACE_ALIAS = {}
const a = src.indexOf('function recordPlaceMemory'); const b = src.indexOf('// INFO_RESOURCES_V1', a)
eval(src.slice(a, b))
// break chest -> gone from containers, contents cleared, main chest anchor cleared
let r = applyInfoBlockMutation('chest', 'air', { x: 1, y: 64, z: 1 })
assert(r.removed >= 1 && memory.places.containers.length === 0 && memory.chest === null && memory.places.chests[0].removedAt, JSON.stringify(memory))
// break table + bed -> anchors cleared
applyInfoBlockMutation('crafting_table', 'air', { x: 2, y: 64, z: 2 }); assert(!memory.tableHome && memory.places.workstations.length === 0)
applyInfoBlockMutation('white_bed', 'air', { x: 3, y: 64, z: 3 }); assert(memory.bed === null && memory.places.beds.length === 0)
// place new chest/table/furnace -> added immediately
r = applyInfoBlockMutation('air', 'chest', { x: 7, y: 64, z: 7 }); assert(r.added === 'containers:chest' && memory.places.chests.some(c => c.x === 7))
r = applyInfoBlockMutation('dirt', 'crafting_table', { x: 8, y: 64, z: 8 }); assert(r.added === 'workstations:crafting_table')
r = applyInfoBlockMutation('air', 'enchanting_table', { x: 9, y: 64, z: 9 }); assert(r.added === 'workstations:enchanting_table')
// replace: chest -> furnace removes old, adds new
r = applyInfoBlockMutation('chest', 'furnace', { x: 7, y: 64, z: 7 }); assert(r.added === 'workstations:furnace' && !memory.places.containers.some(c => c.x === 7))
// entity gone removes nearby animal cache
assert(forgetPlaceMemoryNear('cow', { x: 5, y: 64, z: 5 }, 3) === 1 && memory.places.animals.length === 0)
// prune nearby phantom workstation (world says air)
memory.places.workstations.push({ name: 'furnace', what: 'furnace', x: 4, y: 64, z: 4 })
assert(pruneInfoPlacesNearby() >= 1 && !memory.places.workstations.some(e => e.x === 4))
console.log('test-info-event-mutation PASS')
