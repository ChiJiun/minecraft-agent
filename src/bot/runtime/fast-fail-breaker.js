// FAST_FAIL_BREAKER_V1: stop "fail in 0s, re-queue, fail in 0s" loops.
//
// runSkillInner's own breaker only counts real failures; policy deferrals
// ("不計失敗不熔斷") and instant precondition misses never tripped it, so the
// same skill could be re-dispatched every ~1.5s forever, each round paying
// for saveMemory/recordEvent/snapshot/refreshQueue. This breaker looks only
// at outcome + duration, whatever the reason:
//  - normal skill: 3 unverified runs shorter than fastMs inside windowMs
//    trips an exponential cooldown (15s, 30s, 60s ... capped at maxMs);
//    while cooling, runSkill returns false without running.
//  - reflex skill: never cooled down (safety), but after a fast failure the
//    same reflex is not restarted for minGapMs.
//  - any verified run clears that skill's record; reset() on death.
'use strict'
function createBreaker ({ fastMs = 3000, windowMs = 60000, tripAfter = 3, baseMs = 15000, maxMs = 120000, minGapMs = 1000, log = () => {}, now = () => Date.now() } = {}) {
  const recs = new Map()
  const logAt = new Map()
  const rec = name => { let r = recs.get(name); if (!r) { r = { fails: [], trips: 0, cooldownUntil: 0, lastEndAt: 0, lastFast: false, rejects: 0 }; recs.set(name, r) } return r }
  const throttled = (key, ...a) => { const t = now(); if (t - (logAt.get(key) || 0) >= 10000) { logAt.set(key, t); log(...a) } }
  return {
    check (name, reflex = false) {
      const r = recs.get(name); if (!r) return { ok: true }
      const t = now()
      if (!reflex && r.cooldownUntil > t) { r.rejects++; throttled('cd:' + name, '[快失敗熔斷] 冷卻中略過', name, '剩' + Math.ceil((r.cooldownUntil - t) / 1000) + 's', '已略過' + r.rejects + '次'); return { ok: false, reason: 'cooldown', untilMs: r.cooldownUntil - t } }
      if (reflex && r.lastFast && t - r.lastEndAt < minGapMs) { r.rejects++; return { ok: false, reason: 'min_gap', untilMs: minGapMs - (t - r.lastEndAt) } }
      return { ok: true }
    },
    record (name, ok, ms, reflex = false) {
      const r = rec(name); const t = now()
      r.lastEndAt = t; r.lastFast = !ok && ms < fastMs
      if (ok) { r.fails = []; r.trips = 0; r.cooldownUntil = 0; r.rejects = 0; return }
      if (!r.lastFast) return
      r.fails = r.fails.filter(x => t - x < windowMs); r.fails.push(t)
      if (!reflex && r.fails.length >= tripAfter) {
        r.trips++; r.fails = []
        const cd = Math.min(baseMs * 2 ** (r.trips - 1), maxMs)
        r.cooldownUntil = t + cd
        log('[快失敗熔斷] 啟動', name, tripAfter + '次<' + fastMs / 1000 + 's失敗', '冷卻' + cd / 1000 + 's', '第' + r.trips + '次')
      }
    },
    reset () { recs.clear() },
    snapshot () { const o = {}; const t = now(); for (const [k, r] of recs) o[k] = { recentFastFails: r.fails.length, trips: r.trips, coolingMs: Math.max(0, r.cooldownUntil - t), rejects: r.rejects }; return o }
  }
}
module.exports = { createBreaker }
