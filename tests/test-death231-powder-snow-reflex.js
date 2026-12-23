// DEATH231_POWDER_SNOW_REFLEX_V1 (death #231, 2026-12-24 Asia/Taipei):
// collectFood climbed to y102 for remembered sheep, sank into powder
// snow, staircase-mine dug powder_snow (-53,102..100,855) while freezing
// ticked hp 11.5 -> 0.5 (1 hp / 2s); damage bus priced only hostiles, no
// reflex preempted, recorded as a fall.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
for (const m of ['DEATH231_POWDER_SNOW_REFLEX_V1', 'POWDER_SNOW_INTERRUPT', 'launchPowderSnowRescue', 'DEATH201_SUFFOCATION_ACTUATE_V1', 'DEATH229_TUNNEL_DIRECTION_EXPOSURE_V1', 'AUDIT2255_ACQUIRE_VERIFY_V1']) assert.ok(src.includes(m), m + ' retained/wired')
assert.ok(src.includes("inPowderSnowNow()) launchPowderSnowRescue('fast-detector')"), '500ms detector wired')
function extract (name) { const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n}')); assert.ok(m, name); return eval('(' + m[0].replace('function ' + name, 'function') + ')') }
const decide = extract('powderSnowDecision')
const solid = { dx: 1, dz: 0, floorName: 'stone', floorSolid: true, feetName: 'air', headName: 'air', feetClear: true, headClear: true, drop: 0 }
const snowFloor = { dx: -1, dz: 0, floorName: 'powder_snow', floorSolid: false, feetName: 'powder_snow', headName: 'air', feetClear: true, headClear: true, drop: 0 }
const cliff = { dx: 0, dz: 1, floorName: 'air', floorSolid: false, feetName: 'air', headName: 'air', feetClear: true, headClear: true, drop: 12 }
const wall = { dx: 0, dz: -1, floorName: 'stone', floorSolid: true, feetName: 'stone', headName: 'stone', feetClear: false, headClear: false, drop: 0 }

// Log replay shape: in powder snow, solid neighbour exists -> step there,
// never dig the snow column (the death behaviour) or step off the cliff.
const replay = decide({ feetName: 'powder_snow', headName: 'powder_snow', hasPlaceable: true, belowSolid: false, neighbours: [snowFloor, cliff, wall, solid] })
assert.strictEqual(replay.inPowderSnow, true)
assert.strictEqual(replay.action, 'stepSolid', JSON.stringify(replay))
assert.deepStrictEqual([replay.dir.dx, replay.dir.dz], [1, 0])
assert.ok(replay.scores.stepSolid > replay.scores.digSnow)

// Surrounded by powder snow with scaffold: pillar out beats digging down.
const field = decide({ feetName: 'powder_snow', headName: 'air', hasPlaceable: true, belowSolid: true, neighbours: [snowFloor, { ...snowFloor, dx: 1 }, { ...snowFloor, dx: 0, dz: 1 }, { ...snowFloor, dx: 0, dz: -1 }] })
assert.strictEqual(field.action, 'pillarPlace', JSON.stringify(field))

// No scaffold, no solid neighbour: digging snow is the last resort.
const bare = decide({ feetName: 'powder_snow', headName: 'air', hasPlaceable: false, belowSolid: false, neighbours: [snowFloor, cliff] })
assert.strictEqual(bare.action, 'digSnow', JSON.stringify(bare))

// Leather boots prevent sinking/freezing: no reflex. Dry ground: none.
assert.strictEqual(decide({ feetName: 'powder_snow', headName: 'air', leatherBoots: true, neighbours: [solid] }).inPowderSnow, false)
assert.strictEqual(decide({ feetName: 'air', headName: 'air', neighbours: [solid] }).action, 'none')
// Head-only immersion still counts (deep drift).
assert.strictEqual(decide({ feetName: 'stone', headName: 'powder_snow', neighbours: [solid] }).inPowderSnow, true)
console.log('test-death231-powder-snow-reflex PASS')
