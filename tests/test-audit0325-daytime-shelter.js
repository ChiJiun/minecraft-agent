// AUDIT0325_DAYTIME_SHELTER_PRICING_V1 replay: 2026-12-24 03:13-03:23 Taipei.
// Dawn tod286 secondsToSpawn=646: stale explicit !nightShelter sealed in
// daylight; whole window alternated gatherWood policy-cancelled with seal
// attempts at 646/598/550/477/341/236/191/143/100/50s to spawn, zero logs.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
const seg = src.slice(src.indexOf('function audit0325DaytimeShelterDecision'), src.indexOf('function duskShelterHold'))
const { audit0325DaytimeShelterDecision } = new Function(seg + ';return {audit0325DaytimeShelterDecision}')()
const base = { leadSeconds: 45, surfaceSpawn: false, deepDark: false, shelterDue: false, enclosed: false, hp: 19, food: 10, hasPick: false, damageFresh: 0 }
// replay dawn: enderman 11.1 closing 1.6, no damage -> defer, keep daylight
let r = audit0325DaytimeShelterDecision({ ...base, secondsToSpawn: 646, hostileDist: 11.1, closingSpeed: 1.6 })
assert.strictEqual(r.action, 'deferDaylight', JSON.stringify(r))
// mid-morning repeats that wasted the window also defer
for (const secs of [598, 550, 477, 341, 236]) {
  r = audit0325DaytimeShelterDecision({ ...base, secondsToSpawn: secs, hostileDist: 14, closingSpeed: 0 })
  assert.strictEqual(r.action, 'deferDaylight', secs + ' ' + JSON.stringify(r))
}
// as spawn approaches inside the seal lead, sealing wins again
r = audit0325DaytimeShelterDecision({ ...base, secondsToSpawn: 50, hostileDist: 14, closingSpeed: 0 })
assert.strictEqual(r.action, 'seal', JSON.stringify(r))
// night / deep dark / shelterDue never defer
assert.strictEqual(audit0325DaytimeShelterDecision({ ...base, secondsToSpawn: 646, surfaceSpawn: true, shelterDue: true }).action, 'seal')
assert.strictEqual(audit0325DaytimeShelterDecision({ ...base, secondsToSpawn: 646, deepDark: true, shelterDue: true }).action, 'seal')
// already enclosed: stay, do not dig out into daylight pricing
assert.strictEqual(audit0325DaytimeShelterDecision({ ...base, secondsToSpawn: 646, enclosed: true }).action, 'seal')
// daytime contact + fresh damage prices sealing back in (combat dig-in)
r = audit0325DaytimeShelterDecision({ ...base, secondsToSpawn: 646, hostileDist: 2, closingSpeed: 2, damageFresh: 1 })
assert.strictEqual(r.action, 'seal', JSON.stringify(r))
// wiring: shelterForNight prices before sealing, defer is policy cancel
assert.ok(src.includes('AUDIT0325_DAYTIME_SHELTER_PRICING_V1'))
assert.ok(src.includes("if (_dec325.action === 'deferDaylight')"))
assert.ok(!src.includes('NO_THRESHOLD agent decides to seal hole'), 'unpriced daytime seal log must be gone')
console.log('test-audit0325-daytime-shelter PASS')
