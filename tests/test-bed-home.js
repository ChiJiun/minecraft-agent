// BED_HOME_V1: bed item/wool -> weigh returning to starterBase/home/base to
// place + sleep/set respawn + record memory.bed & places.bed. Sheep/village
// bed opportunistic only (score vs alternatives, no expedition, no hard gates).
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')

const decM = src.match(/function bedHomeDecision[\s\S]*?\n}/)
assert.ok(decM, 'bedHomeDecision exists')
const decide = eval('(' + decM[0].replace('function bedHomeDecision', 'function') + ')')
const base = { hasPlacedBed: false, bedItem: false, woolSameColor: 0, sheepDist: 999, villageBedDist: 999,
  isNight: false, secondsToSpawn: 600, hp: 20, cooked: 8, hostileDist: 999, inWater: false,
  anchors: [{ kind: 'starterBase', pos: { x: 26, y: 69, z: 871 }, value: 92, dist: 30 },
            { kind: 'home', pos: { x: -12, y: 67, z: 797 }, value: 78, dist: 90 }] }

// bed item near starterBase -> return and place there
let d = decide({ ...base, bedItem: true })
assert.strictEqual(d.action, 'place_at_anchor'); assert.strictEqual(d.anchorKind, 'starterBase')
// bed item, anchor very far, daytime -> defer/carry, not forced expedition home
d = decide({ ...base, bedItem: true, cooked: 0, anchors: [{ kind: 'starterBase', pos: {}, value: 92, dist: 220 }] })
assert.strictEqual(d.action, 'defer', 'far anchor daytime defers: ' + JSON.stringify(d.candidates))
// bed item at night, anchor far -> sleep here
d = decide({ ...base, bedItem: true, isNight: true, secondsToSpawn: 0, anchors: [{ kind: 'starterBase', pos: {}, value: 92, dist: 220 }] })
assert.strictEqual(d.action, 'sleep_here')
// wool >=3 same color -> craft then place at anchor
d = decide({ ...base, woolSameColor: 3 })
assert.strictEqual(d.action, 'craft_then_place'); assert.strictEqual(d.anchorKind, 'starterBase')
// placed bed already -> done
assert.strictEqual(decide({ ...base, hasPlacedBed: true, bedItem: true }).action, 'done')
// far sheep (68) loses to food/defer: no expedition
d = decide({ ...base, sheepDist: 68, cooked: 0 })
assert.notStrictEqual(d.action, 'sheep_opportunistic', 'far sheep not chased')
// near sheep wins opportunistically
d = decide({ ...base, sheepDist: 8 })
assert.strictEqual(d.action, 'sheep_opportunistic')
// village bed nearby daytime -> carry home; at night -> sleep
d = decide({ ...base, villageBedDist: 14 })
assert.strictEqual(d.action, 'village_bed'); assert.strictEqual(d.mode, 'carry_home')
d = decide({ ...base, villageBedDist: 14, isNight: true, secondsToSpawn: 0 })
assert.strictEqual(d.action, 'village_bed'); assert.strictEqual(d.mode, 'sleep')
// dusk: travel time exceeding spawn lead penalizes far anchor vs sleep here
d = decide({ ...base, bedItem: true, secondsToSpawn: 20, anchors: [{ kind: 'starterBase', pos: {}, value: 92, dist: 120 }] })
assert.notStrictEqual(d.action, 'place_at_anchor', 'dusk far anchor not chosen')

// Wiring
assert.ok(src.includes('memory.places.bed = { ...bed'), 'recordBed syncs places.bed')
assert.ok(src.includes('memory.starterBase.checklist.bed = true'), 'recordBed updates starter checklist')
assert.ok(src.includes("ensureBedHome('planner')"), 'PLAN getWoolBed routes to ensureBedHome')
assert.ok(src.includes("ensureBedHome('mainLoop')"), 'mainLoop places carried bed')
assert.ok(src.includes("ensureBedHome('opportunistic')"), 'opportunistic village/sheep path')
assert.ok(!src.includes("runSkill('getWoolBed', () => hunt('sheep')"), 'no unconditional sheep hunt for bed')
assert.ok(src.includes("recordBed(bedBlock.position, 'sleep')"), 'placeBedAndSleep records places.bed')
assert.ok(src.includes("recordBed(c.pt, 'salvage-village')"), 'salvage village bed records places.bed')
assert.ok(src.includes('bedHome: bedHomeInfo()'), 'state exposes bedHome decision')
assert.ok(src.includes('activateBlock(bedBlock)'), 'daytime bed click sets respawn')
// BED_RETRIEVE_V1: roadside bed slept in far from base anchors is retrieved and
// carried; a bed at the base anchor stays as the respawn point.
const retM = src.match(/function bedRetrieveDecision[\s\S]*?\n}/)
assert.ok(retM, 'bedRetrieveDecision exists')
const retrieve = eval('(' + retM[0].replace('function bedRetrieveDecision', 'function') + ')')
assert.strictEqual(retrieve({ anchorDist: 150, slept: true, hp: 20, hostileDist: 999 }).action, 'retrieve', 'far roadside bed retrieved')
assert.strictEqual(retrieve({ anchorDist: 2, slept: true, hp: 20, hostileDist: 999 }).action, 'keep', 'base bed kept as respawn')
assert.strictEqual(retrieve({ anchorDist: 150, slept: false, hp: 20, hostileDist: 999 }).action, 'keep', 'no reclaim before sleeping')
assert.ok(src.includes("reclaimRoadsideBed(bot.blockAt(bedBlock.position), 'sleep')"), 'placeBedAndSleep reclaims roadside bed')
assert.ok(src.includes("reclaimRoadsideBed(bot.blockAt(c.pt), 'salvage-village')"), 'salvage roadside sleep reclaims bed')
assert.ok(src.includes('[bed retrieve] roadside bed recovered and carried'), 'reclaim logs carried bed')
console.log('test-bed-home PASS')
