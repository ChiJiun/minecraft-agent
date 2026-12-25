// AUDIT2025_DAYLIGHT_BUDGET_TOOLCHAIN_V1 (2026-12-25 audit-2025): hp9/food0,
// food carry/chest 0, daylight. gatherWood session burned on escape/explore
// with zero logs; collectFood circuit-open, huntFood failed; then planner
// mineIron -> staircaseMine dug coal 2->8 / cobble peak 120, hp9->7, and the
// last stone pickaxe died with zero wood to rebuild the chain (6
// plank-equivalents). Root causes: mineRestockDecision had no supply path
// when no food existed anywhere (path=0 -> always mine), mining value did
// not price ore marginal value/proximity or irreplaceable pickaxe
// durability, escape staircase digs did not price the last pickaxe, and
// the escape prerequisite ate the priced task session. Continuous pricing
// only; counterexamples (reserves, near ore, sealed night work, true
// enclosed escape) must still mine/escape.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const botSrc = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(botSrc.includes('AUDIT2025_DAYLIGHT_BUDGET_TOOLCHAIN_V1'), 'marker present')

const seg = botSrc.slice(botSrc.indexOf('function mineRestockDecision'), botSrc.indexOf('function mineRestockDecisionNow'))
const { mineRestockDecision } = new Function(seg + ';return {mineRestockDecision}')()
const seg2 = botSrc.slice(botSrc.indexOf('const MINE_RESTOCK_TASKS'), botSrc.indexOf('function storageExcess'))
const { restockDeferDecision } = new Function(seg2 + ';return {restockDeferDecision}')()
const seg3 = botSrc.slice(botSrc.indexOf('function sessionCommitDecision'), botSrc.indexOf('function liveSessionCommit'))
const { sessionCommitDecision } = new Function(seg3 + ';return {sessionCommitDecision}')()
const seg4 = botSrc.slice(botSrc.indexOf('function verticalMoveDecision'), botSrc.indexOf('function stairDirDecision'))
const { verticalMoveDecision } = new Function(seg4 + ';return {verticalMoveDecision}')()

// Replay 12:17Z mineIron dispatch: hp9 food0 urgency ~18.4, no food
// anywhere, daylight forage feasibility ~0.19 (daylight .83 x prey .70 x
// collect/hunt cooling .325), iron marginal norm 1 (no iron stock) but no
// known ore, one pickaxe ~30 durability left, zero wood (replaceable 0),
// staircase session ~60 digs. Must defer to forage, not mine.
const replay = mineRestockDecision({ urgency: 18.39, hp: 9, hunger: 0, carryCooked: 0, chestCooked: 0, carryRaw: 0, forageFeasibility: 0.19, oreMarginalNorm: 1, knownOreDist: 999, sessionDigs: 60, pickDurabilityLeft: 30, pickCount: 1, pickReplaceable: 0 })
assert.strictEqual(replay.action, 'restock', 'starving daylight mining yields to forage: ' + JSON.stringify(replay))
assert.strictEqual(replay.pathKind, 'forage')
assert.ok(replay.toolShadow > 0.5, 'last irreplaceable pickaxe shadow priced: ' + replay.toolShadow)
assert.strictEqual(restockDeferDecision('mineIron', replay), true)
assert.strictEqual(restockDeferDecision('staircaseMine', replay), true)
assert.strictEqual(restockDeferDecision('mineCoal', replay), true)
// Supply-chain tasks are the forage path itself: never deferred by it.
for (const exempt of ['gatherWood', 'craftChain', 'explore', 'collectFood', 'huntFood', 'eat', 'chestStore', 'nightShelter']) {
  assert.strictEqual(restockDeferDecision(exempt, replay), false, exempt + ' not forage-deferred')
}

// Counterexample: sealed night underground work. Forage feasibility ~0
// (spawn-dark, enclosed) -> mining continues even starving.
const nightMine = mineRestockDecision({ urgency: 18.39, hp: 9, hunger: 0, carryCooked: 0, chestCooked: 0, carryRaw: 0, forageFeasibility: 0, oreMarginalNorm: 1, knownOreDist: 999, sessionDigs: 60, pickDurabilityLeft: 120, pickCount: 1, pickReplaceable: 0 })
assert.strictEqual(nightMine.action, 'mine', 'sealed night mining not blocked into idle: ' + JSON.stringify(nightMine))

// Counterexample: food + wood reserves, near iron, healthy pickaxe.
// hp16 hunger12, carried cooked, wood replaceable, iron 4 blocks away.
const nearIron = mineRestockDecision({ urgency: 5.5, hp: 16, hunger: 12, carryCooked: 3, chestCooked: 4, carryRaw: 0, forageFeasibility: 0.7, oreMarginalNorm: 1, knownOreDist: 4, sessionDigs: 24, pickDurabilityLeft: 120, pickCount: 2, pickReplaceable: 1 })
assert.strictEqual(nearIron.action, 'mine', 'reserves + near ore still mines: ' + JSON.stringify(nearIron))
assert.strictEqual(nearIron.toolShadow, 0, 'wood reserve makes pickaxe replaceable, no shadow')

// Counterexample: moderate hunger, no reserves, but exposed iron adjacent
// and a short session with a healthy pickaxe: ore proximity can still win.
const quickIron = mineRestockDecision({ urgency: 6, hp: 18, hunger: 11, carryCooked: 0, chestCooked: 0, carryRaw: 0, forageFeasibility: 0.45, oreMarginalNorm: 1, knownOreDist: 3, sessionDigs: 12, pickDurabilityLeft: 120, pickCount: 1, pickReplaceable: 0.5 })
assert.strictEqual(quickIron.action, 'mine', 'adjacent ore short session still mines: ' + JSON.stringify(quickIron))

// Fed miner untouched by forage path (hunger need ~0 at hunger 19).
const fed = mineRestockDecision({ urgency: 1.5, hp: 20, hunger: 19, carryCooked: 0, chestCooked: 0, carryRaw: 0, forageFeasibility: 0.9, oreMarginalNorm: 0.5, sessionDigs: 60, pickDurabilityLeft: 100, pickCount: 1, pickReplaceable: 0 })
assert.strictEqual(fed.action, 'mine', 'fed miner keeps mining')

// Continuity: forage score rises with feasibility and hunger need; tool
// shadow falls as wood reserve / durability rises. No step cliffs.
const base = { urgency: 14, hp: 12, carryCooked: 0, chestCooked: 0, carryRaw: 0, oreMarginalNorm: 0.6, sessionDigs: 60, pickDurabilityLeft: 30, pickCount: 1, pickReplaceable: 0 }
const fLow = mineRestockDecision({ ...base, hunger: 4, forageFeasibility: 0.2 }).restockScore
const fHigh = mineRestockDecision({ ...base, hunger: 4, forageFeasibility: 0.8 }).restockScore
assert.ok(fHigh > fLow, 'restock score continuous in forage feasibility')
const hLow = mineRestockDecision({ ...base, hunger: 14, forageFeasibility: 0.8 }).restockScore
const hHigh = mineRestockDecision({ ...base, hunger: 2, forageFeasibility: 0.8 }).restockScore
assert.ok(hHigh > hLow, 'restock score continuous in hunger need')
const shadowNoWood = mineRestockDecision({ ...base, hunger: 4, forageFeasibility: 0.5, pickReplaceable: 0 }).toolShadow
const shadowWood = mineRestockDecision({ ...base, hunger: 4, forageFeasibility: 0.5, pickReplaceable: 1 }).toolShadow
assert.ok(shadowNoWood > shadowWood && shadowWood === 0, 'tool shadow continuous in wood reserve')
const shadowWorn = mineRestockDecision({ ...base, hunger: 4, forageFeasibility: 0.5, pickDurabilityLeft: 10 }).toolShadow
const shadowFresh = mineRestockDecision({ ...base, hunger: 4, forageFeasibility: 0.5, pickDurabilityLeft: 130 }).toolShadow
assert.ok(shadowWorn > shadowFresh, 'tool shadow continuous in durability left')
// Bulk stock already high (cobble 120 -> stone marginal norm ~0.01) prices
// a mineStone session below a scarce-ore session at the same vitals.
const bulkStone = mineRestockDecision({ ...base, hunger: 10, forageFeasibility: 0.5, oreMarginalNorm: 0.01, knownOreDist: 5 }).mineScore
const scarceIron = mineRestockDecision({ ...base, hunger: 10, forageFeasibility: 0.5, oreMarginalNorm: 1, knownOreDist: 5 }).mineScore
assert.ok(scarceIron > bulkStone, 'ore marginal value prices session value')

// Legacy defaults unchanged: no forage inputs -> old no-food-anywhere mine.
assert.strictEqual(mineRestockDecision({ urgency: 12, carryCooked: 0, chestCooked: 0, carryRaw: 0 }).action, 'mine', 'legacy caller unchanged')
assert.strictEqual(mineRestockDecision({ urgency: 12.04, carryCooked: 0, chestCooked: 7, carryRaw: 0, storageExcess: 300, chestDist: 20 }).pathKind, 'chest-restock', 'chest path unchanged')

// Session prerequisite: escape time adds to the priced session instead of
// eating it; no prerequisite -> identical legacy session.
const sessPlain = sessionCommitDecision('gatherWood', { marginalValue: 4, danger: 0 })
const sessEscape = sessionCommitDecision('gatherWood', { marginalValue: 4, danger: 0, prerequisiteSecs: 45 })
assert.strictEqual(sessEscape.commitSecs, sessPlain.commitSecs + 45, 'escape prerequisite extends session')
assert.strictEqual(sessionCommitDecision('gatherWood', { marginalValue: 4, danger: 0, prerequisiteSecs: 0 }).commitSecs, sessPlain.commitSecs)

// Vertical choice: last irreplaceable pickaxe + scaffold in hand -> pillar
// beats staircase dig; wood reserve restores stair dig; urgency (drowning)
// discounts the shadow so escape digging still happens.
const upBase = { dy: 4, horizontal: 0, hp: 9, scaffold: 64, frontDigMs: 1500, ceilingDigMs: 1500, headroom: 4, hasPick: true, hostileDist: 999, enclosed: true, skyVisible: false, pickDurabilityLeft: 12 }
const upNoWood = verticalMoveDecision({ ...upBase, pickReplaceable: 0 })
const upWood = verticalMoveDecision({ ...upBase, pickReplaceable: 1 })
const stairScore = d => d.ranked.find(x => x.method === 'stairDig').score
assert.ok(stairScore(upNoWood) < stairScore(upWood), 'last-pickaxe shadow lowers stair dig: ' + stairScore(upNoWood) + ' vs ' + stairScore(upWood))
assert.strictEqual(upNoWood.choice, 'pillar', 'scaffold pillar preserves last pickaxe: ' + JSON.stringify(upNoWood.ranked))
const upUrgent = verticalMoveDecision({ ...upBase, pickReplaceable: 0, inWater: true, oxygen: 6, urgency: 1 })
assert.ok(stairScore(upUrgent) > stairScore(upNoWood), 'urgency discounts tool shadow, escape dig still priced')

// Wiring assertions.
assert.ok(botSrc.includes('forageFeasibility: _forageFeas2025'), 'Now wiring forage feasibility')
assert.ok(botSrc.includes("dec.pathKind === 'forage'"), 'forage defer exemptions wired')
assert.ok(botSrc.includes('AUDIT2025_DAYLIGHT_BUDGET_TOOLCHAIN_V1 resumeIn30s'), 'dispatch log marker')
assert.ok(botSrc.includes('prerequisiteSecs'), 'session prerequisite wired')
assert.ok(botSrc.includes('pickReplaceable: Math.min(1, (countAny(LOGS) * 4'), 'vertical choice replaceable wired')
console.log('test-audit2025-daylight-budget-toolchain PASS', JSON.stringify({ replay, nearIron: nearIron.action, nightMine: nightMine.action }))
