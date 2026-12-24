// DEATH243_CONTACT_TRADE_PRICING_V1 (2026-12-24 death #243): trapped
// water pocket at (2.3,61.4,958.7), hp7.6/food0, stone sword, cobble x69,
// drowned dist 2.1, ~160s trapped. capability=1 zeroed exposure, so
// knockbackClimb beat pillar (discounted by decayed pillarFails=0.51)
// and traded hp 7.6 -> 2.6 before pillar won too late.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH243_CONTACT_TRADE_PRICING_V1'), 'marker present')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const decide = extract('waterHostileDecision')

// Replay 15:19:11Z decision inputs from live log.
const replay = { hp: 7.59, oxygen: 20, hostileDist: 2.14, lastProgress: 0.003, grounded: false, hasBlocks: true, pillarFails: 0.51, ceilingSolid: false, eyeWater: true, weapon: true, shield: false, hostileCount: 1, zeroProgress: 1.04, swimAwayZero: 0, trappedSecs: 161, hpLoss: 1.74, damageFresh: 0, hostileName: 'drowned', los: true }
const r = decide(replay)
assert.strictEqual(r.action, 'pillar', 'death243 replay pillars instead of trading hits ' + JSON.stringify(r.scores) + ' trade=' + r.trade243)
assert.ok(r.trade243 > 0.3, 'trade evidence priced ' + r.trade243)

// Preserved DEATH165: proven pillar failure (pillarFails=2) keeps knockback.
assert.strictEqual(decide({ hp: 8.4, oxygen: 20, hostileDist: 1.9, lastProgress: 2.0, grounded: false, hasBlocks: true, pillarFails: 2 }).action, 'knockbackClimb', 'proven pillar failure keeps knockback')
// Preserved DEATH116: full hp, no blocks, stalled -> knockbackClimb.
assert.strictEqual(decide({ hp: 20, oxygen: 20, hostileDist: 5, lastProgress: 0, grounded: true, hasBlocks: false }).action, 'knockbackClimb', 'full hp no blocks knockback')
// Low hp but no blocks: pillar stays priced out, separation/knockback only.
assert.notStrictEqual(decide({ ...replay, hasBlocks: false }).action, 'pillar', 'no blocks no pillar')
// Fresh contact, full hp, blocks: pillar already first (unchanged).
assert.strictEqual(decide({ hp: 20, oxygen: 20, hostileDist: 2, lastProgress: 0, grounded: true, hasBlocks: true, pillarFails: 0 }).action, 'pillar', 'full hp blocks pillar')
// Distant hostile: trade evidence decays with reach envelope.
assert.ok(decide({ ...replay, hostileDist: 12 }).trade243 < 0.05, 'distant trade decays')
// Progressing swim at full hp is not abandoned.
assert.strictEqual(decide({ hp: 20, oxygen: 20, hostileDist: 4, lastProgress: 2.5, grounded: false, hasBlocks: false }).action, 'swimShore', 'progressing swim continues')

console.log('test-death243-contact-trade-pricing PASS', JSON.stringify(r.scores))
