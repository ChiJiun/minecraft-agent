// AUDIT0425_SEALED_EXIT_ALT_DIG_V1 (2026-12-22 audit-0425): sealed at
// (11.4,61,822.5) hp14/food10, creeper@2.9 dy0 outside the seal wall,
// closing=0, zero damage 30+ min across a full day into night, zero
// wood/food income. sealed-exit risk=2.09-2.61 vs fixed benefit=0.060
// held forever (still/no-approach/wait cost never priced; AUDIT1025
// envelope floor 3 blocks kept creeper@2.9 inside); escapeIfEnclosed's
// daytime wait>180s dig-away cap was keyed to the exact cell (one-cell
// move reset it) and live dispatch was mostly unstuck, whose guard had
// no wait accumulation (sleep 3s, return false, re-dispatch for hours);
// escapeEnclosed was also the only escape skill missing from both
// combat-interrupt exempt lists, so its stair digs were aborted by the
// sealed stationary creeper (pressure 0.64-0.80). Fix: waiting priced
// continuously (waited time on a shared episode clock, hunger
// scarcity, daylight/spawn darkness) against digging a priced
// alternative exit away from the holder (exit-point distance vs
// blast/ranged/teleport/melee reach, dig time, wetness/drop/fluid,
// no-approach/no-damage evidence); closing / fresh damage / contact /
// spawn darkness keep the seal; escapeEnclosed exempt like unstuck
// (DEATH127 dig vigilance still aborts on closing/contact/damage).
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
globalThis.death236UnstuckYieldDecision = require('./harness/extract').globalDecl('death236UnstuckYieldDecision') // test harness: bot.js helper the extracted code calls
assert.ok(src.includes('AUDIT0425_SEALED_EXIT_ALT_DIG_V1'), 'marker')
assert.ok(src.includes('sealedExitAltDigNow(_holdU)'), 'unstuck guard prices alt-dig')
assert.ok(src.includes('sealedExitAltDigNow(_holdAfterE)'), 'escape guard prices alt-dig')
assert.ok(/sealedWaitAccumNow\((sealedExitHoldingList\()?sealedExitThreatNow\(24, 9\)/.test(src), 'watchdog accumulates shared sealed-wait clock') // later wrapped in sealedExitHoldingList
assert.ok(!src.includes('__escWaitKey'), 'cell-keyed wait clock gone')
// exemption lists may be reordered/extended; each must still hold all three
const _exempt = [...src.matchAll(/\[[^\]\n]{0,240}\]/g)].map(m => m[0]).filter(a => ['unstuck', 'digIn', 'escapeEnclosed'].every(k => a.includes("'" + k + "'")))
assert.ok(_exempt.some(a => a.includes(", 'escapeEnclosed'")), 'escapeEnclosed combat-interrupt exempt')
assert.ok(_exempt.some(a => a.includes(",'escapeEnclosed'")), 'escapeEnclosed mindcraft-reflex exempt')
const seg = src.slice(src.indexOf('function endermanNeutralDecision'), src.indexOf('function gazeAlignmentNow'))
const { sealedExitWaitDecision, sealedExitAltDigDecision, nonCombatInterruptDecision } =
  new Function(seg + ';' + src.slice(src.indexOf('function nonCombatInterruptDecision'), src.indexOf('// AUDIT1055_STALE_COMBAT_REFLEX_V1')) + ';return {sealedExitWaitDecision, sealedExitAltDigDecision, nonCombatInterruptDecision}')()

// Live geometry: bot (11.4,61,822.5), creeper (11,61,825) south (+z).
// Exit points 3 blocks out: north 5.9 from creeper, east/west ~4.2,
// south (toward creeper) ~0.1. Dirt-ish dig times.
const cands = [
  { dx: 0, dz: -1, digMs: 1500, wetness: 0, drop: 0, hostileDists: [5.9] },
  { dx: 1, dz: 0, digMs: 1500, wetness: 0, drop: 0, hostileDists: [4.2] },
  { dx: -1, dz: 0, digMs: 1500, wetness: 0, drop: 0, hostileDists: [4.2] },
  { dx: 0, dz: 1, digMs: 1500, wetness: 0, drop: 0, hostileDists: [0.1] }
]
const creeper = { name: 'creeper', d: 2.9, dy: 0, stillSecs: 1800, hostileClosingSpeed: 0, recentDamageMs: null }
const live = sealedExitAltDigDecision({ holding: [creeper], candidates: cands, waitedSecs: 1800, hp: 14, food: 10, tod: 6000 })
assert.strictEqual(live.action, 'altDig', 'long sealed wait vs stationary creeper digs alternative exit: ' + live.reason)
assert.deepStrictEqual([live.best.dx, live.best.dz], [0, -1], 'best exit is away from creeper, never toward it: ' + live.reason)
assert.strictEqual(live.ranked[live.ranked.length - 1].dz, 1, 'toward-creeper exit ranked last (blast reach): ' + JSON.stringify(live.ranked.map(r => [r.dx, r.dz, r.score])))
// Even if the away exit is wet/stone and toward is dry dirt, toward
// never wins while any priced alternative exists.
const wetAway = sealedExitAltDigDecision({ holding: [creeper], waitedSecs: 1800, hp: 14, food: 10, tod: 6000,
  candidates: cands.map(c => c.dz === -1 ? { ...c, digMs: 15000, wetness: 0.5 } : c) })
assert.strictEqual(wetAway.action, 'altDig', 'wet away exit still digs: ' + wetAway.reason)
assert.notStrictEqual(wetAway.best.dz, 1, 'never opens holder-side wall: ' + wetAway.reason)
// Short wait: creeper may leave; seal holds first.
assert.strictEqual(sealedExitAltDigDecision({ holding: [{ ...creeper, stillSecs: 10 }], candidates: cands, waitedSecs: 10, hp: 14, food: 10, tod: 6000 }).action, 'wait', 'fresh holder, short wait keeps seal')
// Closing creeper: it can follow to the new exit; hold.
assert.strictEqual(sealedExitAltDigDecision({ holding: [{ ...creeper, hostileClosingSpeed: 2.0 }], candidates: cands, waitedSecs: 1800, hp: 14, food: 10, tod: 6000 }).action, 'wait', 'closing creeper holds seal')
// Fresh damage proves reach; hold.
assert.strictEqual(sealedExitAltDigDecision({ holding: [{ ...creeper, recentDamageMs: 500 }], candidates: cands, waitedSecs: 1800, hp: 14, food: 10, tod: 6000 }).action, 'wait', 'fresh damage holds seal')
// Contact range: reflex owns it, do not dig.
assert.strictEqual(sealedExitAltDigDecision({ holding: [{ ...creeper, d: 1.8, hostileClosingSpeed: 0 }], candidates: cands.map(c => ({ ...c, hostileDists: [4.8] })), waitedSecs: 1800, hp: 14, food: 10, tod: 6000 }).action, 'wait', 'contact creeper holds seal')
// Spawn darkness: sealed shelter is the asset; wait for dawn even
// after a long wait (wait cost then wins immediately at dawn).
assert.strictEqual(sealedExitAltDigDecision({ holding: [creeper], candidates: cands, waitedSecs: 1800, hp: 14, food: 10, tod: 18000 }).action, 'wait', 'night spawn darkness keeps seal')
assert.strictEqual(sealedExitAltDigDecision({ holding: [creeper], candidates: cands, waitedSecs: 1800, hp: 14, food: 0, tod: 18000, spawnDarkness: true }).action, 'wait', 'starving night still waits for dawn')
assert.strictEqual(sealedExitAltDigDecision({ holding: [creeper], candidates: cands, waitedSecs: 1800, hp: 14, food: 10, tod: 23500 }).action, 'altDig', 'accumulated wait wins at dawn')
// DEATH154 regression: hp3, drowned@20 closing in shore water, every
// exit wet -> sealed-exit hold stands and alt-dig does not open into
// the drowned's medium.
const drowned = { name: 'drowned', d: 20, dy: 0, stillSecs: 0, hostileClosingSpeed: 1.5, recentDamageMs: null }
assert.strictEqual(sealedExitWaitDecision({ hp: 3, enclosed: true, envelopeDist: 9, exitWaterEvidence: 0.4, hostiles: [drowned] }).wait, true, 'DEATH154 drowned still holds sealed exit')
const wetCands = cands.map(c => ({ ...c, wetness: 0.8, hostileDists: [23] }))
assert.strictEqual(sealedExitAltDigDecision({ holding: [drowned], candidates: wetCands, waitedSecs: 1800, hp: 3, food: 0, tod: 6000 }).action, 'wait', 'alt-dig does not exit into drowned water')
// A dry away exit from a distant drowned is a real escape, priced so.
assert.strictEqual(sealedExitAltDigDecision({ holding: [{ ...drowned, hostileClosingSpeed: 0, stillSecs: 600 }], candidates: cands.map(c => ({ ...c, hostileDists: [23] })), waitedSecs: 1800, hp: 14, food: 10, tod: 6000 }).action, 'altDig', 'dry exit away from distant drowned digs')
// Enderman neutral regression (AUDIT1855): priced-neutral endermen
// still release the sealed exit; alt-dig is never invoked for them.
const neu = { name: 'enderman', d: 7.9, dy: 6, stillSecs: 600, hostileClosingSpeed: 0.1, recentDamageMs: null, gazeAlignment: 0 }
assert.strictEqual(sealedExitWaitDecision({ hp: 3.3, enclosed: true, envelopeDist: 9, hostiles: [neu, { ...neu }, { ...neu }] }).wait, false, 'neutral endermen still release')
assert.strictEqual(sealedExitWaitDecision({ hp: 3.3, enclosed: true, envelopeDist: 9, hostiles: [{ ...neu, stillSecs: 0, hostileClosingSpeed: 3 }] }).wait, true, 'provoked enderman still holds')
// Combat interrupt: escapeEnclosed exempt like unstuck; field tasks
// still interrupted by the same creeper pressure.
const pressure = { hostileName: 'creeper', hostileDist: 2.9, hostileCount: 1, closingSpeed: 0, hostileClosingSpeed: 0, recentDamageMs: null, hp: 14, canSprint: true, weapon: false, shield: false, armorPoints: 0, enclosed: true, los: true, stillSecs: 15 }
assert.strictEqual(nonCombatInterruptDecision({ skill: 'escapeEnclosed', ...pressure }).interrupt, false, 'escapeEnclosed dig not combat-interrupted by sealed stationary creeper')
assert.strictEqual(nonCombatInterruptDecision({ skill: 'collectDrops', ...pressure }).interrupt, true, 'field task still interrupted by same pressure ' + JSON.stringify(nonCombatInterruptDecision({ skill: 'collectDrops', ...pressure })))
// Continuous: wait cost grows with waited time and hunger scarcity;
// alt score grows with closing and wetness.
const wc = o => sealedExitAltDigDecision({ holding: [creeper], candidates: cands, hp: 14, food: 10, tod: 6000, ...o }).waitCost
assert.ok(wc({ waitedSecs: 1800 }) > wc({ waitedSecs: 60 }), 'wait cost grows with waited time')
assert.ok(wc({ waitedSecs: 600, food: 0 }) > wc({ waitedSecs: 600, food: 20 }), 'wait cost grows with hunger scarcity')
console.log('test-audit0425-sealed-exit-alt-dig PASS', JSON.stringify({ live: live.reason, ranked: live.ranked.map(r => [r.dx, r.dz, r.score]) }))
