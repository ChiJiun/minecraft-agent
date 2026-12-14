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
        this.queue = [];
        this.brainLog = [];
        this.audit = { actions: 0, interrupts: 0, completed: 0, failed: 0, lagMaxMs: 0, lagSamples: [] };
        this._chain = Promise.resolve();
    }

    // Enqueue work on the single execution slot. Reflex priority jumps
    // the queue (but never preempts a running reflex). Returns a promise
    // resolving with the action result.
    enqueue(actionLabel, actionFn, { timeout, priority = 'normal', minMs = 0 } = {}) {
        const entry = { actionLabel, priority, queuedAt: Date.now() };
        this.queue.push(entry);
        const run = async () => {
            this.queue = this.queue.filter(q => q !== entry);
            return this.runAction(actionLabel, actionFn, { timeout, minMs });
        };
        const p = priority === 'reflex'
            ? Promise.resolve().then(run)
            : this._chain.then(run, run);
        if (priority !== 'reflex') this._chain = p.then(() => {}, () => {});
        return p;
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

    async resumeAction(actionFn, timeout) {
        return this._executeResume(actionFn, timeout);
    }

    async runAction(actionLabel, actionFn, { timeout, resume = false, minMs = 0 } = {}) { this._minMs = minMs;
        if (resume) {
            return this._executeResume(actionLabel, actionFn, timeout);
        } else {
            return this._executeAction(actionLabel, actionFn, timeout);
        }
    }

    async stop() {
        if (!this.executing) return true;
        // EXEC_SERIAL_V2: survival skills legitimately run minutes; stock
        // cleanKill after 10s caused restart storm + deaths #45/#46.
        // Request interrupt, wait bounded, then abandon the interrupt
        // instead of killing the process.
        const t0 = Date.now();
        while (this.executing && Date.now() - t0 < 15000) {
            this.agent.requestInterrupt();
            await new Promise(resolve => setTimeout(resolve, 300));
        }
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
            assert(actionLabel != null, 'actionLabel is required for new resume');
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
            await actionFn();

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