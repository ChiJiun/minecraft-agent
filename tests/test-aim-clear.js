// AIM_CLEAR_V1: crosshair blocked -> find a visible aim point first,
// otherwise dig the occluder away first. Applies to every dig target.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')

const gridM = src.match(/function aimGridOffsets[\s\S]*?\n}/)
assert.ok(gridM, 'aimGridOffsets exists')
const grid = eval('(' + gridM[0].replace('function aimGridOffsets', 'function') + ')')()
assert.strictEqual(grid.length, 27, '27 aim points simulated')
assert.ok(grid.some(([x, y, z]) => x === 0.15 && z === 0.85), 'edge aim points included, not only center')

const decM = src.match(/function aimClearDecision[\s\S]*?\n}/)
assert.ok(decM, 'aimClearDecision exists')
const decide = eval('(' + decM[0].replace('function aimClearDecision', 'function') + ')')

// High leaves (y+4): eye distance within reach clears even though feet distance > 4.4 (old bug).
let d = decide({ hits: [{ name: 'birch_leaves', eyeDist: 4.2, blocks: 20 }], clears: 0, targetEyeDist: 4.4 })
assert.strictEqual(d.action, 'clear'); assert.strictEqual(d.hit.name, 'birch_leaves')
// Soft occluder preferred over stone; most-blocking first among soft.
d = decide({ hits: [{ name: 'stone', eyeDist: 2, blocks: 27 }, { name: 'oak_leaves', eyeDist: 3, blocks: 5 }, { name: 'dirt', eyeDist: 2.5, blocks: 9 }], clears: 0, targetEyeDist: 4 })
assert.strictEqual(d.hit.name, 'dirt')
// Any occluder type can be cleared (log behind log, stone behind dirt target).
d = decide({ hits: [{ name: 'cobblestone', eyeDist: 1.5, blocks: 10 }], clears: 0, targetEyeDist: 2.5 })
assert.strictEqual(d.action, 'clear')
// Never dig functional/valuable blocks or support under feet: reposition instead.
for (const name of ['chest', 'oak_bed', 'crafting_table', 'tnt', 'bedrock', 'lava']) {
  d = decide({ hits: [{ name, eyeDist: 2, blocks: 27 }], clears: 0, targetEyeDist: 3 })
  assert.strictEqual(d.action, 'reposition', name + ' not cleared')
}
d = decide({ hits: [{ name: 'dirt', eyeDist: 1, blocks: 27, underFeet: true }], clears: 0, targetEyeDist: 3 })
assert.strictEqual(d.action, 'reposition', 'support block not cleared')
// Occluder out of dig reach: move closer first, do not fail aiming.
d = decide({ hits: [{ name: 'oak_leaves', eyeDist: 5.2, blocks: 27 }], clears: 0, targetEyeDist: 5.6 })
assert.strictEqual(d.action, 'moveCloser')
// Failed occluder excluded, next one tried; clear cap stops loops.
d = decide({ hits: [{ name: 'oak_leaves', eyeDist: 2, blocks: 20, failed: true }, { name: 'dirt', eyeDist: 2.5, blocks: 3 }], clears: 1, targetEyeDist: 4 })
assert.strictEqual(d.hit.name, 'dirt')
d = decide({ hits: [{ name: 'oak_leaves', eyeDist: 2, blocks: 20 }], clears: 6, targetEyeDist: 4 })
assert.strictEqual(d.action, 'reposition', 'clear cap')

// Wiring: simulated aim before turning head, clear retries aiming without consuming attempt.
const dig = src.slice(src.indexOf('async function digBlockInner'), src.indexOf('async function collectDrops'))
assert.ok(dig.includes('aimGridOffsets()') && dig.includes('bot.world.raycast(eyePos'), 'raycast aim simulation wired')
assert.ok(dig.includes("'[digging clearing]'") && dig.includes('attempt--; continue'), 'clear occluder then re-aim')
assert.ok(dig.includes("'[digging aim]'"), 'alternate aim point logged')
assert.ok(!dig.includes('cursor.position.distanceTo(bot.entity.position) <= 4.4'), 'old feet-distance clear gate removed')
console.log('test-aim-clear PASS')
