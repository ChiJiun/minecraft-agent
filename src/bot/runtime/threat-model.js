// THREAT_MODEL_V1 (2026-12-15): whole-scene threat and time budget.
//
// Before this, threat was "distance of the nearest hostile" (<6 high,
// <14 medium). It ignored line of sight and range (skeleton through a gap,
// #61), several mobs at once (dawn exit chose a side by the nearest spider
// only, #63), and how long the bot can last under fire (placing a roof
// block for 18.75 s while being shot, #64).
//
// Pure: callers pass self state, hostiles and recent hp samples.
'use strict'

// base: danger per mob at contact. range: effective attack reach (blocks).
// ranged: needs line of sight. speed: approach speed (blocks/s) for ETA.
const MOBS = {
  creeper: { base: 9, range: 3, ranged: false, speed: 4.3 },
  skeleton: { base: 6, range: 15, ranged: true, speed: 4.3 },
  stray: { base: 6.5, range: 15, ranged: true, speed: 4.3 },
  bogged: { base: 6, range: 15, ranged: true, speed: 4.3 },
  pillager: { base: 6, range: 12, ranged: true, speed: 5 },
  witch: { base: 6, range: 8, ranged: true, speed: 4.3 },
  drowned: { base: 5, range: 2, ranged: false, speed: 4.3, trident: 8 },
  zombie: { base: 4, range: 2, ranged: false, speed: 4.6 },
  husk: { base: 4.5, range: 2, ranged: false, speed: 4.6 },
  zombie_villager: { base: 4, range: 2, ranged: false, speed: 4.6 },
  spider: { base: 4.5, range: 2, ranged: false, speed: 6, climbs: true },
  cave_spider: { base: 5, range: 2, ranged: false, speed: 6, climbs: true },
  enderman: { base: 1.5, range: 3, ranged: false, speed: 6, provoked: 9 },
  slime: { base: 2, range: 2, ranged: false, speed: 3 },
  phantom: { base: 4, range: 2, ranged: false, speed: 10, flies: true },
  silverfish: { base: 2, range: 1.5, ranged: false, speed: 4 },
  vindicator: { base: 8, range: 2, ranged: false, speed: 5 },
  ravager: { base: 10, range: 3, ranged: false, speed: 4 },
  warden: { base: 20, range: 3, ranged: false, speed: 5 }
}
const DEFAULT_MOB = { base: 3, range: 2, ranged: false, speed: 4.3 }

function v (p) { return Array.isArray(p) ? p : [p.x, p.y, p.z] }

// hpSamples: [{t, hp}] newest last. Returns damage per second over window.
function hpTrend (hpSamples = [], now = Date.now(), windowMs = 10000) {
  const s = hpSamples.filter(x => now - x.t <= windowMs)
  if (s.length < 2) return { dps: 0, samples: s.length }
  let loss = 0
  for (let i = 1; i < s.length; i++) { const d = s[i - 1].hp - s[i].hp; if (d > 0) loss += d }
  const span = Math.max(1, (s[s.length - 1].t - s[0].t) / 1000)
  return { dps: +(loss / span).toFixed(3), samples: s.length, lossInWindow: +loss.toFixed(2) }
}

// self: { pos, hp, armor (0..20 points), shield, weapon, inWater, enclosed, oxygen }
// hostiles: [{ name, pos, vel?, los?: bool, provoked?: bool, pathable?: bool }]
function assessThreat ({ self, hostiles = [], hpSamples = [], now = Date.now() } = {}) {
  const sp = v(self.pos)
  const per = []
  let centroid = [0, 0]; let wsum = 0
  for (const h of hostiles) {
    const meta = MOBS[h.name] || DEFAULT_MOB
    const hp = v(h.pos)
    const dx = hp[0] - sp[0]; const dy = hp[1] - sp[1]; const dz = hp[2] - sp[2]
    const d = Math.hypot(dx, dy, dz); const dh = Math.hypot(dx, dz)
    let base = meta.base
    if (h.name === 'enderman' && h.provoked) base = meta.provoked
    if (h.name === 'drowned' && h.trident) base = meta.trident
    // Reach: ranged mobs threaten within range only with line of sight.
    let reachable = true; let why = []
    if (meta.ranged) {
      if (h.los === false) { reachable = false; why.push('no_los') }
      if (d > meta.range) { reachable = false; why.push('out_of_range') }
    } else {
      // melee: big vertical gap with no path means it cannot reach soon
      if (Math.abs(dy) >= 3 && h.pathable === false && !meta.climbs && !meta.flies) { reachable = false; why.push('height_gap') }
      if (self.enclosed && !meta.flies) { reachable = false; why.push('enclosed') }
    }
    if (self.enclosed && meta.ranged && h.los !== true) { reachable = false; if (!why.includes('enclosed')) why.push('enclosed') }
    // approach speed: from velocity if given, else default speed when pathable
    let closing = meta.speed
    if (h.vel) { const hv = v(h.vel); const radial = -(hv[0] * dx + hv[2] * dz) / Math.max(0.01, dh); closing = Math.max(0, radial * 20) } // vel per tick -> per s
    const gap = Math.max(0, d - meta.range)
    const eta = meta.ranged && reachable ? 0 : (closing > 0.05 ? gap / closing : Infinity)
    const proximity = meta.ranged ? (d <= meta.range ? 1 - d / (meta.range * 1.6) : 0.15) : Math.max(0, 1 - d / 16)
    let danger = base * Math.max(0.05, proximity) * (reachable ? 1 : 0.25)
    if (h.name === 'creeper' && d < 5) danger *= 2
    per.push({ name: h.name, d: +d.toFixed(1), dy: +dy.toFixed(1), reachable, eta: Number.isFinite(eta) ? +eta.toFixed(1) : null, danger: +danger.toFixed(2), why })
    if (dh > 0.01) { centroid[0] += danger * dx / dh; centroid[1] += danger * dz / dh; wsum += danger }
  }
  per.sort((a, b) => b.danger - a.danger)
  const total = per.reduce((a, p) => a + p.danger, 0)
  const cl = Math.hypot(centroid[0], centroid[1])
  const threatVec = wsum > 0 && cl > 0.01 ? [+(centroid[0] / cl).toFixed(3), +(centroid[1] / cl).toFixed(3)] : null

  // Capability: how much punishment the bot can take.
  const armor = Math.max(0, Math.min(20, self.armor || 0))
  const mitig = 1 - Math.min(0.8, armor * 0.04) // ~4% per point, vanilla-ish upper bound
  const trend = hpTrend(hpSamples, now)
  const effDps = trend.dps // observed loss already includes armor
  const secondsToDeath = effDps > 0.05 ? +(Math.max(0, (self.hp || 0) - 0.5) / effDps).toFixed(1) : null
  const capability = (self.hp || 0) / mitig * (self.shield ? 1.25 : 1) * (self.weapon ? 1.1 : 1)
  const pressure = total / Math.max(1, capability / 4)

  let level = 'safe'
  if (total > 0.3) level = 'caution'
  if (pressure >= 1 || per.some(p => p.reachable && p.eta != null && p.eta < 3 && p.danger >= 3)) level = 'retreat'
  if ((secondsToDeath != null && secondsToDeath < 10) || pressure >= 2.2 || ((self.hp || 0) <= 6 && per.some(p => p.reachable && p.d < 8))) level = 'critical'
  if (self.enclosed && !per.some(p => p.reachable)) level = trend.dps > 0.05 ? 'critical' : (total > 0.3 ? 'caution' : 'safe')

  return {
    version: 'THREAT_MODEL_V1',
    level, total: +total.toFixed(2), pressure: +pressure.toFixed(2), hp: self.hp ?? null,
    secondsToDeath, dps: trend.dps, threatVec,
    top: per.slice(0, 5),
    reachableCount: per.filter(p => p.reachable).length,
    rangedWithLos: per.filter(p => (MOBS[p.name] || DEFAULT_MOB).ranged && p.reachable).length
  }
}

// Can the bot afford to stand still doing an action of `seconds` length?
// Uses the observed damage rate; when none, uses nearest reachable ETA.
function canAfford (threat, seconds, margin = 1.5) {
  if (!threat) return { ok: true, why: 'no_threat_data' }
  if (threat.secondsToDeath != null && threat.secondsToDeath < seconds * margin) return { ok: false, why: `hp_lasts_${threat.secondsToDeath}s_action_${seconds}s` }
  // Ranged mobs already in range: no observed hp loss yet, so assume ~1.2
  // damage/s per shooter (skeleton ~2.5 per 2 s) to budget a long action.
  if (threat.secondsToDeath == null && threat.rangedWithLos > 0 && threat.hp != null) {
    const est = Math.max(0, threat.hp - 0.5) / (1.2 * threat.rangedWithLos)
    if (est < seconds * margin) return { ok: false, why: `ranged_x${threat.rangedWithLos}_est_${est.toFixed(1)}s_action_${seconds}s` }
  }
  // Melee mobs that will arrive before the action ends.
  const soon = (threat.top || []).find(p => p.reachable && p.eta != null && p.eta > 0 && p.eta < seconds && p.danger >= 3)
  if (soon) return { ok: false, why: `${soon.name}_eta_${soon.eta}s` }
  return { ok: true, why: 'within_budget' }
}

module.exports = { assessThreat, canAfford, hpTrend, MOBS }
