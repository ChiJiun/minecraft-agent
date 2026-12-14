// EXEC_SLOT_V1: one process-wide slot for runtime skills AND Mindcraft
// ActionManager actions. Checks: serial execution, reflex queue-jump
// without parallel run, nested inline, stale-context timers queued (not
// run in parallel), background (autopilot) yields to foreground, dedupe,
// ActionManager bridged into the same slot, resume path queued,
// fast-fail breaker trips and clears.
import assert from 'assert';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { ExecSlot, getExecSlot } = require('../src/bot/runtime/exec-slot.js');
const { createBreaker } = require('../src/bot/runtime/fast-fail-breaker.js');
const wait = ms => new Promise(r => setTimeout(r, ms));

// 1. serial + reflex jump + nested inline + dedupe
{
  const slot = new ExecSlot();
  let active = 0, maxActive = 0; const order = [];
  const job = (n, ms, inner) => async () => { active++; maxActive = Math.max(maxActive, active); order.push(n); if (inner) await slot.run(inner, async () => { order.push(inner) }); await wait(ms); active--; return n; };
  let preempted = 0; slot.setPreemptHandler(() => { preempted++ });
  const p = [slot.run('a', job('a', 30, 'a.inner')), slot.run('b', job('b', 10)), slot.run('c', job('c', 10)), slot.run('b', job('b2', 10))];
  await wait(5);
  p.push(slot.run('flee', job('flee', 5), { reflex: true }));
  const r = await Promise.all(p);
  assert.strictEqual(maxActive, 1, 'never parallel');
  assert.deepStrictEqual(order, ['a', 'a.inner', 'flee', 'b', 'c'], 'reflex jumps, nested inline: ' + order);
  assert.strictEqual(r[3], 'b', 'dedupe shares promise');
  assert.strictEqual(preempted, 1);
  assert.strictEqual(slot.stats.maxConcurrent, 1);
}
// 2. stale context leaked through a timer is queued, not run beside the next entry
{
  const slot = new ExecSlot();
  let active = 0, maxActive = 0;
  let leaked;
  await slot.run('first', async () => { leaked = () => slot.run('fromTimer', async () => { active++; maxActive = Math.max(maxActive, active); await wait(5); active--; }); setTimeout(() => leaked(), 15); });
  const second = slot.run('second', async () => { active++; maxActive = Math.max(maxActive, active); await wait(40); active--; });
  await wait(60); await second; await wait(20);
  assert.strictEqual(maxActive, 1, 'stale ALS context must not bypass the queue');
  assert.ok(slot.stats.staleContextQueued >= 1);
}
// 3. background autopilot runs only behind foreground work; shouldYield signals it
{
  const slot = new ExecSlot(); const order = [];
  const bg = slot.run('autopilot', async () => { order.push('bg'); await wait(20); order.push('bg-yield=' + slot.shouldYield()); }, { background: true });
  await wait(2);
  const fg = slot.run('cmd', async () => { order.push('cmd') });
  const bg2 = slot.run('autopilot2', async () => { order.push('bg2') }, { background: true });
  const fg2 = slot.run('cmd2', async () => { order.push('cmd2') });
  await Promise.all([bg, fg, bg2, fg2]);
  assert.deepStrictEqual(order, ['bg', 'bg-yield=true', 'cmd', 'cmd2', 'bg2']);
}
// 4. Mindcraft reflex asks a running runtime skill to stop (preemptPending)
{
  const slot = new ExecSlot(); let sawPreempt = false;
  const run = slot.run('mineIron', async () => { for (let i = 0; i < 20; i++) { if (slot.preemptPending()) { sawPreempt = true; return false } await wait(5) } return true });
  await wait(12);
  const rf = slot.run('mc:mode:self_defense', async () => { assert.ok(!slot.preemptPending(), 'flag cleared when reflex starts'); return 'ok' }, { reflex: true, external: true });
  assert.strictEqual(await run, false); assert.strictEqual(await rf, 'ok'); assert.ok(sawPreempt);
}
// 5. ActionManager actions run inside the shared slot; stale ALS + resume are queued
{
  const slot = getExecSlot();
  const { ActionManager } = await import('../src/mindcraft/src/agent/action_manager.js');
  const agent = { bot: { interrupt_code: false, output: '', emit() {} }, clearBotLogs() { agent.bot.interrupt_code = false }, requestInterrupt() { agent.bot.interrupt_code = true },
    memory_bank: null, self_prompter: { isActive: () => false }, isIdle: () => !am.executing, history: { add() {} } };
  const am = new ActionManager(agent);
  let active = 0, maxActive = 0; const t = async (ms) => { active++; maxActive = Math.max(maxActive, active); await wait(ms); active--; };
  // runtime skill and Mindcraft action at the same time -> serialized by the slot
  const rt = slot.run('collectFood', () => t(30));
  const mc = am.enqueue('action:collectFood', () => t(20));
  // a timer leaked from inside an action calls runAction after that action ended
  let leak; const a1 = am.enqueue('action:first', async () => { leak = () => am.runAction('action:late', () => t(10)); setTimeout(() => leak(), 5); });
  await Promise.all([rt, mc, a1]); await wait(60);
  assert.strictEqual(maxActive, 1, 'Mindcraft + runtime never parallel');
  // nested runAction inside the running action runs inline (no 15s self-wait)
  const t0 = Date.now();
  const nested = await am.enqueue('action:outer', async () => { await am.runAction('action:inner', async () => {}); });
  assert.ok(Date.now() - t0 < 1000, 'nested runAction must not wait on itself');
  assert.ok(nested.success);
  // resume path goes through the queue
  am.resume_func = async () => { await t(5) }; am.resume_name = 'action:resumed';
  const res = await am.resumeAction();
  assert.ok(res && res.success, 'resume ran via queue');
  assert.strictEqual(am.timedout, false);
}
// 6. fast-fail breaker
{
  let now = 0; const logs = [];
  const br = createBreaker({ now: () => now, log: (...a) => logs.push(a.join(' ')) });
  for (let i = 0; i < 3; i++) { assert.ok(br.check('getWoolBed').ok); br.record('getWoolBed', false, 1500); now += 1600 }
  assert.strictEqual(br.check('getWoolBed').ok, false, 'tripped after 3 fast fails');
  now += 15001; assert.ok(br.check('getWoolBed').ok, 'cooldown over');
  for (let i = 0; i < 3; i++) { br.record('getWoolBed', false, 100); now += 200 }
  const c = br.check('getWoolBed'); assert.ok(!c.ok && c.untilMs > 29000, 'exponential second trip');
  br.record('mineIron', false, 45000); br.record('mineIron', false, 45000); br.record('mineIron', false, 45000);
  assert.ok(br.check('mineIron').ok, 'slow failures are the normal breaker\'s job');
  for (let i = 0; i < 5; i++) br.record('escapeWater', false, 200, true);
  assert.strictEqual(br.check('escapeWater', true).ok, false, 'reflex min gap'); now += 1001;
  assert.ok(br.check('escapeWater', true).ok, 'reflex never cooled down');
  br.record('getWoolBed', true, 5000); assert.ok(br.check('getWoolBed').ok, 'success clears');
}
console.log('EXEC_SLOT_V1 PASS');
process.exit(0);
