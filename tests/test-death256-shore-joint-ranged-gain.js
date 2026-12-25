// DEATH256_SHORE_JOINT_RANGED_GAIN_V1 (2026-12-25 death #256): shore water
// hp20, pillager held 5.0-6.7 blocks open LOS ~40s; shore targets cycled
// the same lip cluster (-12,800)/(-12,801)/(-11,798)/(-10,800)/(-10,797),
// progress 0.3/0.0/-0.1, distance never gained, LOS never broken, hp20->0.
// triedLands excluded only the exact cell; scan stopped at 8 nearby
// candidates so no farther covered landing could outrank the lip.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH256_SHORE_JOINT_RANGED_GAIN_V1'), 'marker')
assert.ok(src.includes('death256ShoreJointDecision'), 'joint decision wired')
assert.ok(src.includes('recordFailedLand256(_land, _prog)'), 'hostile shore failure recorded')
assert.ok(src.includes('recordFailedLand256(land, prog)'), 'main shore failure recorded')
assert.ok(src.includes('_minRing256'), 'evidence-grown scan ring wired')
assert.ok(src.includes('DEATH256 failed shore point recorded'), 'failure log')

const seg = src.slice(src.indexOf('function oxygenBudgetMs'), src.indexOf('function ceilingSolidAbove'))
const { death256ShoreJointDecision, death256TriedEvidence } = new Function(seg + ';return {death256ShoreJointDecision, death256TriedEvidence}')()

// Spatial evidence: same lip cluster reprices, far shore does not, age decays.
const failed = [{ x: -12, z: 800, weight: 1.6, ageMs: 0 }, { x: -11, z: 798, weight: 1.6, ageMs: 0 }]
const evLip = death256TriedEvidence({ x: -10, z: 800 }, failed)
const evFar = death256TriedEvidence({ x: -24, z: 792 }, failed)
assert.ok(evLip > 1.5, 'neighbouring lip cell carries cluster evidence: ' + evLip)
assert.ok(evFar < 0.05, 'far along-shore candidate clean: ' + evFar)
assert.ok(death256TriedEvidence({ x: -10, z: 800 }, failed.map(f => ({ ...f, ageMs: 600000 }))) < evLip * 0.2, 'evidence decays with age')

// Replay mid-death: hp9, hpLoss11, fresh hits, pillager@6. Near lip base
// score 3 (nearest) vs farther covered landing base 11 (swim 11, candDist
// 14, LOS broken, dry continuation 3/4). Joint pricing must flip to far.
const lip = death256ShoreJointDecision({ baseScore: 3, hostileName: 'pillager', currentHostileDist: 6, candidateHostileDist: 6, los: true, dryInland: 1, triedEvidence: evLip, swimDist: 3, hp: 9, hpLoss: 11, damageFresh: 1 })
const far = death256ShoreJointDecision({ baseScore: 11, hostileName: 'pillager', currentHostileDist: 6, candidateHostileDist: 14, los: false, dryInland: 3, triedEvidence: evFar, swimDist: 11, hp: 9, hpLoss: 11, damageFresh: 1 })
assert.ok(far.score < lip.score, `covered farther landing outranks proven lip: far=${far.score} lip=${lip.score} ${far.reason}`)
assert.ok(far.gain > 0.5, 'distance+LOS gain priced: ' + far.gain)
assert.ok(lip.triedPenalty > 10, 'cluster failure penalty priced: ' + lip.triedPenalty)

// First attempt, no failures, shooter far: nearest lip stays cheap.
const first = death256ShoreJointDecision({ baseScore: 3, hostileName: 'pillager', currentHostileDist: 20, candidateHostileDist: 18, los: true, dryInland: 3, triedEvidence: 0, swimDist: 3, hp: 20, hpLoss: 0, damageFresh: 0 })
assert.ok(first.score < 5, 'fresh near lip not priced out: ' + first.reason)

// Calm water collapses to base score (no hostile, no failures, dry shore).
const calm = death256ShoreJointDecision({ baseScore: 4, dryInland: 3, triedEvidence: 0, swimDist: 4, hp: 20 })
assert.strictEqual(calm.score, 4, 'calm collapses to base: ' + calm.reason)

// Candidate closer to shooter than current position is penalised (negative gain).
const toward = death256ShoreJointDecision({ baseScore: 2, hostileName: 'skeleton', currentHostileDist: 12, candidateHostileDist: 5, los: true, dryInland: 3, triedEvidence: 0, swimDist: 7, hp: 14, hpLoss: 6, damageFresh: 1 })
assert.ok(toward.gain < 0 && toward.score > 2, 'swimming into envelope penalised: ' + toward.reason)

// LOS break alone (same distance) gains under fire.
const open = death256ShoreJointDecision({ baseScore: 6, hostileName: 'pillager', currentHostileDist: 6, candidateHostileDist: 9, los: true, dryInland: 3, triedEvidence: 0, swimDist: 6, hp: 11, hpLoss: 9, damageFresh: 1 })
const covered = death256ShoreJointDecision({ baseScore: 6, hostileName: 'pillager', currentHostileDist: 6, candidateHostileDist: 9, los: false, dryInland: 3, triedEvidence: 0, swimDist: 6, hp: 11, hpLoss: 9, damageFresh: 1 })
assert.ok(covered.score < open.score - 5, 'LOS break valued: covered=' + covered.score + ' open=' + open.score)
console.log('test-death256-shore-joint-ranged-gain PASS')
