'use strict'
// RECOVERY_PRIORITY_V1 (2026-12-27, live watch 12/26-12/27): three
// recurring patterns between deaths #263 and #272.
//
// 1. Food too late. Hunger sat at 0 with nothing edible carried while the
//    goal stayed "gather wood / make tools" and food was only ever the
//    next step. The main loop's food-only branch required hp <= 8, but on
//    this easy server starvation stops at hp 10, so hunger alone never
//    reached it; planQueue put collectFood after the tool chain.
// 2. Stuck sealed. After a respawn or a shelter the bot sat in its own
//    seal for hours. escapeIfEnclosed gave up after one attempt that made
//    no height and returned false, and the next dispatch repeated the same
//    top-ranked vertical method, forever.
// 3. Dying right after respawn. Empty-handed, the bot walked back to the
//    death spot for the drops while whatever killed it was still there,
//    and a starving fresh life could pick a strategic reset that puts it
//    back at the same respawn with the same empty kit.
//
// All decisions here are pure so tests can pin them.

// Mechanism: below 7 hunger the player cannot sprint, and below 18 there
// is no natural regeneration. With nothing edible carried, every other
// task only spends the hunger that is left.
function hungerFoodFirstDecision (i = {}) {
  const hp = i.hp ?? 20
  const food = i.food ?? 20
  const carryEdible = i.carryEdible ?? 0
  if (carryEdible > 0) return { foodFirst: false, reason: 'edible food carried (' + carryEdible + '), eat instead of searching' }
  const cannotSprint = food <= 6
  const lowHpNoRegen = hp <= 8 && food < 18
  // The retry cooldown only lets a healthy bot make tools between searches;
  // at low hp the existing low-hp hold/relocate pricing owns the retries.
  if (i.cooldownActive && !lowHpNoRegen) return { foodFirst: false, reason: 'food search just failed, let tool/other work run before retrying' }
  // RECOVERY_PRIORITY_V4: in a known food desert (two or more failed food
  // sessions around here) a fresh life with full hunger leaves at once in
  // daylight, while it can still sprint, instead of spending its hunger on
  // tools in an area that has no food and starving there again.
  const desertLeave = !cannotSprint && !lowHpNoRegen && (i.desertFails || 0) >= 2 && !!i.daylight && hp >= 14
  if (desertLeave) return { foodFirst: true, desertLeave: true, reason: 'nothing edible carried, ' + i.desertFails + ' failed food searches around here (food desert): leave now while hunger is ' + food }
  const foodFirst = cannotSprint || lowHpNoRegen
  return {
    foodFirst, desertLeave: false,
    reason: foodFirst
      ? 'no edible food carried and ' + (cannotSprint ? 'hunger ' + food + ' <= 6 (cannot sprint, no regen)' : 'hp ' + hp + ' <= 8 with no regen') + ': food search goes before tools'
      : 'hunger ' + food + ' hp ' + hp + ' still workable'
  }
}

// Seconds a food search is skipped after one fails, so a place with no
// animals or crops does not block the tool chain (a sword/axe also makes
// the next hunt easier). Engineering bound, not a strategy gate.
const FOOD_FIRST_RETRY_MS = 120000

// Queue ordering when hungerFoodFirstDecision says food first: escape and
// night-safety tasks keep their place, collectFood goes right after them.
const FOOD_FIRST_KEEP_AHEAD = ['escapeWater', 'fleeOrFight', 'nightShelter', 'sealShelter', 'sleep', 'eat']
function foodFirstQueueOrder (queue = [], label) {
  const q = (queue || []).slice()
  const ahead = q.filter(t => FOOD_FIRST_KEEP_AHEAD.includes(t.id))
  const food = q.find(t => t.id === 'collectFood') || { id: 'collectFood', label: label || 'Find food first (hungry, nothing edible carried)', tool: ['stone_sword'] }
  const rest = q.filter(t => t.id !== 'collectFood' && !ahead.includes(t))
  return [...ahead, food, ...rest].slice(0, 4)
}

// Sealed escape escalation. tier 0 keeps the current single attempt;
// tier 1 keeps trying every method in one dispatch and falls back to the
// pathfinder dig route after each failed vertical try; tier 2 also digs a
// rising tunnel sideways toward open sky. Night spawn darkness keeps the
// seal (a shelter is not a trap at night).
function sealedEscapeEscalationDecision (i = {}) {
  const episodeSecs = Math.max(0, i.episodeSecs || 0)
  const fails = Math.max(0, i.failedCalls || 0)
  if (i.spawnDark) return { tier: 0, persist: false, tunnel: false, reason: 'spawn darkness: sealed counts as shelter' }
  if (i.hostileHolding) return { tier: 0, persist: false, tunnel: false, reason: 'hostile holds the exit: wait/alt-dig pricing owns it' }
  let tier = 0
  if (fails >= 2 || episodeSecs >= 600) tier = 1
  if (fails >= 4 || episodeSecs >= 1800) tier = 2
  return {
    tier,
    persist: tier >= 1,
    tunnel: tier >= 2,
    reason: 'sealed episode ' + Math.round(episodeSecs) + 's, ' + fails + ' failed escape calls -> tier ' + tier
  }
}

// Direction for the sideways tunnel: rotate through the four sides so a
// wall of hard rock on one side does not trap every retry.
const TUNNEL_DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]
function escapeTunnelGoal (pos, failedCalls = 0, surfaceY = 70) {
  const [dx, dz] = TUNNEL_DIRS[Math.abs(failedCalls) % 4]
  const rise = Math.max(4, Math.min(12, Math.ceil(surfaceY - pos.y)))
  return { x: Math.floor(pos.x) + dx * 8, y: Math.floor(pos.y) + rise, z: Math.floor(pos.z) + dz * 8, range: 2 }
}

// Hostile kill near the drops: the killer usually stays near the death
// spot for the few minutes the drops last. pDie is the chance the
// empty-handed walk back ends in another death; it decays with time and
// is smaller when armed. risk is that chance times the cost of a death
// (respawn walk, rebuild, lost day progress) on the drop-value scale.
const RANGED = ['skeleton', 'stray', 'pillager', 'drowned_trident', 'witch']
const DEATH_AGAIN_COST = 15
function respawnKillerRisk (i = {}) {
  if (i.cause !== 'hostile' && i.cause !== 'creeper') return { pDie: 0, risk: 0, reason: 'death was not a hostile kill (' + (i.cause || 'unknown') + ')' }
  const ageMin = Math.max(0, i.deathAgeMin ?? 0)
  const killer = String(i.detail || '').toLowerCase()
  const base = i.cause === 'creeper' ? 0.15 : RANGED.some(n => killer.includes(n)) ? 0.55 : 0.45 // a creeper is gone after the blast
  const pDie = +Math.min(0.9, base * (i.armed ? 0.6 : 1) * (i.night ? 1.25 : 1) * Math.exp(-ageMin / 6)).toFixed(3)
  const risk = +(pDie * DEATH_AGAIN_COST).toFixed(2)
  return { pDie, risk, reason: 'killed by ' + (i.detail || i.cause) + ' ' + ageMin.toFixed(1) + ' min ago, killer likely near the drops: pDie ' + pDie + ' risk ' + risk }
}

// A strategic reset soon after a respawn puts the bot back at the same
// respawn point with the same empty kit; its value is low and repeating it
// only stacks deaths. Cost decays as the life gets older.
function respawnRepeatCost (lifeMins) {
  if (lifeMins == null || !Number.isFinite(lifeMins)) return 0
  return +(6 * Math.exp(-Math.max(0, lifeMins) / 30)).toFixed(2)
}

module.exports = {
  hungerFoodFirstDecision, FOOD_FIRST_RETRY_MS, FOOD_FIRST_KEEP_AHEAD, foodFirstQueueOrder,
  sealedEscapeEscalationDecision, escapeTunnelGoal,
  respawnKillerRisk, respawnRepeatCost
}

// RECOVERY_PRIORITY_V2 (2026-12-30 live watch, deaths #272-#288).
//
// Eat with nothing to eat: planQueue pushed 'eat' at hp <= 6 and before
// night work without checking that food was carried, and PLAN_TASKS.eat
// then failed on every dispatch while hunger stayed 0 (status.json
// 12/30: headline "Eat", inventory without any food). With nothing
// edible carried, an 'eat' that is not preceded by a chest trip becomes
// the food search itself.
function eatNeedsFoodOrder (queue = [], carryEdible = 0, label) {
  const q = (queue || []).slice()
  if (carryEdible > 0) return q
  const out = []
  let chestBefore = false
  for (const t of q) {
    if (t.id === 'chestStore') chestBefore = true
    if (t.id === 'eat' && !chestBefore) {
      if (!out.some(x => x.id === 'collectFood') && !q.some(x => x.id === 'collectFood')) out.push({ id: 'collectFood', label: label || 'Find food (nothing edible carried)', tool: ['stone_sword'] })
      continue
    }
    out.push(t)
  }
  return out.slice(0, 4)
}

// Sealed flee spin: when the bot is already enclosed, digInNow returns
// true at once without doing anything, so fleeOrFight reported success
// and the main loop went straight back to fleeOrFight every 300ms for as
// long as any hostile stood within 24 blocks (a cave at noon: an hour
// "dig emergency hole, seal top for night" at y49). A success whose only
// act was that no-op, while enclosed and not being hurt, is no action:
// cool fleeOrFight so food / escape / work get the slot. Recent damage
// still re-runs flee at once.
function sealedFleeSpinDecision (i = {}) {
  const spin = !!(i.fleeResult && i.digInNoop && i.enclosed && (i.recentDamageMs ?? Infinity) >= 12000)
  return { spin, coolMs: spin ? 30000 : 0, reason: spin ? 'flee "succeeded" only by a no-op dig-in while already sealed and unhurt' : 'flee acted or bot is hurt/exposed' }
}

// Goal text for a dig-in: the same digInNow runs for combat in daylight,
// so do not tell viewers it is preparing for the night at noon.
function digInGoalLabel (night) {
  return night ? 'Dig in and seal for the night' : 'Dig in and seal against nearby hostile'
}

module.exports.eatNeedsFoodOrder = eatNeedsFoodOrder
module.exports.sealedFleeSpinDecision = sealedFleeSpinDecision
module.exports.digInGoalLabel = digInGoalLabel

// Remembered herd gone: hunt walked to an animal group seen earlier, found
// none there, and the memory kept the spot, so later hunts walked back to
// the same empty place and came home with no food (12/29-12/30 watch).
// Arriving near the spot and seeing none of that animal marks the spot
// unreachable for the world model's TTL, so the next search goes elsewhere.
function knownHerdArrivalDecision (i = {}) {
  const near = (i.distToHerd ?? Infinity) <= 24
  const mark = !i.huntOk && near && (i.animalsSeen ?? 0) === 0
  return { mark, reason: mark ? 'reached remembered ' + (i.what || 'animal') + ' group, none there: forget the spot' : 'herd found or spot not reached' }
}
module.exports.knownHerdArrivalDecision = knownHerdArrivalDecision

// RECOVERY_PRIORITY_V3 (2026-12-31 live watch, deaths #298-#304: every life
// ends at hunger 0 with no food). After 1300+ world days and 300 deaths
// around the same respawn, the animals near it are gone (passive mobs do
// not come back to loaded chunks), and the food search kept looking where
// there is nothing:
//  - the relocate step was 32 blocks, and the satiety travel pricing cut
//    it to 8 blocks once hunger was low, although walking costs no hunger;
//  - relocate needed a stone/iron sword or axe, which a fresh life does
//    not have, so it only hunted the empty area around the respawn;
//  - a failed relocate walked back to the bed/base, inside that same area.
// A failed food session near the same spot now counts as food-desert
// evidence, and each one doubles the next relocate distance.
const FOOD_DESERT_RADIUS = 48
const FOOD_DESERT_TTL_MS = 6 * 3600000
// State keeps up to 4 areas ({x, z, fails, at}) so finding food somewhere
// new does not erase the desert around the respawn (V4). An old single
// {x, z, fails, at} record is read as one area.
function foodAreas (state, now = Date.now()) {
  const list = !state ? [] : Array.isArray(state.areas) ? state.areas : (Number.isFinite(state.x) ? [state] : [])
  return list.filter(a => a && Number.isFinite(a.x) && now - (a.at ?? now) <= FOOD_DESERT_TTL_MS)
}
function nearestFoodArea (state, pos, radius = FOOD_DESERT_RADIUS, now = Date.now()) {
  if (!pos) return null
  let best = null
  for (const a of foodAreas(state, now)) { const d = Math.hypot(pos.x - a.x, pos.z - a.z); if (d <= radius && (!best || d < best.d)) best = { ...a, d } }
  return best
}
function foodSearchUpdate (prev, i = {}) {
  const now = i.now ?? Date.now()
  const pos = { x: i.x ?? 0, z: i.z ?? 0 }
  let areas = foodAreas(prev, now).map(a => ({ x: a.x, z: a.z, fails: a.fails || 0, at: a.at }))
  const near = nearestFoodArea({ areas }, pos, FOOD_DESERT_RADIUS, now)
  if (i.gained) areas = areas.filter(a => Math.hypot(pos.x - a.x, pos.z - a.z) > FOOD_DESERT_RADIUS) // food here: this area is not a desert
  else if (near) areas = areas.map(a => (a.x === near.x && a.z === near.z) ? { ...a, fails: a.fails + 1, at: now } : a)
  else areas.push({ x: pos.x, z: pos.z, fails: 1, at: now })
  areas.sort((p, q) => (q.at ?? now) - (p.at ?? now))
  const here = nearestFoodArea({ areas }, pos, FOOD_DESERT_RADIUS, now)
  return { areas: areas.slice(0, 4), x: pos.x, z: pos.z, fails: here ? here.fails : 0, at: now }
}
// Failed food sessions that count where the bot stands: the nearest area
// within 96 blocks (the respawn sits in the same desert, so a fresh life
// inherits it).
function foodDesertFailsAt (state, pos, now = Date.now()) {
  const a = nearestFoodArea(state, pos, 96, now)
  return a ? (a.fails || 0) : 0
}
function foodRelocateDistance (state, pos) {
  const fails = pos ? foodDesertFailsAt(state, pos) : Math.max(0, (state && state.fails) || 0)
  return Math.round(Math.min(160, 32 * Math.pow(2, Math.min(fails, 3))))
}
// Relocate for food: any sword/axe counts (a wooden one too); with no
// weapon, a hungry bot with nothing edible still goes in daylight with a
// healthy margin, since staying in an empty area only ends one way.
function foodRelocateAllowed (i = {}) {
  if ((i.secondsToSpawn ?? 0) <= 180 || i.hostileNear) return { ok: false, reason: 'too close to night or hostile near' }
  if ((i.hp ?? 20) < 10) return { ok: false, reason: 'hp below 10' }
  if (i.weapon) return { ok: true, reason: 'armed' }
  const starving = (i.food ?? 20) <= 6 && (i.carryEdible ?? 0) === 0
  if (starving && (i.hp ?? 20) >= 12 && (i.secondsToSpawn ?? 0) > 300) return { ok: true, reason: 'unarmed but starving with nothing edible, daylight left' }
  if ((i.desertFails || 0) >= 2 && (i.carryEdible ?? 0) === 0 && (i.hp ?? 20) >= 14 && (i.secondsToSpawn ?? 0) > 300) return { ok: true, reason: 'unarmed, nothing edible, food desert here: leave in daylight (RECOVERY_PRIORITY_V4)' }
  return { ok: false, reason: 'unarmed and not starving' }
}
// Leave the food desert: after two failed sessions, head away from its
// center instead of back to the bed/base that sits inside it.
function foodDesertAwayAngle (state, pos) {
  const a = nearestFoodArea(state, pos, 96)
  if (!a || (a.fails || 0) < 2) return null
  const dx = pos.x - a.x; const dz = pos.z - a.z
  if (Math.hypot(dx, dz) < 4) return ((a.fails || 0) * 1.3) % (Math.PI * 2) // at the center: rotate by failures
  return Math.atan2(dz, dx)
}
module.exports.foodSearchUpdate = foodSearchUpdate
module.exports.foodRelocateDistance = foodRelocateDistance
module.exports.foodRelocateAllowed = foodRelocateAllowed
module.exports.foodDesertAwayAngle = foodDesertAwayAngle
module.exports.foodDesertFailsAt = foodDesertFailsAt
