// DEATH255_CLEAR_COLUMN_SWIM_EVIDENCE_V1 (2026-12-25 death #255): capped
// shore overhang (43.3,61.2,904.3) hp11 empty-handed; clearColumn sideways
// swims at oxygen 7 -> 3 -> 0 each priced dist/2.2 only, actual segment
// fixed 3s swim + 2s surface, body oscillated back eye-submerged, no
// failure evidence crossed attempts, dig/pillar only ran at oxygen0.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH255_CLEAR_COLUMN_SWIM_EVIDENCE_V1'), 'marker')
assert.ok(src.includes('clearSwimFailEvidence255'), 'evidence wired')
assert.ok(src.includes('clearSwimFailEvidence: clearSwimFailEvidence255()'), 'caller passes evidence')
assert.ok(src.includes('DEATH255 sideways swim gained no air'), 'no-air log')
assert.ok(src.includes('DEATH255 clear-column swim priced out'), 'priced-out log')

const seg = src.slice(src.indexOf('function oxygenBudgetMs'), src.indexOf('function ceilingSolidAbove'))
const { death255ClearColumnSwimDecision, waterCaveDecision } = new Function(seg + ';return {death255ClearColumnSwimDecision, waterCaveDecision}')()

// Replay attempt 1: oxygen7 hp11 dist2.2 no failures -> swim still allowed.
const a1 = death255ClearColumnSwimDecision({ oxygen: 7, hp: 11, dist: 2.2, reachable: true, failEvidence: 0 })
assert.strictEqual(a1.action, 'swim', 'first near column swims: ' + a1.reason)
assert.ok(a1.segmentMs > a1.swimMs, 'segment includes turn/surface overhead')

// Replay attempt 2 as it happened: oxygen3 hp11 dist4.4 after one no-air
// failure -> priced out, dig/seal/pillar instead of burning last oxygen.
const a2 = death255ClearColumnSwimDecision({ oxygen: 3, hp: 11, dist: 4.4, reachable: true, failEvidence: 1 })
assert.strictEqual(a2.action, 'priced_out', 'second farther swim after failure priced out: ' + a2.reason)
assert.ok(a2.effSpeed < a1.effSpeed, 'failure evidence decays effective speed')

// Attempt 3 oxygen0 after two failures: priced out.
const a3 = death255ClearColumnSwimDecision({ oxygen: 0, hp: 8, dist: 2.7, reachable: true, failEvidence: 2 })
assert.strictEqual(a3.action, 'priced_out', 'oxygen0 repeat priced out: ' + a3.reason)

// Counterexamples: fresh pocket, full oxygen, near column -> swim.
const fresh = death255ClearColumnSwimDecision({ oxygen: 20, hp: 20, dist: 3, reachable: true, failEvidence: 0 })
assert.strictEqual(fresh.action, 'swim', 'fresh near column swims')
// Unreachable line never swims regardless of budget.
assert.strictEqual(death255ClearColumnSwimDecision({ oxygen: 20, hp: 20, dist: 1, reachable: false }).action, 'priced_out')
// Evidence decays pricing continuously: same geometry, more failures, lower score.
const s0 = death255ClearColumnSwimDecision({ oxygen: 14, hp: 20, dist: 3, reachable: true, failEvidence: 0 })
const s2 = death255ClearColumnSwimDecision({ oxygen: 14, hp: 20, dist: 3, reachable: true, failEvidence: 2 })
assert.ok(s2.segmentMs > s0.segmentMs && s2.score < s0.score, 'evidence reprices segment up / score down')

// waterCaveDecision integration: after failures the pocket dig outbids the
// repeat sideways swim; with no failures the near column still wins.
const caveFail = waterCaveDecision({ capped: true, oxygen: 3, hp: 11, clearColumnDist: 4.4, clearColumnReachable: true, clearSwimFailEvidence: 1, digMs: 3000, hasBlocks: true })
assert.notStrictEqual(caveFail.action, 'clearColumn', 'cave: repeat swim no longer wins: ' + caveFail.reason)
const caveFresh = waterCaveDecision({ capped: true, oxygen: 18, hp: 20, clearColumnDist: 3, clearColumnReachable: true, clearSwimFailEvidence: 0, hasDoor: true, hasBlocks: true })
assert.strictEqual(caveFresh.action, 'clearColumn', 'cave: fresh near column still wins')
console.log('test-death255-clear-column-swim-evidence PASS')
