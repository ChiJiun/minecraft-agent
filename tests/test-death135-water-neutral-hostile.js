// DEATH135_WATER_NEUTRAL_HOSTILE_V1: death #135 (2026-12-17) shore-pit
// water rescue oscillated ~3 minutes while a neutral enderman ~6.5 blocks
// away binary-aborted every stair-dig escape; a drowned then closed in and
// shore-swim aborts fell through to slow pillar/steps under contact hits.
const fs = require('fs')
const assert = require('assert')
const bot = fs.readFileSync(require('path').join(__dirname, '../src/bot/bot.js'), 'utf8')
function extract (name) {
  const m = bot.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const decide = extract('waterEscapeHostileDecision')
const neutral = extract('endermanNeutralDecision')
// Death #135 replay: long-observed calm enderman at 6.5, no damage/gaze.
const calm = neutral({ hostileDist: 6.5, stillSecs: 90, hostileClosingSpeed: 0, recentDamageMs: null, gazeAlignment: 0 })
assert.ok(calm.neutralEvidence > 0.7, 'calm enderman neutral evidence high: ' + calm.reason)
assert.strictEqual(decide({ hostileName: 'enderman', hostileDist: 6.5, neutralFactor: calm.factor, closingSpeed: 0, recentDamageMs: null, hp: 20, oxygen: 20 }).action, 'dig', 'neutral enderman must not block stair-dig escape')
// Fresh / provoked enderman keeps teleport-reach pricing and aborts.
assert.strictEqual(decide({ hostileName: 'enderman', hostileDist: 6.5, neutralFactor: 1, closingSpeed: 0, recentDamageMs: null, hp: 20, oxygen: 20 }).action, 'hostileEscape', 'fresh enderman still aborts dig')
const gazed = neutral({ hostileDist: 6.5, stillSecs: 90, hostileClosingSpeed: 0, recentDamageMs: null, gazeAlignment: 0.99 })
assert.strictEqual(decide({ hostileName: 'enderman', hostileDist: 6.5, neutralFactor: gazed.factor, closingSpeed: 0, recentDamageMs: null, hp: 20, oxygen: 20 }).action, 'hostileEscape', 'gaze-provoked enderman aborts dig')
// AUDIT1955 superseded 'point-blank neutral evidence is zero': long
// no-hit stillness at contact range is strong neutral evidence (an
// aggro enderman hits within seconds), so the dig continues; a fresh
// close enderman still aborts.
const close = neutral({ hostileDist: 3, stillSecs: 300, hostileClosingSpeed: 0, recentDamageMs: null, gazeAlignment: 0 })
assert.strictEqual(decide({ hostileName: 'enderman', hostileDist: 3, neutralFactor: close.factor, closingSpeed: 0, recentDamageMs: null, hp: 20, oxygen: 20 }).action, 'dig', 'long-observed close neutral enderman does not abort dig')
const closeFresh = neutral({ hostileDist: 3, stillSecs: 0, hostileClosingSpeed: 0, recentDamageMs: null, gazeAlignment: 0 })
assert.strictEqual(decide({ hostileName: 'enderman', hostileDist: 3, neutralFactor: closeFresh.factor, closingSpeed: 0, recentDamageMs: null, hp: 20, oxygen: 20 }).action, 'hostileEscape', 'fresh close enderman aborts dig')
// Drowned contact with fresh damage reprices immediately, even at low hp.
const contact = decide({ hostileName: 'drowned', hostileDist: 2.2, closingSpeed: 1, recentDamageMs: 800, hp: 11, oxygen: 20 })
assert.strictEqual(contact.action, 'hostileEscape', 'drowned contact escapes')
assert.ok(contact.damageFresh > 0.5, 'fresh damage priced for immediate knockback wiring')
// A distant, non-closing drowned does not forbid one more dig step
// (the decision reprices every step as it closes).
assert.strictEqual(decide({ hostileName: 'drowned', hostileDist: 8, closingSpeed: 0, recentDamageMs: null, hp: 20, oxygen: 20 }).action, 'dig', 'far still drowned allows dig step')
assert.strictEqual(decide({ hostileName: 'drowned', hostileDist: 5, closingSpeed: 1.5, recentDamageMs: null, hp: 20, oxygen: 20 }).action, 'hostileEscape', 'closing drowned aborts dig')
// Continuous: escape score rises monotonically as the hostile closes.
let prev = -1
for (const d of [8, 6, 4, 2]) {
  const s = decide({ hostileName: 'zombie', hostileDist: d, closingSpeed: 0, recentDamageMs: null, hp: 20, oxygen: 20 }).escapeScore
  assert.ok(s > prev, 'monotonic in distance')
  prev = s
}
assert.ok(bot.includes('DEATH135_WATER_NEUTRAL_HOSTILE_V1'), 'marker present')
assert.ok(bot.includes('waterEscapeHostileNow(8)'), 'helper wired')
assert.ok(bot.includes('DEATH135 continue stair digging past low-threat hostile'), 'dig wiring logged')
assert.ok(bot.includes('DEATH135/246 contact hostile during shore swim,'), 'contact knockback wiring logged') // DEATH246 ranged branch splits geometry escape from knockback
assert.ok(bot.includes('if (contactEscape) continue'), 'contact re-enters hostile branch')
console.log('test-death135-water-neutral-hostile PASS')
