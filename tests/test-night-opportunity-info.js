// NIGHT_OPPORTUNITY_INFO_V1: night waiting vs indoor work is priced from
// facts (time, shelter, stock marginal value, known ore, tool, risk).
// Existing iron stock must never stop mining via a quota early-exit:
// live 2026-12-16 bot held raw_iron 6 + ingot 1 at hp20/food20 sealed,
// staircaseMine returned in 0s on the old >=6 quota, counted as failure,
// cooled down, and the night was spent idle in shelter.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('NIGHT_OPPORTUNITY_INFO_V1'))
assert(!src.includes("if (count('raw_iron') + count('iron_ingot') >= 6) return true"), 'no iron quota early exit in staircaseMine')
assert(!src.includes("count('raw_iron') + count('iron_ingot') >= 8 && drop === 'raw_iron'"), 'no iron quota in ore scan')
assert(src.includes('no iron quota exists'), 'summary states no quota')
assert(src.includes('nightOpportunityBriefLine'), 'brief presents night facts')
assert(src.includes('__stairMineResult'), 'progress verify recorded')
const a = src.indexOf('function nightMineDecision'); const b = src.indexOf('function nightMineSnapshot', a)
assert(a > 0 && b > a); eval(src.slice(a, b).replace('function nightMineDecision', 'globalThis.nightMineDecision = function nightMineDecision'))
const decide = nightMineDecision

// Live case: sealed, healthy, iron stock 7, known iron 12.7, mid-night.
const live = decide({ hp: 20, food: 20, cooked: 1, hasPick: true, pickDurability: 125, torches: 14, enclosed: true, hostileDist: 27, inWater: false, oxygen: 20, minsToDawn: 6, ironStock: 7, ironMarginal: 1.579, coalStock: 100, coalMarginal: 0.002, knownIronDist: 12.7, knownCoalDist: 23.5, y: 85, freeSlots: 6, hasBed: true })
assert(live.feasible && live.worthwhile && live.ok, 'sealed healthy night mining is worthwhile: ' + live.summary)
assert(live.sessionMin >= 2, 'priced session is real work, not 0s: ' + live.sessionMin)
assert(live.mineValue > live.waitValue, 'mining beats idle waiting when sealed and healthy')
assert(live.summary.includes('iron stock 7') && live.summary.includes('knownIronDist 12.7'), 'facts in summary')

// More iron stock lowers marginal value continuously, never a cliff/quota.
const poor = decide({ hp: 20, food: 20, cooked: 1, hasPick: true, pickDurability: 125, torches: 14, enclosed: true, hostileDist: 27, minsToDawn: 6, ironStock: 0, knownIronDist: 12.7, y: 60, freeSlots: 6, hasBed: true })
const rich = decide({ hp: 20, food: 20, cooked: 1, hasPick: true, pickDurability: 125, torches: 14, enclosed: true, hostileDist: 27, minsToDawn: 6, ironStock: 72, knownIronDist: 12.7, y: 60, freeSlots: 6, hasBed: true })
assert(poor.mineValue > live.mineValue && live.mineValue > rich.mineValue, 'marginal value decays with stock')
assert(rich.mineValue > 0, 'no hard full point')

// Risk prices down: unsealed + hostile near + low hp => wait/sleep win.
const risky = decide({ hp: 6, food: 4, cooked: 0, hasPick: true, pickDurability: 20, torches: 1, enclosed: false, hostileDist: 5, minsToDawn: 6, ironStock: 0, y: 70, freeSlots: 2, hasBed: false })
assert(risky.mineValue < live.mineValue && risky.waitValue > live.waitValue, 'risk shifts value to waiting')
assert(!risky.worthwhile, 'risky unsealed night not priced as mining session')

// Physical infeasibility is separate from value: no pick / in water.
assert(!decide({ hp: 20, food: 20, hasPick: false, enclosed: true, hostileDist: 27, minsToDawn: 6 }).feasible)
assert(!decide({ hp: 20, food: 20, hasPick: true, pickDurability: 100, enclosed: true, hostileDist: 27, minsToDawn: 6, inWater: true, oxygen: 8 }).feasible)

// Near dawn the session shrinks continuously instead of a fixed budget.
const dawn = decide({ hp: 20, food: 20, cooked: 1, hasPick: true, pickDurability: 125, torches: 14, enclosed: true, hostileDist: 27, minsToDawn: 1.2, ironStock: 7, ironMarginal: 1.579, knownIronDist: 12.7, y: 85, freeSlots: 6, hasBed: true })
assert(dawn.sessionMin < live.sessionMin, 'session priced by remaining night')
console.log('test-night-opportunity-info PASS liveMine=' + live.mineValue + ' wait=' + live.waitValue + ' sleep=' + live.sleepValue + ' session=' + live.sessionMin + 'min dawnSession=' + dawn.sessionMin)
