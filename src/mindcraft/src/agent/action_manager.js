import { AsyncLocalStorage } from 'async_hooks';
const actionContext = new AsyncLocalStorage();
export class ActionManager {
    constructor(agent) {
        this.agent = agent;
        this.executing = false;
        this.currentActionLabel = '';
        this.currentActionFn = null;
        this.timedout = false;
        this.resume_func = null;
        this.resume_name = '';
        this.last_action_time = 0;
        this.recent_action_counter = 0;
        // NATIVE_COMMIT_V1: single dispatch authority. Commitment (small
        // goal), FIFO queue, checkpoint/resume, brain log and audit stats
        // live here; modes/commands/plan/adopted/autopilot all enqueue
        // through runAction/enqueue -- no parallel dispatch loops.
        this.commitment = null;
        this.pendingResume = [];
        this.queue = []; this._reserved = new Set();
        this.brainLog = [];
        this.audit = { actions: 0, interrupts: 0, completed: 0, failed: 0, lagMaxMs: 0, lagSamples: [] };
        this._chain = Promise.resolve();
    }

    // Enqueue work on the single execution slot. Reflex priority jumps
    // the queue (but never preempts a running reflex). Returns a promise
    // resolving with the action result.
    enqueue(actionLabel, actionFn, { timeout, priority = 'normal', minMs = 0, dedupe = true } = {}) {
        // ARBITER_V1 apply-null root cause: agent idle handler calls
        // resumeAction() with no fn; resume_func is null initially/after
        // cancelResume, so null was enqueued and ALS run(store, null) threw
        // "Function.prototype.apply was called on null", catch emitted idle,
        // self-exciting loop. Reject non-functions at the gate.
        if (typeof actionFn !== 'function') return Promise.resolve({ success: false, message: 'no action function', interrupted: true, timedout: false });
        // EXEC_SINGLE_V3: nested call inside the running action runs inline
        // (queueing it behind itself deadlocked); every external caller --
        // modes, commands, plan, adopted, autopilot, coder -- shares one
        // serial queue. Reflex jumps queued work but never runs parallel.
        const _store = actionContext.getStore(); if (_store?.label && _store.id === this._currentEntryId) return actionFn(); // ALS洩漏防護:舊context不inline
        if (dedupe && (this._reserved.has(actionLabel) || this.queue.some(q => q.actionLabel === actionLabel))) {
            this.audit.deduped = (this.audit.deduped || 0) + 1;
            return Promise.resolve({ success: false, message: 'deduped', interrupted: true, timedout: false });
        }
        if (this.queue.length >= 12 && priority !== 'reflex') {
            return Promise.resolve({ success: false, message: 'queue full', interrupted: true, timedout: false });
        }
        this._reserved.add(actionLabel);
        return new Promise((resolve) => {
            const entry = { actionLabel, actionFn, timeout, priority, minMs, queuedAt: Date.now(), resolve };
            if (priority === 'reflex') {
                for (const q of this.queue.filter(q => q.priority === 'reflex')) { this._reserved.delete(q.actionLabel); q.resolve({ success: false, message: 'superseded reflex', interrupted: true, timedout: false }); }
                this.queue = this.queue.filter(q => q.priority !== 'reflex');
                this.queue.unshift(entry);
                if (this.executing) this.agent.requestInterrupt?.();
            } else this.queue.push(entry);
            this._pump();
        });
    }

    async _pump() {
        if (this._pumping) return;
        this._pumping = true;
        try {
            while (this.queue.length) {
                const entry = this.queue.shift();
                try { entry.resolve(await actionContext.run({ pump: true }, () => this.runAction(entry.actionLabel, entry.actionFn, entry))); }
                catch (e) { entry.resolve({ success: false, message: String(e), interrupted: false, timedout: false }); }
                this._reserved.delete(entry.actionLabel);
                await new Promise(r => setImmediate(r)); // yield between actions
            }
        } finally { this._pumping = false; }
    }

    recordLag(ms) {
        this.audit.lagSamples.push(ms);
        this.audit.lagSamples = this.audit.lagSamples.slice(-120);
        if (ms > this.audit.lagMaxMs) this.audit.lagMaxMs = ms;
    }

    lagStats() {
        const a = [...this.audit.lagSamples].sort((x, y) => x - y);
        if (!a.length) return { samples: 0, p50: null, p95: null, max: this.audit.lagMaxMs };
        return { samples: a.length, p50: a[Math.floor(a.length / 2)],
            p95: a[Math.min(a.length - 1, Math.floor(a.length * 0.95))], max: this.audit.lagMaxMs };
    }

    _brain(entry) {
        this.brainLog.push({ at: new Date().toISOString(), ...entry });
        this.brainLog = this.brainLog.slice(-100);
        try { this.agent.memory_bank?.addBrainLog(entry); } catch {}
    }

    async resumeAction(actionFn, timeout) { // NO_BLOCK_V2: was signature-shifted + bypassed queue
        const fn = actionFn || this.resume_func;
        if (typeof fn !== 'function') return { success: false, message: 'nothing to resume', interrupted: true, timedout: false }; // ARBITER_V1
        return this.enqueue(this.resume_name || 'resume', fn, { timeout });
    }

    async runAction(actionLabel, actionFn, { timeout, resume = false, minMs = 0 } = {}) { this._minMs = minMs;
        const store = actionContext.getStore();
        if (store?.pump) return this._executeAction(actionLabel, actionFn, timeout); // pump entry: execute now
        if (store?.id && store.id === this._currentEntryId) return actionFn(); // nested: inline, never stop() self
        if (resume) { this.resume_func = actionFn; this.resume_name = actionLabel; }
        return this.enqueue(actionLabel, actionFn, { timeout, minMs });
    }

    async stop() {
        if (!this.executing) return true;
        // EXEC_SERIAL_V2: survival skills legitimately run minutes; stock
        // cleanKill after 10s caused restart storm + deaths #45/#46.
        // Request interrupt, wait bounded, then abandon the interrupt
        // instead of killing the process.
        if (this._stopping) return this._stopping;
        this._stopping = (async () => {
            const t0 = Date.now(); this.agent.requestInterrupt?.();
            while (this.executing && Date.now() - t0 < 15000) await new Promise(r => setTimeout(r, 300));
            return !this.executing;
        })();
        try { return await this._stopping; } finally { this._stopping = null; }
        if (this.executing) {
            console.log(`[ActionManager] interrupt abandoned, "${this.currentActionLabel}" still executing; not killing process`);
            return false;
        }
        return true;
    }

    cancelResume() {
        this.resume_func = null;
        this.resume_name = null;
    }

    async _executeResume(actionLabel = null, actionFn = null, timeout = 10) {
        const new_resume = actionFn != null;
        if (new_resume) { // start new resume
            this.resume_func = actionFn;
            if (actionLabel == null) return { success: false, message: 'actionLabel required', interrupted: false, timedout: false };
            this.resume_name = actionLabel;
        }
        if (this.resume_func != null && (this.agent.isIdle() || new_resume) && (!this.agent.self_prompter.isActive() || new_resume)) {
            this.currentActionLabel = this.resume_name;
            let res = await this._executeAction(this.resume_name, this.resume_func, timeout);
            this.currentActionLabel = '';
            return res;
        } else {
            return { success: false, message: null, interrupted: false, timedout: false };
        }
    }

    async _executeAction(actionLabel, actionFn, timeout = 10) {
        let TIMEOUT;
        try {
            if (this.last_action_time > 0) {
                let time_diff = Date.now() - this.last_action_time;
                if (time_diff < 20) {
                    this.recent_action_counter++;
                }
                else {
                    this.recent_action_counter = 0;
                }
                if (this.recent_action_counter > 3) {
                    console.warn('Fast action loop detected, cancelling resume.');
                    this.cancelResume(); // likely cause of repetition
                }
                if (this.recent_action_counter > 5) {
                    console.error('Fast action loop detected, skipping action (no process kill).');
                    this.cancelResume();
                    return { success: false, message: 'Fast action loop, skipped.', interrupted: true, timedout: false };
                }
            }
            this.last_action_time = Date.now();
            console.log('executing code...\n');

            // await current action to finish (executing=false), with 10 seconds timeout
            // also tell agent.bot to stop various actions
            if (this.executing) {
                console.log(`action "${actionLabel}" trying to interrupt current action "${this.currentActionLabel}"`);
            }
            const stopped = await this.stop();
            if (!stopped) return { success: false, message: 'current action still executing, skipped', interrupted: true, timedout: false };

            // clear bot logs and reset interrupt code
            this.agent.clearBotLogs();

            this.executing = true;
            this.currentActionLabel = actionLabel;
            this.currentActionFn = actionFn;
            this.audit.actions++;
            this.commitment = { label: actionLabel, startedAt: Date.now(),
                minUntil: Date.now() + (this._minMs || 0), attempt: 1 };
            try { this.agent.memory_bank?.setCommitment(this.commitment); } catch {}
            this._brain({ event: 'action_start', label: actionLabel });

            // timeout in minutes
            if (timeout > 0) {
                TIMEOUT = this._startTimeout(timeout);
            }

            // start the action
            this._currentEntryId = (this._entrySeq = (this._entrySeq || 0) + 1);
            globalThis.__museActionDepth = (globalThis.__museActionDepth || 0) + 1; // NO_BLOCK_V1: bot runSkill sees it is inside the single slot
            this.timedout = false;
            const _deadlineMs = (timeout > 0 ? timeout : 12) * 60 * 1000; // NO_BLOCK_V2: hung promise must not hold the slot forever
            let _deadlineTimer;
            try {
                await Promise.race([
                    actionContext.run({ label: actionLabel, id: this._currentEntryId }, actionFn),
                    new Promise((_, reject) => { _deadlineTimer = setTimeout(() => reject(new Error('ACTION_DEADLINE_ABANDON')), _deadlineMs); }),
                ]);
            } catch (e) {
                if (e.message !== 'ACTION_DEADLINE_ABANDON') throw e;
                this.timedout = true; this.audit.failed = (this.audit.failed || 0) + 1;
                console.error(`[ActionManager] deadline abandon "${actionLabel}" after ${_deadlineMs}ms; interrupting zombie`);
                try { this.agent.requestInterrupt?.(); } catch {}
                try { this.agent.bot.pathfinder?.setGoal(null); this.agent.bot.stopDigging?.(); } catch {}
            } finally {
                clearTimeout(_deadlineTimer);
                globalThis.__museActionDepth = Math.max(0, (globalThis.__museActionDepth || 1) - 1);
                this._currentEntryId = null;
            }

            // mark action as finished + cleanup
            if (this.agent.bot.interrupt_code) {
                this.audit.interrupts++;
                this.pendingResume.push({ ...this.commitment, interruptedAt: Date.now() });
                this.pendingResume = this.pendingResume.slice(-4);
            } else this.audit.completed++;
            this._brain({ event: 'action_end', label: actionLabel,
                interrupted: !!this.agent.bot.interrupt_code,
                ms: this.commitment ? Date.now() - this.commitment.startedAt : null });
            this.commitment = null;
            try { this.agent.memory_bank?.setCommitment(null); } catch {}
            this.executing = false;
            this.currentActionLabel = '';
            this.currentActionFn = null;
            clearTimeout(TIMEOUT);

            // get bot activity summary
            let output = this.getBotOutputSummary();
            let interrupted = this.agent.bot.interrupt_code;
            let timedout = this.timedout;
            this.agent.clearBotLogs();

            // if not interrupted and not generating, emit idle event
            if (!interrupted) {
                this.agent.bot.emit('idle');
            }

            // return action status report
            return { success: true, message: output, interrupted, timedout };
        } catch (err) {
            this.executing = false;
            this.currentActionLabel = '';
            this.currentActionFn = null;
            clearTimeout(TIMEOUT);
            this.cancelResume();
            console.error("Code execution triggered catch:", err);
            // Log the full stack trace
            console.error(err.stack);
            await this.stop();
            err = err.toString();

            let message = this.getBotOutputSummary() +
                '!!Code threw exception!!\n' +
                'Error: ' + err + '\n' +
                'Stack trace:\n' + err.stack+'\n';

            let interrupted = this.agent.bot.interrupt_code;
            this.agent.clearBotLogs();
            if (!interrupted) {
                this.agent.bot.emit('idle');
            }
            return { success: false, message, interrupted, timedout: false };
        }
    }

    getBotOutputSummary() {
        const { bot } = this.agent;
        if (bot.interrupt_code && !this.timedout) return '';
        let output = bot.output;
        const MAX_OUT = 500;
        if (output.length > MAX_OUT) {
            output = `Action output is very long (${output.length} chars) and has been shortened.\n
          First outputs:\n${output.substring(0, MAX_OUT / 2)}\n...skipping many lines.\nFinal outputs:\n ${output.substring(output.length - MAX_OUT / 2)}`;
        }
        else {
            output = 'Action output:\n' + output.toString();
        }
        bot.output = '';
        return output;
    }

    _startTimeout(TIMEOUT_MINS = 10) {
        return setTimeout(async () => {
            console.warn(`Code execution timed out after ${TIMEOUT_MINS} minutes. Attempting force stop.`);
            this.timedout = true;
            this.agent.history.add('system', `Code execution timed out after ${TIMEOUT_MINS} minutes. Attempting force stop.`);
            await this.stop(); // last attempt to stop
        }, TIMEOUT_MINS * 60 * 1000);
    }

}