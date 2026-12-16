// HUNGER_REFLEX_MUTEX_V1: surv_hunger must not interrupt eat/cookFood/
// collectFood/huntFood/consume (live 2026-12-16 food0 raw reserved loop).
import fs from 'fs'; import assert from 'assert'; import path from 'path';
import { fileURLToPath } from 'url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { canPreempt, normalizeIntent, isFoodChainSkill } = await import(path.join(root, 'src/mindcraft/src/agent/intent.js'));
const { evaluateSurvivalModes } = await import(path.join(root, 'src/mindcraft/src/agent/commands/survival.js'));
const eat = normalizeIntent('mode:surv_hunger', { skillId: 'eat', priority: 80 });
for (const s of ['eat','cookFood','collectFood','huntFood','consume']) {
  assert.ok(isFoodChainSkill(s));
  const running = { ...normalizeIntent('skill:'+s, { skillId: s }), skillId: s };
  assert.strictEqual(canPreempt(running, eat), false, `hunger must not preempt ${s}`);
}
// Hunger still preempts ordinary work; combat still preempts eating.
assert.strictEqual(canPreempt({ ...normalizeIntent('skill:mineIron',{skillId:'mineIron'}), skillId:'mineIron' }, eat), true);
const combat = normalizeIntent('mode:surv_self_preservation', { skillId:'fleeOrFight', priority:96 });
assert.strictEqual(canPreempt({ ...eat, skillId:'eat' }, combat), true);
// Mode trigger suppressed while food chain busy, fires otherwise.
const snap = { food:0, health:13, inWater:false, inventory:{ porkchop:3 }, flags:{} };
assert.ok(evaluateSurvivalModes(snap).some(m=>m.id==='hunger'));
assert.ok(!evaluateSurvivalModes({ ...snap, flags:{ foodChainBusy:'cookFood' } }).some(m=>m.id==='hunger'));
// Wiring markers.
for (const [f,mark] of [['src/bot/bot.js','__eatInFlight'],['src/mindcraft/src/agent/modes.js','HUNGER_REFLEX_MUTEX_V1'],['src/mindcraft/src/agent/commands/survival.js','foodChainBusy']])
  assert.ok(fs.readFileSync(path.join(root,f),'utf8').includes(mark), f+' '+mark);
console.log('test-hunger-reflex-mutex PASS');
