// Death #69 regression (intent layer): escapeWater failed 82x in one
// water column -- circuit opened but the lifesaving throttle counted
// from attempt start (6s attempts always outran the 2s throttle, same
// strategy forever), then a cooldown window blocked the reflex and the
// bot drowned. Also: night_shelter must not fire while in water; at
// dusk water_escape stays top priority and the snapshot carries
// duskShoreSeal so the executor seals immediately on landing.
// (Bot-side column behaviour is covered by test-water-column.js.)
import assert from 'assert';
import { ActionManager } from '../src/mindcraft/src/agent/action_manager.js';
import { SKILL_INTENT, ESCAPE_WATER_STRATEGIES, PRIORITY, normalizeIntent, CircuitBreaker }
    from '../src/mindcraft/src/agent/intent.js';
import { SURVIVAL_MODES, evaluateSurvivalModes, snapshotFromBot, dispatchSurvivalSkill,
    isInWaterSnapshot, duskShoreSealOf } from '../src/mindcraft/src/agent/commands/survival.js';

// --- escapeWater intent: strategy rotation + timeout aligned to budget ---
{
    const def = SKILL_INTENT.escapeWater;
    assert.deepStrictEqual([...def.strategies],
        ['shore', 'openWater', 'pillar', 'digStair', 'boat', 'anchor'],
        'escapeWater strategies rotate shore/openWater/pillar/digStair/boat/anchor');
    assert.strictEqual(def.strategies, ESCAPE_WATER_STRATEGIES);
    // Executor budget is 360s at night/near hostiles; the intent deadline
    // must not abandon a rescue still inside its own budget (was 120s).
    assert.ok(def.timeoutMs >= 360000, `escapeWater timeoutMs=${def.timeoutMs} >= 360s`);
    const intent = normalizeIntent('mode:surv_water_escape', { skillId: 'escapeWater' });
    assert.strictEqual(intent.priority, PRIORITY.water_escape);
    assert.ok(intent.protected && intent.lifesaving);
    assert.strictEqual(intent.timeoutMs, def.timeoutMs);
    assert.deepStrictEqual([...intent.strategies], [...def.strategies]);
    console.log('escapeWater intent ok timeoutMs=', def.timeoutMs);
}

// --- circuit breaker: lifesaving never blocked, strategy rotates ---
{
    const cb = new CircuitBreaker({ threshold: 3, baseMs: 5000, capMs: 120000, lifesavingThrottleMs: 2000 });
    const strategies = ESCAPE_WATER_STRATEGIES;
    const seen = [];
    let t = 1_000_000;
    // Death #69 replay: 82 consecutive ~6s attempts, each checked again
    // immediately at failure end (inside any cooldown/throttle window).
    for (let attempt = 0; attempt < 82; attempt++) {
        const gate = cb.check('escapeWater', { lifesaving: true, strategies, now: t });
        assert.strictEqual(gate.allowed, true, `attempt ${attempt}: lifesaving never blocked`);
        assert.strictEqual(gate.retryAfterMs, 0);
        seen.push(gate.nextStrategy);
        cb.recordAttempt('escapeWater', t);
        t += 6000; // attempt runs 6s, then fails
        cb.recordFailure('escapeWater', t);
        const immediate = cb.check('escapeWater', { lifesaving: true, strategies, now: t });
        assert.strictEqual(immediate.allowed, true,
            `after failure ${attempt + 1}: cooldown must not block the reflex`);
        if (attempt >= 2) assert.strictEqual(immediate.circuitOpen, true, 'circuit is open, yet allowed');
    }
    // Rotation: consecutive attempts never repeat the same strategy, and
    // a full cycle covers every approach.
    for (let i = 1; i < seen.length; i++)
        assert.notStrictEqual(seen[i], seen[i - 1], `attempt ${i} rotated away from ${seen[i - 1]}`);
    assert.deepStrictEqual([...new Set(seen)].sort(), [...strategies].sort(), 'all strategies cycled');
    assert.strictEqual(seen[0], 'shore');
    assert.strictEqual(seen[1], 'openWater');
    // Advisory spacing counts from failure END, and never gates.
    const atEnd = cb.check('escapeWater', { lifesaving: true, strategies, now: t });
    assert.strictEqual(atEnd.advisoryRetryAfterMs, 2000, 'advisory throttle from failure end');
    assert.strictEqual(atEnd.allowed, true);
    const later = cb.check('escapeWater', { lifesaving: true, strategies, now: t + 2000 });
    assert.strictEqual(later.advisoryRetryAfterMs, 0);
    assert.strictEqual(later.nextStrategy, strategies[82 % strategies.length]);
    // Non-lifesaving work is still blocked by an open circuit.
    const cb2 = new CircuitBreaker({ threshold: 2, baseMs: 60000, capMs: 60000 });
    cb2.recordFailure('collectFood', t); cb2.recordFailure('collectFood', t);
    assert.strictEqual(cb2.check('collectFood', { now: t }).allowed, false, 'normal strategy still cools down');
    assert.strictEqual(cb2.check('collectFood', { lifesaving: true, now: t }).allowed, true);
    // Success resets rotation to the first strategy.
    cb.recordSuccess('escapeWater');
    const reset = cb.check('escapeWater', { lifesaving: true, strategies, now: t });
    assert.strictEqual(reset.fails, 0); assert.strictEqual(reset.nextStrategy, 'shore');
    console.log('lifesaving breaker ok: 82 failures, never blocked, rotated', seen.slice(0, 7).join('>'));
}

// --- ActionManager: escapeWater keeps dispatching past circuit-open ---
{
    const agent = { bot: { interrupt_code: false, output: '', emit() {},
            pathfinder: { setGoal() {} }, stopDigging() {} },
        clearBotLogs() { agent.bot.interrupt_code = false; },
        requestInterrupt() { agent.bot.interrupt_code = true; },
        memory_bank: null, self_prompter: { isActive: () => false }, isIdle: () => true };
    const am = new ActionManager(agent, { breaker: { threshold: 2, baseMs: 60000, capMs: 60000 } });
    let runs = 0;
    for (let i = 0; i < 4; i++) {
        const r = await am.enqueue('mode:surv_water_escape',
            async () => { runs++; return false; },
            { skillId: 'escapeWater', dedupe: false });
        assert.notStrictEqual(r.status, 'circuit_open', `run ${i}: lifesaving not circuit-blocked`);
        assert.ok(r.nextStrategy, 'rotation hint surfaced on failure');
    }
    assert.strictEqual(runs, 4, 'every lifesaving attempt actually ran');
    assert.strictEqual(am.audit.circuitOpen, 0);
    console.log('action manager lifesaving dispatch ok runs=', runs);
}

// --- modes: night_shelter waits ashore; dusk water_escape is top ---
{
    const ids = snap => evaluateSurvivalModes(
        { health: 20, food: 20, oxygen: 20, inventory: {}, flags: {}, ...snap }).map(m => m.id);
    const water = SURVIVAL_MODES.find(m => m.id === 'water_escape');
    const night = SURVIVAL_MODES.find(m => m.id === 'night_shelter');
    assert.strictEqual(water.priority, 98); assert.strictEqual(night.priority, 90);
    assert.ok(water.priority > night.priority, 'water_escape outranks night_shelter');

    // Dusk, shallow water (head dry, oxygen full): escape owns the bot,
    // night_shelter must not fire until ashore.
    let active = ids({ nightMustShelter: true, inWater: true, headInWater: false });
    assert.strictEqual(active[0], 'water_escape', 'dusk+inWater: water_escape first');
    assert.ok(!active.includes('night_shelter'), 'night_shelter suppressed in water');
    // Dusk, head submerged: same.
    active = ids({ nightMustShelter: true, inWater: true, headInWater: true, oxygen: 4 });
    assert.strictEqual(active[0], 'water_escape');
    assert.ok(!active.includes('night_shelter'));
    // Water state only under flags: still suppressed.
    active = ids({ nightMustShelter: true, flags: { inWater: true } });
    assert.ok(active.includes('water_escape') && !active.includes('night_shelter'));
    // Ashore at dusk: night_shelter takes over, water_escape done.
    active = ids({ nightMustShelter: true, inWater: false, headInWater: false });
    assert.ok(active.includes('night_shelter') && !active.includes('water_escape'),
        'ashore: night_shelter seals');
    // Daytime shallow water, oxygen full: neither reflex fires.
    active = ids({ nightMustShelter: false, inWater: true, headInWater: false });
    assert.ok(!active.includes('water_escape') && !active.includes('night_shelter'));
    // Already sheltered at dusk in shallow water: no dusk escape/seal loop.
    active = ids({ nightMustShelter: true, inWater: true, flags: { sheltered: true } });
    assert.ok(!active.includes('water_escape') && !active.includes('night_shelter'));
    console.log('night_shelter/water_escape priority ok');
}

// --- snapshot duskShoreSeal flag (top-level + flags) ---
{
    const fakeBot = (tod, block) => ({ health: 20, food: 20, oxygenLevel: 20,
        time: { timeOfDay: tod },
        entity: { position: { x: 0, y: 62, z: 0, offset: () => ({}), distanceTo: () => 99 } },
        inventory: { items: () => [], slots: {} },
        blockAt: () => ({ name: block }), entities: {} });
    let snap = snapshotFromBot(fakeBot(14000, 'water')); // night + in water
    assert.ok(snap.inWater && snap.nightMustShelter);
    assert.strictEqual(snap.duskShoreSeal, true, 'dusk+inWater snapshot flag');
    assert.strictEqual(snap.flags.duskShoreSeal, true, 'flags.duskShoreSeal');
    assert.strictEqual(duskShoreSealOf(snap), true);
    snap = snapshotFromBot(fakeBot(6000, 'water')); // day + in water
    assert.strictEqual(snap.duskShoreSeal, false);
    snap = snapshotFromBot(fakeBot(14000, 'stone')); // night, dry
    assert.strictEqual(snap.duskShoreSeal, false);
    // Caller override of mustShelter (modes.js nightRiskCalc) drives it too.
    snap = snapshotFromBot(fakeBot(6000, 'water'), { nightMustShelter: true });
    assert.strictEqual(snap.duskShoreSeal, true, 'override mustShelter + inWater');
    assert.ok(isInWaterSnapshot({ flags: { inWater: true } }));
    assert.ok(!isInWaterSnapshot({ inWater: false, flags: {} }));
    assert.strictEqual(duskShoreSealOf({ nightMustShelter: true, inWater: true, flags: {} }), true);
    assert.strictEqual(duskShoreSealOf({ nightMustShelter: true, inWater: false, flags: {} }), false);
    console.log('snapshot duskShoreSeal ok');
}

// --- dispatch: executor receives rotated strategy + duskShoreSeal ---
{
    const agent = { bot: { interrupt_code: false, output: '', emit() {},
            pathfinder: { setGoal() {} }, stopDigging() {} },
        clearBotLogs() {}, requestInterrupt() {},
        memory_bank: null, self_prompter: { isActive: () => false }, isIdle: () => true };
    const am = new ActionManager(agent);
    agent.actions = am;
    // 82 prior failures: next dispatch must use the rotated strategy.
    for (let i = 0; i < 82; i++) am.breaker.recordFailure('escapeWater', Date.now());
    let seenArgs = null, seenCtx = null;
    const executor = async (id, args, ctx) => { seenArgs = args; seenCtx = ctx; return true; };
    const r = await dispatchSurvivalSkill('escapeWater', executor, {
        agent,
        snapshotBefore: { health: 20, inventory: {}, inWater: true, headInWater: true,
            nightMustShelter: true, flags: { inWater: true } },
        snapshotAfter: { health: 20, inventory: {}, inWater: false, flags: { inWater: false } },
    });
    const expected = ESCAPE_WATER_STRATEGIES[82 % ESCAPE_WATER_STRATEGIES.length];
    assert.strictEqual(r.ok, true); assert.strictEqual(r.verified, true);
    assert.strictEqual(seenArgs.strategy, expected, 'executor args carry rotated strategy');
    assert.strictEqual(seenCtx.strategy, expected);
    assert.strictEqual(seenCtx.nextStrategy, expected);
    assert.strictEqual(seenArgs.duskShoreSeal, true, 'executor args carry duskShoreSeal');
    assert.strictEqual(seenCtx.duskShoreSeal, true, 'executor ctx carries duskShoreSeal');
    assert.strictEqual(r.strategy, expected); assert.strictEqual(r.duskShoreSeal, true);
    console.log('dispatch strategy/duskShoreSeal ok strategy=', expected);
}

console.log('test-water-column (intent) PASS');
