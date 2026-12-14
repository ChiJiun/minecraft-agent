// Muse overlay on Mindcraft: only the flows Mindcraft does not provide.
// Livestream viewer/HUD status, food reserve, night-spawn risk, offhand,
// task-commitment state, plan/adopted file queues (danmaku FIFO upstream).
import fs from 'fs';
import path from 'path';
import prismarineViewer from 'prismarine-viewer';
import { evaluateSurvivalModes, resolveSurvivalExecutor, snapshotFromBot } from './commands/survival.js';

const COOKED = ['cooked_beef','cooked_porkchop','cooked_chicken','cooked_mutton','cooked_rabbit','cooked_cod','cooked_salmon','bread','baked_potato'];
export function nightRiskCalc(tod, weather = 'clear') {
    const start = weather === 'thunder' ? 12648 : weather === 'rain' ? 12969 : 13188;
    const end = weather === 'thunder' ? 23352 : weather === 'rain' ? 23031 : 22812;
    const surfaceSpawn = tod >= start && tod <= end;
    const secondsToSpawn = surfaceSpawn ? 0 : Math.max(0, Math.round(((start - tod + 24000) % 24000) / 20));
    return { level: surfaceSpawn ? 'spawn' : secondsToSpawn < 90 ? 'return' : secondsToSpawn < 300 ? 'dusk' : 'safe', surfaceSpawn, secondsToSpawn, mustShelter: surfaceSpawn || secondsToSpawn < 60 };
}
export function foodReserve(bot) {
    const carryCooked = bot.inventory.items().filter(i => COOKED.includes(i.name)).reduce((a, i) => a + i.count, 0);
    return { carryCooked, targetCarry: 8, targetChest: 16, deficitCarry: Math.max(0, 8 - carryCooked) };
}
export function offhandDecision(bot) {
    const items = bot.inventory.items();
    const hostile = Object.values(bot.entities || {}).some(e => e && e.position && bot.entity && e.position.distanceTo(bot.entity.position) < 16 && ['zombie','skeleton','spider','creeper','drowned'].includes(e.name));
    if (items.some(i => i.name === 'totem_of_undying') && bot.health <= 12) return { name: 'totem_of_undying', purpose: '保命' };
    if (items.some(i => i.name === 'shield') && (hostile || nightRiskCalc(bot.time?.timeOfDay ?? 0).surfaceSpawn)) return { name: 'shield', purpose: '格擋' };
    if (items.some(i => i.name === 'torch')) return { name: 'torch', purpose: '照明' };
    const food = items.find(i => COOKED.includes(i.name));
    if (food && (bot.health <= 12 || bot.food <= 12)) return { name: food.name, purpose: '回血' };
    return null;
}
export function attachOverlay(agent) {
    const bot = agent.bot;
    const dir = process.env.MUSE_BOT_DIR || process.cwd();
    // MINDCRAFT_EMBEDDED_V1: survival runtime owns viewer(3008)/state.json/
    // HUD/eat/offhand/plan queues; overlay only publishes framework state
    // so the two never fight over port or state file.
    if (process.env.MUSE_SURVIVAL_RUNTIME === '1') {
        setInterval(() => {
            try {
                const fw = { at: new Date().toISOString(), framework: 'mindcraft',
                    survivalExecutorWired: !!resolveSurvivalExecutor(agent),
                    currentAction: agent.actions?.currentActionLabel || '',
                    modes: (bot.modes?.getMiniDocs?.() || '').split('\n').filter(l => l.includes('(ON)')).map(l => l.replace(/^- |\(ON\)/g, '').trim()),
                    survivalModesActive: bot.entity ? evaluateSurvivalModes(snapshotFromBot(bot)).map(m => m.id) : [] };
                fs.writeFileSync(path.join(dir, 'mindcraft-state.json.tmp'), JSON.stringify(fw));
                fs.renameSync(path.join(dir, 'mindcraft-state.json.tmp'), path.join(dir, 'mindcraft-state.json'));
            } catch {}
        }, 5000);
        return;
    }
    bot.once('spawn', () => {
        try { prismarineViewer.mineflayer(bot, { port: Number(process.env.VIEWER_PORT || 3007), firstPerson: true, viewDistance: 5 }); } catch (e) { console.log('[overlay] viewer', e.message); }
        setInterval(() => { // HUD/status + state.json for planner/audit/brain-log
            try {
                const inv = {}; for (const i of bot.inventory.items()) inv[i.name] = (inv[i.name] || 0) + i.count;
                const off = bot.inventory.slots[45];
                const state = { at: new Date().toISOString(), framework: 'mindcraft', hp: bot.health, food: bot.food,
                    pos: bot.entity?.position ? [bot.entity.position.x, bot.entity.position.y, bot.entity.position.z].map(n => Math.round(n)) : null,
                    timeOfDay: bot.time?.timeOfDay ?? null, nightRisk: nightRiskCalc(bot.time?.timeOfDay ?? 0),
                    foodReserve: foodReserve(bot), offhand: off ? { name: off.name, count: off.count, ...offhandDecision(bot) } : { name: null, purpose: '空' },
                    goal: agent.self_prompter?.prompt || '', currentAction: agent.actions?.currentActionLabel || '',
                    taskCommit: { current: agent.actions?.executing ? { label: agent.actions.currentActionLabel } : null },
                    inventory: inv,
                    survivalExecutorWired: !!resolveSurvivalExecutor(agent),
                    survivalModesActive: evaluateSurvivalModes(snapshotFromBot(bot,
                        { nightMustShelter: nightRiskCalc(bot.time?.timeOfDay ?? 0).mustShelter,
                          extra: { offhandMismatch: (() => { const d = offhandDecision(bot);
                              return !!d && bot.inventory.slots[45]?.name !== d.name; })() } }))
                        .map(m => m.id) };
                bot.museGoal = `Muse 全成就挑戰｜${state.goal || state.currentAction || '生存推進'}`;
                bot.museOffhand = state.offhand;
                fs.writeFileSync(path.join(dir, 'state.json.tmp'), JSON.stringify(state));
                fs.renameSync(path.join(dir, 'state.json.tmp'), path.join(dir, 'state.json'));
            } catch {}
        }, 5000);
        setInterval(async () => { // eat + offhand reflex (no auto-eat plugin)
            try {
                if (bot.food <= 14) { const f = bot.inventory.items().find(i => COOKED.includes(i.name)); if (f) { await bot.equip(f, 'hand'); await bot.consume(); } }
                const dec = offhandDecision(bot);
                if (dec && bot.inventory.slots[45]?.name !== dec.name) { const it = bot.inventory.items().find(i => i.name === dec.name); if (it) await bot.equip(it, 'off-hand'); }
            } catch {}
        }, 3000);
        // plan-queue / adopted-queue: Muse planner & danmaku reviewer upstream.
        // Tasks become Mindcraft self-prompter goals; never raw code execution.
        let lastPlan = '';
        setInterval(() => {
            for (const file of ['adopted-queue.json', 'plan-queue.json']) {
                try {
                    const raw = fs.readFileSync(path.join(dir, file), 'utf8');
                    if (raw === lastPlan) continue;
                    const plan = JSON.parse(raw);
                    const label = plan.tasks?.[0]?.label || plan.tasks?.[0]?.id;
                    if (label && !agent.actions.executing) { lastPlan = raw; agent.self_prompter.start(String(label)); }
                } catch {}
            }
        }, 5000);
    });
}
