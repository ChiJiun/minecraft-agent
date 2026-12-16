// Native flows on Mindcraft: livestream viewer/HUD state, food reserve,
// night-spawn risk, offhand, task commitment, plan/adopted/coder queue
// consumption, brain/audit log. NO setInterval parallel loops: agent.update
// calls tick() every 300ms; all work dispatch through ActionManager queue.
// Danmaku FIFO/reply/adoption routing runs in VM mc-harness; adopted queue
// is consumed here as native commands. Replay/traffic protection live in
// viewer/front services on the VM.
import fs from 'fs';
import path from 'path';
import { evaluateSurvivalModes, resolveSurvivalExecutor, snapshotFromBot, getSurvivalSkill, dispatchSurvivalSkill } from './commands/survival.js';
import { PRIORITY } from './intent.js';

const COOKED = ['cooked_beef','cooked_porkchop','cooked_chicken','cooked_mutton','cooked_rabbit','cooked_cod','cooked_salmon','bread','baked_potato'];
export function nightRiskCalc(tod, weather = 'clear') {
    const start = weather === 'thunder' ? 12648 : weather === 'rain' ? 12969 : 13188;
    const end = weather === 'thunder' ? 23352 : weather === 'rain' ? 23031 : 22812;
    const surfaceSpawn = tod >= start && tod <= end;
    const secondsToSpawn = surfaceSpawn ? 0 : Math.max(0, Math.round(((start - tod + 24000) % 24000) / 20));
    return { level: surfaceSpawn ? 'spawn' : secondsToSpawn < 90 ? 'return' : secondsToSpawn < 300 ? 'dusk' : 'safe', surfaceSpawn, secondsToSpawn, mustShelter: surfaceSpawn || secondsToSpawn < 60 }; // spawn tod = mechanism (A); 60s lead = safety-reflex parameter (C), bot.js nightRisk prices return ETA continuously for strategy
}
// FOOD_INFO_V1: no food-stock requirement number. Report carried stock
// facts (count, satiety value, sprint-block endurance) and continuous
// marginal/acquire value; chest stock lives in bot.js foodReserve().stock.
const FOOD_NUTRITION = { cooked_beef: [8, 12.8], cooked_porkchop: [8, 12.8], cooked_chicken: [6, 7.2], cooked_mutton: [6, 9.6], cooked_rabbit: [5, 6], cooked_cod: [5, 6], cooked_salmon: [6, 9.6], bread: [5, 6], baked_potato: [5, 6] };
export function foodReserve(bot) {
    const items = bot.inventory.items().filter(i => COOKED.includes(i.name));
    const carryCooked = items.reduce((a, i) => a + i.count, 0);
    const carryValue = +items.reduce((a, i) => a + (FOOD_NUTRITION[i.name][0] + FOOD_NUTRITION[i.name][1]) * i.count, 0).toFixed(1);
    const urgency = Math.max(0, (20 - (bot.food ?? 20)) * 0.45);
    const marginalValue = +((1 + urgency / 5) * Math.exp(-carryValue / 42)).toFixed(3);
    return { carryCooked, carryValue, carrySprintBlocks: Math.round(carryValue * 40),
        marginalValue, acquireScore: +(18 * marginalValue + Math.min(8, urgency)).toFixed(2),
        scarcityScore: +(16 * Math.exp(-carryValue / 36) + urgency).toFixed(2),
        note: 'food stock facts only; no quota, judge more stock by marginal value vs time/risk/slots' };
}
export function offhandDecision(bot) { // NO_HARDCODED_NUMBERS_V1: continuous scores from hp/food/hostile distance/light context; argmax only picks the physical offhand slot, no hp/food/distance admission thresholds
    const items = bot.inventory.items();
    const dists = Object.values(bot.entities || {}).filter(e => e && e.position && bot.entity && ['zombie','skeleton','spider','creeper','drowned'].includes(e.name)).map(e => e.position.distanceTo(bot.entity.position));
    const nearest = dists.length ? Math.min(...dists) : Infinity;
    const threat = Number.isFinite(nearest) ? 10 * Math.exp(-nearest / 12) : 0;
    const hpRisk = Math.max(0, 20 - (bot.health ?? 20)) / 2;
    const hungerRisk = Math.max(0, 18 - (bot.food ?? 20)) / 3;
    const night = nightRiskCalc(bot.time?.timeOfDay ?? 0).surfaceSpawn ? 2 : 0;
    const cands = [];
    if (items.some(i => i.name === 'totem_of_undying')) cands.push({ name: 'totem_of_undying', purpose: '保命', score: hpRisk * 1.6 + threat * 0.5 });
    if (items.some(i => i.name === 'shield')) cands.push({ name: 'shield', purpose: '格擋', score: threat + night + hpRisk * 0.3 });
    if (items.some(i => i.name === 'torch')) cands.push({ name: 'torch', purpose: '照明', score: 2.5 + night });
    const food = items.find(i => COOKED.includes(i.name));
    if (food) cands.push({ name: food.name, purpose: '回血', score: hpRisk + hungerRisk });
    cands.sort((a, b) => b.score - a.score);
    return cands[0] && cands[0].score > 0 ? cands[0] : null;
}

// FOOD_FIRST_ORDER_V1 (danmaku arch 2026-12-16): with no cooked food
// carried, the old food-first sort only knew collect/hunt/cook, so a
// plan [chestStore, eat, collectFood] was reordered to hunt first while
// starving with cooked food already in the chest, and wood/craft/mine
// tasks could sit ahead of retrieval. Rank the whole recovery chain:
// shore -> chest retrieval -> eat -> cook -> gather, all before
// non-food work; original order is preserved within each rank.
const FOOD_RECOVERY_RANK = { escapeWater: 0, chestStore: 1, eat: 2, cookFood: 3, collectFood: 4, huntFood: 5, farmCycle: 6, fish: 7 };
export function orderPlanTasks(tasks, { carryCooked = 0, hunger = 20 } = {}) {
    if (carryCooked > 0 && hunger > 6) return tasks;
    return tasks.map((t, i) => [t, i])
        .sort((a, b) => ((FOOD_RECOVERY_RANK[a[0].id] ?? 99) - (FOOD_RECOVERY_RANK[b[0].id] ?? 99)) || (a[1] - b[1]))
        .map(([t]) => t);
}

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }

export function attachOverlay(agent) {
    const bot = agent.bot;
    const dir = process.env.MUSE_BOT_DIR || process.cwd();
    const flows = {
        lastPublishAt: 0, lastQueueAt: 0, lastBrainAt: 0, lastHeartbeatAt: 0,
        seenPlans: new Set(),
        tick() {
            const now = Date.now();
            if (now - this.lastHeartbeatAt >= 2000) { this.lastHeartbeatAt = now; this.heartbeat(); }
            if (now - this.lastPublishAt >= 10000) { this.lastPublishAt = now; this.publish(); }
            if (now - this.lastQueueAt >= 2000) { this.lastQueueAt = now; this.consumeQueues(); }
            if (now - this.lastBrainAt >= 30000) { this.lastBrainAt = now; this.writeBrainAudit(); }
        },
        heartbeat() {
            try {
                const hb = { at: new Date().toISOString(), pid: process.pid,
                    action: agent.actions?.currentActionLabel || '',
                    queue: (agent.actions?.queue || []).map(q => q.actionLabel),
                    lag: agent.actions?.lagStats?.() || null,
                    running: agent.actions?.currentActionLabel || '',
                    zombies: agent.actions?._zombies?.size || 0,
                    hp: bot.health, food: bot.food, tod: bot.time?.timeOfDay ?? null,
                    pos: bot.entity ? [bot.entity.position.x, bot.entity.position.y, bot.entity.position.z] : null };
                const tmp = path.join(dir, 'mindcraft-heartbeat.json.tmp');
                fs.writeFileSync(tmp, JSON.stringify(hb)); fs.renameSync(tmp, path.join(dir, 'mindcraft-heartbeat.json'));
            } catch {}
        },
        publish() {
            try {
                if (!bot.entity) return;
                const dec = offhandDecision(bot);
                const off = bot.inventory.slots[45];
                const state = readJson(path.join(dir, 'state.json')) || {};
                const botMemory = readJson(path.join(dir, 'memory.json')) || {};
                agent.memory_bank?.syncSurvival(botMemory, state);
                const fw = { at: new Date().toISOString(), framework: 'mindcraft-native',
                    survivalExecutorWired: !!resolveSurvivalExecutor(agent),
                    currentAction: agent.actions?.currentActionLabel || '',
                    commitment: agent.actions?.commitment || null,
                    queue: (agent.actions?.queue || []).map(q => q.actionLabel),
                    pendingResume: (agent.actions?.pendingResume || []).map(p => p.label),
                    lag: agent.actions?.lagStats?.() || null,
                    audit: agent.actions?.audit || null,
                    foodReserve: foodReserve(bot),
                    nightRisk: nightRiskCalc(bot.time?.timeOfDay ?? 0),
                    offhand: off ? { name: off.name, count: off.count, purpose: dec?.purpose || '' } : { name: null, purpose: '空' },
                    modes: (bot.modes?.getMiniDocs?.() || '').split('\n').filter(l => l.includes('(ON)')).map(l => l.replace(/^- |\(ON\)/g, '').trim()),
                    survivalModesActive: evaluateSurvivalModes(snapshotFromBot(bot, {
                        nightMustShelter: nightRiskCalc(bot.time?.timeOfDay ?? 0).mustShelter,
                        offhandMismatch: !!dec && off?.name !== dec.name })).map(m => m.id) };
                bot.museOffhand = fw.offhand;
                bot.museGoal = bot.museGoal || '主線通關打龍｜全成就挑戰';
                const tmp = path.join(dir, 'mindcraft-state.json.tmp');
                fs.writeFileSync(tmp, JSON.stringify(fw));
                fs.renameSync(tmp, path.join(dir, 'mindcraft-state.json'));
                agent.memory_bank?.saveFile();
            } catch {}
        },
        consumeQueues() {
            // plan (planner/critic via VM harness LLM queue) + adopted
            // (danmaku FIFO adoption) + coder (newAction) -> native commands
            // through ActionManager single queue. Survival runtime still
            // owns safety gates inside each skill; commitment not overwritten
            // because enqueue waits for the current action boundary.
            for (const file of ['adopted-queue.json', 'plan-queue.json']) {
                const plan = readJson(path.join(dir, file));
                if (!plan?.id || this.seenPlans.has(plan.id) || !Array.isArray(plan.tasks)) continue;
                const ageMs = Date.now() - Date.parse(plan.createdAt || 0);
                if (!(ageMs > -300000 && ageMs < 2 * 3600 * 1000)) { this.seenPlans.add(plan.id); continue; }
                const nightSafe = ['sleep','cookFood','eat','placeTorch','nightShelter','sealShelter','equipArmor','discardJunk','craftTorches','escapeWater','smeltIron','craftChain','craftIronGear','staircaseMine','mineIron','chestStore','organizeInventory'];
                // NO_HARDCODED_NUMBERS_V1: defer per-task at spawn darkness, never hold the whole plan for one outdoor task; deferred ids are logged for dawn replanning
                const _mustShelter = nightRiskCalc(bot.time?.timeOfDay ?? 0).mustShelter && plan.priority !== 'urgent';
                const _deferred = _mustShelter ? plan.tasks.filter(t => !nightSafe.includes(t.id)).map(t => t.id) : [];
                if (_deferred.length) agent.actions._brain({ event: 'plan_tasks_deferred_night', planId: plan.id, deferred: _deferred });
                this.seenPlans.add(plan.id);
                if (this.seenPlans.size > 200) this.seenPlans = new Set([...this.seenPlans].slice(-100)); // bounded
                const _tasks = orderPlanTasks(_mustShelter ? plan.tasks.filter(t => nightSafe.includes(t.id)) : plan.tasks, { carryCooked: foodReserve(bot).carryCooked, hunger: bot.food ?? 20 }); // FOOD_FIRST_ORDER_V1
                for (const t of _tasks.slice(0, 6)) {
                    if (!getSurvivalSkill(t.id)) continue;
                    // INTENT_V1: planner/adopted intents go through
                    // dispatchSurvivalSkill (preconditions + delta verify;
                    // was a raw executor call bypassing both), and
                    // "urgent" maps to 70 -- it may preempt normal work
                    // but never protected lifesaving work.
                    const adopted = file === 'adopted-queue.json';
                    agent.actions.enqueue(`${adopted ? 'adopted' : 'plan'}:${t.id}`, async (ctx) => {
                        const executor = resolveSurvivalExecutor(agent);
                        if (!executor) return { ok: false, status: 'not_wired' };
                        return dispatchSurvivalSkill(t.id, executor,
                            { agent, args: { count: t.n }, token: ctx?.token,
                              getSnapshot: () => snapshotFromBot(bot) });
                    }, { skillId: t.id,
                         priority: plan.priority === 'urgent' ? PRIORITY.urgent_plan
                             : adopted ? PRIORITY.adopted : PRIORITY.plan,
                         onPreempt: 'requeue' });
                }
                agent.actions._brain({ event: 'plan_enqueued', planId: plan.id, file, tasks: plan.tasks.map(t => t.id) });
            }
            const coder = readJson(path.join(dir, 'coder-queue.json'));
            if (coder?.id && coder.code && !this.seenPlans.has('coder:' + coder.id)) {
                this.seenPlans.add('coder:' + coder.id);
                agent.actions.enqueue('newAction', async () => {
                    if (agent.survivalCoder) await agent.survivalCoder(coder.code, coder.timeoutMs);
                }, { priority: PRIORITY.coder, timeoutMs: (coder.timeoutMs || 120000) + 30000, onPreempt: 'drop' });
            }
        },
        writeBrainAudit() {
            try {
                const entry = { at: new Date().toISOString(), lag: agent.actions?.lagStats?.(),
                    audit: agent.actions?.audit, brain: (agent.actions?.brainLog || []).slice(-5),
                    hp: bot.health, food: bot.food, phase: nightRiskCalc(bot.time?.timeOfDay ?? 0).level };
                fs.appendFileSync(path.join(dir, 'brain-audit.jsonl'), JSON.stringify(entry) + '\n');
            } catch {}
        },
    };
    agent.nativeFlows = flows;
    console.log('[mindcraft] native flows attached (viewer/HUD/food/night/offhand/commitment/queues/brain-audit)');
}
