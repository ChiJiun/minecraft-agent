// DEATH233_SHORE_OSCILLATION_COMMIT_V1 replay: 2026-12-24 01:45 Taipei.
// Shore lip (-63,61-63,958-960) hp18/food4 stone sword cobble30 dirt11:
// rounds 0-4 zero net progress at same lip, pillarFailEvidence 2->10,
// DEATH150 relocate cleared triedLands/zero swims so rounds 3-4 returned
// to identical lip, spawn window opened, drowned closed, hp18->0.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
const seg = src.slice(src.indexOf('function death233ShoreOscillationDecision'), src.indexOf('async function escapeWater'))
const { death233ShoreOscillationDecision } = new Function(seg + ';return {death233ShoreOscillationDecision}')()
// early calm first swim: continue rotation
let r = death233ShoreOscillationDecision({ trappedSec: 12, zeroProgressSwims: 1, pillarFailEvidence: 0, triedLands: 1, hostileDist: 24, closingSpeed: 0, damageFresh: 0, hp: 18, food: 12, blocks: 30, nightSpawn: false })
assert.strictEqual(r.action, 'continue_rotation', r.reason)
// death233 replay ~17:44:00Z trapped ~90s, zero swims accumulating,
// pillar fails 8, tried 3, spawn window opening, food4, blocks41
r = death233ShoreOscillationDecision({ trappedSec: 90, zeroProgressSwims: 4, pillarFailEvidence: 8, triedLands: 3, hostileDist: 13, closingSpeed: 0.8, damageFresh: 0, hp: 18, food: 4, blocks: 41, nightSpawn: true })
assert.strictEqual(r.action, 'commit_seal_pillar', r.reason)
// same oscillation, no blocks: relocate segment instead of seal
r = death233ShoreOscillationDecision({ trappedSec: 90, zeroProgressSwims: 4, pillarFailEvidence: 8, triedLands: 3, hostileDist: 13, closingSpeed: 0.8, damageFresh: 0, hp: 18, food: 4, blocks: 0, nightSpawn: true })
assert.strictEqual(r.action, 'commit_relocate_segment', r.reason)
// long calm daytime oscillation with blocks still commits (evidence accumulates)
r = death233ShoreOscillationDecision({ trappedSec: 180, zeroProgressSwims: 5, pillarFailEvidence: 6, triedLands: 4, hostileDist: 99, closingSpeed: 0, damageFresh: 0, hp: 20, food: 18, blocks: 20, nightSpawn: false })
assert.notStrictEqual(r.action, 'continue_rotation', r.reason)
// fresh damage + closing contact raises commit earlier
const calm = death233ShoreOscillationDecision({ trappedSec: 45, zeroProgressSwims: 2, pillarFailEvidence: 2, triedLands: 2, hostileDist: 20, closingSpeed: 0, damageFresh: 0, hp: 18, food: 10, blocks: 20, nightSpawn: false })
const hit = death233ShoreOscillationDecision({ trappedSec: 45, zeroProgressSwims: 2, pillarFailEvidence: 2, triedLands: 2, hostileDist: 3, closingSpeed: 1.2, damageFresh: 1, hp: 12, food: 4, blocks: 20, nightSpawn: true })
assert.ok(hit.commitScore > calm.commitScore * 1.8, hit.reason + ' vs ' + calm.reason)
// wiring: escapeWater evaluates decision, relocate keeps triedLands
assert.ok(src.includes('death233ShoreOscillationDecision({ trappedSec:'))
assert.ok(!src.includes('zeroProgressSwims150 = 0; mem.triedLands.clear()'), 'DEATH150 relocate must not clear failed-lip memory')
assert.ok(src.includes('DEATH233 all shore points tried'))
console.log('test-death233-shore-oscillation PASS')
