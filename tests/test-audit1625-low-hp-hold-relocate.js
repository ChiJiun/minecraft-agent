// AUDIT1625_LOW_HP_HOLD_RELOCATE_V1 (2026-12-26 16:25 Taipei audit):
// deaths262 hp3.5/food0 burned whole daylight segments at zero
// displacement, goal Eat with nothing to eat, 13x "holding position
// alert". The low-HP branch is entered at hp<=8 but its relocate arm
// required hp>=8, so only hp exactly 8 could ever explore -- a dead
// binary gate; holding produces no food. Relocate-vs-hold is now
// continuous hold-cost pricing (zero-displacement/zero-income time,
// collectFood failure evidence, daylight beyond the seal lead)
// against travel risk (hp/food, hostile distance/closing, fresh
// damage, approaching spawn darkness); explore() itself re-caps and
// re-prices the corridor at low hp.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT1625_LOW_HP_HOLD_RELOCATE_V1'), 'marker present')
assert.ok(!src.includes('bot.health >= 8 && Date.now() - (globalThis.__lowHpExploreAt'), 'dead hp>=8 relocate gate gone')
const callSite = src.slice(src.indexOf('AUDIT1625_LOW_HP_HOLD_RELOCATE_V1: continuous'))
assert.ok(callSite.includes("explore(24, null, 'relocate')"), 'priced relocate calls existing explore')
assert.ok(callSite.includes('globalThis.__huntNoAnimalUntil = 0; globalThis.__huntNoAnimalMap = {}'), 'hunt no-animal cooling cleared so the new area really scans')
assert.ok(callSite.includes('engineering anti-rerun cooldown only'), '60s throttle labelled engineering, not strategy')
assert.ok(callSite.includes('audit1625LowHpHoldRelocateDecision({'), 'decision wired at call site')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const decide = extract('audit1625LowHpHoldRelocateDecision')
// Replay: hp3.5/food0, 4min zero displacement, repeated collectFood
// failure (streak + cliff-prey env defer), morning daylight slack,
// no hostile in 32. Must relocate -- the old gate never could.
const replay = decide({ hp: 3.5, food: 0, holdSecs: 240, collectFailEvidence: 4, secondsToSpawn: 510, leadSeconds: 60, surfaceSpawn: false, hostileDist: 999, closingSpeed: 0, recentDamageMs: null })
assert.strictEqual(replay.action, 'relocate', 'replay relocates ' + JSON.stringify(replay))
assert.ok(replay.holdCost > replay.risk, 'replay hold cost out-prices risk')
// Fresh hold: respawn/cooldown may still pay, do not wander at once.
assert.strictEqual(decide({ hp: 3.5, food: 0, holdSecs: 12, collectFailEvidence: 1, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 999 }).action, 'hold', 'fresh hold waits')
assert.strictEqual(decide({ hp: 3.5, food: 0, holdSecs: 60, collectFailEvidence: 1, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 999 }).action, 'hold', 'one minute still waits')
// Hold cost rises continuously with hold time and failure evidence.
const h12 = decide({ hp: 3.5, food: 0, holdSecs: 12, collectFailEvidence: 1, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 999 }).holdCost
const h60 = decide({ hp: 3.5, food: 0, holdSecs: 60, collectFailEvidence: 1, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 999 }).holdCost
const h240 = decide({ hp: 3.5, food: 0, holdSecs: 240, collectFailEvidence: 1, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 999 }).holdCost
assert.ok(h12 < h60 && h60 < h240, 'hold cost monotonic in hold time ' + [h12, h60, h240])
const f1 = decide({ hp: 3.5, food: 0, holdSecs: 120, collectFailEvidence: 1, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 999 }).holdCost
const f5 = decide({ hp: 3.5, food: 0, holdSecs: 120, collectFailEvidence: 5, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 999 }).holdCost
assert.ok(f5 > f1, 'hold cost rises with collectFood failure evidence')
// Closing / near hostile prices travel back in, even after long hold.
assert.strictEqual(decide({ hp: 3.5, food: 0, holdSecs: 240, collectFailEvidence: 4, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 17, closingSpeed: 2 }).action, 'hold', 'closing hostile holds')
assert.strictEqual(decide({ hp: 3.5, food: 0, holdSecs: 240, collectFailEvidence: 4, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 17, closingSpeed: 0 }).action, 'hold', 'near stationary hostile holds')
assert.strictEqual(decide({ hp: 3.5, food: 0, holdSecs: 240, collectFailEvidence: 4, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 32, closingSpeed: 0 }).action, 'relocate', 'distant hostile does not veto proven-empty hold')
const rStill = decide({ hp: 3.5, food: 0, holdSecs: 240, collectFailEvidence: 4, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 24, closingSpeed: 0 }).risk
const rClosing = decide({ hp: 3.5, food: 0, holdSecs: 240, collectFailEvidence: 4, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 24, closingSpeed: 2 }).risk
assert.ok(rClosing > rStill, 'risk rises with closing speed')
// Fresh damage holds; dusk / spawn darkness holds (seal, not wander).
assert.strictEqual(decide({ hp: 3.5, food: 0, holdSecs: 240, collectFailEvidence: 4, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 999, recentDamageMs: 1000 }).action, 'hold', 'fresh damage holds')
assert.strictEqual(decide({ hp: 3.5, food: 0, holdSecs: 240, collectFailEvidence: 4, secondsToSpawn: 90, leadSeconds: 60, hostileDist: 999 }).action, 'hold', 'dusk slack nearly gone holds')
assert.strictEqual(decide({ hp: 3.5, food: 0, holdSecs: 240, collectFailEvidence: 4, secondsToSpawn: 0, leadSeconds: 60, surfaceSpawn: true, hostileDist: 999 }).action, 'hold', 'spawn darkness holds')
// hp exactly 8 (the only case the old gate allowed) still relocates
// after a proven-empty hold; lower hp is priced, not banned.
assert.strictEqual(decide({ hp: 8, food: 0, holdSecs: 120, collectFailEvidence: 2, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 999 }).action, 'relocate', 'hp8 proven-empty hold relocates')
assert.ok(decide({ hp: 3.5, food: 0, holdSecs: 240, collectFailEvidence: 4, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 999 }).risk >
  decide({ hp: 8, food: 0, holdSecs: 240, collectFailEvidence: 4, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 999 }).risk, 'lower hp prices higher travel risk')
// Near-regen food lowers need: waits longer, but an unbounded proven
// hold eventually relocates instead of deadlocking forever.
assert.strictEqual(decide({ hp: 3.5, food: 17, holdSecs: 240, collectFailEvidence: 3, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 999 }).action, 'hold', 'food17 waits longer')
assert.strictEqual(decide({ hp: 3.5, food: 17, holdSecs: 1800, collectFailEvidence: 8, secondsToSpawn: 510, leadSeconds: 60, hostileDist: 999 }).action, 'relocate', 'very long proven hold eventually relocates')
console.log('test-audit1625-low-hp-hold-relocate PASS replay holdCost=' + replay.holdCost + ' risk=' + replay.risk)
