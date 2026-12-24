// DAWN_EXIT_CAP_V1: the dawn-exit wait has a daylight-long cap, a shorter
// cap when waiting cannot regenerate hp, and an 8-block episode anchor.
'use strict'
const assert = require('assert'); const fs = require('fs'); const path = require('path')
const { dawnExitHoldDecision: d } = require('../src/bot/runtime/survival-state')
const zombie = d2 => [{ name: 'zombie', d: d2 }]
// unchanged: close hostile holds, low hp with regen holds, clear exits
assert.strictEqual(d({ hp: 20, hostiles: zombie(4), tod: 1000, waitedMs: 0 }).wait, true)
assert.strictEqual(d({ hp: 9, hostiles: zombie(10), tod: 1000, waitedMs: 0, canRegen: true }).wait, true)
assert.strictEqual(d({ hp: 9, hostiles: [], tod: 1000, waitedMs: 0 }).wait, false)
assert.strictEqual(d({ hp: 20, hostiles: zombie(10), tod: 1000, waitedMs: 0 }).wait, false, 'hp ok and hostile not close')
// daytime spiders are passive (audit0955)
assert.strictEqual(d({ hp: 5, hostiles: [{ name: 'spider', d: 5 }], tod: 2000, waitedMs: 0 }).wait, false)
// cap applies all daylight, also after tod 10000 (priced holder could hold all afternoon)
assert.strictEqual(d({ hp: 20, hostiles: [], pricedHolders: 1, tod: 11000, waitedMs: 0 }).wait, true)
assert.strictEqual(d({ hp: 20, hostiles: [], pricedHolders: 1, tod: 11000, waitedMs: 181000 }).wait, false, 'afternoon priced hold capped')
assert.strictEqual(d({ hp: 9, hostiles: zombie(3), tod: 3000, waitedMs: 181000 }).wait, false, 'morning cap unchanged')
// at night the cap does not push the bot out
assert.strictEqual(d({ hp: 9, hostiles: zombie(3), tod: 14000, waitedMs: 600000 }).wait, true)
// live 2026-12-25: hp 9 food 12 no food -> cannot regen -> shorter cap
assert.strictEqual(d({ hp: 9, hostiles: zombie(10), tod: 2500, waitedMs: 30000, canRegen: false }).wait, true, 'still lets a dawn mob burn briefly')
assert.strictEqual(d({ hp: 9, hostiles: zombie(10), tod: 2500, waitedMs: 61000, canRegen: false }).wait, false, 'no regen: stop waiting after 60s')
assert.strictEqual(d({ hp: 9, hostiles: zombie(10), tod: 2500, waitedMs: 61000, canRegen: true }).wait, true, 'regen: keeps the 180s cap')
// wiring in bot.js
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
const ls = src.slice(src.indexOf('async function leaveShelter'), src.indexOf("setGoal('Dawn leave shelter')"))
assert.ok(ls.includes('_fsm.dawnExitHoldDecision(') && ls.includes('canRegen: bot.food >= 18 || countAny(FOODS) > 0'), 'leaveShelter uses the decision with regen facts')
assert.ok(ls.includes('__dawnWaitAnchor') && !ls.includes('__dawnWaitKey'), 'episode anchor, not exact-cell key')
assert.ok(!ls.includes('_todW < 10000 && _waitedW > 180000'), 'old morning-only priced cap gone')
console.log('test-dawn-exit-cap PASS')
