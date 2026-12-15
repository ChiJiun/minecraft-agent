// INTENT_V1 arbiter tests: single driver, protected lifesaving,
// preempt+requeue/drop, cancel, TTL, circuit breaker, verify delta,
// hung-intent abandon + zombie quarantine, bounded queue, dedupe.
import assert from 'assert';
import { ActionManager } from '../src/mindcraft/src/agent/action_manager.js';
import { canPreempt, normalizeIntent, backoffMs, CircuitBreaker, LogThrottle, PRIORITY } from '../src/mindcraft/src/agent/intent.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
function fakeAgent() {
    const agent = { bot: { interrupt_code: false, output: '', emit() {},
            pathfinder: { setGoal() {} }, stopDigging() {} },
        clearBotLogs() { agent.bot.interrupt_code = false; },
        requestInterrupt() { agent.bot.interrupt_code = true; },
        memory_bank: null, self_prompter: { isActive: () => false }, isIdle: () => true };
    return agent;
}
// Cooperative skill: aborts when interrupted, like bot.js sleep slices.
function coop(agent, label, ms, order, result = true) {
    return async (ctx) => {
        order.push(label + ':start');
        const t0 = Date.now();
        while (Date.now() - t0 < ms) {
            if (agent.bot.interrupt_code || ctx.token.cancelled) {
                order.push(label + ':interrupted');
                return false;
            }
            await sleep(5);
        }
        order.push(label + ':done');
        return result;
    };
}

// --- canPreempt matrix ---
{
    const water = normalizeIntent('mode:surv_water_escape', { skillId: 'escapeWater' });
    const flee = normalizeIntent('mode:surv_self_preservation', { skillId: 'fleeOrFight' });
    const hunger = normalizeIntent('mode:surv_hunger', { skillId: 'eat' });
    const food = normalizeIntent('plan:collectFood', { skillId: 'collectFood', priority: PRIORITY.plan });
    assert.strictEqual(water.priority, 98); assert.strictEqual(flee.priority, 96);
    assert.strictEqual(canPreempt({ ...water, minUntil: 0 }, flee), false, 'flee must not preempt escapeWater (#59)');
    assert.strictEqual(canPreempt({ ...water, minUntil: 0 }, hunger), false, 'hunger must not preempt escapeWater');
    assert.strictEqual(canPreempt({ ...food, minUntil: 0 }, water), true, 'water preempts plan');
    assert.strictEqual(canPreempt({ ...flee, minUntil: 0 }, water), true, 'water preempts flee (fell in while fleeing)');
    const committed = { ...food, minUntil: Date.now() + 60000 };
    assert.strictEqual(canPreempt(committed, hunger), false, 'commitment min runtime vs hunger');
    assert.strictEqual(canPreempt(committed, flee), true, 'lifesaving breaks commitment');
    console.log('canPreempt matrix ok');
}

// --- protected escapeWater runs to completion; flee/hunger queue behind ---
{
    const agent = fakeAgent(); const am = new ActionManager(agent); const order = [];
    const pWater = am.enqueue('mode:surv_water_escape', coop(agent, 'water', 120, order), { skillId: 'escapeWater' });
    await sleep(20);
    const pFlee = am.enqueue('mode:surv_self_preservation', coop(agent, 'flee', 30, order), { skillId: 'fleeOrFight' });
    const pEat = am.enqueue('mode:surv_hunger', coop(agent, 'eat', 20, order), { skillId: 'eat' });
    const [rw, rf, re] = await Promise.all([pWater, pFlee, pEat]);
    assert.strictEqual(rw.success, true, 'escapeWater completed');
    assert.ok(!order.includes('water:interrupted'), 'escapeWater never interrupted');
    assert.ok(order.indexOf('water:done') < order.indexOf('flee:start'), 'flee waited');
    assert.ok(rf.success && re.success);
    assert.strictEqual(am.audit.preemptions, 0);
    console.log('protected lifesaving ok', order.join(','));
}

// --- preempt + requeue (resume) and drop ---
{
    const agent = fakeAgent(); const am = new ActionManager(agent); const order = [];
    let attempts = 0;
    const pFood = am.enqueue('plan:collectFood', async (ctx) => {
        attempts++; order.push('food:attempt' + attempts);
        const t0 = Date.now();
        while (Date.now() - t0 < (attempts === 1 ? 500 : 30)) {
            if (agent.bot.interrupt_code) return false;
            await sleep(5);
        }
        order.push('food:done'); return true;
    }, { skillId: 'collectFood', priority: PRIORITY.plan, onPreempt: 'requeue' });
    await sleep(30);
    const pFlee = am.enqueue('mode:surv_self_preservation', coop(agent, 'flee', 40, order), { skillId: 'fleeOrFight' });
    const [rFood, rFlee] = await Promise.all([pFood, pFlee]);
    assert.strictEqual(rFlee.success, true);
    assert.strictEqual(rFood.success, true, 'preempted plan resumed and completed');
    assert.strictEqual(attempts, 2);
    assert.strictEqual(am.audit.requeued, 1);
    console.log('preempt+requeue ok', order.join(','));
}

// --- priority ordering + dedupe across producers + queue bound ---
{
    const agent = fakeAgent(); const am = new ActionManager(agent, { maxQueue: 3 }); const order = [];
    const block = am.enqueue('plan:explore', coop(agent, 'block', 80, order), { priority: 30 });
    await sleep(10);
    const low = am.enqueue('plan:mineStone', async () => { order.push('low'); return true; }, { priority: 30 });
    const high = am.enqueue('mode:surv_hunger', async () => { order.push('high'); return true; }, { skillId: 'eat' });
    const dup = await am.enqueue('action:eat', async () => true, { skillId: 'eat' });
    assert.strictEqual(dup.status, 'deduped', 'same skill from another producer deduped');
    const full1 = am.enqueue('plan:a', async () => true, { priority: 30 });
    const full2 = await am.enqueue('plan:b', async () => true, { priority: 30 });
    assert.strictEqual(full2.status, 'queue_full', 'bounded queue');
    await Promise.all([block, low, high, full1]);
    assert.ok(order.indexOf('high') < order.indexOf('low'), 'priority order');
    console.log('priority/dedupe/bound ok', order.join(','));
}

// --- cancel queued + running (only cancel interrupts protected) ---
{
    const agent = fakeAgent(); const am = new ActionManager(agent); const order = [];
    const pWater = am.enqueue('mode:surv_water_escape', coop(agent, 'water', 500, order), { skillId: 'escapeWater' });
    await sleep(20);
    const pPlan = am.enqueue('plan:explore', async () => true, { priority: 30 });
    assert.strictEqual(pPlan.cancel('test'), true);
    assert.strictEqual((await pPlan).status, 'cancelled');
    assert.strictEqual(am.cancelIntent('mode:surv_water_escape', 'death'), true);
    assert.strictEqual((await pWater).status, 'cancelled');
    console.log('cancel ok');
}

// --- TTL expiry: stale reflex never runs late ---
{
    const agent = fakeAgent(); const am = new ActionManager(agent); const order = [];
    const block = am.enqueue('mode:surv_night_shelter', coop(agent, 'block', 150, order),
        { skillId: 'nightShelter' }); // protected: eat cannot preempt
    await sleep(10);
    let ran = false;
    const stale = am.enqueue('mode:surv_hunger', async () => { ran = true; return true; },
        { skillId: 'eat', ttlMs: 30 });
    const rStale = await stale;
    await block;
    assert.strictEqual(ran, false, 'stale intent never ran late');
    assert.strictEqual(rStale.status, 'expired');
    console.log('ttl ok', rStale.status);
}

// --- circuit breaker: backoff, rotation hint, lifesaving throttle ---
{
    const cb = new CircuitBreaker({ threshold: 3, baseMs: 100, capMs: 1000 });
    const t0 = Date.now();
    cb.recordFailure('collectFood', t0); cb.recordFailure('collectFood', t0);
    assert.strictEqual(cb.check('collectFood', { now: t0 }).allowed, true);
    cb.recordFailure('collectFood', t0);
    const gate = cb.check('collectFood', { now: t0, strategies: ['huntFood', 'cookFood'] });
    assert.strictEqual(gate.allowed, false);
    assert.ok(gate.retryAfterMs > 0 && gate.nextStrategy, 'retryAfter + rotation hint');
    assert.strictEqual(cb.check('collectFood', { now: t0 + 10000 }).allowed, true, 'cooldown expires');
    cb.recordSuccess('collectFood');
    assert.strictEqual(cb.check('collectFood', { now: t0 }).fails, 0, 'success resets');
    assert.strictEqual(backoffMs(1, { baseMs: 5000, capMs: 120000 }), 5000);
    assert.strictEqual(backoffMs(10, { baseMs: 5000, capMs: 120000 }), 120000);

    const agent = fakeAgent(); const am = new ActionManager(agent,
        { breaker: { threshold: 2, baseMs: 60000, capMs: 60000 } });
    for (let i = 0; i < 2; i++) {
        const r = await am.enqueue('plan:collectFood', async () => false,
            { skillId: 'collectFood', priority: 30, dedupe: false });
        assert.strictEqual(r.success, false);
    }
    const blocked = await am.enqueue('plan:collectFood', async () => true,
        { skillId: 'collectFood', priority: 30, dedupe: false });
    assert.strictEqual(blocked.status, 'circuit_open');
    assert.ok(blocked.nextStrategy, 'rotation hint surfaced');
    console.log('circuit breaker ok, nextStrategy=', blocked.nextStrategy);
}

// --- verify delta beats return value ---
{
    const agent = fakeAgent(); const am = new ActionManager(agent);
    let inv = { cooked_beef: 0 };
    const fake = await am.enqueue('plan:collectFood', async () => true, {
        skillId: 'collectFood', priority: 30,
        getSnapshot: async () => ({ ...inv }),
        verify: (before, after) => after.cooked_beef > before.cooked_beef,
    });
    assert.strictEqual(fake.status, 'verify_failed', 'fake success caught by delta');
    const real = await am.enqueue('plan:collectFood', async () => { inv.cooked_beef += 2; return true; }, {
        skillId: 'collectFood', priority: 30, dedupe: false,
        getSnapshot: async () => ({ ...inv }),
        verify: (before, after) => after.cooked_beef > before.cooked_beef,
    });
    assert.strictEqual(real.success, true);
    console.log('verify delta ok');
}

// --- hung intent: deadline abandon, slot released, zombie quarantine ---
{
    const agent = fakeAgent(); const am = new ActionManager(agent, { quarantineMs: 5000 });
    const order = [];
    const hung = am.enqueue('plan:explore', async () => {
        order.push('hung:start');
        await sleep(600); // ignores interrupt: zombie
        order.push('hung:end');
        return true;
    }, { priority: 30, timeoutMs: 60, abandonGraceMs: 50 });
    const rHung = await hung;
    assert.strictEqual(rHung.status, 'timeout');
    assert.strictEqual(am.executing, false, 'slot released');
    assert.strictEqual(am._zombies.size, 1, 'zombie tracked');
    // Lifesaving dispatches during quarantine; normal waits for zombie.
    const pWater = am.enqueue('mode:surv_water_escape', async () => { order.push('water'); return true; },
        { skillId: 'escapeWater' });
    const pPlan = am.enqueue('plan:mineStone', async () => { order.push('plan'); return true; }, { priority: 30 });
    const [rw, rp] = await Promise.all([pWater, pPlan]);
    assert.ok(rw.success && rp.success);
    assert.ok(order.indexOf('water') < order.indexOf('plan'), 'lifesaving before quarantined plan');
    assert.ok(order.indexOf('hung:end') < order.indexOf('plan'), 'plan waited for zombie settle');
    console.log('hung/zombie quarantine ok', order.join(','));
}

// --- log throttle ---
{
    const lt = new LogThrottle({ windowMs: 1000 });
    assert.strictEqual(lt.shouldLog('x', 0), true);
    assert.strictEqual(lt.shouldLog('x', 100), false);
    assert.strictEqual(lt.shouldLog('x', 200), false);
    assert.strictEqual(lt.suppressedCount('x'), 2);
    assert.strictEqual(lt.shouldLog('x', 1500), true);
    console.log('log throttle ok');
}

console.log('test-intent-arbiter PASS');
