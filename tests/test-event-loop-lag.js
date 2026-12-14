// YIELD_V1 / ASTAR_BUDGET_V1 / FAST_FIND_V1 stress: the water-edge workload
// (snapshot block scans + escapeWater shore search + A* to an unreachable
// target under catch-up physics ticks) must not stall the event loop.
// Before these fixes the same scenario stalled ~400 ms and lost ~40% of
// physics ticks (tests/harness/bench-hotspots.js prints both).
'use strict'
const assert = require('assert')
const { runScenario } = require('./harness/bench-hotspots')
runScenario('after', 3000).then(r => {
  console.log(r)
  assert.ok(r.lagMax < 150, 'event-loop stall too long: ' + r.lagMax + 'ms')
  assert.ok(r.snapshotMaxMs < 100, 'snapshot scan too slow: ' + r.snapshotMaxMs + 'ms')
  assert.strictEqual(r.landMaxSyncMs, 0, 'findLandCandidates must be async/sliced')
  assert.ok(r.physicsTicks >= r.expectedTicks * 0.85, 'physics ticks lost: ' + r.physicsTicks + '/' + r.expectedTicks)
  assert.ok(r.astarWindowMaxMs < 25, 'A* window budget exceeded: ' + r.astarWindowMaxMs)
  console.log('EVENT_LOOP_LAG PASS')
  process.exit(0)
}).catch(e => { console.error('EVENT_LOOP_LAG FAIL', e); process.exit(1) })
