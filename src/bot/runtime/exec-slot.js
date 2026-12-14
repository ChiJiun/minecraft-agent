// EXEC_SLOT_V1: the one execution slot shared by the survival runtime
// (autopilot, reflexes, planner) and Mindcraft's ActionManager.
//
// Before this, bot.js and ActionManager each had their own slot, and the
// autopilot mainLoop called escapeWater/digIn/fleeOrFight directly outside
// both, so up to three actors drove pathfinder/digging at once.
//
// Rules:
//  - One outer entry runs at a time. Nested calls made by the running entry
//    (AsyncLocalStorage context whose entry is still the running one) run
//    inline; a stale context leaked through a timer from a finished entry is
//    queued like any outside caller instead of bypassing the queue.
//  - Reflex entries jump the queue and ask the running entry to stop through
//    the preempt hook (flags/pathfinder stop). They never run in parallel.
//  - Background entries (autopilot) only run when nothing else is waiting.
//  - Same name already queued/running: callers share the existing promise.
//  - No timers, no polling: the pump runs on enqueue and on completion.
'use strict'
const { AsyncLocalStorage } = require('async_hooks')

class ExecSlot {
  constructor ({ maxQueue = 8, log = () => {}, now = () => Date.now() } = {}) {
    this.als = new AsyncLocalStorage()
    this.queue = []
    this.byName = new Map()
    this.running = null
    this.maxQueue = maxQueue
    this.log = log
    this.now = now
    this.preempt = null
    this.preemptFor = 0
    this.seq = 0
    this.stats = { runs: 0, inline: 0, reflexJumps: 0, deduped: 0, dropped: 0, staleContextQueued: 0, maxConcurrent: 0, active: 0, longestMs: 0, longestName: null }
  }

  setPreemptHandler (fn) { this.preempt = fn }

  // True when the caller is (a continuation of) the running entry.
  inEntry () {
    const s = this.als.getStore()
    return !!(s && s.entry && s.entry === this.running)
  }

  currentName () { return this.running ? this.running.name : null }
  // A queued Mindcraft reflex asked the running (non-reflex) entry to stop.
  preemptPending () { return !!(this.preemptFor && this.running && this.running.id !== this.preemptFor && !this.running.reflex) }
  isIdle () { return !this.running && this.queue.length === 0 }
  // A background entry should wrap up soon: real work is waiting.
  shouldYield () { return !!(this.running && this.running.background && this.queue.some(e => !e.background)) }
  hasForeground () { return this.queue.some(e => !e.background) || !!(this.running && !this.running.background) }

  run (name, fn, { reflex = false, background = false, external = false } = {}) {
    const store = this.als.getStore()
    if (store && store.entry) {
      if (store.entry === this.running) { this.stats.inline++; return Promise.resolve().then(fn) }
      this.stats.staleContextQueued++
    }
    const existing = this.byName.get(name)
    if (existing) { this.stats.deduped++; return existing.promise }
    if (!reflex && this.queue.length >= this.maxQueue) {
      this.stats.dropped++
      this._throttledLog('drop:' + name, '[單一執行槽] 佇列滿丟棄', name)
      return Promise.resolve(false)
    }
    let resolve, reject
    const promise = new Promise((res, rej) => { resolve = res; reject = rej })
    const entry = { id: ++this.seq, name, fn, reflex, background, external, promise, resolve, reject, queuedAt: this.now(), startedAt: 0 }
    this.byName.set(name, entry)
    if (reflex) {
      // behind other reflexes already waiting, ahead of everything else
      let i = 0; while (i < this.queue.length && this.queue[i].reflex) i++
      this.queue.splice(i, 0, entry)
      if (this.running && this.running.name !== name) {
        this.stats.reflexJumps++
        // Mindcraft reflexes have no runtime flag of their own: ask the running
        // non-reflex entry to stop at its next sliced sleep (preemptPending()).
        if (external && !this.running.reflex) this.preemptFor = entry.id
        this.log('[單一執行槽] 反射插隊', name, '中斷', this.running.name)
        try { this.preempt && this.preempt(entry, this.running) } catch {}
      }
    } else if (background) this.queue.push(entry)
    else {
      // foreground work goes ahead of queued background work
      let i = this.queue.length; while (i > 0 && this.queue[i - 1].background) i--
      this.queue.splice(i, 0, entry)
    }
    this._pump()
    return promise
  }

  _pump () {
    if (this.running || !this.queue.length) return
    const entry = this.queue.shift()
    this.running = entry; entry.startedAt = this.now()
    if (this.preemptFor === entry.id) this.preemptFor = 0
    this.stats.runs++; this.stats.active++
    if (this.stats.active > this.stats.maxConcurrent) this.stats.maxConcurrent = this.stats.active
    this.als.run({ entry }, () => {
      Promise.resolve().then(entry.fn).then(entry.resolve, entry.reject).finally(() => {
        const ms = this.now() - entry.startedAt
        if (ms > this.stats.longestMs) { this.stats.longestMs = ms; this.stats.longestName = entry.name }
        this.stats.active--
        this.byName.delete(entry.name)
        this.running = null
        setImmediate(() => this._pump())
      })
    })
  }

  _throttledLog (key, ...args) {
    this._logAt = this._logAt || new Map()
    const t = this.now(); if (t - (this._logAt.get(key) || 0) < 10000) return
    this._logAt.set(key, t); this.log(...args)
  }

  snapshot () {
    const r = this.running
    return {
      running: r ? { name: r.name, ageMs: this.now() - r.startedAt, reflex: r.reflex, background: r.background, external: r.external } : null,
      queue: this.queue.map(e => ({ name: e.name, waitMs: this.now() - e.queuedAt, reflex: e.reflex, background: e.background })),
      stats: { ...this.stats }
    }
  }
}

// Process-wide singleton so ESM (Mindcraft) and CJS (runtime) share it.
function getExecSlot (opts) {
  if (!globalThis.__museExecSlot) globalThis.__museExecSlot = new ExecSlot(opts)
  else if (opts && opts.log) globalThis.__museExecSlot.log = opts.log
  return globalThis.__museExecSlot
}

module.exports = { ExecSlot, getExecSlot }
