// DEATH123_CONTACT_FLEE_V1: approachFight goto ran into a closing zombie,
// decision flipped to flee at contact range, sprint moved ~4.5 blocks in
// 7s while hp13.5->0; pillar fallback sat after the full flee loop.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH123_CONTACT_FLEE_V1'), 'marker')
assert.ok(src.includes('[flee contact] DEATH123'), 'contact wiring log')
assert.ok(src.includes('[combat approach abort] DEATH123'), 'approach segment wiring log')
assert.ok(!src.includes('await gotoNear(h.position, 2, 9000)'), 'single long approach goto removed')
const seg = src.slice(src.indexOf('function fleeContactDecision'), src.indexOf('async function fleeOrFight'))
const { fleeContactDecision } = new Function(seg + ';return {fleeContactDecision}')()
// Death #123 replay ~2s into flee: zombie 1.5 away, hp13.5->8.5, moved ~2.
assert.strictEqual(fleeContactDecision({ dist: 1.5, hpLoss: 5, moved: 2, elapsedMs: 2000, scaffold: 48, mobName: 'zombie' }).action, 'pillar')
// Clean escape: distance opening, no hp loss, fast displacement.
assert.strictEqual(fleeContactDecision({ dist: 6, hpLoss: 0, moved: 9, elapsedMs: 2000, scaffold: 48, mobName: 'zombie' }).action, 'continue')
// Contact but actually escaping fast with no bleed yet: keep sprinting.
assert.strictEqual(fleeContactDecision({ dist: 2, hpLoss: 0, moved: 8, elapsedMs: 2000, scaffold: 48, mobName: 'zombie' }).action, 'continue')
// No scaffold: cannot pillar, flee/dig paths remain.
assert.strictEqual(fleeContactDecision({ dist: 1.5, hpLoss: 5, moved: 2, elapsedMs: 2000, scaffold: 0, mobName: 'zombie' }).action, 'continue')
// Ranged/spider/creeper: pillaring does not help, keep fleeing.
assert.strictEqual(fleeContactDecision({ dist: 1.5, hpLoss: 5, moved: 2, elapsedMs: 2000, scaffold: 48, mobName: 'skeleton' }).action, 'continue')
// Continuous: more hp loss / less progress monotonically raise the score.
const a = fleeContactDecision({ dist: 2, hpLoss: 0, moved: 4, elapsedMs: 2000, scaffold: 48, mobName: 'zombie' })
const b = fleeContactDecision({ dist: 2, hpLoss: 3, moved: 4, elapsedMs: 2000, scaffold: 48, mobName: 'zombie' })
const c = fleeContactDecision({ dist: 2, hpLoss: 3, moved: 1, elapsedMs: 2000, scaffold: 48, mobName: 'zombie' })
assert.ok(b.score > a.score && c.score > b.score, 'continuous repricing')
console.log('test-death123-contact-flee PASS')
