// YIELD_V1: cooperative time slicing for long synchronous scans.
// `const y = createYielder(4)` then `await y()` inside a loop: returns at once
// while the slice is under budget, otherwise gives the event loop one turn
// (setImmediate: timers, I/O, physicsTick, heartbeat) before continuing.
'use strict'
const { performance } = require('perf_hooks')
const stats = { yields: 0, longestSliceMs: 0 }
function createYielder (budgetMs = 4) {
  let sliceStart = performance.now()
  return async function maybeYield () {
    const t = performance.now(); const used = t - sliceStart
    if (used < budgetMs) return false
    if (used > stats.longestSliceMs) stats.longestSliceMs = used
    stats.yields++
    await new Promise(r => setImmediate(r))
    sliceStart = performance.now()
    return true
  }
}
module.exports = { createYielder, yieldStats: stats }
