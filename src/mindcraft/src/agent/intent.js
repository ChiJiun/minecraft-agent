// INTENT_V1: single-driver intent contract for the Mindcraft layer.
//
// Every producer (surv_* modes, stock modes, commands, planner/adopted
// queues, coder/newAction, embedded autopilot via __museEnqueue) submits
// an *intent* to ActionManager and nothing else drives the bot. An intent
// carries: numeric priority, preemptibility, what happens when preempted
// (requeue = resume by re-running the idempotent skill / drop), timeout,
// queue TTL, a cancel token, and an incremental completion check
// (verify delta, not the function's return value alone).
//
// Lifesaving rule (deaths #58-#64 pattern): a *protected* intent that is
// already running -- escaping water, sealing a shelter, sleeping -- is
// never preempted by another intent, however urgent. Only an explicit
// cancel (!stop, death) interrupts it. Lower-priority reflexes queue
// behind it instead of killing the rescue in progress (death #59: a
// low-hp combat reflex interrupted escapeWater and the bot drowned).
//
// Death #69 (stuck in one water column all night): escapeWater failed 82
// times in a row. The circuit opened, but the lifesaving throttle was
// measured from attempt *start* and every attempt ran ~6s > the 2s
// throttle, so the same strategy retried forever with no rotation; then,
// during a cooldown window, the reflex was blocked outright and the bot
// sank and drowned. Fixes below: escapeWater carries a rotating
// `strategies` list and a timeout aligned with the executor's own budget
// (bot.js escapeWater budgetMs is 360s at night / near hostiles, so the
// intent deadline must not abandon it at 120s), and the breaker NEVER
// blocks a lifesaving intent -- it only returns a rotation hint.

export const PRIORITY = Object.freeze({
    water_escape: 98,   // drowning beats everything except explicit cancel
    combat: 96,         // fleeOrFight / self_preservation
    seal: 94,           // sealing shelter under fire (protected)
    night_shelter: 90,
    sleep: 88,
    cowardice: 85,
    hunger: 80,
    anti_circle: 70,
    urgent_plan: 70,    // planner/adopted "urgent" never preempts lifesaving
    food_reserve: 60,
    command: 50,
    item_collecting: 50,
    offhand: 40,
    adopted: 35,
    plan: 30,
    coder: 25,
    autopilot: 20,
    normal: 30,
    reflex: 90,         // legacy string priority from pre-INTENT callers
});

// Per-skill intent defaults. `protected` = once running, no intent may
// preempt it. `lifesaving` = bypasses queue bound and is never blocked
// by the circuit breaker. `strategies` = rotation hints advanced on
// every consecutive failure, so a failing approach changes instead of
// retrying identically.
// escapeWater strategy rotation (death #69): each consecutive failure
// advances to the next approach instead of re-swimming the same column.
// shore = swim to nearest land candidate; openWater = horizontal swim to
// a clear column / surface air; pillar = pillar up from the water;
// digStair = dig a staircase out of an enclosed pit; boat = place/board a
// boat; anchor = directed swim toward a known land anchor (base/bed).
export const ESCAPE_WATER_STRATEGIES = Object.freeze(
    ['shore', 'openWater', 'pillar', 'digStair', 'boat', 'anchor']);

export const SKILL_INTENT = Object.freeze({
    // timeoutMs: executor budget is 360s (night/hostile) + final
    // sustained-dry check; 390s aligns with it instead of abandoning a
    // rescue still inside its own budget (was 120s).
    escapeWater:  { priority: PRIORITY.water_escape, protected: true,  lifesaving: true,  onPreempt: 'drop',    timeoutMs: 390000,
                    strategies: ESCAPE_WATER_STRATEGIES },
    fleeOrFight:  { priority: PRIORITY.combat,       protected: false, lifesaving: true,  onPreempt: 'drop',    timeoutMs: 180000 },
    sealShelter:  { priority: PRIORITY.seal,         protected: true,  lifesaving: true,  onPreempt: 'drop',    timeoutMs: 180000 },
    nightShelter: { priority: PRIORITY.night_shelter,protected: true,  lifesaving: true,  onPreempt: 'drop',    timeoutMs: 600000 },
    sleep:        { priority: PRIORITY.sleep,        protected: true,  lifesaving: false, onPreempt: 'drop',    timeoutMs: 300000 },
    eat:          { priority: PRIORITY.hunger,       protected: false, lifesaving: false, onPreempt: 'drop',    timeoutMs: 60000 },
    unstuck:      { priority: PRIORITY.anti_circle,  protected: false, lifesaving: false, onPreempt: 'drop',    timeoutMs: 300000 },
    escapeEnclosed:{ priority: 65,                   protected: false, lifesaving: false, onPreempt: 'requeue', timeoutMs: 300000 },
    collectFood:  { priority: PRIORITY.food_reserve, protected: false, lifesaving: false, onPreempt: 'requeue', timeoutMs: 900000,
                    strategies: ['huntFood', 'cookFood', 'farmCycle', 'collectFood'] },
    huntFood:     { priority: PRIORITY.food_reserve, protected: false, lifesaving: false, onPreempt: 'requeue', timeoutMs: 600000,
                    strategies: ['collectFood', 'farmCycle', 'huntFood'] },
    cookFood:     { priority: 62, protected: false, lifesaving: false, onPreempt: 'requeue', timeoutMs: 600000 },
    chestStore:   { priority: 45, protected: false, lifesaving: false, onPreempt: 'requeue', timeoutMs: 600000 },
});

export function skillIdFromLabel(label) {
    if (typeof label !== 'string') return null;
    const tail = label.includes(':') ? label.slice(label.lastIndexOf(':') + 1) : label;
    return SKILL_INTENT[tail] ? tail : null;
}

// Merge caller opts over per-skill defaults. Explicit caller fields win.
export function normalizeIntent(label, opts = {}) {
    const skillId = opts.skillId || skillIdFromLabel(label);
    const base = (skillId && SKILL_INTENT[skillId]) || {};
    let priority = opts.priority ?? base.priority ?? PRIORITY.normal;
    if (typeof priority === 'string') priority = PRIORITY[priority] ?? PRIORITY.normal;
    priority = Math.max(0, Math.min(100, Number(priority) || 0));
    const timeoutMs = opts.timeoutMs
        ?? (opts.timeout > 0 ? opts.timeout * 60000 : undefined)
        ?? base.timeoutMs
        ?? 12 * 60000;
    return {
        skillId,
        priority,
        protected: opts.protected ?? base.protected ?? false,
        lifesaving: opts.lifesaving ?? base.lifesaving ?? priority >= 90,
        preemptible: opts.preemptible ?? !(opts.protected ?? base.protected ?? false),
        onPreempt: opts.onPreempt ?? base.onPreempt ?? 'requeue',
        timeoutMs,
        ttlMs: opts.ttlMs ?? (priority >= 80 ? 60000 : 30 * 60000),
        minMs: opts.minMs || 0,
        maxAttempts: opts.maxAttempts ?? 3,
        dedupe: opts.dedupe !== false,
        // Dedupe by skill across producers: mode/plan/command asking for
        // collectFood is one intent, not three queued copies.
        dedupeKey: opts.dedupeKey || skillId || label,
        strategyKey: opts.strategyKey || skillId || label,
        strategies: opts.strategies || base.strategies || null,
        verify: typeof opts.verify === 'function' ? opts.verify : null,
        getSnapshot: typeof opts.getSnapshot === 'function' ? opts.getSnapshot : null,
        abandonGraceMs: opts.abandonGraceMs ?? 3000,
    };
}

// HUNGER_REFLEX_MUTEX_V1: skills that are already getting or eating food.
// The hunger mode's `eat` must not interrupt them (live 2026-12-16: food 0,
// surv_hunger kept cancelling cookFood/huntFood, so no food was ever made).
export const FOOD_CHAIN_SKILLS = Object.freeze(['eat', 'cookFood', 'collectFood', 'huntFood', 'consume']);
export function isFoodChainSkill(skillId) {
    return FOOD_CHAIN_SKILLS.includes(skillId);
}

// May `incoming` interrupt the currently running intent?
export function canPreempt(running, incoming, now = Date.now()) {
    if (!running || !incoming) return false;
    if (incoming.skillId === 'eat' && isFoodChainSkill(running.skillId)) return false; // HUNGER_REFLEX_MUTEX_V1
    if (incoming.priority <= running.priority) return false;
    if (running.protected) return false;          // lifesaving in progress: never
    if (!running.preemptible) return false;
    // Task commitment: a committed small goal holds its minimum runtime
    // against anything below shelter-level urgency.
    if (running.minUntil && now < running.minUntil && incoming.priority < PRIORITY.night_shelter) return false;
    return true;
}

// Exponential backoff with a cap; deterministic (no jitter) so tests and
// log review can reason about exact retry times.
export function backoffMs(consecutiveFailures, { baseMs = 5000, capMs = 120000 } = {}) {
    if (consecutiveFailures <= 0) return 0;
    return Math.min(capMs, baseMs * 2 ** (consecutiveFailures - 1));
}

// Per-strategy circuit breaker: after `threshold` consecutive failures the
// strategy cools down with exponential backoff instead of tight-looping
// (night seal-wall 349 failures/2min pattern).
//
// Lifesaving intents are NEVER blocked by the breaker (death #69: during
// a cooldown window the water reflex was refused and the bot drowned).
// check() always returns allowed:true for them, plus a `nextStrategy`
// rotation hint that advances on every consecutive failure, so a failing
// rescue changes approach instead of retrying identically. The old
// throttle measured from attempt *start* (a ~6s attempt always outran
// the 2s throttle, so it never throttled anything); the advisory
// `advisoryRetryAfterMs` is now measured from the failure *end*
// (`lastFailureAt`, stamped when the attempt settles) and is a hint for
// callers that want spacing -- it never gates dispatch. Tight-loop
// protection for lifesaving work comes from intent dedupe (one running
// copy) and the modes' dispatch throttle, not from refusing a rescue.
export class CircuitBreaker {
    constructor({ threshold = 3, baseMs = 5000, capMs = 120000, lifesavingThrottleMs = 2000 } = {}) {
        this.threshold = threshold; this.baseMs = baseMs; this.capMs = capMs;
        this.lifesavingThrottleMs = lifesavingThrottleMs;
        this.state = new Map(); // key -> {fails, openUntil, lastAttemptAt, lastFailureAt, totalFails, totalOk}
    }
    _s(key) {
        if (!this.state.has(key)) this.state.set(key, { fails: 0, openUntil: 0, lastAttemptAt: 0, lastFailureAt: 0, totalFails: 0, totalOk: 0 });
        return this.state.get(key);
    }
    // -> {allowed, retryAfterMs, fails, nextStrategy, circuitOpen,
    //     throttled?, advisoryRetryAfterMs?}
    check(key, { lifesaving = false, strategies = null, now = Date.now() } = {}) {
        const s = this._s(key);
        // Rotation: fails=0 -> strategies[0] (first approach); every
        // consecutive failure advances one step, cycling the full list.
        const nextStrategy = strategies?.length ? strategies[s.fails % strategies.length] : null;
        const circuitOpen = now < s.openUntil;
        if (lifesaving) {
            const sinceFailureEnd = s.lastFailureAt ? now - s.lastFailureAt : Infinity;
            return { allowed: true, retryAfterMs: 0, fails: s.fails, nextStrategy,
                circuitOpen, throttled: circuitOpen,
                advisoryRetryAfterMs: Math.max(0, this.lifesavingThrottleMs - sinceFailureEnd) };
        }
        if (circuitOpen) {
            return { allowed: false, retryAfterMs: s.openUntil - now, fails: s.fails, nextStrategy, circuitOpen };
        }
        return { allowed: true, retryAfterMs: 0, fails: s.fails, nextStrategy, circuitOpen };
    }
    recordAttempt(key, now = Date.now()) { this._s(key).lastAttemptAt = now; }
    recordSuccess(key) { const s = this._s(key); s.fails = 0; s.openUntil = 0; s.lastFailureAt = 0; s.totalOk++; }
    // `now` is the failure END time (ActionManager records after the
    // attempt settles); the advisory lifesaving spacing counts from here.
    recordFailure(key, now = Date.now()) {
        const s = this._s(key);
        s.fails++; s.totalFails++; s.lastFailureAt = now;
        if (s.fails >= this.threshold) {
            s.openUntil = now + backoffMs(s.fails - this.threshold + 1, { baseMs: this.baseMs, capMs: this.capMs });
        }
        return { fails: s.fails, openUntil: s.openUntil, lastFailureAt: s.lastFailureAt };
    }
    snapshot() {
        return Object.fromEntries([...this.state.entries()].map(([k, v]) => [k, { ...v }]));
    }
}

// Same-message log throttle: first occurrence passes, repeats inside the
// window are counted and summarized once when the window expires.
export class LogThrottle {
    constructor({ windowMs = 60000, maxKeys = 64 } = {}) {
        this.windowMs = windowMs; this.maxKeys = maxKeys; this.seen = new Map();
    }
    // -> true if this occurrence should be logged now
    shouldLog(key, now = Date.now()) {
        const e = this.seen.get(key);
        if (!e || now - e.at >= this.windowMs) {
            if (this.seen.size >= this.maxKeys) this.seen.delete(this.seen.keys().next().value);
            this.seen.set(key, { at: now, suppressed: 0 });
            return true;
        }
        e.suppressed++;
        return false;
    }
    suppressedCount(key) { return this.seen.get(key)?.suppressed || 0; }
}

export function makeCancelToken() {
    return {
        cancelled: false, reason: null, preemptedBy: null,
        cancel(reason) { this.cancelled = true; this.reason = reason || 'cancelled'; },
        throwIfCancelled() { if (this.cancelled) throw new Error(`INTENT_CANCELLED:${this.reason}`); },
    };
}
