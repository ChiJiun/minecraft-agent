// FAST_FAIL_BREAKER_V1: a task that fails in ~0ms (policy_deferred re-queued
// at once) must not spin a tight loop; slow failures are left alone;
// reflexes are never cooled down beyond a 1s gap; success and death reset.
'use strict'
const assert = require('assert'), fs = require('fs'), path = require('path')
const { createBreaker } = require('../src/bot/runtime/fast-fail-breaker.js')
let now = 0; const logs = []
const br = createBreaker({ now: () => now, log: (...a) => logs.push(a.join(' ')) })
for (let i = 0; i < 3; i++) { assert.ok(br.check('getWoolBed').ok); br.record('getWoolBed', false, 1500); now += 1600 }
assert.strictEqual(br.check('getWoolBed').ok, false, 'tripped after 3 fast fails')
now += 15001; assert.ok(br.check('getWoolBed').ok, 'cooldown over')
for (let i = 0; i < 3; i++) { br.record('getWoolBed', false, 100); now += 200 }
const c = br.check('getWoolBed'); assert.ok(!c.ok && c.untilMs > 29000, 'exponential second trip')
for (let i = 0; i < 3; i++) br.record('mineIron', false, 45000)
assert.ok(br.check('mineIron').ok, 'slow failures are not throttled here')
for (let i = 0; i < 5; i++) br.record('escapeWater', false, 200, true)
assert.strictEqual(br.check('escapeWater', true).ok, false, 'reflex min gap'); now += 1001
assert.ok(br.check('escapeWater', true).ok, 'reflex never cooled down')
br.record('getWoolBed', true, 5000); assert.ok(br.check('getWoolBed').ok, 'success clears')
for (let i = 0; i < 3; i++) br.record('x', false, 10); br.reset(); assert.ok(br.check('x').ok, 'reset clears')
// 0ms failure loop: at most a handful of real runs per minute
{
  let t = 0; const b = createBreaker({ now: () => t, log: () => {} }); let runs = 0
  for (; t < 60000; t += 5) { if (b.check('loop').ok) { runs++; b.record('loop', false, 0) } }
  assert.ok(runs <= 10, 'tight loop throttled, runs/min=' + runs) // unthrottled: 12000
}
// bot.js wiring: outer runSkill checks + records; dedupe/drop are not failures; death resets
const bot = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
const rs = bot.slice(bot.indexOf('async function runSkill ('), bot.indexOf('async function runSkillLegacy'))
assert.ok(/_skillBreaker\.record\(/.test(rs) && !/_skillBreaker\.check/.test(rs), 'NO_THRESHOLD breaker records only, never blocks')
assert.ok((rs.match(/meta\.skipped = true/g) || []).length >= 3, 'dedupe / queue full / ActionManager skip not counted')
assert.ok(/__deathAt = Date\.now\(\); _skillBreaker\.reset\(\)/.test(bot), 'death resets breaker')
console.log('FAST_FAIL_BREAKER_V1 PASS')
