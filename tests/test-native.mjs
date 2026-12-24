// Native Mindcraft integration: ActionManager commitment/queue/brain/audit,
// MemoryBank survival memory, surv modes (food/night/offhand), overlay flows.
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ActionManager } from '../src/mindcraft/src/agent/action_manager.js';
import { MemoryBank } from '../src/mindcraft/src/agent/memory_bank.js';
import { SURVIVAL_MODES, evaluateSurvivalModes } from '../src/mindcraft/src/agent/commands/survival.js';
import { nightRiskCalc, foodReserve, offhandDecision, attachOverlay, orderPlanTasks } from '../src/mindcraft/src/agent/overlay.js';
import { drain as atomicDrain } from '../src/bot/runtime/atomic-write.js';

// MemoryBank native survival
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-native-'));
const mb = new MemoryBank(path.join(tmp, 'memory-bank.json'));
mb.rememberPlace('base', 1, 64, 2);
mb.syncSurvival({ bed: { x: 3, y: 64, z: 4 }, lessons: [{ goal: 'x' }], metrics: { deaths: 46 } },
    { foodReserve: { carryCooked: 0 }, nightRisk: { level: 'spawn' }, offhand: { name: 'torch' } });
assert.deepStrictEqual(mb.recallPlace('base'), [1, 64, 2]);
assert.strictEqual(mb.survival.bed.x, 3);
assert.strictEqual(mb.survival.audit.deaths, 46);
await atomicDrain(); // saves are async + atomic now (flushed on exit)
const mb2 = new MemoryBank(path.join(tmp, 'memory-bank.json'));
assert.strictEqual(mb2.survival.base.x, 1, 'persisted');

// ActionManager single queue + commitment + brain/audit + lag
const agent = { memory_bank: mb, bot: { interrupt_code: false, output: '', emit() {} },
    clearBotLogs() {}, requestInterrupt() {}, self_prompter: { isActive: () => false }, history: { add() {} } };
const am = new ActionManager(agent);
agent.actions = am;
const order = [];
await Promise.all([
    am.enqueue('skill:collectFood', async () => { await new Promise(r => setTimeout(r, 30)); order.push('food'); }),
    am.enqueue('plan:mineIron', async () => { order.push('iron'); }),
]);
assert.deepStrictEqual(order, ['food', 'iron'], 'FIFO single slot');
assert.strictEqual(am.commitment, null);
assert.ok(am.brainLog.some(e => e.event === 'action_start'));
assert.ok(am.audit.completed >= 2);
am.recordLag(5); am.recordLag(50);
assert.strictEqual(am.lagStats().max, 50);

// Modes: food/night/offhand native triggers
assert.ok(SURVIVAL_MODES.some(m => m.id === 'food_reserve'));
assert.ok(evaluateSurvivalModes({ health: 20, food: 16, inventory: {}, foodAcquireScore: 18, nightMustShelter: false }).some(m => m.id === 'food_reserve'));
assert.ok(evaluateSurvivalModes({ health: 20, food: 16, inventory: {}, nightMustShelter: true, flags: {} }).some(m => m.id === 'night_shelter'));
assert.strictEqual(nightRiskCalc(6000).level, 'safe');
assert.strictEqual(nightRiskCalc(14000).mustShelter, true);

// Overlay native flows: plan queue -> ActionManager enqueue, no intervals
process.env.MUSE_BOT_DIR = tmp;
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify({ hp: 20, food: 16 }));
fs.writeFileSync(path.join(tmp, 'memory.json'), JSON.stringify({ base: { x: 1, y: 64, z: 2 } }));
fs.writeFileSync(path.join(tmp, 'plan-queue.json'), JSON.stringify({ id: 'plan-test-1', createdAt: new Date().toISOString(), tasks: [{ id: 'collectFood' }, { id: 'evilTask' }] }));
const fakeBot = { entity: { position: { x: 0, y: 64, z: 0, distanceTo: () => 99 } }, health: 20, food: 16,
    time: { timeOfDay: 6000 }, entities: {}, inventory: { items: () => [{ name: 'torch', count: 4 }], slots: [] },
    modes: { getMiniDocs: () => 'Agent Modes:\n- surv_hunger(ON)' } };
const agent2 = { bot: fakeBot, actions: am, memory_bank: mb, survivalExecutor: async () => true };
fakeBot.survivalExecutor = agent2.survivalExecutor;
attachOverlay(agent2);
agent2.nativeFlows.tick();
await new Promise(r => setTimeout(r, 100));
assert.ok(fs.existsSync(path.join(tmp, 'mindcraft-state.json')), 'viewer/HUD state published');
const fw = JSON.parse(fs.readFileSync(path.join(tmp, 'mindcraft-state.json'), 'utf8'));
assert.strictEqual(fw.framework, 'mindcraft-native');
assert.ok(am.brainLog.some(e => e.event === 'plan_enqueued'));
assert.strictEqual(foodReserve(fakeBot).carryCooked, 0); assert(foodReserve(fakeBot).acquireScore > 10, 'FOOD_INFO_V1 empty stock marginal value high, no quota'); assert(!('deficitCarry' in foodReserve(fakeBot)));
assert.strictEqual(offhandDecision(fakeBot).name, 'torch');
// FOOD_FIRST_ORDER_V1: starving, no carried cooked food -> chest
// retrieval and eating before hunting, all before wood/craft/mine.
assert.deepStrictEqual(
    orderPlanTasks([{ id: 'gatherWood' }, { id: 'collectFood' }, { id: 'eat' }, { id: 'chestStore' }, { id: 'craftChain' }], { carryCooked: 0, hunger: 0 }).map(t => t.id),
    ['chestStore', 'eat', 'collectFood', 'gatherWood', 'craftChain']);
assert.deepStrictEqual(
    orderPlanTasks([{ id: 'mineIron' }, { id: 'eat' }], { carryCooked: 2, hunger: 0 }).map(t => t.id),
    ['eat', 'mineIron'], 'low hunger eats first even with food carried');
assert.deepStrictEqual(
    orderPlanTasks([{ id: 'mineIron' }, { id: 'collectFood' }], { carryCooked: 4, hunger: 18 }).map(t => t.id),
    ['mineIron', 'collectFood'], 'fed with reserves: planner order untouched');
console.log('test-native PASS');
