// REPEAT_WATER_POCKET_DIG_V1 (2026-12-16 user: bot repeats same action):
// enclosed pocket (-75,49,986): door air pocket made eye clear
// intermittently, escape fell into through-wall shore/column swims
// (movedXZ=0), boat/pillar retries; gravel/granite digs vetoed by
// airborne+submerged 25x penalty. Grounded in the pocket dig is ~1s.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')

assert.ok(src.includes('REPEAT_WATER_POCKET_DIG_V1'), 'marker present')
assert.ok(src.includes('groundedPocketDigEscape'), 'grounded pocket dig exists')
assert.ok(src.includes('enclosedWaterPocket()'), 'enclosed branch keyed on ceiling pocket, not eye')
assert.ok(src.includes('pocket dry != ashore'), 'dry door pocket is not escape success')
assert.ok(src.includes('suppressing sideways column swim'), 'repeat suppresses through-wall swim')
assert.ok(src.includes('noWaterDigLock'), 'grounded dig does not re-enable jump bobbing')
assert.ok(src.includes('same cell') && src.includes('repeatFails'), 'same-cell repeat tracking')

const seg = src.slice(src.indexOf('function waterRepeatDecision'), src.indexOf('function ceilingSolidAbove'))
const { waterRepeatDecision } = new Function(seg + ';return {waterRepeatDecision}')()

// Live case: enclosed, repeats, door carried, gravel hand dig 22.5s airborne+submerged
const live = waterRepeatDecision({ repeatFails: 3, ceilingSolid: true, eyeWater: true, oxygen: 20, hasDoor: true, grounded: false, digMs: 22500 })
assert.strictEqual(live.action, 'pocketDig', 'enclosed repeat: pocket dig wins')
assert.strictEqual(live.suppressSwim, true, 'enclosed repeat: swim suppressed')
assert.strictEqual(live.groundedDigMs, 900, 'grounded+eye-air gravel ~0.9s, not 22.5s')
assert.ok(live.scores.swim < 0 && live.scores.boat < 0 && live.scores.shore < 0, 'through-wall strategies priced out')

// Granite with stone pick: 14.1s airborne+submerged -> grounded eye-air fast
const granite = waterRepeatDecision({ repeatFails: 1, ceilingSolid: true, eyeWater: true, hasDoor: true, grounded: false, digMs: 14100 })
assert.ok(granite.groundedDigMs < 1000, 'grounded granite dig under 1s')

// Open water, no repeats: normal shore swim still wins (no overcorrection)
const open = waterRepeatDecision({ repeatFails: 0, ceilingSolid: false, eyeWater: false, oxygen: 20, hasDoor: false, grounded: false })
assert.ok(['swim','shore'].includes(open.action), 'open water: swim/shore wins, not pocket dig')
assert.strictEqual(open.suppressSwim, false, 'open water: swim not suppressed')

// Repeat cost is continuous: more same-cell failures, swim keeps dropping
const r1 = waterRepeatDecision({ repeatFails: 1, ceilingSolid: true, hasDoor: true })
const r5 = waterRepeatDecision({ repeatFails: 5, ceilingSolid: true, hasDoor: true })
assert.ok(r5.scores.swim < r1.scores.swim && r5.scores.pocketDig > r1.scores.pocketDig, 'repeat failures reprice strategies continuously')
console.log('test-water-repeat PASS')
