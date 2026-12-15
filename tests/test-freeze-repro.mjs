// Freeze reproduction (2026-12-15 Mindcraft switch): water edge +
// food=0 + hunger/self-preservation reflexes + autopilot + planner all
// firing at once. Old shape: every reflex enqueue interrupted the
// running action (escapeWater included) and every surv_* mode recomputed
// a full entity/inventory snapshot per 300ms tick. This test drives the
// real ActionManager + SURVIVAL_MODES evaluation + snapshotFromBot with
// a fake world and asserts: single execution, escapeWater uninterrupted,
// bounded queue, lag p99 < 200ms, everything settles (no hung promise).
import assert from 'assert';
import { monitorEventLoopDelay } from 'perf_hooks';
import { ActionManager } from '../src/mindcraft/src/agent/action_manager.js';
import { evaluateSurvivalModes, snapshotFromBot } from '../src/mindcraft/src/agent/commands/survival.js';
import { offhandDecision } from '../src/mindcraft/src/agent/overlay.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

// --- snapshot sync cost: old 9x per tick vs shared 1x ---
{
    let distCalls = 0;
    const entities = {};
    for (let i = 0; i < 2000; i++) {
        entities[i] = { name: i % 97 === 0 ? 'zombie' : 'item',
            position: { distanceTo: () => { distCalls++; return 10 + (i % 50); } } };
    }
    const bot = { health: 10, food: 0, oxygenLevel: 8, time: { timeOfDay: 14000 },
        entity: { position: { x: 0, y: 63, z: 0, offset: () => ({}), distanceTo: () => 1 } },
        inventory: { items: () => [{ name: 'torch', count: 4 }], slots: [] },
        blockAt: () => ({ name: 'water' }), entities };
    distCalls = 0;
    let t0 = Date.now();
    for (let i = 0; i < 9; i++) { snapshotFromBot(bot); offhandDecision(bot); }
    const oldMs = Date.now() - t0, oldCalls = distCalls;
    distCalls = 0; t0 = Date.now();
    snapshotFromBot(bot); offhandDecision(bot);
    const newMs = Date.now() - t0, newCalls = distCalls;
    console.log(`snapshot cost old(9x)=${oldMs}ms/${oldCalls} distCalls new(shared 1x)=${newMs}ms/${newCalls}`);
    assert.ok(newCalls * 5 < oldCalls, 'shared snapshot cuts entity scans');
}

// --- simultaneous-trigger soak (compressed) ---
const hist = monitorEventLoopDelay({ resolution: 10 }); hist.enable();
const agent = { bot: { interrupt_code: false, output: '', emit() {},
        pathfinder: { setGoal() {} }, stopDigging() {} },
    clearBotLogs() { agent.bot.interrupt_code = false; },
    requestInterrupt() { agent.bot.interrupt_code = true; },
    memory_bank: null, self_prompter: { isActive: () => false }, isIdle: () => !am.executing };
const am = new ActionManager(agent);
am.startLagMonitor(50);

let concurrent = 0, maxConcurrent = 0, waterInterrupted = 0, waterDone = 0;
const settled = [];
function skill(label, ms) {
    return async (ctx) => {
        concurrent++; maxConcurrent = Math.max(maxConcurrent, concurrent);
        const t0 = Date.now();
        try {
            while (Date.now() - t0 < ms) {
                if (agent.bot.interrupt_code || ctx.token.cancelled) {
                    if (label === 'escapeWater') waterInterrupted++;
                    return false;
                }
                await sleep(5);
            }
            if (label === 'escapeWater') waterDone++;
            return true;
        } finally { concurrent--; }
    };
}
function submit(label, ms, opts) {
    const p = am.enqueue(label, skill(opts.skillId || label, ms), opts);
    settled.push(p.then(r => r.status));
    return p;
}

// Fake world phases, compressed: each phase = one mode tick (300ms real
// cadence is compressed to 60ms; producers also fire between ticks).
const phases = [
    // water edge, food 0, hp low, hostile near, night: everything fires
    { health: 10, food: 0, oxygen: 8, inWater: true, headInWater: true,
      hostileDist: 6, nightMustShelter: true, foodDeficit: 8, inventory: {}, flags: {} },
    { health: 10, food: 0, oxygen: 20, inWater: false, headInWater: false,
      hostileDist: 6, nightMustShelter: true, foodDeficit: 8, inventory: {}, flags: {} },
    { health: 16, food: 4, oxygen: 20, hostileDist: null, nightMustShelter: true,
      foodDeficit: 8, inventory: { cooked_beef: 1 }, flags: {} },
    { health: 20, food: 16, oxygen: 20, hostileDist: null, nightMustShelter: false,
      foodDeficit: 8, inventory: {}, flags: {} },
];
let maxQueue = 0;
for (let round = 0; round < 8; round++) {
    const snap = phases[round % phases.length];
    // autopilot already driving when the reflexes fire (preemption path)
    submit('autopilot:gatherWood', 250, { priority: 20, dedupeKey: 'autopilot:gatherWood' });
    await sleep(15);
    for (const m of evaluateSurvivalModes(snap)) {
        submit(`mode:${m.name}`, m.skillId === 'escapeWater' ? 150 : 60,
            { skillId: m.skillId, priority: m.priority });
    }
    // planner + adopted producers at the same moment
    submit('plan:collectFood', 80, { skillId: 'collectFood', priority: 30, onPreempt: 'requeue' });
    submit('adopted:explore', 50, { priority: 35, dedupeKey: 'adopted:explore' });
    maxQueue = Math.max(maxQueue, am.queue.length);
    await sleep(60);
}
const statuses = await Promise.race([
    Promise.all(settled),
    new Promise((_, rej) => setTimeout(() => rej(new Error('HUNG: intents never settled')), 15000).unref()),
]);
am.stopLagMonitor();
hist.disable();
const lagP99 = hist.percentile(99) / 1e6;
const lagMax = hist.max / 1e6;
console.log({ maxConcurrent, maxQueue, waterDone, waterInterrupted,
    lagP99Ms: +lagP99.toFixed(1), lagMaxMs: +lagMax.toFixed(1),
    audit: am.audit, statuses: statuses.reduce((a, s) => (a[s] = (a[s] || 0) + 1, a), {}) });
assert.strictEqual(maxConcurrent, 1, 'single execution under simultaneous triggers');
assert.strictEqual(waterInterrupted, 0, 'escapeWater never interrupted');
assert.ok(waterDone >= 1, 'escapeWater completed');
assert.ok(maxQueue <= 32, 'queue bounded');
assert.strictEqual(am.queue.length, 0, 'queue drained');
assert.strictEqual(am._zombies.size, 0, 'no zombies');
assert.ok(lagP99 < 200, `lag p99 ${lagP99}ms < 200ms`);
console.log('test-freeze-repro PASS');
