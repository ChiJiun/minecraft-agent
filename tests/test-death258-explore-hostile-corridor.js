// DEATH258_EXPLORE_HOSTILE_CORRIDOR_V1 (2026-12-25 death #258): migration
// tunnel 3 blocks/~24s, skeleton-trap group closed threat 12->9, tunnel
// interrupted, fallback open explore priced water/cliff but not the
// hostile cluster on corridor/endpoint; walked in (closing 3.6), open
// dig-in hp16->4 sealing, shot dead.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH258_EXPLORE_HOSTILE_CORRIDOR_V1'), 'marker')
assert.ok(src.includes('death258ExploreHostileDecision({ hostiles: hs'), 'explore wiring')
assert.ok(src.includes("'skeleton_horse']"), 'horse in ranged filter')
assert.ok(src.includes("action = 'sealHold'"), 'tunnel sealHold')
assert.ok(src.includes('sealing instead of open explore handoff'), 'interrupt seal')

const seg = src.slice(src.indexOf('function death258ExploreHostileDecision'), src.indexOf('function migrationAscentDecision'))
const { death258ExploreHostileDecision, migrationTunnelDecision } = new Function(seg + ';return {death258ExploreHostileDecision, migrationTunnelDecision}')()

// Replay: hp16 food8 empty-handed into 4-skeleton trap group.
const into = death258ExploreHostileDecision({ hp: 16, food: 8, hostiles: Array.from({ length: 4 }, () => ({ name: 'skeleton', endpointDist: 10, corridorDist: 5, closing: 0.9 })) })
assert.strictEqual(into.action, 'refuse', 'into cluster refuses: ' + into.reason)
// Away direction: endpoint far, corridor clear of the group.
const away = death258ExploreHostileDecision({ hp: 16, food: 8, hostiles: Array.from({ length: 4 }, () => ({ name: 'skeleton', endpointDist: 34, corridorDist: 18, closing: 0.9 })) })
assert.ok(away.cost < into.cost / 2, 'away much cheaper: ' + away.reason)
// Calm / distant collapses to go.
assert.strictEqual(death258ExploreHostileDecision({ hp: 20, food: 20, hostiles: [] }).action, 'go')
assert.strictEqual(death258ExploreHostileDecision({ hp: 20, food: 20, hostiles: [{ name: 'skeleton', endpointDist: 45, corridorDist: 40, closing: 0 }] }).action, 'go')
// Single close shooter rotates; geared full-hp pays less than empty low-hp.
const single = death258ExploreHostileDecision({ hp: 16, food: 8, hostiles: [{ name: 'skeleton_horse', endpointDist: 8, corridorDist: 4, closing: 1.5 }] })
assert.notStrictEqual(single.action, 'go', 'mounted close rotates/refuses: ' + single.reason)
const geared = death258ExploreHostileDecision({ hp: 20, food: 20, weapon: true, shield: true, hostiles: Array.from({ length: 4 }, () => ({ name: 'skeleton', endpointDist: 10, corridorDist: 5, closing: 0.9 })) })
assert.ok(geared.cost < into.cost * 0.5, 'gear discounts: ' + geared.reason)

// Tunnel replay: 3 segments, threat 12->9 seals/holds, not ascend/continue.
const tun = migrationTunnelDecision({ segments: 3, displacement: 3, nearRanged: 9, nearRangedStart: 12, distAnchor: 20, tod: 9000, ascentBlocks: 3, secsPerSegment: 8 })
assert.strictEqual(tun.action, 'sealHold', 'closing tunnel sealHold: ' + tun.reason)
// Threat receding keeps tunnelling; risk decayed still ascends.
assert.strictEqual(migrationTunnelDecision({ segments: 3, displacement: 3, nearRanged: 18, nearRangedStart: 12, distAnchor: 20, tod: 9000, ascentBlocks: 3, secsPerSegment: 8 }).action, 'continue')
assert.strictEqual(migrationTunnelDecision({ segments: 10, displacement: 10, nearRanged: 40, nearRangedStart: 12, distAnchor: 40, tod: 9000, ascentBlocks: 3, secsPerSegment: 8 }).action, 'ascend')
console.log('test-death258-explore-hostile-corridor PASS')
