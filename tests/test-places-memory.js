'use strict'
const assert = require('assert')
const P = require('../src/bot/runtime/places')
const { buildBrief } = require('../src/bot/runtime/situation-brief')
let p = P.empty(); const now = 1000000000000
P.record(p, 'home', { x: 1.4, y: 64, z: 2 }, {}, now)
P.record(p, 'bed', [3, 64, 4], {}, now)
P.record(p, 'chest', [5, 64, 6], { contents: { cooked_beef: 4 }, contentsAt: now }, now)
P.record(p, 'chest', [6, 64, 6], { contents: { iron_ingot: 2 }, contentsAt: now }, now) // same chest dedupe
assert.strictEqual(p.chests.length, 1); assert.strictEqual(p.chests[0].contents.iron_ingot, 2)
P.record(p, 'death', [9, 64, 9], {}, now)
P.prune(p, now + P.TTL.death + 1); assert.strictEqual(p.death, null); assert.strictEqual(p.chests[0].contentsStale, true)
P.validate(p, [3, 64, 4], () => ({ name: 'air' }), now); assert.strictEqual(p.bed.stale, true)
assert.strictEqual(P.nearest(p, ['home', 'bed'], [0, 64, 0]).kind, 'home')
assert.ok(P.summary(p, [0, 64, 0]).join(' ').includes('箱子'))
const brief = buildBrief({ self: { pos: [10, 64, 20], hp: 20, food: 20 } })
assert.ok(brief.text.includes('Position 10,64,20'), brief.text) // brief English since 36c5589
console.log('test-places-memory PASS')
