// Regression fixtures deaths #54-#64, Mindcraft-layer assertions.
// Geometry/state-machine guards (enclosed checks, dawn-exit scoring,
// phantom vehicle) live in the embedded runtime (src/bot/bot.js, other
// owner); here we assert the intent/mode behavior that must hold on the
// Mindcraft side for each death pattern, and mark runtime-owned items
// XFAIL/owned-elsewhere instead of pretending they are covered.
import assert from 'assert';
import { ActionManager } from '../src/mindcraft/src/agent/action_manager.js';
import { evaluateSurvivalModes } from '../src/mindcraft/src/agent/commands/survival.js';
import { normalizeIntent, canPreempt } from '../src/mindcraft/src/agent/intent.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, xfail = 0;
function t(id, name, fn) {
    return Promise.resolve().then(fn).then(
        () => { pass++; console.log(`PASS ${id} ${name}`); },
        (e) => { console.log(`FAIL ${id} ${name}: ${e.message}`); process.exitCode = 1; });
}
function x(id, name, why) { xfail++; console.log(`XFAIL ${id} ${name} -- ${why}`); }
const modes = snap => evaluateSurvivalModes(
    { health: 20, food: 20, oxygen: 20, inventory: {}, flags: {}, ...snap }).map(m => m.id);
function fakeAgent() {
    const agent = { bot: { interrupt_code: false, output: '', emit() {},
            pathfinder: { setGoal() {} }, stopDigging() {} },
        clearBotLogs() { agent.bot.interrupt_code = false; },
        requestInterrupt() { agent.bot.interrupt_code = true; },
        memory_bank: null, self_prompter: { isActive: () => false }, isIdle: () => true };
    return agent;
}
async function coopRun(agent, am, runningOpts, incomingOpts) {
    const order = [];
    const coop = (label, ms) => async (ctx) => {
        const t0 = Date.now();
        while (Date.now() - t0 < ms) {
            if (agent.bot.interrupt_code || ctx.token.cancelled) { order.push(label + ':interrupted'); return false; }
            await sleep(5);
        }
        order.push(label + ':done'); return true;
    };
    const p1 = am.enqueue(runningOpts.label, coop(runningOpts.label, 120), runningOpts);
    await sleep(20);
    const p2 = am.enqueue(incomingOpts.label, coop(incomingOpts.label, 30), incomingOpts);
    await Promise.all([p1, p2]);
    return order;
}

// #54 night empty-inventory respawn: no dedicated guard in Mindcraft
// layer (runtime-owned); combat reflex must at least fire immediately.
await t('#54a', 'night respawn hostile near -> combat reflex fires',
    () => assert.ok(modes({ health: 20, hostileDist: 5, nightMustShelter: true }).includes('self_preservation')));
x('#54b', 'respawn pillar/flee-before-digIn guard', 'runtime-owned; covered at runtime layer by tests/test-survival-fsm.js (#54)');

// #55 dawn exit into zombie: night_shelter must not re-fire once sheltered
// and dawn (mustShelter false); exit decision is runtime-owned.
await t('#55', 'sheltered at dawn -> no night_shelter re-trigger',
    () => assert.ok(!modes({ nightMustShelter: false, flags: { sheltered: true } }).includes('night_shelter')));

// #56 empty inventory low hp daytime hostile: combat reflex, not food.
await t('#56', 'low hp hostile -> combat before food_reserve', () => {
    const ids = modes({ health: 8, food: 20, hostileDist: 3, foodDeficit: 8 });
    assert.ok(ids.includes('self_preservation'));
    assert.ok(!ids.includes('food_reserve'), 'food_reserve requires hp>=12');
});

// #57 daytime skeleton: night_shelter must not fire without spawn risk.
await t('#57', 'daytime hostile only -> no night_shelter (no digIn oscillation)',
    () => assert.ok(!modes({ hostileDist: 5, skeletonDist: 5, nightMustShelter: false }).includes('night_shelter')));

// #58 enclosed, zombie outside: sealing is protected once running.
await t('#58', 'sealShelter protected from hunger/plan preemption', async () => {
    const agent = fakeAgent(); const am = new ActionManager(agent);
    const order = await coopRun(agent, am,
        { label: 'mode:surv_seal', skillId: 'sealShelter', priority: 94 },
        { label: 'mode:surv_hunger', skillId: 'eat' });
    assert.ok(order.includes('mode:surv_seal:done') && !order.includes('mode:surv_seal:interrupted'), order.join(','));
});

// #59 escapeWater interrupted by low-hp reflex -> drowned. Core fixture.
await t('#59', 'escapeWater never preempted; combat/hunger suppressed in water', async () => {
    const ids = modes({ health: 6, food: 2, inWater: true, headInWater: true, oxygen: 4, hostileDist: 3 });
    assert.deepStrictEqual(ids.filter(i => i !== 'offhand'), ['water_escape']);
    const agent = fakeAgent(); const am = new ActionManager(agent);
    const order = await coopRun(agent, am,
        { label: 'mode:surv_water_escape', skillId: 'escapeWater', priority: 98 },
        { label: 'mode:surv_self_preservation', skillId: 'fleeOrFight', priority: 96 });
    assert.ok(order[0] === 'mode:surv_water_escape:done', order.join(','));
});

// #60 shallow-water flicker: water mode stays triggered while head in water.
await t('#60', 'head in water keeps water_escape triggered',
    () => assert.ok(modes({ inWater: true, headInWater: true, oxygen: 18 }).includes('water_escape')));

// #61 skeleton shooting into shelter: seal (94) preempts eat (80).
await t('#61', 'sealShelter preempts eating under fire', () => {
    const eat = { ...normalizeIntent('mode:surv_hunger', { skillId: 'eat' }), minUntil: 0 };
    const seal = normalizeIntent('mode:surv_seal', { skillId: 'sealShelter', priority: 94 });
    assert.strictEqual(canPreempt(eat, seal), true);
});

// #62 phantom vehicle: runtime-owned; Mindcraft side = unstuck intent exists.
await t('#62a', 'anti_circle -> unstuck intent available',
    () => assert.ok(modes({ stuckSeconds: 25, netDisplacement: 1, pathLength: 9 }).includes('anti_circle')));
x('#62b', 'phantom vehicle clearing', 'runtime-owned; covered at runtime layer by tests/test-survival-fsm.js (#62)');

// #63 dawn exit low hp residual hostiles: combat reflex fires, food waits.
await t('#63', 'dawn low hp hostile near -> combat, not food', () => {
    const ids = modes({ health: 4, hostileDist: 4, foodDeficit: 8, nightMustShelter: false });
    assert.ok(ids.includes('self_preservation') && !ids.includes('food_reserve'));
});

// #64 dual-loop race pattern (bypass-audit): planner/autopilot cannot
// preempt protected work and cannot run parallel to it.
await t('#64', 'planner urgent (70) cannot preempt protected nightShelter', async () => {
    const agent = fakeAgent(); const am = new ActionManager(agent);
    const order = await coopRun(agent, am,
        { label: 'mode:surv_night_shelter', skillId: 'nightShelter', priority: 90 },
        { label: 'plan:collectFood', skillId: 'collectFood', priority: 70 });
    assert.ok(order[0] === 'mode:surv_night_shelter:done', order.join(','));
});

console.log(`test-regression-deaths PASS=${pass} XFAIL=${xfail}`);
if (process.exitCode) throw new Error('regression failures above');
