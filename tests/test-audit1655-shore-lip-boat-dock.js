// AUDIT1655_SHORE_LIP_BOAT_DOCK_V1 (2026-12-17 audit-1655): deaths135
// hp20/food2 trapped 08:43-08:56+ UTC in shore pocket (-13,62,790),
// escapeWater failed 256s/288s. (1) y64 bank over y62 water priced
// stepUp=1 penalty0 though floating feet y62.3 => climb ~1.7 > jump
// reach. (2) Boat steering XZ-close declared dock arrived=true in
// water y62.2 vs land y64, dismount failed, same boat re-boarded.
// (3) placeShoreStair dirt steps dug back out by digShoreStep, dirt
// 11->0; hand-dug cobblestone 50-250s repeated. (4) water-starve
// decision kept shore=2 eta~1s survivalProb0.94 because
// noProgressRounds resets on sideways progress. Upstream: explore
// relocate chose -14,793, the pocket itself.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const cand = [process.env.BOT_JS, path.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT1655_SHORE_LIP_BOAT_DOCK_V1'), 'marker')
assert.ok(src.includes('__placedShoreSteps'), 'placed step memory wired')
assert.ok(src.includes('__boatFailMem'), 'boat failure memory wired')
assert.ok(src.includes('trappedSec: (Date.now() - t0) / 1000'), 'caller passes trapped evidence')
assert.ok(src.includes('corridorWet176') && src.includes('shoreExploreBad(tx, tz'), 'explore wet check: DEATH176 corridor centre/side sampling + shore blacklist supersede the shore-lip neighbour tag')

function extract (start, end) {
  const a = src.indexOf(start); const b = src.indexOf(end, a)
  assert.ok(a > 0 && b > a, start)
  return src.slice(a, b)
}
const shore = new Function(
  extract('function shoreEffectiveClimb', '// SHORE_HITBOX_V1') +
  extract('function shoreHitboxDecision', 'function shoreHitboxAt') +
  ';return {shoreEffectiveClimb, landCandidateScore, shoreHitboxDecision}')()
const { boatDockDecision } = new Function(
  extract('function boatDockDecision', 'async function steerBoatTo') + ';return {boatDockDecision}')()
const { shoreStepDigDecision } = new Function(
  extract('function shoreStepDigDecision', 'function placedShoreStepAt') + ';return {shoreStepDigDecision}')()
const hunger = extract('const HUNGER_MECHANICS', 'function vitalsDecision')
const { waterStarveResetDecision } = new Function(
  hunger + extract('function waterStarveResetDecision', '// AUDIT0555_STORE_TRAP_V1') +
  ';return {waterStarveResetDecision}')()

// (1) live replay: surfY=63 (first air), land feet y64, swimmer feet 62.3
const climb = shore.shoreEffectiveClimb(64, 63, 62.3)
assert.ok(Math.abs(climb - 1.7) < 0.01, 'effective climb 1.7 not stepUp 1: ' + climb)
const lip = shore.shoreHitboxDecision({ headroomCells: 3, widthClear: 4, approachBlocked: 0, effectiveClimb: climb })
assert.ok(lip.penalty > 8, 'y64 lip priced, not penalty0: ' + lip.penalty)
assert.ok(lip.reasons.some(r => r.includes('jump reach')), 'reason names jump reach')
assert.strictEqual(lip.feasible, true, 'high lip still feasible with step/dig, not hard-banned')
// true low shore: land feet y63, same swimmer
const lowClimb = shore.shoreEffectiveClimb(63, 63, 62.3)
const low = shore.shoreHitboxDecision({ headroomCells: 3, widthClear: 4, approachBlocked: 0, effectiveClimb: lowClimb })
assert.ok(low.penalty < lip.penalty / 4, 'low shore far cheaper: ' + low.penalty + ' vs ' + lip.penalty)
// candidate ranking: low shore several blocks farther beats near lip
const nearLip = shore.landCandidateScore(2, 64, 63, 62.3) + lip.penalty
const farLow = shore.landCandidateScore(10, 63, 63, 62.3) + low.penalty
assert.ok(farLow < nearLip, 'far low shore wins over near lip: ' + farLow + ' < ' + nearLip)
// deep swimmer still prices by floating feet, not depth
assert.ok(Math.abs(shore.shoreEffectiveClimb(64, 63, 58) - 1.75) < 0.01, 'floating-feet pricing')

// (2) boat dock replay: XZ dist2.3, boat y62.2, land y64 => climb1.8
const dockHigh = boatDockDecision({ distXZ: 2.3, climb: 64 - 62.2, stuckTurns: 3 })
assert.strictEqual(dockHigh.arrived, false, 'XZ-close high bank not arrived: ' + dockHigh.reason)
assert.ok(dockHigh.reason.includes('still in water'))
const dockLow = boatDockDecision({ distXZ: 2.3, climb: 63 - 62.2, stuckTurns: 0 })
assert.strictEqual(dockLow.arrived, true, 'low bank dock arrives')
assert.ok(dockHigh.cost > dockLow.cost + 10, 'stuck+climb evidence raises dock cost')
assert.strictEqual(boatDockDecision({ distXZ: 9, climb: 0.5 }).arrived, false, 'far not arrived')

// (3) placed step never dug; hand cobble priced out; soft dig ok
assert.strictEqual(shoreStepDigDecision({ digMs: 800, oxygen: 20, eyeWater: false, isPlacedStep: true }).dig, false, 'own placed dirt step not dug back')
assert.strictEqual(shoreStepDigDecision({ digMs: 120000, oxygen: 20, eyeWater: false, noDrop: true }).dig, false, 'hand-dug cobblestone 120s no-drop priced out')
assert.strictEqual(shoreStepDigDecision({ digMs: 50000, oxygen: 20, eyeWater: false, noDrop: true }).dig, false, '50s no-drop priced out')
assert.strictEqual(shoreStepDigDecision({ digMs: 900, oxygen: 20, eyeWater: false, noDrop: false }).dig, true, 'soft diggable cell digs')
assert.strictEqual(shoreStepDigDecision({ digMs: 1200, oxygen: 20, eyeWater: false, noDrop: true }).dig, true, 'fast no-drop dig still allowed (continuous, not ban)')
assert.ok(shoreStepDigDecision({ digMs: 900, isPlacedStep: true }).cost > shoreStepDigDecision({ digMs: 900 }).cost, 'placed step cost priced highest')

// (4) starve decision replay: shore2 food2, fresh vs trapped evidence
const base = { hp: 20, food: 2, oxygen: 20, shoreDist: 2, shoreDy: 1.7, noProgressRounds: 0, hostileDist: 999, value: 5, canPlaceChest: true, pillarBlocks: 0, retrieveDist: 60 }
const fresh = waterStarveResetDecision({ ...base })
const trapped = waterStarveResetDecision({ ...base, trappedSec: 780, escapeFails: 2, triedLands: 6 })
assert.ok(trapped.trappedEvidence > 3, 'trapped evidence accumulates: ' + trapped.trappedEvidence)
assert.ok(trapped.etaSec > fresh.etaSec * 2, 'eta worsens with trapped evidence: ' + fresh.etaSec + ' -> ' + trapped.etaSec)
assert.ok(trapped.survivalProb < fresh.survivalProb, 'survivalProb drops: ' + fresh.survivalProb + ' -> ' + trapped.survivalProb)
assert.ok(trapped.scores.swim_shore < fresh.scores.swim_shore, 'swim score drops')
assert.ok(trapped.reason.includes('trappedEvidence='), 'reason shows evidence')
// fresh near-shore behaviour unchanged in spirit: eta still small
assert.ok(fresh.etaSec < 5, 'fresh eta small: ' + fresh.etaSec)

console.log('test-audit1655-shore-lip-boat-dock PASS')
