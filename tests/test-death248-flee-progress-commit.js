// DEATH248_FLEE_PROGRESS_COMMIT_V1 (death #248, 2026-12-25 02:38 Taipei):
// empty-handed food4, skeleton in arrow range; digIn abort <-> barrierFlee
// alternation, flee bout moved 0.4 blocks in ~15s endDist 2.8 hp14.5->11,
// AUDIT1725 evidence reset because endDist<=8, barrierFlee kept winning,
// hp -> 8 -> 1 shot dead. Realized separation/hpLoss evidence now
// accumulates at close range, prices switching, and breaks wall-stuck
// ranged flee bouts early toward sealing.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH248_FLEE_PROGRESS_COMMIT_V1'), 'marker present')
assert.ok(!src.includes('movedFlee < 1 && _endD > 8'), 'AUDIT1725 close-range evidence reset removed')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const surroundScore = extract('surroundScore')
const MOB_STATS = { zombie: { hp: 20, dmg: 3, interval: 1 }, skeleton: { hp: 20, dmg: 3, interval: 1.6 }, creeper: { hp: 20, dmg: 20, interval: 1.5 }, enderman: { hp: 40, dmg: 7, interval: 1 }, spider: { hp: 16, dmg: 2, interval: 0.8 }, phantom: { hp: 20, dmg: 4, interval: 1.6 }, witch: { hp: 26, dmg: 4, interval: 1.5 }, pillager: { hp: 24, dmg: 4, interval: 1.6 } }
const combatWinChance = extract('combatWinChance')
const hostileObservationInfo = extract('hostileObservationInfo')
const threatScoreDecision = extract('threatScoreDecision')
const watchClosingDecision = extract('watchClosingDecision')
const endermanNeutralDecision = extract('endermanNeutralDecision')
const spiderNeutralDecision = extract('spiderNeutralDecision')
const death238RangedApproachDecision = extract('death238RangedApproachDecision')
const death240SealExposureDecision = extract('death240SealExposureDecision')
const death242SealVsFleeDecision = extract('death242SealVsFleeDecision')
const death244WitchMagicDecision = extract('death244WitchMagicDecision')
const death248FleeEvidenceDecision = extract('death248FleeEvidenceDecision')
const death248SwitchCommitDecision = extract('death248SwitchCommitDecision')
const death248FleeBoutDecision = extract('death248FleeBoutDecision')
const combatDecision = extract('combatDecision')

// Evidence: death bout accumulates despite endDist 2.8 (old code reset).
const ev1 = death248FleeEvidenceDecision({ count: 0, target: 'skeleton' }, { moved: 0.4, startDist: 2.6, endDist: 2.8, hpLoss: 3.5, elapsedSec: 15, target: 'skeleton', ageMs: 1000 })
assert.ok(ev1.count > 1.2 && !ev1.gained, 'close-range no-progress evidence accumulates ' + JSON.stringify(ev1))
const ev2 = death248FleeEvidenceDecision({ count: ev1.count, target: 'skeleton' }, { moved: 0.3, startDist: 2.8, endDist: 2.4, hpLoss: 3, elapsedSec: 12, target: 'skeleton', ageMs: 20000 })
assert.ok(ev2.count > ev1.count, 'second no-progress bout compounds ' + JSON.stringify(ev2))
// Real separation retires evidence.
const evGain = death248FleeEvidenceDecision({ count: ev2.count, target: 'skeleton' }, { moved: 9, startDist: 2.8, endDist: 11, hpLoss: 0, elapsedSec: 3, target: 'skeleton', ageMs: 1000 })
assert.strictEqual(evGain.count, 0, 'separation gain resets evidence')
const evFar = death248FleeEvidenceDecision({ count: 2, target: 'skeleton' }, { moved: 1, startDist: 14, endDist: 14.5, hpLoss: 0, elapsedSec: 2, target: 'skeleton', ageMs: 1000 })
assert.strictEqual(evFar.count, 0, 'already beyond envelope resets')

// Bout early-break: wall-stuck bleed seals early; clean sprint continues.
assert.strictEqual(death248FleeBoutDecision({ dist: 2.8, moved: 0.4, sepGain: 0.2, elapsedMs: 4000, hpLoss: 3.5, mobName: 'skeleton', los: true }).action, 'seal', 'wall-stuck bleed breaks bout')
assert.strictEqual(death248FleeBoutDecision({ dist: 6, moved: 7, sepGain: 4, elapsedMs: 2000, hpLoss: 0, mobName: 'skeleton', los: true }).action, 'continue', 'gaining separation keeps fleeing')
assert.strictEqual(death248FleeBoutDecision({ dist: 2.8, moved: 0.4, sepGain: 0.2, elapsedMs: 4000, hpLoss: 3.5, mobName: 'zombie', los: true }).action, 'continue', 'melee bout unchanged (fleeContact owns it)')

// Replay decision at hp11 food4 empty skeleton@2.8 LOS fresh damage:
// with accumulated evidence barrierFlee must no longer win at full price;
// digIn commitment must beat it.
const base = { hp: 11, food: 4, cooked: 0, armor: 0, shield: false, weapon: false, weaponName: null, weaponDps: 1, nightExposed: true, enclosed: false, scaffold: 0, sealBlocks: 0, groundName: 'stone', hasPickaxe: false, openCells: 5 }
const hostile = { name: 'skeleton', d: 2.8, dy: 0, dx: 2.8, dz: 0, los: true, closingSpeed: 0, hostileClosingSpeed: 0, stillSecs: 30, recentDamageMs: 800 }
const noEv = combatDecision({ ...base, fleeNoProgress: 0, fleeEvidenceHpLoss: 0, hostiles: [hostile] })
const withEv = combatDecision({ ...base, fleeNoProgress: ev2.count, fleeEvidenceHpLoss: 6.5, hostiles: [hostile] })
assert.ok(withEv.utilities.barrierFlee < noEv.utilities.barrierFlee - 0.8, 'evidence prices barrierFlee down ' + JSON.stringify(noEv.utilities) + ' -> ' + JSON.stringify(withEv.utilities))
assert.ok(withEv.utilities.digIn > noEv.utilities.digIn + 0.4, 'evidence prices digIn commitment up')
assert.strictEqual(withEv.action, 'digIn', 'replay commits to seal instead of repeating barrierFlee ' + JSON.stringify(withEv.utilities))
assert.ok(withEv.switch248.commitDigIn, 'commitment overrides empty-hand digIn veto')
// No evidence / far / no-LOS: pricing collapses, flee keeps value.
const far = death248SwitchCommitDecision({ ...base, fleeNoProgress: ev2.count, fleeEvidenceHpLoss: 6.5 }, { name: 'skeleton', d: 30, los: true })
assert.ok(far.fleePenalty < 0.05, 'outside envelope no penalty ' + JSON.stringify(far))
const covered = death248SwitchCommitDecision({ ...base, enclosed: true, fleeNoProgress: ev2.count, fleeEvidenceHpLoss: 6.5 }, { name: 'skeleton', d: 2.8, los: false })
assert.ok(covered.fleePenalty < withEv.switch248.fleePenalty * 0.2, 'enclosed no-LOS collapses ' + JSON.stringify(covered))
const geared = death248SwitchCommitDecision({ hp: 20, food: 20, cooked: 4, armor: 4, shield: true, weaponName: 'iron_sword', openCells: 5, sealBlocks: 0, fleeNoProgress: ev2.count, fleeEvidenceHpLoss: 6.5 }, hostile)
assert.ok(geared.fleePenalty < withEv.switch248.fleePenalty * 0.45, 'geared fed bot barely discounted ' + JSON.stringify(geared))
console.log('test-death248-flee-progress-commit PASS', noEv.action, JSON.stringify(noEv.utilities), '->', withEv.action, JSON.stringify(withEv.utilities))
