// ARBITER_V1: resumeAction() with no resume_func must not enqueue null
// (ALS run(store, null) threw "Function.prototype.apply was called on null"
// and the catch -> idle emit loop froze the Mindcraft switch on 2026-12-15).
import assert from 'assert';
import { ActionManager } from '../src/mindcraft/src/agent/action_manager.js';

const agent = {
  isIdle: () => true,
  self_prompter: { isActive: () => false },
  clearBotLogs: () => {},
  requestInterrupt: () => {},
  bot: { interrupt_code: false, output: '', emit: () => {}, pathfinder: { setGoal: () => {} }, stopDigging: () => {} },
  history: { add: () => {} },
};
const am = new ActionManager(agent);

// idle handler path: no fn, resume_func null
const r1 = await am.resumeAction();
assert.strictEqual(r1.success, false);
assert.match(r1.message, /nothing to resume/);
assert.strictEqual(am.queue.length, 0, 'null must not be enqueued');

// enqueue gate rejects non-functions directly
const r2 = await am.enqueue('bad', null);
assert.strictEqual(r2.success, false);
assert.strictEqual(am.queue.length, 0);

// after cancelResume, resume is still a no-op
am.resume_func = async () => {}; am.resume_name = 'x'; am.cancelResume();
const r3 = await am.resumeAction();
assert.strictEqual(r3.success, false);
assert.strictEqual(am.queue.length, 0);

// a real resume fn still runs through the slot
let ran = false;
am.resume_func = async () => { ran = true; }; am.resume_name = 'real';
const r4 = await am.resumeAction();
assert.strictEqual(ran, true);
assert.strictEqual(r4.success, true);

console.log('test-resume-null PASS');
