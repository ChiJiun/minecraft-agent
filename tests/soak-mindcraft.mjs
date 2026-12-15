// Compressed + real soak for the Mindcraft single-driver layer.
//
//   node tests/soak-mindcraft.mjs                 # compressed, ~30s
//   SOAK_MINUTES=30 node tests/soak-mindcraft.mjs # longer fake-world soak
//
// This is NOT the cross-night live soak: it drives ActionManager +
// survival modes with a fake world/executor, so it proves queue/lag/
// preemption behavior only. The live gate before any executor switch
// remains: >=3 consecutive nights on the real server with no freeze, no
// watchdog restart, lag p99 < 200ms (heartbeat mindcraft-heartbeat.json),
// queue bounded, no zombie intents -- see docs/vm-harness.md.
import { monitorEventLoopDelay } from 'perf_hooks';
import { ActionManager } from '../src/mindcraft/src/agent/action_manager.js';
import { evaluateSurvivalModes } from '../src/mindcraft/src/agent/commands/survival.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const minutes = Number(process.env.SOAK_MINUTES || 0.5);
const deadline = Date.now() + minutes * 60000;
const hist = monitorEventLoopDelay({ resolution: 10 }); hist.enable();

const agent = { bot: { interrupt_code: false, output: '', emit() {},
        pathfinder: { setGoal() {} }, stopDigging() {} },
    clearBotLogs() { agent.bot.interrupt_code = false; },
    requestInterrupt() { agent.bot.interrupt_code = true; },
    memory_bank: null, self_prompter: { isActive: () => false }, isIdle: () => !am.executing };
const am = new ActionManager(agent);
am.startLagMonitor(250);

let concurrent = 0, maxConcurrent = 0, maxQueue = 0, submitted = 0;
const pending = new Set();
function submit(label, ms, opts) {
    submitted++;
    const p = am.enqueue(label, async (ctx) => {
        concurrent++; maxConcurrent = Math.max(maxConcurrent, concurrent);
        const t0 = Date.now();
        try {
            while (Date.now() - t0 < ms) {
                if (agent.bot.interrupt_code || ctx.token.cancelled) return false;
                await sleep(10);
            }
            return Math.random() > 0.15; // 15% skill failure: breaker/backoff path
        } finally { concurrent--; }
    }, opts);
    pending.add(p); p.then(() => pending.delete(p));
}
// One compressed day/night cycle of fake-world snapshots.
const cycle = [
    { health: 20, food: 16, foodDeficit: 8, inventory: {}, flags: {} },
    { health: 18, food: 10, foodDeficit: 8, inventory: { cooked_beef: 2 }, flags: {} },
    { health: 12, food: 6, hostileDist: 8, nightMustShelter: true, foodDeficit: 8, inventory: {}, flags: {} },
    { health: 10, food: 2, inWater: true, headInWater: true, oxygen: 6, hostileDist: 5, nightMustShelter: true, foodDeficit: 8, inventory: {}, flags: {} },
    { health: 16, food: 12, nightMustShelter: true, flags: { sheltered: true }, inventory: {} },
    { health: 20, food: 18, foodDeficit: 4, inventory: {}, flags: {} },
];
let tick = 0;
while (Date.now() < deadline) {
    const snap = { oxygen: 20, ...cycle[tick % cycle.length] };
    submit('autopilot:gatherWood', 400, { priority: 20, dedupeKey: 'autopilot:gatherWood' });
    for (const m of evaluateSurvivalModes(snap)) {
        submit(`mode:${m.name}`, 200, { skillId: m.skillId, priority: m.priority });
    }
    if (tick % 5 === 0) submit('plan:collectFood', 300, { skillId: 'collectFood', priority: 30, onPreempt: 'requeue' });
    if (tick % 7 === 0) submit('adopted:explore', 200, { priority: 35, dedupeKey: 'adopted:explore' });
    maxQueue = Math.max(maxQueue, am.queue.length);
    tick++;
    await sleep(300); // real mode cadence
}
await Promise.race([Promise.all([...pending]),
    new Promise((_, rej) => setTimeout(() => rej(new Error('hung intents at soak end')), 30000).unref())]);
am.stopLagMonitor(); hist.disable();
const report = { minutes, ticks: tick, submitted, maxConcurrent, maxQueue,
    queueLeft: am.queue.length, zombies: am._zombies.size,
    lagP50Ms: +(hist.percentile(50) / 1e6).toFixed(1),
    lagP99Ms: +(hist.percentile(99) / 1e6).toFixed(1),
    lagMaxMs: +(hist.max / 1e6).toFixed(1),
    audit: { ...am.audit, lagSamples: undefined },
    breaker: am.breaker.snapshot() };
console.log(JSON.stringify(report, null, 2));
const ok = maxConcurrent === 1 && maxQueue <= 32 && report.queueLeft === 0
    && report.zombies === 0 && report.lagP99Ms < 200;
console.log(ok ? 'SOAK PASS (compressed/fake-world only, not live cross-night)' : 'SOAK FAIL');
process.exit(ok ? 0 : 1);
