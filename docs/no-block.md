# NO_BLOCK_V1 — freeze / event-loop blocking fixes

## Root causes found

1. **Synchronous scans starved the Node event loop.** `findLandCandidates`
   scanned a 65×65×7 grid (~29k `blockAt` calls) synchronously on every
   `escapeWater` round; the `digIn` soft-column scan did 13×13×6 plus fluid
   checks; the state snapshot ran 11 `findBlocks` (radius 32) and then the
   world-query layer repeated the same 11 scans, and serialized the full
   340-rule knowledge base every few seconds. On a shared VM each snapshot
   measured 400–1100 ms of synchronous work. Heartbeat went stale, the
   watchdog restarted/rolled back, and the bot died during restarts.
2. **Two outer queues ran in parallel.** Mindcraft's ActionManager and the
   survival runtime's private skill queue both dispatched outer skills, so
   autopilot, modes, commands and reflex intervals could fight over
   pathfinder/digging concurrently.
3. **Watchdog diagnostic was a kill.** `kill -USR2` had no handler in the
   app (only `--report-on-signal` in the unit), the watchdog ignored a
   missing heartbeat (startup crash = silent no-op), did not check the
   heartbeat pid (one freeze could count twice and trigger rollback), had
   no lock, and never verified rollback actually brought `mc-bot` up.
4. **Repo/VM drift.** `deploy/systemd/` lacked the `mc-mindcraft` and
   watchdog units that docs claimed existed; the repo `bot.js` lacked the
   standalone `lookAt` typeof guard that the live copy had (bind crash
   loop on rollback).

## Fixes

- Chunked scans: `chunkedScan` works in ≤4 ms slices and yields via
  `setImmediate`. Land candidates scan ring-by-ring (nearest first, early
  exit at 8 candidates); digIn soft-column scan is chunked.
- Snapshot dedupe: one cached nearby-block scan (16-block bucket, 20 s TTL,
  radius 24) shared by snapshot and world queries; shed while event-loop
  lag > 500 ms; snapshot throttled to ≥4 s with duration logging;
  knowledge base serialized as counts only (full rules stay in
  `knowledge.json`).
- Event-loop lag monitor (1 s) logging spikes with the current skill.
- Dual-mutex merge: in embedded mode every outer skill (autopilot, reflex
  intervals) enqueues into the ActionManager — the single execution slot.
  Skills already inside an ActionManager action (command/mode dispatch)
  use the private queue only to serialize against nested dispatch.
  Reflexes set interrupt flags and jump the queue; the main loop yields
  while an external action executes.
- CPU profiling: SIGUSR2 handler writes a diagnostic JSON + 10 s
  `.cpuprofile` (inspector Profiler); lag spikes > 800 ms auto-profile
  5 s, rate-limited to once per 10 min.
- Watchdog: `flock`, missing-heartbeat detection after 180 s startup
  grace, heartbeat pid must match `ExecMainPID`, freeze-count pruning,
  rollback verifies `mc-bot` is active and logs an alert otherwise.
- Soak check samples every 10 s and aggregates heartbeat age, lag
  p95/max, `NRestarts` delta and deaths delta into a CSV; default 1200 s
  (one full MC day/night), cross-night run is `soak-check.sh 28800`.
- systemd units for `mc-mindcraft` (Conflicts=mc-bot, CPUQuota=150%,
  MemoryMax=1G) and the watchdog service/timer are now in
  `deploy/systemd/`.

## Tests

`tests/test-no-block.mjs`: chunked 1089-cell scan keeps max event-loop
lag < 200 ms (measured ~3 ms); single-slot queue under concurrent
autopilot + mode + reflex pressure keeps `maxConcurrent=1`, reflex
interrupts the running skill, queue drains (no deadlock); snapshot cache
dedupes 50 calls into 1 scan.
