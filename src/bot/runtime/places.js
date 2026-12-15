'use strict'
// PLACES_MEMORY_V1: unified place memory (home/bed/chests/farm/pen/village/mine/death/spawn).
// Pure logic; bot.js feeds observations, persists memory.places, exposes state.places.
const TTL = { death: 86400000, resource: 604800000, chestContents: 86400000 }
function norm (p) {
  if (!p) return null
  const a = Array.isArray(p) ? p : [p.x, p.y, p.z]
  if (a.some(v => !Number.isFinite(+v))) return null
  return { x: Math.round(+a[0]), y: Math.round(+a[1]), z: Math.round(+a[2]) }
}
function dist (a, b) { const x = norm(a); const y = norm(b); return x && y ? Math.hypot(x.x - y.x, x.y - y.y, x.z - y.z) : Infinity }
function empty () { return { version: 'PLACES_MEMORY_V1', home: null, bed: null, chests: [], farm: null, animalPen: null, village: null, mineEntrance: null, shelter: null, spawn: null, death: null, resources: [], updatedAt: null } }
function upsert (list, entry, max = 12) {
  const i = list.findIndex(e => dist(e, entry) <= 2)
  if (i >= 0) list[i] = { ...list[i], ...entry }; else list.push(entry)
  return list.sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0)).slice(0, max)
}
function record (places, kind, pos, extra = {}, now = Date.now()) {
  const p = norm(pos); if (!p) return places
  const e = { ...p, ...extra, seenAt: now, stale: false }
  if (kind === 'chest') places.chests = upsert(places.chests || [], e)
  else if (kind === 'resource') places.resources = upsert(places.resources || [], e, 40)
  else places[kind] = e
  places.updatedAt = now; return places
}
function prune (places, now = Date.now()) {
  if (places.death && now - (places.death.seenAt || 0) > TTL.death) places.death = null
  places.resources = (places.resources || []).filter(r => now - (r.seenAt || 0) <= TTL.resource)
  for (const c of places.chests || []) if (c.contentsAt && now - c.contentsAt > TTL.chestContents) c.contentsStale = true
  return places
}
// Validate remembered blocks the bot can currently see; mismatch => stale (not deleted blindly).
function validate (places, botPos, blockAt, now = Date.now()) {
  const checks = [['bed', places.bed, n => n.endsWith('_bed')], ['chest', null, n => n === 'chest' || n === 'trapped_chest']]
  for (const [kind, entry, ok] of checks) {
    const list = kind === 'chest' ? (places.chests || []) : (entry ? [entry] : [])
    for (const e of list) {
      if (dist(botPos, e) > 24) continue
      let b = null; try { b = blockAt(e.x, e.y, e.z) } catch {}
      if (!b) continue
      e.stale = !ok(b.name || ''); e.checkedAt = now
    }
  }
  return places
}
function nearest (places, kinds, botPos) {
  const cand = []
  for (const k of kinds) {
    const v = places[k]; if (!v) continue
    for (const e of (Array.isArray(v) ? v : [v])) if (!e.stale) cand.push({ kind: k, ...e, dist: Math.round(dist(botPos, e)) })
  }
  return cand.sort((a, b) => a.dist - b.dist)[0] || null
}
function summary (places, botPos) {
  const fmt = e => e ? `${e.x},${e.y},${e.z}${botPos ? `(${Math.round(dist(botPos, e))}格)` : ''}${e.stale ? '[失效]' : ''}` : '無'
  const lines = [`家 ${fmt(places.home)} 床 ${fmt(places.bed)} 農場 ${fmt(places.farm)} 動物圈 ${fmt(places.animalPen)}`,
    `村莊 ${fmt(places.village)} 礦洞口 ${fmt(places.mineEntrance)} 重生點 ${fmt(places.spawn)} 死亡點 ${fmt(places.death)}`]
  for (const c of (places.chests || []).slice(0, 4)) lines.push(`箱子 ${fmt(c)} 內容 ${c.contents ? JSON.stringify(c.contents) : '未知'}${c.contentsStale ? '[可能過期]' : ''}`)
  return lines
}
module.exports = { TTL, norm, dist, empty, record, prune, validate, nearest, summary }
