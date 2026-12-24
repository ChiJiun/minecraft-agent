// SURVIVAL_FSM_V1 (2026-12-15): explicit survival state machine for the
// self-built runtime (src/bot/bot.js).
//
// Before this, survival state was guessed from flags (`sheltered`,
// `enclosed`, `bot.vehicle`, policyCancel) that went stale, and the
// "enclosed" test accepted 3 solid sides + roof. Deaths #54-#63 were mostly
// that gap: a skeleton shooting through the 4th side (#61), a flag saying
// sheltered while the walls were gone (#58), dawn exits into residual
// hostiles (#55/#63), a phantom vehicle keeping escapeWater alive on land
// (#62), and a low-priority reflex cutting into a water escape (#59/#60).
//
// Everything here is pure: callers pass a `blockAt(x, y, z)` accessor and
// plain data. bot.js builds the input from the live world; tests build it
// from fixtures. Nothing here moves the bot.
'use strict'

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]]

// States (hand-off names in comments). Keep the string ids stable: they are
// written to the state snapshot read by the planner and the stream HUD.
const S = Object.freeze({
  DEAD: 'dead',
  WATER_ESCAPE: 'water_escape', // 水中逃生
  LOW_HP_GUARD: 'low_hp_guard', // 低血保命
  COMBAT_RETREAT: 'combat_retreat', // 戰鬥撤退
  NIGHT_SEALED: 'night_sealed', // 夜間封閉
  NIGHT_EXPOSED: 'night_exposed', // 夜間暴露(必須立刻封閉)
  DAWN_EXIT: 'dawn_exit', // 天亮脫困
  DUSK_RETURN: 'dusk_return', // 黃昏返回
  DAY_SURFACE: 'day_surface' // 白天地表
})

// Transition table. `protected` states keep control until their own exit
// condition holds; only the listed states may preempt them.
const TABLE = Object.freeze({
  [S.DEAD]: { rank: 100, protected: false, enter: 'hp <= 0', exit: 'respawn (hp > 0)', invariant: 'no action runs' },
  [S.WATER_ESCAPE]: { rank: 90, protected: true, preemptibleBy: [S.DEAD], enter: 'in water and (oxygen <= 16 or eyes under water)', exit: 'dry (not in water, oxygen 20) for >= dryHoldMs', invariant: 'no combat/eat/seal reflex may interrupt (#59); stays active through shallow-water flicker (#60)' },
  [S.NIGHT_SEALED]: { rank: 80, protected: true, preemptibleBy: [S.DEAD, S.WATER_ESCAPE, S.COMBAT_RETREAT], enter: 'spawn risk and strictly sealed (4 sides x 2 levels + roof, no hostile in cell)', exit: 'spawn risk over, or seal broken, or hostile inside the cell', invariant: 'hostiles outside do not pull the bot out (#57/#58); a seal gap at night or after damage is resealed (#61)' },
  [S.LOW_HP_GUARD]: { rank: 70, protected: false, enter: 'hp <= lowHp and hostile within 16, not enclosed', exit: 'hp > lowHp or no hostile within 16', invariant: 'food/tasks wait; flee to cover before fighting (#56/#63)' },
  [S.COMBAT_RETREAT]: { rank: 60, protected: false, enter: 'hostile within 12 and not enclosed, or hostile inside the shelter cell', exit: 'no hostile within 12 outside cover', invariant: 'daytime hostiles are combat, never a dig-in trigger (#57)' },
  [S.NIGHT_EXPOSED]: { rank: 50, protected: false, enter: 'spawn risk and not strictly sealed', exit: 'strictly sealed, or spawn risk over', invariant: 'seal or dig in now; surface tasks are deferred (#54)' },
  [S.DAWN_EXIT]: { rank: 40, protected: false, enter: 'enclosed and spawn risk over', exit: 'out of the enclosure', invariant: 'wait while low hp or hostile within 6 (cap 180s by day); exit side scored away from every hostile within 16 (#55/#63)' },
  [S.DUSK_RETURN]: { rank: 30, protected: false, enter: 'night risk level = return', exit: 'sealed, in bed, or risk escalates', invariant: 'no long goto away from shelter' },
  [S.DAY_SURFACE]: { rank: 10, protected: false, enter: 'none of the above', exit: 'any higher state', invariant: 'normal task flow' }
})

function solid (b) { return !!b && b.boundingBox === 'block' }

// Geometric enclosure check around the feet cell `pos` ({x,y,z}, floored).
// lenient = what bot.js historically called enclosed (3 sides + roof or 4
// sides); sealed = the strict hand-off definition.
function enclosureReport ({ blockAt, pos, hostiles = [] }) {
  const openSides = []
  let sides = 0
  for (const [dx, dz] of DIRS) {
    const foot = solid(blockAt(pos.x + dx, pos.y, pos.z + dz))
    const eye = solid(blockAt(pos.x + dx, pos.y + 1, pos.z + dz))
    if (foot && eye) sides++
    else openSides.push({ dx, dz, foot: !foot, eye: !eye })
  }
  const roof = solid(blockAt(pos.x, pos.y + 2, pos.z))
  const cx = pos.x + 0.5; const cz = pos.z + 0.5
  const hostileInCell = hostiles.some(h => Math.abs(h.x - cx) < 1.0 && Math.abs(h.z - cz) < 1.0 && h.y > pos.y - 1.5 && h.y < pos.y + 2)
  const eyeGap = openSides.some(s => s.eye) || !roof
  const lenient = sides >= 4 || (sides >= 3 && roof)
  const sealed = sides === 4 && roof && !hostileInCell
  return { sides, roof, openSides, hostileInCell, eyeGap, lenient, sealed }
}

// Exit side scoring for dawn: a side is better the farther its exit cell is
// from the nearest of ALL hostiles (avoiding only the closest one walked the
// bot from a spider into a zombie, #63). Fluid sides are excluded by caller.
function scoreExitSides (pos, hostiles = []) {
  return DIRS.map(([dx, dz]) => {
    const ex = pos.x + dx + 0.5; const ez = pos.z + dz + 0.5
    const score = hostiles.length ? Math.min(...hostiles.map(h => Math.hypot(ex - h.x, ez - h.z))) : 99
    return { dx, dz, score }
  }).sort((a, b) => b.score - a.score)
}

// Same rule bot.js used inline (audit0955 #63), kept identical so the
// extraction does not change live behaviour: wait while low hp or a hostile
// within 6; spiders are passive by day; by day give up waiting after 180s.
function dawnExitWait (hp, hostiles, tod, waitedMs) {
  const near = (hostiles || []).filter(h => h.d <= 12 && !(tod < 10000 && (h.name === 'spider' || h.name === 'cave_spider'))).sort((a, b) => a.d - b.d)
  if (!near.length) return false
  if (tod < 10000 && waitedMs > 180000) return false
  return hp <= 12 || near[0].d <= 6
}

// DAWN_EXIT_CAP_V1 (2026-12-25 review, live: bot sat sealed at 08:28
// game time, hp 9 / food 12 / no food, goal "Dawn low HP wait for remaining
// enemies to clear", moving 1-2 blocks). Three holes in the old dawn wait:
//  1. the 180s anti-deadlock cap only applied before tod 10000, so a priced
//     holder (DEATH154, e.g. a drowned that never burns) could hold the exit
//     all afternoon;
//  2. waiting "for low hp" gains nothing when the bot cannot regenerate
//     (food < 18 and no edible item carried), it only burns daylight;
//  3. the wait clock was keyed to the exact block, so shuffling one block
//     restarted it (the episode anchor below fixes that in bot.js).
// Waiting still wins while a hostile is within 6, or low hp can actually
// regenerate; the cap covers all daylight (tod < 12000) and is shorter when
// waiting cannot heal (its only value then is a dawn mob burning/leaving).
function dawnExitHoldDecision ({ hp = 20, hostiles = [], pricedHolders = 0, tod = 6000, waitedMs = 0, canRegen = true, capMs = 180000, noRegenCapMs = 60000 } = {}) {
  const daylight = tod < 12000
  const cap = canRegen ? capMs : noRegenCapMs
  const near = (hostiles || []).filter(h => h.d <= 12 && !(tod < 10000 && (h.name === 'spider' || h.name === 'cave_spider'))).sort((a, b) => a.d - b.d)
  if (!near.length && !pricedHolders) return { wait: false, reason: 'clear' }
  if (daylight && waitedMs > cap) return { wait: false, reason: `daylight cap ${Math.round(cap / 1000)}s reached (canRegen=${canRegen})` }
  if (near.length && near[0].d <= 6) return { wait: true, reason: `hostile ${near[0].name} at ${near[0].d.toFixed(1)}` }
  if (near.length && hp <= 12) return { wait: true, reason: canRegen ? 'low hp, can regenerate' : 'low hp, waiting for hostile to burn/leave (no regen)' }
  if (pricedHolders) return { wait: true, reason: 'priced holder beyond 12' }
  return { wait: false, reason: 'hostile not close and hp ok' }
}

// A ridden entity sits within ~2 blocks of its rider. A vehicle that is
// invalid, has no position, or is farther than 4 blocks is a stale local
// state (#62). onGround is NOT used: physics stops while riding, so the
// rider keeps the onGround value it had when it boarded from land.
function isPhantomVehicle ({ vehicle, selfPos, maxDist = 4 }) {
  if (!vehicle) return false
  if (vehicle.isValid === false || !vehicle.position || !selfPos) return true
  const d = Math.hypot(vehicle.position.x - selfPos.x, vehicle.position.y - selfPos.y, vehicle.position.z - selfPos.z)
  return d > maxDist
}

// Raw classification by priority, no memory of the previous state.
function classify (inp) {
  const { hp = 20, lowHp = 10, inWater = false, eyeInWater = false, oxygen = 20, hostileDist = 99, enclosure = {}, risk = {} } = inp
  if (hp <= 0) return S.DEAD
  if (inWater && (oxygen <= 16 || eyeInWater)) return S.WATER_ESCAPE
  const spawnRisk = !!(risk.surfaceSpawn || risk.leadWindow || risk.deepDark)
  if (enclosure.hostileInCell) return S.COMBAT_RETREAT
  if (spawnRisk && enclosure.sealed) return S.NIGHT_SEALED
  if (hp <= lowHp && hostileDist <= 16 && !enclosure.lenient) return S.LOW_HP_GUARD
  if (hostileDist <= 12 && !enclosure.lenient) return S.COMBAT_RETREAT
  if (spawnRisk) return S.NIGHT_EXPOSED
  if (enclosure.lenient) return S.DAWN_EXIT
  if (risk.level === 'return') return S.DUSK_RETURN
  return S.DAY_SURFACE
}

// Whether `to` may take control from a running `from`.
function canPreempt (from, to) {
  if (!from || from === to) return true
  const f = TABLE[from]; if (!f) return true
  if (!f.protected) return true
  return (f.preemptibleBy || []).includes(to)
}

// One step of the machine with hysteresis. `prev` = { state, since, dryAt }.
// Returns { state, since, dryAt, candidate, held, reason }.
function step (prev, inp, { now = Date.now(), dryHoldMs = 1500 } = {}) {
  const p = prev && prev.state ? prev : { state: S.DAY_SURFACE, since: now, dryAt: 0 }
  const candidate = classify(inp)
  let dryAt = p.dryAt || 0
  // #60 shallow-water flicker: leave WATER_ESCAPE only after staying dry.
  if (p.state === S.WATER_ESCAPE && candidate !== S.WATER_ESCAPE && candidate !== S.DEAD) {
    const dry = !inp.inWater && (inp.oxygen ?? 20) >= 20 && !(inp.vehicle && !inp.vehiclePhantom)
    if (!dry) dryAt = 0
    else if (!dryAt) dryAt = now
    if (!dry || now - dryAt < dryHoldMs) return { state: p.state, since: p.since, dryAt, candidate, held: true, reason: dry ? 'water_dry_hold' : 'water_not_dry' }
  }
  if (p.state === S.NIGHT_SEALED && candidate !== S.NIGHT_SEALED && !canPreempt(p.state, candidate)) {
    // A lower state (e.g. NIGHT_EXPOSED after the seal broke) is a real exit,
    // not a preemption: the seal is gone, so follow the geometry.
    const sealBroken = !(inp.enclosure && inp.enclosure.sealed)
    const riskOver = !(inp.risk && (inp.risk.surfaceSpawn || inp.risk.leadWindow || inp.risk.deepDark))
    if (!sealBroken && !riskOver) return { state: p.state, since: p.since, dryAt: 0, candidate, held: true, reason: 'sealed_protected' }
  }
  if (candidate === p.state) return { state: p.state, since: p.since, dryAt: candidate === S.WATER_ESCAPE ? 0 : dryAt, candidate, held: false, reason: 'same' }
  return { state: candidate, since: now, dryAt: 0, candidate, held: false, reason: p.state + '->' + candidate }
}

// Invariants that must hold in the live world; each violation names the
// repair. bot.js logs these (throttled) and acts on `reseal`/`clear_*`.
function checkInvariants ({ state, enclosure = {}, shelteredFlag = false, risk = {}, recentDamage = false, vehicle = null, vehiclePhantom = false, hostileDist = 99 }) {
  const out = []
  const spawnRisk = !!(risk.surfaceSpawn || risk.leadWindow || risk.deepDark)
  if (shelteredFlag && !enclosure.lenient) out.push({ id: 'stale_sheltered_flag', repair: 'clear_sheltered' })
  // Reseal only with a threat around: a gap with no hostile nearby is a
  // tunnel face during night mining, and resealing it every step would
  // fight the dig. recentDamage must come from a hostile (caller passes it
  // only with a hostile within 16), never from hunger or a fall.
  if (enclosure.lenient && !enclosure.sealed && !enclosure.hostileInCell && ((spawnRisk && hostileDist <= 16) || recentDamage)) out.push({ id: recentDamage ? 'hurt_in_open_shelter' : 'night_shelter_gap', repair: 'reseal', gaps: (enclosure.openSides || []).length + (enclosure.roof ? 0 : 1) })
  if (vehicle && vehiclePhantom) out.push({ id: 'phantom_vehicle', repair: 'clear_vehicle' })
  if (state === S.DAWN_EXIT && hostileDist <= 6) out.push({ id: 'dawn_exit_hostile_close', repair: 'wait' })
  return out
}

module.exports = { S, STATES: S, TABLE, DIRS, enclosureReport, scoreExitSides, dawnExitWait, dawnExitHoldDecision, isPhantomVehicle, classify, canPreempt, step, checkInvariants }
