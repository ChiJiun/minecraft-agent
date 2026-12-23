// DEATH229_TUNNEL_DIRECTION_EXPOSURE_V1 (death #229, 2026-12-23 21:37
// Asia/Taipei): hp6, pillager 8.9 away; tunnelMigrateAway direction
// score charged dig cost per solid cell but 0 for open air and never
// probed the floor, so an exposed lakeshore line toward the threat
// beat a sealed tunnel, advanced 5 blocks in 17s as threat distance
// went 8.9 -> 6.2, fell y66 -> 59 into water and was shot dead.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
for (const m of ['DEATH229_TUNNEL_DIRECTION_EXPOSURE_V1', 'AUDIT1255_EVIDENCE_COOLING_EXEMPT_V1', 'AUDIT1355_MIGRATION_DAYLIGHT_EXIT_V1', 'AUDIT1455_MIGRATION_ASCENT_COMMIT_V1', 'DEATH218_222', 'DEATH224_DIGIN_CONTACT_MATERIAL_V1', 'DEATH227_ENDERMAN_APPROACH_MEMORY_V1']) assert.ok(src.includes(m), m + ' retained')
assert.ok(src.includes('migrationDirectionDecision({ candidates: _cands229'), 'direction decision wired')
assert.ok(src.includes("bot.blockAt(_feet0.offset(dx*i, -1, dz*i))"), 'floor probed')
function extract (name) { const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n}')); assert.ok(m, name); return eval('(' + m[0].replace('function ' + name, 'function') + ')') }
const decide = extract('migrationDirectionDecision')

// Log replay: hp6, pillager 8.9 with a firing line (fresh damage).
// Open shore line toward threat (dig 0, 10 exposed steps, water/missing
// floor) vs sealed dirt tunnel away (dig 10) vs sealed stone tunnel
// away (dig 52): a sealed tunnel must win, open shore must be last.
const replay = decide({ hp: 6, hasBridge: true, threat: { dist: 8.9, los: true, stillSecs: 5, closingSpeed: 1.5, recentDamageMs: 2000 }, candidates: [
  { dx: 1, dz: 0, digCost: 0, exposedSteps: 10, missingFloorSteps: 3, waterFloorSteps: 4, awayThreat: -1, awayAnchor: 0 },
  { dx: -1, dz: 0, digCost: 10, exposedSteps: 0, awayThreat: 1, awayAnchor: 0.5 },
  { dx: 0, dz: 1, digCost: 52, exposedSteps: 0, awayThreat: 0.7, awayAnchor: 0 },
  { dx: 0, dz: -1, digCost: 0, exposedSteps: 10, awayThreat: 0, awayAnchor: 0 }
] })
assert.strictEqual(replay.dirs[0].dx, -1, JSON.stringify(replay))
assert.strictEqual(replay.dirs[replay.dirs.length - 1].dx, 1, JSON.stringify(replay))
assert.ok(replay.exposurePerStep > 1, JSON.stringify(replay))

// No threat: cheap open direction still wins (no exposure pricing).
const calm = decide({ hp: 20, hasBridge: true, threat: null, candidates: [
  { dx: 1, dz: 0, digCost: 0, exposedSteps: 10, awayThreat: 0, awayAnchor: 0 },
  { dx: -1, dz: 0, digCost: 10, exposedSteps: 0, awayThreat: 0, awayAnchor: 0 }
] })
assert.strictEqual(calm.dirs[0].dx, 1, JSON.stringify(calm))
assert.strictEqual(calm.exposurePerStep, 0)

// Stationary distant holder, long no-fire observation: exposure decays,
// open direction is not blocked forever.
const holder = decide({ hp: 20, hasBridge: true, threat: { dist: 30, los: false, stillSecs: 600, closingSpeed: 0, recentDamageMs: null }, candidates: [
  { dx: 1, dz: 0, digCost: 0, exposedSteps: 10, awayThreat: 0, awayAnchor: 0 },
  { dx: -1, dz: 0, digCost: 10, exposedSteps: 0, awayThreat: 0, awayAnchor: 0 }
] })
assert.strictEqual(holder.dirs[0].dx, 1, JSON.stringify(holder))
assert.ok(holder.noFireEvidence > 0.8, JSON.stringify(holder))

// Same holder but fresh damage proves a firing line: exposure restored.
const firing = decide({ hp: 20, hasBridge: true, threat: { dist: 12, los: true, stillSecs: 600, closingSpeed: 0, recentDamageMs: 1000 }, candidates: [
  { dx: 1, dz: 0, digCost: 0, exposedSteps: 10, awayThreat: 0, awayAnchor: 0 },
  { dx: -1, dz: 0, digCost: 10, exposedSteps: 0, awayThreat: 0, awayAnchor: 0 }
] })
assert.strictEqual(firing.dirs[0].dx, -1, JSON.stringify(firing))

// Floor pricing alone (no threat): missing floor without bridge blocks
// and water floor lose to a diggable sealed direction; lava floor last.
const floor = decide({ hp: 20, hasBridge: false, threat: null, candidates: [
  { dx: 1, dz: 0, digCost: 0, exposedSteps: 0, missingFloorSteps: 5, awayThreat: 0, awayAnchor: 0 },
  { dx: -1, dz: 0, digCost: 10, exposedSteps: 0, awayThreat: 0, awayAnchor: 0 },
  { dx: 0, dz: 1, digCost: 0, exposedSteps: 0, waterFloorSteps: 5, awayThreat: 0, awayAnchor: 0 },
  { dx: 0, dz: -1, digCost: 0, exposedSteps: 0, lavaFloorSteps: 2, awayThreat: 0, awayAnchor: 0 }
] })
assert.strictEqual(floor.dirs[0].dx, -1, JSON.stringify(floor))
assert.strictEqual(floor.dirs[floor.dirs.length - 1].dz, -1, JSON.stringify(floor))

console.log('test-death229-tunnel-direction-exposure PASS')
