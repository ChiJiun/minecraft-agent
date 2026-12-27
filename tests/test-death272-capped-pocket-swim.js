// DEATH272_CAPPED_POCKET_SWIM_FEASIBILITY_V1 (2026-12-27 death #272):
// flooded sealed exit, breathable pocket oxygen full; witch@18.3 no
// damage closing 0 priced escape 1.77 > dig 1.04, shore swims under a
// solid ceiling made zero progress, oxygen 19 -> 0, along-shore swims
// continued after DEATH120/255 priced the clear column out, drowned.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH272_CAPPED_POCKET_SWIM_FEASIBILITY_V1'), 'marker')
assert.ok(src.includes('cappedCeiling: (typeof ceilingSolidAbove'), 'caller wiring')
assert.ok(src.includes("action === 'airPocket'"), 'airPocket executor branch')
function extract (name) { const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n}')); assert.ok(m, name); return eval('(' + m[0].replace('function ' + name, 'function') + ')') }
const decide = extract('waterEscapeHostileDecision')
// Replay: witch 18.3, capped ceiling, oxygen 17 -> dig (pocket) wins.
const replay = decide({ hostileName: 'witch', hostileDist: 18.3, closingSpeed: 0, recentDamageMs: null, hp: 20, oxygen: 17, obsSecs: 2, los: true, enclosed: false, inWater: true, cappedCeiling: true, zeroSwimEvidence: 0 })
assert.strictEqual(replay.action, 'dig', 'capped far witch keeps pocket dig: ' + replay.reason)
// Same witch, open sky: unchanged hostileEscape.
assert.strictEqual(decide({ hostileName: 'witch', hostileDist: 18.3, closingSpeed: 0, recentDamageMs: null, hp: 20, oxygen: 17, obsSecs: 2, los: true, enclosed: false, inWater: true, cappedCeiling: false }).action, 'hostileEscape', 'open sky unchanged')
// Skeleton horse 6.5 capped, oxygen 2, zero-progress evidence -> dig.
assert.strictEqual(decide({ hostileName: 'skeleton_horse', hostileDist: 6.5, closingSpeed: 0, recentDamageMs: null, hp: 20, oxygen: 2, obsSecs: 15, los: true, enclosed: false, inWater: true, cappedCeiling: true, zeroSwimEvidence: 1.6 }).action, 'dig', 'capped zero-progress reprices to dig/air pocket')
// Contact fresh damage under ceiling still escapes/knockbacks.
assert.strictEqual(decide({ hostileName: 'drowned', hostileDist: 2.0, closingSpeed: 1, recentDamageMs: 300, hp: 14, oxygen: 10, obsSecs: 0, los: true, enclosed: false, inWater: true, cappedCeiling: true, zeroSwimEvidence: 1 }).action, 'hostileEscape', 'contact fresh damage still escapes')
const hostile = extract('waterHostileDecision')
// Incident decision point: ceiling, eyeWater, oxygen 0, zero progress.
const inc = hostile({ hostileDist: 6.5, oxygen: 0, hp: 18, lastProgress: 0, grounded: false, hasBlocks: true, ceilingSolid: true, eyeWater: true, weapon: true, shield: true, hostileCount: 1, zeroProgress: 1.6, swimAwayZero: 0, trappedSecs: 15, hpLoss: 2, damageFresh: 0, hostileName: 'skeleton_horse', los: true })
assert.strictEqual(inc.action, 'airPocket', 'air pocket beats capped swimAway: ' + inc.reason + ' ' + JSON.stringify(inc.scores))
// Open sky: airPocket never wins.
const open = hostile({ hostileDist: 6.5, oxygen: 0, hp: 18, lastProgress: 0, grounded: false, hasBlocks: true, ceilingSolid: false, eyeWater: true, weapon: true, shield: true, hostileCount: 1, zeroProgress: 1.6, hostileName: 'skeleton_horse', los: true })
assert.notStrictEqual(open.action, 'airPocket', 'open sky no air pocket')
console.log('test-death272-capped-pocket-swim PASS', replay.reason, '|', inc.action, JSON.stringify(inc.scores))
