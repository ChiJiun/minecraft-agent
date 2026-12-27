import { AsyncLocalStorage } from 'async_hooks';
import { normalizeIntent, canPreempt, backoffMs, CircuitBreaker, LogThrottle, makeCancelToken } from './intent.js';
const actionContext = new AsyncLocalStorage();

// INTENT_V1 single driver: ActionManager is the ONLY dispatch authority.
// Modes, commands, planner/adopted queues, coder and the embedded
// autopilot (via __museEnqueue) submit intents here; nothing else may
// call pathfinder/dig/place/goto. One intent runs at a time; a queued
// intent preempts the running one only under canPreempt() -- a protected
// lifesaving intent (escapeWater/sealShelter/nightShelter/sleep) is
// never interrupted by another intent. Preempted work is requeued
// (resume) or dropped per its intent; failures feed a per-strategy
// circuit breaker with exponential backoff; a hung intent is abandoned
// at its deadline, its slot released, and non-lifesaving dispatch is
// quarantined briefly while the zombie settles.
export class ActionManager {
    constructor(agent, opts = {}) {
        this.agent = agent;
        this.executing = false;
        this.currentActionLabel = '';
        this.currentActionFn = null;
        this.timedout = false;
        this.resume_func = null;
        this.resume_name = '';
        this.last_action_time = 0;
        this.recent_action_counter = 0;
        this.commitment = null;
        this.pendingResume = [];
        this.queue = [];
        this.brainLog = [];
        this.audit = { actions: 0, interrupts: 0, completed: 0, failed: 0, deduped: 0,
            preemptions: 0, requeued: 0, cancelled: 0, expired: 0, circuitOpen: 0,
            zombies: 0, lagMaxMs: 0, lagSamples: [] };
        this.maxQueue = opts.maxQueue ?? 12;
        this.hardMaxQueue = opts.hardMaxQueue ?? 32;
        this.quarantineMs = opts.quarantineMs ?? 30000;
        this.stopWaitMs = opts.stopWaitMs ?? 15000;
        this.breaker = new CircuitBreaker(opts.breaker || {});
        this._logThrottle = new LogThrottle({ windowMs: 60000 });
        this._running = null;       // current entry or null
        this._zombies = new Set();  // abandoned-but-unsettled entries
        this._seq = 0;
        this._pumping = false;
        this._lagTimer = null;
    }

    _log(key, ...args) {
        if (this._logThrottle.shouldLog(key)) console.log(...args);
    }

    // Enqueue an intent on the single execution slot. Returns a promise
    // for the final result (a requeued intent resolves when its rerun
    // settles), augmented with .cancel(reason) and .intentId.
    enqueue(actionLabel, actionFn, opts = {}) {
        // ARBITER_V1 apply-null root cause: agent idle handler calls
        // resumeAction() with no fn; resume_func is null initially/after
        // cancelResume, so null was enqueued and ALS run(store, null) threw
        // "Function.prototype.apply was called on null", catch emitted idle,
        // self-exciting loop. Reject non-functions at the gate.
        if (typeof actionFn !== 'function') {
            return Promise.resolve({ success: false, message: 'no action function', interrupted: true, timedout: false });
        }
        // Nested call inside the running intent runs inline (queueing it
        // behind itself deadlocked); the ALS id check stops a leaked
        // context from a finished intent inlining into a later one.
        const store = actionContext.getStore();
        if (store?.id && this._running && store.id === this._running.id) {
            return Promise.resolve().then(() => actionFn(this._running.ctx));
        }
        const intent = normalizeIntent(actionLabel, opts);
        const now = Date.now();
        // Circuit breaker: a repeatedly failing strategy cools down
        // instead of tight-looping; lifesaving is throttled, not blocked.
        const gate = this.breaker.check(intent.strategyKey, intent);
        if (!gate.allowed) {
            this.audit.circuitOpen++;
            this._log(`circuit:${intent.strategyKey}`,
                `[ActionManager] circuit open "${intent.strategyKey}" fails=${gate.fails} retryAfterMs=${gate.retryAfterMs} nextStrategy=${gate.nextStrategy}`);
            return Promise.resolve({ success: false, status: 'circuit_open', message: 'circuit open',
                interrupted: true, timedout: false, retryAfterMs: gate.retryAfterMs, nextStrategy: gate.nextStrategy });
        }
        // Dedupe: same key already queued or running.
        if (intent.dedupe && ((this._running && this._running.dedupeKey === intent.dedupeKey)
            || this.queue.some(q => q.dedupeKey === intent.dedupeKey))) {
            this.audit.deduped++;
            return Promise.resolve({ success: false, status: 'deduped', message: 'deduped', interrupted: true, timedout: false });
        }
        // Bounded queue: lifesaving may exceed the soft bound, never the hard one.
        if (this.queue.length >= (intent.lifesaving ? this.hardMaxQueue : this.maxQueue)) {
            return Promise.resolve({ success: false, status: 'queue_full', message: 'queue full', interrupted: true, timedout: false });
        }
        // A fresh lifesaving intent supersedes a queued stale one of the
        // same skill (different dedupeKey): the world moved on.
        if (intent.lifesaving && intent.skillId) {
            for (const q of this.queue.filter(q => q.skillId === intent.skillId)) {
                this.queue = this.queue.filter(x => x !== q);
                q.resolve({ success: false, status: 'superseded', message: 'superseded reflex', interrupted: true, timedout: false });
            }
        }
        let resolveFn;
        const promise = new Promise((resolve) => { resolveFn = resolve; });
        const entry = {
            id: ++this._seq, actionLabel, label: actionLabel, actionFn,
            ...intent, priorityLabel: opts.priority ?? null,
            attempt: 1, enqueuedAt: now, expiresAt: now + intent.ttlMs,
            notBefore: 0, minUntil: 0, token: makeCancelToken(), resolve: resolveFn,
        };
        promise.intentId = entry.id;
        promise.cancel = (reason) => this.cancelIntent(entry.id, reason);
        this._insert(entry);
        // Preemption: only under the intent rules; protected lifesaving
        // work is never interrupted by another intent.
        if (this._running && canPreempt(this._running, entry, now)) {
            this.audit.preemptions++;
            this._running.token.preemptedBy = actionLabel;
            this._brain({ event: 'preempt', label: this._running.actionLabel, by: actionLabel });
            try { this.agent.requestInterrupt?.(); } catch {}
        }
        this._pump();
        return promise;
    }

    _insert(entry) {
        // Priority descending, FIFO within a priority band.
        let i = this.queue.findIndex(q => q.priority < entry.priority);
        if (i === -1) i = this.queue.length;
        this.queue.splice(i, 0, entry);
    }

    // Cancel a queued intent (removed, resolved cancelled) or the running
    // one (token + interrupt; it settles as cancelled). Explicit cancel
    // is the ONLY thing that may interrupt a protected intent.
    cancelIntent(idOrLabel, reason = 'cancelled') {
        const qi = this.queue.findIndex(q => q.id === idOrLabel || q.actionLabel === idOrLabel);
        if (qi >= 0) {
            const [entry] = this.queue.splice(qi, 1);
            entry.token.cancel(reason);
            this.audit.cancelled++;
            entry.resolve({ success: false, status: 'cancelled', message: reason, interrupted: true, timedout: false });
            return true;
        }
        if (this._running && (this._running.id === idOrLabel || this._running.actionLabel === idOrLabel)) {
            this._running.token.cancel(reason);
            this.audit.cancelled++;
            try { this.agent.requestInterrupt?.(); } catch {}
            return true;
        }
        return false;
    }

    cancelQueued(reason = 'cancelled') {
        const queued = this.queue.splice(0);
        for (const entry of queued) {
            entry.token.cancel(reason);
            this.audit.cancelled++;
            entry.resolve({ success: false, status: 'cancelled', message: reason, interrupted: true, timedout: false });
        }
        return queued.length;
    }

    async _pump() {
        if (this._pumping) return;
        this._pumping = true;
        try {
            while (this.queue.length) {
                const now = Date.now();
                // Expire stale intents instead of running them late.
                for (const q of this.queue.filter(q => now > q.expiresAt)) {
                    this.queue = this.queue.filter(x => x !== q);
                    this.audit.expired++;
                    q.resolve({ success: false, status: 'expired', message: 'intent expired in queue', interrupted: true, timedout: false });
                }
                if (!this.queue.length) break;
                // Zombie quarantine: while an abandoned intent is still
                // unsettled it may still touch the bot, so only
                // lifesaving intents dispatch; the rest wait (bounded).
                const quarantined = this._zombies.size > 0
                    && now - Math.min(...[...this._zombies].map(z => z.abandonedAt)) < this.quarantineMs;
                const idx = this.queue.findIndex(q => q.notBefore <= now && (!quarantined || q.lifesaving));
                if (idx === -1) {
                    await new Promise(r => setTimeout(r, 100)); // yield, never spin
                    continue;
                }
                const [entry] = this.queue.splice(idx, 1);
                const result = await this._executeEntry(entry);
                if (result?.requeued) {
                    // Resume after preemption: same promise, later attempt.
                    entry.attempt++;
                    entry.notBefore = Date.now() + Math.min(5000, backoffMs(entry.attempt - 1, { baseMs: 500, capMs: 5000 }));
                    entry.expiresAt = Math.max(entry.expiresAt, Date.now() + entry.ttlMs);
                    entry.token = makeCancelToken();
                    this.audit.requeued++;
                    this._insert(entry);
                } else {
                    entry.resolve(result);
                }
                await new Promise(r => setImmediate(r)); // yield between actions
            }
        } finally { this._pumping = false; }
    }

    recordLag(ms) {
        this.audit.lagSamples.push(ms);
        this.audit.lagSamples = this.audit.lagSamples.slice(-240);
        if (ms > this.audit.lagMaxMs) this.audit.lagMaxMs = ms;
    }

    lagStats() {
        const a = [...this.audit.lagSamples].sort((x, y) => x - y);
        if (!a.length) return { samples: 0, p50: null, p95: null, p99: null, max: this.audit.lagMaxMs };
        const pct = p => a[Math.min(a.length - 1, Math.floor(a.length * p))];
        return { samples: a.length, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99), max: this.audit.lagMaxMs };
    }

    // Drift sampler: measures real event-loop lag (not update cadence),
    // feeds lagStats and globalThis.__loopLagMs for the CPU-profile hook.
    startLagMonitor(intervalMs = 250) {
        if (this._lagTimer) return;
        let expected = Date.now() + intervalMs;
        this._lagTimer = setInterval(() => {
            const now = Date.now();
            const lag = Math.max(0, now - expected);
            expected = now + intervalMs;
            globalThis.__loopLagMs = lag;
            this.recordLag(lag);
            if (lag > 800) this._log('lag-spike', `[ActionManager] event-loop lag ${lag}ms during "${this.currentActionLabel || 'idle'}" queue=${this.queue.length}`);
        }, intervalMs);
        this._lagTimer.unref?.();
    }

    stopLagMonitor() { if (this._lagTimer) { clearInterval(this._lagTimer); this._lagTimer = null; } }

    _brain(entry) {
        this.brainLog.push({ at: new Date().toISOString(), ...entry });
        this.brainLog = this.brainLog.slice(-100);
        try { this.agent.memory_bank?.addBrainLog(entry); } catch {}
    }

    async resumeAction(actionFn, timeout) {
        const fn = actionFn || this.resume_func;
        if (typeof fn !== 'function') return { success: false, message: 'nothing to resume', interrupted: true, timedout: false };
        return this.enqueue(this.resume_name || 'resume', fn, { timeout });
    }

    async runAction(actionLabel, actionFn, opts = {}) {
        const store = actionContext.getStore();
        if (store?.id && this._running && store.id === this._running.id) return actionFn(this._running.ctx);
        if (opts.resume) { this.resume_func = actionFn; this.resume_name = actionLabel; }
        return this.enqueue(actionLabel, actionFn, opts);
    }

    // Interrupt the running intent and wait (bounded) for it to settle.
    // Never kills the process: stock cleanKill caused restart storms.
    async stop({ clearQueue = false, waitMs } = {}) {
        if (clearQueue) this.cancelQueued('stopped');
        if (!this.executing) return true;
        if (this._stopping) return this._stopping;
        const limit = waitMs ?? this.stopWaitMs;
        this._stopping = (async () => {
            const t0 = Date.now();
            if (this._running) this._running.token.cancel('stopped');
            try { this.agent.requestInterrupt?.(); } catch {}
            while (this.executing && Date.now() - t0 < limit) {
                await new Promise(r => setTimeout(r, 100));
            }
            if (this.executing) {
                this._log('stop-abandon', `[ActionManager] interrupt abandoned, "${this.currentActionLabel}" still executing; not killing process`);
            }
            return !this.executing;
        })();
        try { return await this._stopping; } finally { this._stopping = null; }
    }

    cancelResume() {
        this.resume_func = null;
        this.resume_name = null;
    }

    async _executeResume(actionLabel = null, actionFn = null, timeout = 10) {
        if (actionFn != null) {
            if (actionLabel == null) return { success: false, message: 'actionLabel required', interrupted: false, timedout: false };
            this.resume_func = actionFn;
            this.resume_name = actionLabel;
        }
        if (typeof this.resume_func !== 'function') return { success: false, message: null, interrupted: false, timedout: false };
        // Through the queue like everything else (was a direct
        // _executeAction bypass of the single slot).
        return this.enqueue(this.resume_name, this.resume_func, { timeout });
    }

    // Back-compat shim: direct calls become queued intents.
    async _executeAction(actionLabel, actionFn, timeout = 10) {
        return this.enqueue(actionLabel, actionFn, { timeout, dedupe: false });
    }

    async _executeEntry(entry) {
        const { actionLabel } = entry;
        // Fast-loop guard: many starts in a burst means a producer is
        // spinning; back off with a real sleep instead of tight-looping.
        if (this.last_action_time > 0 && Date.now() - this.last_action_time < 20) {
            this.recent_action_counter++;
        } else this.recent_action_counter = 0;
        this.last_action_time = Date.now();
        if (this.recent_action_counter > 3) {
            this._log('fast-loop', 'Fast action loop detected, cancelling resume and backing off.');
            this.cancelResume();
            await new Promise(r => setTimeout(r, Math.min(1000, 100 * this.recent_action_counter)));
        }

        this.executing = true;
        this._running = entry;
        entry.minUntil = Date.now() + (entry.minMs || 0);
        this.currentActionLabel = actionLabel;
        this.currentActionFn = entry.actionFn;
        this.audit.actions++;
        this.breaker.recordAttempt(entry.strategyKey);
        this.commitment = { label: actionLabel, startedAt: Date.now(),
            minUntil: entry.minUntil, attempt: entry.attempt, priority: entry.priority };
        try { this.agent.memory_bank?.setCommitment(this.commitment); } catch {}
        this._brain({ event: 'action_start', label: actionLabel, priority: entry.priority, attempt: entry.attempt });
        try { this.agent.clearBotLogs?.(); } catch {}

        const ctx = { label: actionLabel, attempt: entry.attempt, token: entry.token,
            signal: entry.token, priority: entry.priority, skillId: entry.skillId };
        entry.ctx = ctx;
        let before = null;
        if (entry.getSnapshot) { try { before = await entry.getSnapshot(); } catch {} }

        let value, error = null, timedOut = false;
        const startedAt = Date.now();
        globalThis.__museActionDepth = (globalThis.__museActionDepth || 0) + 1; // embedded runtime sees it is inside the single slot
        globalThis.__currentSkill = actionLabel;
        const runPromise = (async () => actionContext.run({ label: actionLabel, id: entry.id }, () => entry.actionFn(ctx)))();
        // A zombie that later rejects must not crash the process; depth
        // is released only when the work truly settles, not at abandon.
        runPromise.then(() => { globalThis.__museActionDepth = Math.max(0, (globalThis.__museActionDepth || 1) - 1); },
            () => { globalThis.__museActionDepth = Math.max(0, (globalThis.__museActionDepth || 1) - 1); });
        let deadlineTimer;
        try {
            value = await Promise.race([
                runPromise,
                new Promise((_, reject) => {
                    deadlineTimer = setTimeout(() => reject(new Error('ACTION_DEADLINE_ABANDON')), entry.timeoutMs);
                }),
            ]);
        } catch (e) {
            if (e.message === 'ACTION_DEADLINE_ABANDON') {
                timedOut = true;
                this.timedout = true;
                entry.token.cancel('deadline');
                this._log(`deadline:${actionLabel}`,
                    `[ActionManager] deadline abandon "${actionLabel}" after ${entry.timeoutMs}ms; interrupting zombie`);
                try { this.agent.requestInterrupt?.(); } catch {}
                try { this.agent.bot.pathfinder?.setGoal(null); this.agent.bot.stopDigging?.(); } catch {}
                // Grace: give the interrupted intent a bounded chance to
                // settle before releasing the slot; if it does not, it
                // becomes a tracked zombie and dispatch quarantines.
                const settled = await Promise.race([
                    runPromise.then(() => true, () => true),
                    new Promise(r => setTimeout(() => r(false), entry.abandonGraceMs)),
                ]);
                if (!settled) {
                    entry.abandonedAt = Date.now();
                    this._zombies.add(entry);
                    this.audit.zombies++;
                    this._brain({ event: 'zombie', label: actionLabel });
                    runPromise.then(() => this._zombies.delete(entry), () => this._zombies.delete(entry));
                }
            } else error = e;
        } finally {
            clearTimeout(deadlineTimer);
        }

        const interrupted = !!(entry.token.cancelled || entry.token.preemptedBy
            || this.agent.bot?.interrupt_code);
        // Incremental completion: verify delta beats return value.
        let verifyResult = null;
        if (!error && !timedOut && entry.verify) {
            let after = null;
            if (entry.getSnapshot) { try { after = await entry.getSnapshot(); } catch {} }
            try { verifyResult = entry.verify(before, after, value); } catch (e) { verifyResult = false; }
        }
        const fnFailed = value === false || value?.success === false || value?.ok === false;
        // AUDIT1855_POLICY_DEFER_CIRCUIT_V1: bot.js returns { status:
        // 'policy_deferred' } when a skill stood down by policy (night,
        // food first, migration). That is neither a success nor a circuit
        // failure: counted as failures, 1229 deferrals opened the breaker.
        const policyDeferred = value?.status === 'policy_deferred';
        // AUDIT2025: neutral outcomes (policy deferral) are neither success
        // nor a breaker/audit failure.
        const neutralOutcome = policyDeferred;
        const success = !policyDeferred && !error && !timedOut && !fnFailed && verifyResult !== false && !entry.token.cancelled;
        const status = timedOut ? 'timeout'
            : entry.token.cancelled ? 'cancelled'
            : error ? 'executor_failed'
            : policyDeferred ? 'policy_deferred'
            : verifyResult === false ? 'verify_failed'
            : fnFailed ? (value?.status || 'executor_failed')
            : interrupted ? 'interrupted' : 'ok';

        // Circuit breaker accounting: preemption/cancel are not failures.
        if (success) this.breaker.recordSuccess(entry.strategyKey);
        else if (!neutralOutcome && !entry.token.cancelled && !entry.token.preemptedBy) {
            const { fails, openUntil } = this.breaker.recordFailure(entry.strategyKey);
            if (openUntil > Date.now()) {
                this._log(`circuit-open:${entry.strategyKey}`,
                    `[ActionManager] circuit opened "${entry.strategyKey}" after ${fails} failures, cooldown until ${new Date(openUntil).toISOString()}`);
            }
        }
        if (interrupted) {
            this.audit.interrupts++;
            this.pendingResume.push({ ...this.commitment, interruptedAt: Date.now() });
            this.pendingResume = this.pendingResume.slice(-4);
        } else if (success) this.audit.completed++;
        else if (!neutralOutcome) this.audit.failed++;
        else this.audit.policyDeferred = (this.audit.policyDeferred || 0) + 1;

        this._brain({ event: 'action_end', label: actionLabel, status,
            interrupted, ms: Date.now() - startedAt });
        this.commitment = null;
        try { this.agent.memory_bank?.setCommitment(null); } catch {}
        this.executing = false;
        this._running = null;
        this.currentActionLabel = '';
        this.currentActionFn = null;
        this.timedout = false;

        // Preempted work resumes by requeue when its intent says so and
        // attempts remain; a completed/failed run never requeues.
        if (entry.token.preemptedBy && !success && !timedOut && !entry.token.cancelled
            && entry.onPreempt === 'requeue' && entry.attempt < entry.maxAttempts) {
            return { requeued: true };
        }

        let output = '';
        try { output = this.getBotOutputSummary(); } catch {}
        const message = error
            ? `${output}!!Code threw exception!!\nError: ${error}\nStack trace:\n${error.stack}\n`
            : (typeof value?.message === 'string' ? value.message : output);
        if (!interrupted && !error) {
            try { this.agent.bot?.emit?.('idle'); } catch {}
        }
        return { success, status, message, interrupted, timedout: timedOut,
            value, verify: verifyResult, attempt: entry.attempt,
            nextStrategy: success ? null : this.breaker.check(entry.strategyKey, entry).nextStrategy };
    }

    getBotOutputSummary() {
        const { bot } = this.agent;
        if (bot.interrupt_code && !this.timedout) return '';
        let output = bot.output || '';
        const MAX_OUT = 500;
        if (output.length > MAX_OUT) {
            output = `Action output is very long (${output.length} chars) and has been shortened.\n`
                + `First outputs:\n${output.substring(0, MAX_OUT / 2)}\n...skipping many lines.\n`
                + `Final outputs:\n ${output.substring(output.length - MAX_OUT / 2)}`;
        } else {
            output = 'Action output:\n' + output.toString();
        }
        bot.output = '';
        return output;
    }
}
