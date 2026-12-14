// EXEC_SINGLE_V3 stress: concurrent modes/commands/reflex/nested must
// serialize, dedupe, never deadlock, and keep event-loop lag bounded.
import { ActionManager } from '../src/mindcraft/src/agent/action_manager.js';
import { monitorEventLoopDelay } from 'perf_hooks';
const hist = monitorEventLoopDelay({ resolution: 10 }); hist.enable();
let concurrent = 0, maxConcurrent = 0, interrupts = 0;
const agent = { bot: { interrupt_code: false, output: '', emit() {} },
  clearBotLogs() {}, requestInterrupt() { interrupts++; agent.bot.interrupt_code = true; },
  memory_bank: null, self_prompter: { isActive: () => false }, isIdle: () => true };
const am = new ActionManager(agent);
const work = (label, ms) => async () => {
  concurrent++; if(concurrent>1) console.log('PARALLEL',label,am.currentActionLabel); maxConcurrent = Math.max(maxConcurrent, concurrent);
  await new Promise(r => setTimeout(r, ms));
  concurrent--; agent.bot.interrupt_code = false;
  return label;
};
const jobs = [];
for (let i = 0; i < 30; i++) jobs.push(am.enqueue('mode:food' + i, work('food' + i, 20)));
jobs.push(am.enqueue('mode:food0', work('dup', 20))); // dedupe
jobs.push(am.enqueue('mode:reflex', work('reflex', 10), { priority: 'reflex' }));
jobs.push(am.enqueue('nested', async () => { await am.enqueue('inner', async () => {}); }));
jobs.push(am.runAction('action:command', work('command', 10)));
const t0 = Date.now();
const results = await Promise.race([Promise.all(jobs),
  new Promise((_, rej) => setTimeout(() => rej(new Error('DEADLOCK')), 10000))]);
hist.disable();
const lagP95 = hist.percentile(95) / 1e6;
console.log({ maxConcurrent, deduped: am.audit.deduped || 0, interrupts,
  ms: Date.now() - t0, lagP95Ms: +lagP95.toFixed(1), queue: am.queue.length,
  completed: am.audit.completed });
if (maxConcurrent !== 1) throw new Error('parallel execution: ' + maxConcurrent);
if (!am.audit.deduped) throw new Error('dedupe not exercised');
if (lagP95 > 500) throw new Error('event-loop lag p95 too high: ' + lagP95);
console.log('EXEC_SINGLE_V3 PASS');
