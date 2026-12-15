// SURVIVAL_FSM_V1: unit tests for the runtime survival state machine and
// runtime-level regression fixtures for deaths #54-#63 (the parts that
// tests/test-regression-deaths.mjs marks runtime-owned / XFAIL).
// These are fake-world fixtures, not a live run.
'use strict'
const assert = require('assert')
const F = require('../src/bot/runtime/survival-state')
const { S } = F

let pass = 0
function t (id, name, fn) {
  try { fn(); pass++; console.log('PASS', id, name) } catch (e) { console.log('FAIL', id, name + ':', e.message); process.exitCode = 1 }
}

// --- tiny fake world -------------------------------------------------------
function world (cells) {
  const set = new Set(cells.map(c => c.join(',')))
  return (x, y, z) => set.has([x, y, z].join(',')) ? { name: 'cobblestone', boundingBox: 'block' } : { name: 'air', boundingBox: 'empty' }
}
const P = { x: 0, y: 64, z: 0 }
const wall = (dx, dz) => [[P.x + dx, P.y, P.z + dz], [P.x + dx, P.y + 1, P.z + dz]]
const ROOF = [P.x, P.y + 2, P.z]
const FLOOR = [P.x, P.y - 1, P.z]
const box4 = [...wall(1, 0), ...wall(-1, 0), ...wall(0, 1), ...wall(0, -1), ROOF, FLOOR]
const box3 = [...wall(1, 0), ...wall(-1, 0), ...wall(0, 1), ROOF, FLOOR] // open toward -z
const eyeGap = [...wall(1, 0), ...wall(-1, 0), ...wall(0, 1), [P.x, P.y, P.z - 1], ROOF, FLOOR] // -z eye level open
const shaft4 = [...wall(1, 0), ...wall(-1, 0), ...wall(0, 1), ...wall(0, -1), FLOOR] // no roof
const enc = (cells, hostiles = []) => F.enclosureReport({ blockAt: world(cells), pos: P, hostiles })
const NIGHT = { surfaceSpawn: true }
const DAY = {}
const base = (o = {}) => ({ hp: 20, oxygen: 20, inWater: false, eyeInWater: false, hostileDist: 99, enclosure: enc([]), risk: DAY, ...o })

// --- geometry --------------------------------------------------------------
t('G1', 'full box: lenient and sealed', () => { const e = enc(box4); assert.ok(e.lenient && e.sealed && !e.eyeGap); assert.strictEqual(e.sides, 4) })
t('G2', '3 sides + roof: lenient but NOT sealed, gap reported', () => { const e = enc(box3); assert.ok(e.lenient); assert.ok(!e.sealed); assert.deepStrictEqual(e.openSides.map(s => [s.dx, s.dz]), [[0, -1]]) })
t('G3', 'eye-level hole counts as open side', () => { const e = enc(eyeGap); assert.ok(!e.sealed); assert.ok(e.eyeGap); assert.ok(e.openSides[0].eye && !e.openSides[0].foot) })
t('G4', '4-side shaft with open sky: lenient, not sealed', () => { const e = enc(shaft4); assert.ok(e.lenient && !e.sealed && !e.roof) })
t('G5', 'hostile inside the cell breaks the seal', () => { const e = enc(box4, [{ name: 'zombie', x: 0.6, y: 64, z: 0.4, d: 0.2 }]); assert.ok(e.hostileInCell && !e.sealed) })
t('G6', 'hostile one block outside does not', () => { const e = enc(box4, [{ name: 'zombie', x: 2.5, y: 64, z: 0.5, d: 2 }]); assert.ok(!e.hostileInCell && e.sealed) })
t('G7', 'empty space: not enclosed', () => { const e = enc([FLOOR]); assert.ok(!e.lenient && !e.sealed) })

// --- transition table ------------------------------------------------------
t('T1', 'every state has enter/exit/invariant', () => { for (const id of Object.values(S)) { const r = F.TABLE[id]; assert.ok(r && r.enter && r.exit && r.invariant, id) } })
t('T2', 'ranks are unique', () => { const ranks = Object.values(F.TABLE).map(r => r.rank); assert.strictEqual(new Set(ranks).size, ranks.length) })
t('T3', 'protected states list only higher-or-equal preemptors', () => {
  for (const [id, r] of Object.entries(F.TABLE)) if (r.protected) for (const p of r.preemptibleBy) assert.ok(F.TABLE[p], id + ' -> ' + p)
})
t('T4', 'classify priorities', () => {
  assert.strictEqual(F.classify(base({ hp: 0 })), S.DEAD)
  assert.strictEqual(F.classify(base({ inWater: true, oxygen: 10, hostileDist: 2, hp: 5 })), S.WATER_ESCAPE)
  assert.strictEqual(F.classify(base({ risk: NIGHT, enclosure: enc(box4) })), S.NIGHT_SEALED)
  assert.strictEqual(F.classify(base({ risk: NIGHT, enclosure: enc(box3) })), S.NIGHT_EXPOSED)
  assert.strictEqual(F.classify(base({ enclosure: enc(box4) })), S.DAWN_EXIT)
  assert.strictEqual(F.classify(base({ risk: { level: 'return' } })), S.DUSK_RETURN)
  assert.strictEqual(F.classify(base()), S.DAY_SURFACE)
})
t('T5', 'in water but breathing and eyes dry is not WATER_ESCAPE', () => assert.notStrictEqual(F.classify(base({ inWater: true, oxygen: 20 })), S.WATER_ESCAPE))
t('T6', 'step records transitions with since', () => {
  const a = F.step(null, base(), { now: 1000 }); assert.strictEqual(a.state, S.DAY_SURFACE)
  const b = F.step(a, base({ risk: NIGHT }), { now: 2000 }); assert.strictEqual(b.state, S.NIGHT_EXPOSED); assert.strictEqual(b.since, 2000)
  const c = F.step(b, base({ risk: NIGHT }), { now: 3000 }); assert.strictEqual(c.since, 2000)
})
t('T7', 'invariant: stale sheltered flag', () => {
  const v = F.checkInvariants({ state: S.DAY_SURFACE, enclosure: enc([]), shelteredFlag: true })
  assert.ok(v.some(x => x.id === 'stale_sheltered_flag' && x.repair === 'clear_sheltered'))
})
t('T8', 'invariant: sealed box at night has no violations', () => assert.deepStrictEqual(F.checkInvariants({ state: S.NIGHT_SEALED, enclosure: enc(box4), shelteredFlag: true, risk: NIGHT }), []))
t('T9', 'invariant: no reseal by day without damage (dawn exit opens a wall on purpose)', () => assert.deepStrictEqual(F.checkInvariants({ state: S.DAWN_EXIT, enclosure: enc(box3), shelteredFlag: true, risk: DAY }), []))
t('T11', 'invariant: night tunnel face with no hostile around is not resealed', () => assert.ok(!F.checkInvariants({ state: S.NIGHT_EXPOSED, enclosure: enc(box3), risk: NIGHT, hostileDist: 99 }).some(x => x.repair === 'reseal')))
t('T10', 'invariant: no reseal with a hostile inside the cell', () => {
  const v = F.checkInvariants({ state: S.COMBAT_RETREAT, enclosure: enc(box3, [{ name: 'zombie', x: 0.5, y: 64, z: 0.5, d: 0 }]), risk: NIGHT })
  assert.ok(!v.some(x => x.repair === 'reseal'))
})

// --- death regression fixtures (runtime layer) -----------------------------
t('#54', 'night respawn, empty inventory, hostile 5: combat retreat outranks dig-in', () => {
  assert.strictEqual(F.classify(base({ risk: NIGHT, hostileDist: 5 })), S.COMBAT_RETREAT)
  assert.strictEqual(F.classify(base({ risk: NIGHT, hostileDist: 20 })), S.NIGHT_EXPOSED)
})
t('#55', 'dawn, sealed, zombie 4 blocks outside: wait, do not dig out', () => {
  assert.strictEqual(F.dawnExitWait(20, [{ name: 'zombie', d: 4 }], 500, 0), true)
  assert.strictEqual(F.classify(base({ enclosure: enc(box4), hostileDist: 4 })), S.DAWN_EXIT, 'enclosed: no combat flee out of the box')
  const v = F.checkInvariants({ state: S.DAWN_EXIT, enclosure: enc(box4), hostileDist: 4 })
  assert.ok(v.some(x => x.id === 'dawn_exit_hostile_close' && x.repair === 'wait'))
})
t('#56', 'daytime low hp, empty inventory, hostile 3: low-hp guard, food waits', () => assert.strictEqual(F.classify(base({ hp: 6, hostileDist: 3 })), S.LOW_HP_GUARD))
t('#57', 'daytime skeleton 5 blocks: combat, never NIGHT_EXPOSED dig-in', () => {
  const s = F.classify(base({ hostileDist: 5 })); assert.strictEqual(s, S.COMBAT_RETREAT); assert.notStrictEqual(s, S.NIGHT_EXPOSED)
})
t('#58', 'sealed at night, zombie 2 blocks outside: stay sealed, hunger/combat outside cannot pull out', () => {
  const a = F.step(null, base({ risk: NIGHT, enclosure: enc(box4) }), { now: 0 })
  assert.strictEqual(a.state, S.NIGHT_SEALED)
  const b = F.step(a, base({ risk: NIGHT, enclosure: enc(box4, [{ name: 'zombie', x: 2.5, y: 64, z: 0.5, d: 2 }]), hostileDist: 2, hp: 8 }), { now: 100 })
  assert.strictEqual(b.state, S.NIGHT_SEALED)
  assert.ok(!F.canPreempt(S.NIGHT_SEALED, S.LOW_HP_GUARD))
})
t('#58b', 'sealed flag but walls gone at night: machine follows geometry and flags the stale flag', () => {
  const a = F.step(null, base({ risk: NIGHT, enclosure: enc(box4) }), { now: 0 })
  const b = F.step(a, base({ risk: NIGHT, enclosure: enc([FLOOR]) }), { now: 100 })
  assert.strictEqual(b.state, S.NIGHT_EXPOSED)
  assert.ok(F.checkInvariants({ state: b.state, enclosure: enc([FLOOR]), shelteredFlag: true, risk: NIGHT }).some(x => x.id === 'stale_sheltered_flag'))
})
t('#59', 'escapeWater: low hp + hostile + hunger cannot preempt', () => {
  const a = F.step(null, base({ inWater: true, eyeInWater: true, oxygen: 6 }), { now: 0 })
  assert.strictEqual(a.state, S.WATER_ESCAPE)
  for (const to of [S.LOW_HP_GUARD, S.COMBAT_RETREAT, S.NIGHT_EXPOSED, S.NIGHT_SEALED]) assert.ok(!F.canPreempt(S.WATER_ESCAPE, to), to)
  assert.ok(F.canPreempt(S.WATER_ESCAPE, S.DEAD))
})
t('#60', 'shallow-water flicker: WATER_ESCAPE held until dry for 1.5s', () => {
  let s = F.step(null, base({ inWater: true, eyeInWater: true, oxygen: 10 }), { now: 0 })
  s = F.step(s, base({ inWater: false, oxygen: 12, hostileDist: 4 }), { now: 200 }) // surfaced, still out of breath
  assert.strictEqual(s.state, S.WATER_ESCAPE); assert.strictEqual(s.reason, 'water_not_dry')
  s = F.step(s, base({ inWater: false, oxygen: 20, hostileDist: 4 }), { now: 400 })
  assert.strictEqual(s.state, S.WATER_ESCAPE); assert.strictEqual(s.reason, 'water_dry_hold')
  s = F.step(s, base({ inWater: true, oxygen: 20, hostileDist: 4 }), { now: 900 }) // flicker back into the wave
  assert.strictEqual(s.state, S.WATER_ESCAPE); assert.strictEqual(s.dryAt, 0)
  s = F.step(s, base({ inWater: false, oxygen: 20, hostileDist: 4 }), { now: 1000 })
  s = F.step(s, base({ inWater: false, oxygen: 20, hostileDist: 4 }), { now: 2600 })
  assert.strictEqual(s.state, S.COMBAT_RETREAT)
})
t('#61', '3 walls + roof, skeleton shot through the gap: reseal is required', () => {
  const e = enc(box3)
  assert.ok(e.lenient && !e.sealed, 'old check called this sheltered')
  assert.strictEqual(F.classify(base({ risk: NIGHT, enclosure: e })), S.NIGHT_EXPOSED)
  const v = F.checkInvariants({ state: S.DAWN_EXIT, enclosure: e, shelteredFlag: true, risk: DAY, recentDamage: true })
  assert.ok(v.some(x => x.id === 'hurt_in_open_shelter' && x.repair === 'reseal' && x.gaps === 1))
  const vEye = F.checkInvariants({ state: S.NIGHT_EXPOSED, enclosure: enc(eyeGap), risk: NIGHT, hostileDist: 9 })
  assert.ok(vEye.some(x => x.repair === 'reseal'), 'eye-level gap at night with a skeleton around must reseal')
})
t('#62', 'phantom vehicle detection', () => {
  const me = { x: 0, y: 82, z: 0 }
  assert.strictEqual(F.isPhantomVehicle({ vehicle: null, selfPos: me }), false)
  assert.strictEqual(F.isPhantomVehicle({ vehicle: { position: { x: 0.2, y: 81.6, z: 0 } }, selfPos: me }), false, 'really riding')
  assert.strictEqual(F.isPhantomVehicle({ vehicle: { position: { x: 30, y: 62, z: 4 } }, selfPos: me }), true, 'boat far away on the water')
  assert.strictEqual(F.isPhantomVehicle({ vehicle: { isValid: false, position: { x: 0, y: 82, z: 0 } }, selfPos: me }), true)
  assert.strictEqual(F.isPhantomVehicle({ vehicle: {}, selfPos: me }), true, 'no position')
  assert.ok(F.checkInvariants({ state: S.DAY_SURFACE, vehicle: {}, vehiclePhantom: true }).some(x => x.repair === 'clear_vehicle'))
  // a phantom vehicle must not keep WATER_ESCAPE alive on land
  let s = F.step(null, base({ inWater: true, eyeInWater: true, oxygen: 8 }), { now: 0 })
  s = F.step(s, base({ vehicle: {}, vehiclePhantom: true }), { now: 100 })
  s = F.step(s, base({ vehicle: {}, vehiclePhantom: true }), { now: 1700 })
  assert.strictEqual(s.state, S.DAY_SURFACE)
})
t('#63', 'dawn, low hp, spider + zombie: wait; exit side scored away from both', () => {
  const hs = [{ name: 'spider', d: 5 }, { name: 'zombie', d: 9 }]
  assert.strictEqual(F.dawnExitWait(9, hs, 500, 0), true, 'low hp with zombie inside 12')
  assert.strictEqual(F.dawnExitWait(20, [{ name: 'spider', d: 5 }], 500, 0), false, 'spiders passive by day')
  assert.strictEqual(F.dawnExitWait(9, hs, 500, 181000), false, 'day wait capped at 180s')
  const sides = F.scoreExitSides(P, [{ x: 4.5, z: 0.5 }, { x: 0.5, z: 5.5 }]) // spider east, zombie south
  assert.deepStrictEqual([sides[0].dx, sides[0].dz].join(','), '-1,0', 'west: away from both')
  assert.ok(sides.findIndex(s => s.dx === 1) > sides.findIndex(s => s.dz === -1), 'east (toward spider) ranked below north')
})

// --- bot.js wiring (source-level) ------------------------------------------
{
  const fs = require('fs'); const path = require('path')
  const src = fs.readFileSync(process.env.BOT_JS || path.join(__dirname, '..', 'src', 'bot', 'bot.js'), 'utf8')
  t('W1', 'bot.js uses the module for state, dawn wait, exit scoring, phantom vehicle', () => {
    assert.ok(src.includes("require('./runtime/survival-state')"))
    assert.ok(/function dawnExitWait \([^)]*\) \{ return _fsm\.dawnExitWait\(/.test(src))
    assert.ok(src.includes('_fsm.scoreExitSides('))
    assert.ok(src.includes('_fsm.isPhantomVehicle({ vehicle: v'))
    assert.ok(src.includes('survivalViolations: _fsmViolations.map'))
  })
  t('W2', 'reseal is only requested by the monitor and executed by mainLoop through the slot', () => {
    const mon = src.slice(src.indexOf('const _resealFails'), src.indexOf('async function consumeResealRequest'))
    assert.ok(mon.includes('globalThis.__resealRequest = {'))
    assert.ok(!/sealShelter\(\)/.test(mon), 'monitor must not actuate')
    const cons = src.slice(src.indexOf('async function consumeResealRequest'), src.indexOf('function survivalState ()'))
    assert.ok(cons.includes("runSurvival('sealShelter'"))
    assert.ok(cons.includes('f.n >= 3') && cons.includes('2 ** (f.n - 3)'), 'per-cell exponential backoff')
    const ml = src.slice(src.indexOf('async function mainLoop'))
    const iFlee = ml.indexOf("runSurvival('fleeOrFight'"); const iSeal = ml.indexOf('consumeResealRequest()')
    assert.ok(iFlee > 0 && iSeal > iFlee, 'reseal runs after the combat reflex in mainLoop')
  })
}

console.log(process.exitCode ? 'SURVIVAL_FSM FAIL' : `SURVIVAL_FSM PASS (${pass} cases, fake-world fixtures only)`)
