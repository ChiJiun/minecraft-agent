// WORLD_MODEL_V1 (2026-12-15): spatial memory for the self-built runtime.
//
// Before this the bot only remembered a few anchors (base, bed, chest, farm,
// village, shelter) plus one lastScan. It forgot where it had seen animals,
// water, cliffs, hostile clusters and its own deaths, so food search was a
// random walk and escape directions were chosen from the nearest mob only
// (deaths #43, #49, #63, #66/#67).
//
// Ideas borrowed (clean-room, no code copied):
// - Voyager BlockRecords/Chests (MIT): accumulate what was seen over time,
//   not only what is in view now; keep "Unknown"/"Invalid" for stale facts.
// - Plan4MC (MIT) `*_nearby` items: a resource being nearby is a state fact
//   that planning can consume, and it is invalidated by moving away.
// - JARVIS-1: memory entries carry the situation they were seen in, and
//   retrieval prefers recent, similar, close entries.
//
// Pure module: callers pass plain observations; nothing here moves the bot.
// Persisted inside memory.json (runtime-only, never committed).
'use strict'

const REGION = 16
const HALF_LIFE_MS = {
  animal: 10 * 60 * 1000, // herds wander; trust ~10 min
  resource: 6 * 60 * 60 * 1000, // trees/ore/water rarely move
  hazard: 2 * 60 * 60 * 1000,
  hostile: 8 * 60 * 1000, // a hostile cluster matters for one night-ish
  death: 24 * 60 * 60 * 1000,
  unreachable: 15 * 60 * 1000
}
const HAZARD_WEIGHT = { lava: 10, cliff: 6, deep_water: 5, water_column: 6, hostile_den: 5, death: 8, ravine: 7 }
const ANIMALS = ['cow', 'pig', 'sheep', 'chicken', 'rabbit', 'mooshroom', 'goat']
const MAX_REGIONS = 1200
const MAX_LIST = 6 // entries per kind per region

const key = (x, z) => `${Math.floor(x / REGION)},${Math.floor(z / REGION)}`
const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[2] - b[2]) ** 2
const dist = (a, b) => Math.sqrt(dist2(a, b))
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const decay = (ageMs, halfLife) => Math.pow(0.5, Math.max(0, ageMs) / halfLife)
const toArr = p => Array.isArray(p) ? p.map(Number) : [Number(p.x), Number(p.y), Number(p.z)]
const round = p => p.map(v => Math.round(v))

function createWorldModel (saved = null) {
  const m = {
    version: 'WORLD_MODEL_V1',
    regions: {}, // key -> { visits, lastVisit, animals:{sp:{count,pos,at}}, resources:{kind:[{pos,at}]}, hazards:[{kind,pos,at,note}], hostiles:{count,at,names} }
    deaths: [], // [{pos, at, cause}]
    unreachable: [] // [{pos, at, until, what}]
  }
  if (saved && saved.version === 'WORLD_MODEL_V1') {
    m.regions = saved.regions || {}
    m.deaths = saved.deaths || []
    m.unreachable = saved.unreachable || []
  }
  const region = (x, z) => {
    const k = key(x, z)
    if (!m.regions[k]) m.regions[k] = { visits: 0, lastVisit: 0, animals: {}, resources: {}, hazards: [], hostiles: null }
    return m.regions[k]
  }

  function pushCapped (list, entry, same) {
    const i = list.findIndex(same)
    if (i >= 0) list[i] = entry; else list.push(entry)
    list.sort((a, b) => b.at - a.at)
    if (list.length > MAX_LIST) list.length = MAX_LIST
  }

  // obs: { now, pos, entities:[{name,pos}], blocks:{name:[[x,y,z],...]}, hazards:[{kind,pos,note}] }
  function observe (obs) {
    const now = obs.now ?? Date.now()
    const pos = toArr(obs.pos)
    const here = region(pos[0], pos[2])
    if (now - here.lastVisit > 30000) here.visits++
    here.lastVisit = now
    // Animals: count per species per region (only adults if caller filtered).
    const seen = {}
    for (const e of obs.entities || []) {
      if (!e || !e.pos) continue
      const p = toArr(e.pos)
      if (ANIMALS.includes(e.name)) {
        const k = key(p[0], p[2]); seen[k] = seen[k] || {}
        const s = seen[k][e.name] = seen[k][e.name] || { count: 0, pos: p }
        s.count++
      }
    }
    for (const [k, sp] of Object.entries(seen)) {
      const [rx, rz] = k.split(',').map(Number)
      const r = region(rx * REGION, rz * REGION)
      for (const [name, s] of Object.entries(sp)) r.animals[name] = { count: s.count, pos: round(s.pos), at: now }
    }
    // Regions fully in view (within ~24 blocks) that showed no animals now: mark empty.
    for (const [k, r] of Object.entries(m.regions)) {
      const [rx, rz] = k.split(',').map(Number)
      const c = [rx * REGION + 8, pos[1], rz * REGION + 8]
      if (dist(c, pos) <= 20 && !seen[k]) for (const name of Object.keys(r.animals)) r.animals[name] = { ...r.animals[name], count: 0, at: now }
    }
    // Hostile clusters.
    const hostiles = (obs.entities || []).filter(e => e && e.hostile && e.pos)
    if (hostiles.length) {
      const byK = {}
      for (const h of hostiles) { const p = toArr(h.pos); const k = key(p[0], p[2]); (byK[k] = byK[k] || []).push(h.name) }
      for (const [k, names] of Object.entries(byK)) {
        const [rx, rz] = k.split(',').map(Number)
        const r = region(rx * REGION, rz * REGION)
        r.hostiles = { count: names.length, names: [...new Set(names)].slice(0, 4), at: now }
        if (names.length >= 3) addHazard('hostile_den', [rx * REGION + 8, pos[1], rz * REGION + 8], now, names.join('/'))
      }
    }
    // Blocks/resources.
    for (const [name, list] of Object.entries(obs.blocks || {})) {
      const kind = resourceKind(name)
      if (!kind) continue
      for (const raw of list || []) {
        const p = toArr(raw)
        const r = region(p[0], p[2])
        r.resources[kind] = r.resources[kind] || []
        pushCapped(r.resources[kind], { pos: round(p), at: now, name }, e => dist3(e.pos, p) < 4)
      }
    }
    for (const h of obs.hazards || []) addHazard(h.kind, toArr(h.pos), now, h.note)
    prune(now)
  }

  function addHazard (kind, pos, now = Date.now(), note = '') {
    const p = toArr(pos)
    const r = region(p[0], p[2])
    pushCapped(r.hazards, { kind, pos: round(p), at: now, note: String(note || '').slice(0, 40) }, e => e.kind === kind && dist3(e.pos, p) < 3)
  }
  function recordDeath (pos, cause = '', now = Date.now()) {
    const p = round(toArr(pos))
    m.deaths.unshift({ pos: p, at: now, cause: String(cause || '').slice(0, 60) })
    if (m.deaths.length > 30) m.deaths.length = 30
    addHazard('death', p, now, cause)
  }
  function recordUnreachable (pos, what = '', now = Date.now(), ttlMs = HALF_LIFE_MS.unreachable) {
    const p = round(toArr(pos))
    m.unreachable = m.unreachable.filter(u => u.until > now && dist3(u.pos, p) >= 2)
    m.unreachable.unshift({ pos: p, at: now, until: now + ttlMs, what: String(what || '').slice(0, 30) })
    if (m.unreachable.length > 40) m.unreachable.length = 40
  }
  function isUnreachable (pos, now = Date.now(), radius = 2) {
    const p = toArr(pos)
    return m.unreachable.some(u => u.until > now && dist3(u.pos, p) <= radius)
  }

  // Weighted hazard pressure around a point (decayed by age and distance).
  function hazardAt (pos, now = Date.now(), radius = 12) {
    const p = toArr(pos); let sum = 0; const hits = []
    const rr = Math.ceil(radius / REGION) + 1
    const [cx, cz] = key(p[0], p[2]).split(',').map(Number)
    for (let dx = -rr; dx <= rr; dx++) {
      for (let dz = -rr; dz <= rr; dz++) {
        const r = m.regions[`${cx + dx},${cz + dz}`]; if (!r) continue
        for (const h of r.hazards) {
          const d = dist(h.pos, p); if (d > radius) continue
          const hl = h.kind === 'death' ? HALF_LIFE_MS.death : h.kind === 'hostile_den' ? HALF_LIFE_MS.hostile : HALF_LIFE_MS.hazard
          const w = (HAZARD_WEIGHT[h.kind] || 3) * decay(now - h.at, hl) * (1 - d / (radius + 1))
          if (w > 0.05) { sum += w; hits.push({ kind: h.kind, d: +d.toFixed(1), w: +w.toFixed(2) }) }
        }
      }
    }
    return { score: +sum.toFixed(2), hits: hits.sort((a, b) => b.w - a.w).slice(0, 5) }
  }

  // Known resources/animals ranked by distance, freshness and hazard.
  // what: animal species list, or resource kind ('log','water','iron','coal','stone','shore').
  function nearestKnown (what, from, now = Date.now(), opts = {}) {
    const p = toArr(from)
    const want = Array.isArray(what) ? what : [what]
    const maxDist = opts.maxDist ?? 96
    const out = []
    for (const [k, r] of Object.entries(m.regions)) {
      for (const w of want) {
        if (ANIMALS.includes(w)) {
          const a = r.animals[w]; if (!a || a.count <= 0) continue
          const fresh = decay(now - a.at, HALF_LIFE_MS.animal); if (fresh < 0.15) continue
          out.push({ what: w, pos: a.pos, count: a.count, at: a.at, fresh, region: k })
        } else {
          for (const e of (r.resources[w] || [])) {
            const fresh = decay(now - e.at, HALF_LIFE_MS.resource); if (fresh < 0.1) continue
            out.push({ what: w, pos: e.pos, count: 1, at: e.at, fresh, region: k })
          }
        }
      }
    }
    return out
      .map(e => { const d = dist(e.pos, p); const hz = hazardAt(e.pos, now, 10).score; return { ...e, dist: +d.toFixed(1), hazard: hz, cost: d / Math.max(0.2, e.fresh) + hz * 6 - Math.min(4, e.count) * 2 } })
      .filter(e => e.dist <= maxDist && !isUnreachable(e.pos, now, 3) && (opts.maxHazard == null || e.hazard <= opts.maxHazard))
      .sort((a, b) => a.cost - b.cost)
      .slice(0, opts.limit ?? 5)
  }

  // Score 8 compass directions for leaving a spot (escape, dawn exit,
  // exploring). Lower = better. threatVec (optional) = unit vector toward
  // the threat centroid; going toward it is penalised.
  function directionScores (from, now = Date.now(), opts = {}) {
    const p = toArr(from); const step = opts.step ?? 12; const out = []
    for (let i = 0; i < 8; i++) {
      const ang = i * Math.PI / 4
      const dx = Math.round(Math.cos(ang) * 1000) / 1000; const dz = Math.round(Math.sin(ang) * 1000) / 1000
      let score = 0; const why = []
      for (const s of [step / 2, step]) {
        const q = [p[0] + dx * s, p[1], p[2] + dz * s]
        const hz = hazardAt(q, now, 8)
        if (hz.score > 0) { score += hz.score; why.push(...hz.hits.map(h => h.kind)) }
        if (isUnreachable(q, now, 4)) { score += 4; why.push('unreachable') }
      }
      if (opts.threatVec) {
        const dot = dx * opts.threatVec[0] + dz * opts.threatVec[1]
        if (dot > 0) { score += dot * (opts.threatWeight ?? 10); why.push('toward_threat') }
      }
      if (opts.preferVec) {
        const dot = dx * opts.preferVec[0] + dz * opts.preferVec[1]
        score -= dot * (opts.preferWeight ?? 3)
      }
      out.push({ dir: i, yaw: ang, vec: [dx, dz], score: +score.toFixed(2), why: [...new Set(why)] })
    }
    return out.sort((a, b) => a.score - b.score)
  }

  // Frontier for exploring: nearby, rarely visited, low hazard regions.
  function exploreTarget (from, now = Date.now(), opts = {}) {
    const p = toArr(from); const radius = opts.radius ?? 48
    const [cx, cz] = key(p[0], p[2]).split(',').map(Number)
    const rr = Math.ceil(radius / REGION); let best = null
    for (let dx = -rr; dx <= rr; dx++) {
      for (let dz = -rr; dz <= rr; dz++) {
        if (!dx && !dz) continue
        const c = [(cx + dx) * REGION + 8, p[1], (cz + dz) * REGION + 8]
        const d = dist(c, p); if (d > radius || d < 16) continue
        const r = m.regions[`${cx + dx},${cz + dz}`]
        const visits = r ? r.visits : 0
        const hz = hazardAt(c, now, 10).score
        if (opts.maxHazard != null && hz > opts.maxHazard) continue
        const score = visits * 8 + hz * 5 + d * 0.3
        if (!best || score < best.score) best = { pos: c, score: +score.toFixed(2), visits, hazard: hz, dist: +d.toFixed(1) }
      }
    }
    return best
  }

  // Plan4MC-style facts: what is "nearby" now (within radius) per memory.
  function nearbyFacts (from, now = Date.now(), radius = 32) {
    const facts = {}
    for (const w of [...ANIMALS, 'log', 'water', 'iron', 'coal', 'stone', 'crafting_table', 'furnace', 'chest']) {
      const n = nearestKnown(w, from, now, { maxDist: radius, limit: 1 })
      if (n.length) facts[`${w}_nearby`] = n[0].dist
    }
    return facts
  }

  function prune (now = Date.now()) {
    const keys = Object.keys(m.regions)
    if (keys.length > MAX_REGIONS) {
      keys.sort((a, b) => (m.regions[a].lastVisit || 0) - (m.regions[b].lastVisit || 0))
      for (const k of keys.slice(0, keys.length - MAX_REGIONS)) delete m.regions[k]
    }
    m.unreachable = m.unreachable.filter(u => u.until > now)
  }

  function summary (from, now = Date.now()) {
    const p = toArr(from)
    const food = nearestKnown(['cow', 'pig', 'sheep', 'chicken', 'rabbit'], p, now, { limit: 3, maxDist: 96 })
    return {
      version: 'WORLD_MODEL_V1',
      regions: Object.keys(m.regions).length,
      hazardHere: hazardAt(p, now, 12),
      knownFood: food.map(f => ({ what: f.what, count: f.count, dist: f.dist, ageS: Math.round((now - f.at) / 1000) })),
      knownWater: nearestKnown('water', p, now, { limit: 1 }).map(f => ({ dist: f.dist })),
      deathsNear: m.deaths.filter(d => dist(d.pos, p) < 48).length,
      unreachable: m.unreachable.length,
      nearby: nearbyFacts(p, now)
    }
  }

  return { observe, addHazard, recordDeath, recordUnreachable, isUnreachable, hazardAt, nearestKnown, directionScores, exploreTarget, nearbyFacts, summary, prune, toJSON: () => m, _m: m }
}

function resourceKind (blockName) {
  const n = String(blockName || '')
  if (n.endsWith('_log')) return 'log'
  if (n === 'water') return 'water'
  if (n === 'lava') return 'lava'
  if (n.includes('iron_ore')) return 'iron'
  if (n.includes('coal_ore')) return 'coal'
  if (n.includes('diamond_ore')) return 'diamond'
  if (n === 'stone' || n === 'cobblestone' || n === 'deepslate') return 'stone'
  if (['crafting_table', 'furnace', 'chest'].includes(n)) return n
  if (n === 'sweet_berry_bush' || n === 'wheat' || n === 'carrots' || n === 'potatoes') return 'crop'
  return null
}

// Terrain hazard probe around a point using a blockAt(x,y,z) accessor.
// Samples 8 directions at a few distances: big drops (cliff), deep water
// columns, lava. Cheap: <= 8*3 column scans of <= 12 blocks.
function probeTerrain (blockAt, pos, opts = {}) {
  const p = toArr(pos).map(Math.floor); const out = []
  const name = (x, y, z) => { try { const b = blockAt(x, y, z); return b ? b.name : null } catch { return null } }
  const solid = n => n && !['air', 'cave_air', 'void_air', 'water', 'lava', 'short_grass', 'tall_grass', 'grass', 'fern', 'snow', 'seagrass', 'kelp', 'kelp_plant'].includes(n) && !n.endsWith('_flower') && !n.includes('torch')
  for (let i = 0; i < 8; i++) {
    const ang = i * Math.PI / 4
    for (const s of opts.distances || [3, 6, 10]) {
      const x = p[0] + Math.round(Math.cos(ang) * s); const z = p[2] + Math.round(Math.sin(ang) * s)
      // find surface around feet level: scan from y+3 down to y-12
      let top = null; let fluid = null; let fluidDepth = 0
      for (let y = p[1] + 3; y >= p[1] - 12; y--) {
        const n = name(x, y, z)
        if (n === 'lava') { out.push({ kind: 'lava', pos: [x, y, z] }); top = y; break }
        if (n === 'water') { fluid = fluid ?? y; fluidDepth++; continue }
        if (solid(n)) { top = y; break }
      }
      if (fluidDepth >= 4) out.push({ kind: fluidDepth >= 8 ? 'water_column' : 'deep_water', pos: [x, fluid, z], note: `depth${fluidDepth}` })
      if (top == null && fluidDepth === 0) out.push({ kind: 'cliff', pos: [x, p[1], z], note: 'drop>12' })
      else if (top != null && !fluidDepth && p[1] - top >= 5) out.push({ kind: 'cliff', pos: [x, p[1], z], note: `drop${p[1] - top}` })
    }
  }
  // de-dup by kind within 3 blocks
  const ded = []
  for (const h of out) if (!ded.some(e => e.kind === h.kind && dist3(e.pos, h.pos) < 3)) ded.push(h)
  return ded
}

module.exports = { createWorldModel, probeTerrain, resourceKind, REGION, ANIMALS, HAZARD_WEIGHT }
