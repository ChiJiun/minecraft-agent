// DEATH257_RELOCATE_EVIDENCE_REPRICE_V1 (2026-12-25 death #257):
// empty-handed food6, dig-in unsealed cover 0.625, soft-column relocate
// 3.17 (assumed 0.9s) goto timed out ~12s under pillager fire hp20->9
// (hostile 8.8->2.1); next column re-priced by the same stale formula at
// 3.12, timed out another ~12s hp->1.5; third column 3.08 as bot died
// pillager@3.5. Execution evidence must invalidate the stale score.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH257_RELOCATE_EVIDENCE_REPRICE_V1'), 'marker')
assert.ok(src.includes('death257RelocateEvidenceDecision({'), 'decision wired at attempt time')
assert.ok(src.includes('_ev257.timeoutSecs += _elapsed257'), 'timeout evidence accumulated')
assert.ok(src.includes('_ev257.hpLoss += Math.max(0, _hp257 - bot.health)'), 'hp-loss evidence accumulated')
assert.ok(src.includes('gotoNear(_dest257, 0.5, _d257.budgetMs)'), 'priced goto budget wired')
assert.ok(src.includes('DEATH257 relocate priced out by execution evidence'), 'priced-out log')

const seg = src.slice(src.indexOf('function death257RelocateEvidenceDecision'), src.indexOf('// AUDIT1825_OFFHAND_SEALING_MATERIAL_V1'))
const { death257RelocateEvidenceDecision } = new Function(seg + ';return {death257RelocateEvidenceDecision}')()

// First attempt, no evidence: relocate stands, budget well under old 12s.
const first = death257RelocateEvidenceDecision({ hp: 20, food: 6, baseRelocate: 3.17, stay: -1.02, flee: 0.88, candidateDist: 4.0, candidateHostileDist: 9, hostileDist: 8.8, hostileName: 'pillager', canSprint: false, timeoutSecs: 0, hpLoss: 0 })
assert.strictEqual(first.action, 'relocate', 'first attempt relocates: ' + first.reason)
assert.ok(first.budgetMs < 8000, 'priced budget under fixed 12s: ' + first.budgetMs)

// Replay after first timeout: hp9, 12s timeout, hpLoss11, pillager@2.1,
// next column base 3.12 must price out instead of queueing at stale price.
const second = death257RelocateEvidenceDecision({ hp: 9, food: 6, baseRelocate: 3.12, stay: -1.02, flee: 0.88, candidateDist: 6.1, candidateHostileDist: 5, hostileDist: 2.1, hostileName: 'pillager', canSprint: false, timeoutSecs: 12, hpLoss: 11, freshDamageMs: 500 })
assert.strictEqual(second.action, 'abortRelocate', 'stale score invalidated: ' + second.reason)
assert.ok(second.adjusted < second.alternative, 'adjusted below flee/stay: ' + second.reason)
assert.ok(second.projectedLoss > 3, 'projected hp loss priced: ' + second.reason)

// Third column state (hp1.5, 24s timeouts, hpLoss18.5) also priced out.
const third = death257RelocateEvidenceDecision({ hp: 1.5, food: 6, baseRelocate: 3.08, stay: -1.02, flee: 0.88, candidateDist: 6.7, candidateHostileDist: 6, hostileDist: 3.5, hostileName: 'pillager', canSprint: false, timeoutSecs: 24, hpLoss: 18.5, freshDamageMs: 500 })
assert.strictEqual(third.action, 'abortRelocate', 'third column priced out: ' + third.reason)

// Calm timeout without damage/hostile: small discount, relocate survives
// (stall1255 per-target penalty handles proven-unreachable columns).
const calm = death257RelocateEvidenceDecision({ hp: 20, food: 18, baseRelocate: 3.4, stay: -0.5, flee: -1, candidateDist: 6, candidateHostileDist: 999, hostileDist: 999, hostileName: null, canSprint: true, timeoutSecs: 12, hpLoss: 0 })
assert.strictEqual(calm.action, 'relocate', 'calm timeout does not block relocate: ' + calm.reason)
assert.ok(calm.penalty < 0.5, 'calm penalty small: ' + calm.reason)

// Destination far outside envelope after damage: destRatio discounts the
// projection, a genuinely escaping column can still win.
const escape = death257RelocateEvidenceDecision({ hp: 14, food: 18, baseRelocate: 4.6, stay: -1.4, flee: 0.9, candidateDist: 7, candidateHostileDist: 30, hostileDist: 6, hostileName: 'pillager', canSprint: true, timeoutSecs: 6, hpLoss: 3, freshDamageMs: 1000 })
assert.strictEqual(escape.action, 'relocate', 'escaping column still priced in: ' + escape.reason)
assert.ok(escape.adjusted < escape.base, 'evidence still discounts: ' + escape.reason)

// Old damage evidence decays via freshness: same loss long ago is cheaper.
const freshHit = death257RelocateEvidenceDecision({ hp: 12, food: 6, baseRelocate: 3.2, stay: -1, flee: 0.9, candidateDist: 6, candidateHostileDist: 6, hostileDist: 5, hostileName: 'skeleton', canSprint: false, timeoutSecs: 10, hpLoss: 6, freshDamageMs: 0 })
const staleHit = death257RelocateEvidenceDecision({ hp: 12, food: 6, baseRelocate: 3.2, stay: -1, flee: 0.9, candidateDist: 6, candidateHostileDist: 6, hostileDist: 5, hostileName: 'skeleton', canSprint: false, timeoutSecs: 10, hpLoss: 6, freshDamageMs: 60000 })
assert.ok(staleHit.penalty < freshHit.penalty, 'freshness decays projection')
console.log('test-death257-relocate-evidence-reprice PASS')
