// SOAK_COMPRESSED_V1: hours of contention squeezed into SOAK_MS (default 60s).
// Four producers hit one ExecSlot at once, the way a live bot does:
//  - Mindcraft modes (ActionManager, mixed normal/reflex, some throw fast)
//  - survival reflexes (escapeWater/fleeOrFight, reflex, external)
//  - autopilot (background entries that poll shouldYield)
//  - planner + a policy-deferred task that fails in ~0ms forever
// All runtime skills go through the fast-fail breaker like bot.js runSkill.
// Asserts: never two entries at once, bounded event-loop lag, the 0ms
// failure loop is throttled (no tight loop), queue stays bounded, nothing
// deadlocks (work keeps finishing until the end), heap does not keep growing.
import assert from 'assert';
import { createRequire } from 'module';
import { monitorEventLoopDelay } from 'perf_hooks';
const require = createRequire(import.meta.url);
const { getExecSlot } = require('../src/bot/runtime/exec-slot.js');
const { createBreaker } = require('../src/bot/runtime/fast-fail-breaker.js');
const { createYielder } = require('../src/bot/runtime/yield.js');
const { ActionManager } = await import('../src/mindcraft/src/agent/action_manager.js');

const SOAK_MS = +process.env.SOAK_MS || 60000;
// ActionManager logs every action; keep the soak output readable.
const quiet = (orig) => (...a) => { const t = String(a[0] ?? ''); if (/executing code|Code execution|mode fail|^Error: mode fail/.test(t) || (a[0] instanceof Error && /mode fail/.test(a[0].message))) return; orig(...a) };
console.log = quiet(console.log.bind(console)); console.error = quiet(console.error.bind(console)); console.warn = quiet(console.warn.bind(console));
const wait = ms => new Promise(r => setTimeout(r, ms));
const slot = getExecSlot();
const breaker = createBreaker({ log: () => {} });
const agent = { bot: { interrupt_code: false, output: '', emit() {} }, clearBotLogs() { agent.bot.interrupt_code = false }, requestInterrupt() { agent.bot.interrupt_code = true },
  memory_bank: null, self_prompter: { isActive: () => false }, isIdle: () => !am.executing, history: { add() {} } };
const am = new ActionManager(agent);

let active = 0, maxActive = 0, done = 0, lastDoneAt = Date.now(), maxQueue = 0;
const count = {};
const bump = k => { count[k] = (count[k] || 0) + 1 };
// A "skill": mixes awaited I/O-like waits with sliced CPU work that yields.
async function work (name, ms, cpu = 0) {
  active++; maxActive = Math.max(maxActive, active); bump(name)
  try {
    const y = createYielder(4)
    for (let i = 0; i < cpu; i++) { let x = 0; for (let j = 0; j < 20000; j++) x += j; await y() }
    await wait(ms)
  } finally { active--; done++; lastDoneAt = Date.now(); maxQueue = Math.max(maxQueue, slot.snapshot().queue?.length ?? 0) }
}
// bot.js runSkill equivalent: breaker check -> slot -> record
const REFLEX = new Set(['escapeWater', 'fleeOrFight', 'eatReflex']);
async function runSkill (name, fn, opts = {}) {
  const reflex = REFLEX.has(name)
  if (!breaker.check(name, reflex).ok) { bump('breaker:' + name); await wait(5); return false }
  const t0 = Date.now(); let ok = false
  try { ok = await slot.run(name, fn, { reflex, ...opts }) !== false } catch { ok = false }
  breaker.record(name, ok, Date.now() - t0, reflex)
  return ok
}

const h = monitorEventLoopDelay({ resolution: 10 }); h.enable();
const end = Date.now() + SOAK_MS;
const heap0 = process.memoryUsage().heapUsed;
let policyAttempts = 0;

const loops = [
  // Mindcraft modes tick every 300ms; self_defense sometimes as reflex; some fail instantly
  (async () => { let i = 0; while (Date.now() < end) { i++
    const reflex = i % 7 === 0
    am.runAction(reflex ? 'mode:self_defense' : 'mode:item_collecting', async () => { if (i % 5 === 0) throw new Error('mode fail'); await work('mc', 20, 2) }, { priority: reflex ? 'reflex' : 'normal', timeout: 1 }).catch(() => {})
    await wait(300) } })(),
  // survival reflexes from physics/health events
  (async () => { let i = 0; while (Date.now() < end) { i++
    runSkill(i % 2 ? 'escapeWater' : 'fleeOrFight', () => work('reflex', 15, 3), { external: true }); await wait(900) } })(),
  // autopilot background loop (bot.js mainLoop shape)
  (async () => { while (Date.now() < end) {
    if (!slot.isIdle()) { await wait(400); continue }
    const t0 = Date.now()
    await slot.run('autopilot', async () => { for (let k = 0; k < 5 && !slot.shouldYield(); k++) await work('autopilot', 20, 1) }, { background: true })
    if (Date.now() - t0 < 300) await wait(700) } })(),
  // planner: normal skills, one slow and failing (normal breaker's job)
  (async () => { let i = 0; while (Date.now() < end) { i++
    await runSkill(i % 4 ? 'mineIron' : 'buildShelter', () => work('planner', 60, 4)); await wait(200) } })(),
  // policy-deferred: fails in ~0ms and is re-queued immediately (the old tight loop)
  (async () => { while (Date.now() < end) { policyAttempts++
    await runSkill('getWoolBed', async () => { bump('policy-run'); return false }) } })(),
];
// watchdog-ish monitor: work must keep finishing
let stuck = 0;
const mon = setInterval(() => { if (Date.now() - lastDoneAt > 15000) stuck++ }, 1000);
await Promise.all(loops); await wait(500); clearInterval(mon); h.disable();
if (global.gc) global.gc();
const heapGrowMB = (process.memoryUsage().heapUsed - heap0) / 1048576;

const sec = SOAK_MS / 1000;
const result = { soakSec: sec, done, maxActive, slotMaxConcurrent: slot.stats.maxConcurrent, lagP99: +(h.percentile(99) / 1e6).toFixed(1), lagMax: +(h.max / 1e6).toFixed(1),
  policyAttempts, policyRuns: count['policy-run'] || 0, policyRunsPerSec: +((count['policy-run'] || 0) / sec).toFixed(2), maxQueue, stuck,
  reflexJumps: slot.stats.reflexJumps, deduped: slot.stats.deduped, dropped: slot.stats.dropped, heapGrowMB: +heapGrowMB.toFixed(1), byKind: count };
console.log(JSON.stringify(result));
assert.strictEqual(maxActive, 1, 'two entries ran at once');
assert.strictEqual(slot.stats.maxConcurrent, 1);
assert.ok(result.lagMax < 200, 'event loop stalled ' + result.lagMax + 'ms');
assert.ok(result.policyRunsPerSec < 1, 'fast-fail task not throttled: ' + result.policyRunsPerSec + '/s');
assert.strictEqual(stuck, 0, 'no work finished for >15s (deadlock)');
assert.ok((count.reflex || 0) > sec / 2 && (count.mc || 0) > sec && (count.planner || 0) > sec, 'every producer made progress');
assert.ok(maxQueue <= 12, 'queue unbounded: ' + maxQueue);
assert.ok(heapGrowMB < 50, 'heap kept growing: ' + heapGrowMB + 'MB');
console.log('SOAK_COMPRESSED PASS');
process.exit(0);
