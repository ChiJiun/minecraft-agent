// SOAK_COMPRESSED_V1: hours of contention squeezed into SOAK_MS (default 60s),
// against the REAL ActionManager (the single outer slot in embedded mode).
// Producers hitting it at once, the way a live bot does:
//  - Mindcraft modes every 300ms (some throw at once)
//  - survival reflexes (priority reflex) every 900ms
//  - autopilot (bot.js mainLoop shape: waits while the slot is busy)
//  - planner skills
//  - a policy_deferred task that fails in ~0ms and is re-queued at once,
//    gated by the fast-fail breaker like bot.js runSkill
// Asserts: never two actions at once, bounded event-loop lag, the 0ms loop
// throttled, no 15s stretch without finished work, bounded queue and heap.
import assert from 'assert';
import { createRequire } from 'module';
import { monitorEventLoopDelay } from 'perf_hooks';
const require = createRequire(import.meta.url);
const { createBreaker } = require('../src/bot/runtime/fast-fail-breaker.js');
const SOAK_MS = +process.env.SOAK_MS || 60000;
// ActionManager logs every action; keep the soak output readable.
const quiet = (orig) => (...a) => { const t = String(a[0] ?? ''); if (/executing code|Code execution|mode fail|ActionManager|action_/.test(t) || (a[0] instanceof Error)) return; orig(...a) };
console.log = quiet(console.log.bind(console)); console.error = quiet(console.error.bind(console)); console.warn = quiet(console.warn.bind(console));
const out = process.stdout.write.bind(process.stdout);
const { ActionManager } = await import('../src/mindcraft/src/agent/action_manager.js');

const wait = ms => new Promise(r => setTimeout(r, ms));
const agent = { bot: { interrupt_code: false, output: '', emit() {} }, clearBotLogs() { agent.bot.interrupt_code = false }, requestInterrupt() { agent.bot.interrupt_code = true },
  memory_bank: null, self_prompter: { isActive: () => false }, isIdle: () => !am.executing, history: { add() {} } };
const am = new ActionManager(agent);
const breaker = createBreaker({ log: () => {} });

let active = 0, maxActive = 0, done = 0, lastDoneAt = Date.now(), maxQueue = 0;
const count = {}; const bump = k => { count[k] = (count[k] || 0) + 1 };
async function work (kind, ms, cpuSlices = 0) {
  active++; maxActive = Math.max(maxActive, active); bump(kind)
  try {
    for (let i = 0; i < cpuSlices; i++) { let x = 0; for (let j = 0; j < 20000; j++) x += j; await new Promise(r => setImmediate(r)) }
    for (let t = 0; t < ms; t += 10) { if (agent.bot.interrupt_code) break; await wait(10) } // skills poll interrupt
  } finally { active--; done++; lastDoneAt = Date.now(); maxQueue = Math.max(maxQueue, am.queue.length) }
}
async function runSkill (name, fn, reflex = false) { // bot.js runSkill: breaker -> slot -> record
  if (!breaker.check(name, reflex).ok) { bump('breaker:' + name); return false }
  const t0 = Date.now()
  const r = await am.enqueue('skill:' + name, async () => { agent.clearBotLogs(); return fn() }, { priority: reflex ? 'reflex' : 'normal' })
  const skipped = r && typeof r === 'object' && /deduped|queue full|superseded/.test(r.message || '')
  const ok = r === true || (r && r.success === true && r.message !== 'false')
  if (!skipped) breaker.record(name, ok, Date.now() - t0, reflex)
  return ok
}

const h = monitorEventLoopDelay({ resolution: 10 }); h.enable();
const end = Date.now() + SOAK_MS; const heap0 = process.memoryUsage().heapUsed;
let policyAttempts = 0;
const loops = [
  (async () => { let i = 0; while (Date.now() < end) { i++
    am.enqueue('mode:' + (i % 2 ? 'item_collecting' : 'hunting'), async () => { agent.clearBotLogs(); if (i % 5 === 0) throw new Error('mode fail'); await work('mc', 20, 2) }).catch(() => {})
    await wait(300) } })(),
  (async () => { let i = 0; while (Date.now() < end) { i++
    runSkill(i % 2 ? 'escapeWater' : 'fleeOrFight', () => work('reflex', 15, 3), true); await wait(900) } })(),
  (async () => { while (Date.now() < end) {
    if (am.executing || am.queue.length) { await wait(400); continue }
    const t0 = Date.now(); await runSkill('autopilot', () => work('autopilot', 80, 2))
    if (Date.now() - t0 < 300) await wait(700) } })(),
  (async () => { let i = 0; while (Date.now() < end) { i++
    await runSkill(i % 4 ? 'mineIron' : 'buildShelter', () => work('planner', 60, 4)); await wait(200) } })(),
  (async () => { while (Date.now() < end) { policyAttempts++
    const ok = await runSkill('getWoolBed', async () => { bump('policy-run'); return false })
    if (!ok) await wait(5) } })(), // re-queued at once (the old tight loop)
];
let stuck = 0; const mon = setInterval(() => { if (Date.now() - lastDoneAt > 15000) stuck++ }, 1000);
await Promise.all(loops); await wait(500); clearInterval(mon); h.disable();
if (global.gc) global.gc();
const sec = SOAK_MS / 1000;
const result = { soakSec: sec, done, maxActive, lagP99: +(h.percentile(99) / 1e6).toFixed(1), lagMax: +(h.max / 1e6).toFixed(1),
  policyAttempts, policyRuns: count['policy-run'] || 0, policyRunsPerSec: +((count['policy-run'] || 0) / sec).toFixed(2), maxQueue, stuck,
  deduped: am.audit.deduped || 0, heapGrowMB: +((process.memoryUsage().heapUsed - heap0) / 1048576).toFixed(1), byKind: count };
out(JSON.stringify(result) + '\n');
assert.strictEqual(maxActive, 1, 'two actions ran at once');
assert.ok(result.lagMax < 200, 'event loop stalled ' + result.lagMax + 'ms');
assert.ok(result.policyRunsPerSec < 1, 'fast-fail task not throttled: ' + result.policyRunsPerSec + '/s');
assert.strictEqual(stuck, 0, 'no work finished for >15s (deadlock)');
assert.ok((count.reflex || 0) > sec / 3 && (count.mc || 0) > sec && (count.planner || 0) > sec / 2, 'every producer made progress: ' + JSON.stringify(count));
assert.ok(maxQueue <= 12, 'queue unbounded: ' + maxQueue);
assert.ok(result.heapGrowMB < 50, 'heap kept growing');
out('SOAK_COMPRESSED PASS\n');
process.exit(0);
