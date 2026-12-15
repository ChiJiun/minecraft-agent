// Survival skill registry: the monolith bot.js SKILLS/BLOCKS43 whitelist
// (45 ids) plus the fleeOrFight reflex, exposed as Mindcraft commands.
//
// Honesty contract: this module contains NO skill implementations. A
// command only runs when an executor is injected (agent.survivalExecutor,
// agent.bot.survivalExecutor, or dispatchSurvivalSkill's 2nd argument) --
// e.g. a future adapter forwarding to bot.js PLAN_TASKS. Without one,
// perform()/dispatch returns status 'not_wired' and executes nothing.
// Verification is likewise explicit: with before/after snapshots the
// declared delta is checked; without them the result is 'unverified',
// and skills whose bot.js runner verifies with `() => true` are marked
// verify.kind === 'executorReported' (weak) instead of inventing a delta.

import { SKILL_INTENT } from '../intent.js';

// Death #69 helpers. A snapshot may carry water state top-level
// (snapshotFromBot) or under flags (hand-built / executor snapshots);
// treat any of them as in-water so night_shelter never fires mid-swim.
export function isInWaterSnapshot(s = {}) {
    return !!(s.inWater || s.headInWater || s.flags?.inWater);
}
// Dusk + in water + not sheltered: water_escape owns the bot until it is
// ashore, and this flag tells the executor to seal shelter immediately
// on landing instead of waiting for the next night_shelter tick.
export function duskShoreSealOf(s = {}) {
    if (typeof s.duskShoreSeal === 'boolean') return s.duskShoreSeal;
    if (typeof s.flags?.duskShoreSeal === 'boolean') return s.flags.duskShoreSeal;
    return !!(s.nightMustShelter && isInWaterSnapshot(s) && !s.flags?.sheltered);
}
// Strategy rotation hint for this dispatch (death #69): the breaker's
// nextStrategy advances on every consecutive failure; without a breaker
// (direct dispatch) fall back to the first strategy. The executor
// receives it as args.strategy / ctx.strategy / ctx.nextStrategy.
function strategyHintFor(id, ctx = {}) {
    if (ctx.strategy || ctx.nextStrategy) return ctx.strategy || ctx.nextStrategy;
    const def = SKILL_INTENT[id];
    if (!def?.strategies?.length) return null;
    try {
        return ctx.agent?.actions?.breaker?.check(ctx.strategyKey || id,
            { lifesaving: !!def.lifesaving, strategies: def.strategies })?.nextStrategy
            || def.strategies[0];
    } catch { return def.strategies[0]; }
}

const LOGS = ['*_log'];
const PLANKS = ['*_planks'];
const COOKED = ['cooked_beef', 'cooked_porkchop', 'cooked_chicken', 'cooked_mutton',
    'cooked_rabbit', 'cooked_cod', 'cooked_salmon', 'bread', 'baked_potato'];
const RAW_FOOD = ['beef', 'porkchop', 'chicken', 'mutton', 'rabbit', 'cod', 'salmon'];
const PICKAXES = ['wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'netherite_pickaxe'];
const STONE_PICK_PLUS = ['stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'netherite_pickaxe'];
const WEAPONS = ['iron_sword', 'stone_sword', 'wooden_sword', 'iron_axe', 'stone_axe', 'wooden_axe'];
const FUEL = ['coal', 'charcoal', ...LOGS, ...PLANKS];
const BLOCKS = ['cobblestone', 'cobbled_deepslate', 'dirt', ...PLANKS];

// verify-delta shorthands. Item entries may be '*_suffix' patterns.
const V = {
    inc: items => ({ kind: 'inventoryIncrease', items }),
    dec: items => ({ kind: 'inventoryDecrease', items }),
    flag: flag => ({ kind: 'flagTrue', flag }),
    flagFalse: flag => ({ kind: 'flagFalse', flag }),
    any: (...of) => ({ kind: 'anyOf', of }),
    fieldInc: field => ({ kind: 'fieldIncrease', field }),
    posMoved: minDist => ({ kind: 'positionMoved', minDist }),
    weak: note => ({ kind: 'executorReported', weak: true, note }),
};
// machine-checkable precondition shorthands (text `requires` stays the
// human-readable source; anything not encoded here is reported unchecked)
const P = {
    any: (id, label, items) => ({ id, label, anyOf: items }),
    min: (id, label, items, count) => ({ id, label, anyOf: items, minCount: count }),
    health: min => ({ id: 'health', label: `hp>=${min}`, minHealth: min }),
    alive: () => ({ id: 'alive', label: 'alive (hp>0)', minHealth: 1 }),
};
const N = (def, min, max) => ({ name: 'count', default: def, min, max }); // bot.js PLAN_TASKS clamps

function S(id, label, requires, provides, verify, opts = {}) {
    return Object.freeze({
        id, command: '!' + id, label, requires, provides, verify,
        preconditions: Object.freeze([P.alive(), ...(opts.pre || [])]),
        arg: opts.arg || null, // null = no count argument, executor default
        source: opts.source || 'bot.js SKILLS+PLAN_TASKS',
    });
}

// label/requires/provides copied from bot.js SKILLS; verify mirrors the
// PLAN_TASKS runner predicate where one exists (weak = runner used true).
export const SURVIVAL_SKILLS = Object.freeze([
    S('gatherWood', '砍樹取得原木', '附近有樹', '原木', V.inc(LOGS), { arg: N(6, 1, 16) }),
    S('craftChain', '合成工具鏈', '原木/木板/鵝卵石', '工具與工作台',
        V.inc(['wooden_pickaxe', 'stone_pickaxe', 'stone_sword', 'furnace', 'crafting_table'])),
    S('mineStone', '挖石取得鵝卵石', '木鎬以上', '鵝卵石', V.inc(['cobblestone', 'cobbled_deepslate']),
        { arg: N(11, 1, 32), pre: [P.any('pickaxe', 'pickaxe', PICKAXES)] }),
    S('huntFood', '狩獵成年動物', '附近有成年動物且留種畜', '生肉/食物進帳', V.inc([...RAW_FOOD, ...COOKED]),
        { pre: [P.any('weapon', 'weapon', WEAPONS)] }),
    S('collectFood', '收集食物至身上8+箱子16', '白天安全或庇護內烹飪存箱', '熟食身上8+箱子16(狩獵/釣魚/採集/農耕/畜牧/烹飪/存箱)',
        V.any(V.inc(COOKED), V.flag('farm'), V.flag('animalPen'))),
    S('getWoolBed', '取得羊毛做床', '羊或羊毛3+木板3', '床與重生點', V.inc(['*_wool', '*_bed'])),
    S('cookFood', '烹飪生食', '熔爐+生肉+燃料', '熟食', V.inc(COOKED),
        { pre: [P.any('raw_food', 'raw_food', RAW_FOOD), P.any('fuel', 'fuel', FUEL)] }),
    S('mineIron', '挖露天鐵礦', '石鎬+露天鐵礦', '生鐵', V.inc(['raw_iron']),
        { arg: N(6, 1, 16), pre: [P.any('stone_pickaxe+', 'stone_pickaxe+', STONE_PICK_PLUS)] }),
    S('smeltIron', '冶煉生鐵', '熔爐+生鐵+燃料', '鐵錠', V.inc(['iron_ingot']),
        { pre: [P.any('raw_iron', 'raw_iron', ['raw_iron']), P.any('fuel', 'fuel', FUEL)] }),
    S('craftIronGear', '合成鐵器(盾優先)', '鐵錠+木棍/木板', '鐵鎬/鐵劍/盾',
        V.inc(['iron_pickaxe', 'iron_sword', 'shield', 'iron_chestplate', 'iron_leggings', 'iron_boots', 'iron_helmet']),
        { pre: [P.any('iron_ingot', 'iron_ingot', ['iron_ingot'])] }),
    S('escapeEnclosed', '離開封閉空間', '白天', '離開封閉空間', V.flagFalse('enclosed')),
    S('nightShelter', '封洞/庇護過夜', '方塊或天然掩體', '安全過夜', V.flag('sheltered')),
    S('explore', '探索新地形', '白天', '新地形資訊', V.posMoved(10), { arg: N(45, 10, 80) }),
    S('staircaseMine', '階梯礦道挖礦', '石鎬+食物+火把', '地下鐵礦/煤炭', V.inc(['raw_iron', 'iron_ingot']),
        { pre: [P.any('pickaxe', 'pickaxe', PICKAXES)] }),
    S('farmStart', '建立小麥農場', '種子+鋤+水邊泥土', '小麥農場', V.flag('farm')),
    S('animalPen', '建造動物圈', '柵欄12+', '動物圈', V.flag('animalPen'),
        { pre: [P.min('fence12', 'fence>=12', ['*_fence'], 12)] }),
    S('treehouse', '建造樹屋平台', '木板40+', '樹屋平台主結構', V.flag('treehouse'),
        { pre: [P.min('planks40', 'planks>=40', PLANKS, 40)] }),
    S('organizeInventory', '整理背包與快捷欄', '背包有物品', '盔甲穿戴+快捷欄配置+堆疊整理+箱子存取', V.flag('hotbarOk')),
    S('farmCycle', '農場收割重種', '農場+成熟作物', '收割+重種+食物',
        V.inc(['wheat', 'carrot', 'potato', 'beetroot', 'wheat_seeds', 'beetroot_seeds', ...COOKED])),
    S('breedAnimals', '繁殖種畜', '同種動物2隻+飼料', '繁殖幼體', V.fieldInc('babyAnimals')),
    S('tradeVillager', '與村民交易', '村民+綠寶石或交易物', '村民交易物資',
        V.weak('bot.js runner verify is () => true; no delta defined')),
    S('enchantGear', '附魔裝備', '附魔台+青金石+經驗等級', '附魔裝備',
        V.weak('bot.js runner verify is () => true; no delta defined')),
    S('mineCoal', '挖煤做燃料/火把', '石鎬+露天煤礦', '煤炭燃料/火把', V.inc(['coal']),
        { arg: N(6, 1, 16), pre: [P.any('pickaxe', 'pickaxe', PICKAXES)] }),
    S('placeTorch', '放置火把照明', '火把或煤+木棍', '照明',
        V.weak('bot.js runner verify is () => true; placed-torch delta not tracked')),
    S('collectSeeds', '採集小麥種子', '草叢', '小麥種子', V.inc(['wheat_seeds']), { arg: N(12, 12, 16) }),
    S('buildNetherPortal', '建造地獄門框', '黑曜石10+打火石', '地獄門框', V.dec(['obsidian']),
        { pre: [P.min('obsidian10', 'obsidian>=10', ['obsidian'], 10)] }),
    S('unstuck', '脫困回地表', '被困/地下', '脫困回地表', V.any(V.flag('onSurface'), { kind: 'yAtLeast', y: 62 })),
    S('returnBase', '回到基地', '基地/床座標記憶', '回到基地', V.flag('atBase')),
    S('pillarUp', '柱高脫困/瞭望', '墊高方塊', '柱高脫困/瞭望',
        V.weak('bot.js runner verify is () => true; height delta not tracked'),
        { arg: N(6, 1, 12), pre: [P.any('blocks', 'pillar blocks', BLOCKS)] }),
    S('bridgeSneak', '潛行搭橋前進', '方塊+安全血量', '潛行搭橋前進',
        V.weak('bot.js runner verify is () => true; crossing delta not tracked'),
        { arg: N(6, 1, 16), pre: [P.any('blocks', 'bridge blocks', BLOCKS), P.health(12)] }),
    S('scanVillage', '掃描村莊錨點', '村莊附近', '村民/工作站/床座標記憶', V.flag('village')),
    S('farmAutomation', '農場照明圍欄檢查後收割', '農場', '照明+圍欄檢查後收割',
        V.weak('bot.js runner verify is () => true; no delta defined')),
    S('dragonFight', '終界龍戰鬥', '弓+箭32+緩降+hp18', '終界龍戰鬥（門檻未達拒絕）',
        V.weak('bot.js runner verify is () => true; threshold gate lives in executor'),
        { pre: [P.any('bow', 'bow', ['bow']), P.min('arrows32', 'arrow>=32', ['arrow'], 32), P.health(18)] }),
    S('eat', '進食回復飽食', '背包有食物', '飽食回復', V.any(V.fieldInc('food'), { kind: 'fieldAtLeast', field: 'food', value: 18 }),
        { pre: [P.any('food', 'food', [...COOKED, ...RAW_FOOD])] }),
    S('sleep', '睡床跳夜設重生', '床可達+夜晚', '跳夜+重生點', V.flag('slept')),
    S('collectDrops', '撿拾附近掉落物', '附近有掉落物', '撿拾掉落物進背包',
        V.weak('bot.js runner verify is () => true; pickup delta not tracked'), { arg: N(14, 4, 24) }),
    S('equipArmor', '穿戴最佳盔甲+副手盾', '背包有盔甲/盾', '穿戴最佳盔甲+副手盾', V.flag('armorOptimal')),
    S('discardJunk', '丟棄過量垃圾', '背包有過量垃圾', '釋放背包空間',
        V.weak('bot.js runner verify is () => true; freed-slot delta not tracked')),
    S('chestStore', '箱子存貴重/取備份', '基地箱子可達', '存貴重/取備份',
        V.any(V.flag('chestKnown'), { kind: 'fieldDecrease', field: 'foodDeficitScore' },
            { kind: 'fieldDecrease', field: 'storageExcess' })),
    S('escapeWater', '游出水面/上岸', '在水中', '游出水面/上岸', V.flagFalse('inWater')),
    S('scanSurroundings', '掃描周遭實體/方塊', '無', '周遭實體/方塊掃描記憶', V.flag('lastScan')),
    S('returnBed', '回到床邊', '床座標記憶', '回到床邊', V.flag('atBed')),
    S('sealShelter', '封閉庇護所', '墊高方塊', '封閉庇護所', V.flag('sheltered'),
        { pre: [P.any('blocks', 'seal blocks', BLOCKS)] }),
    S('craftTorches', '合成火把補給', '煤/木炭+木棍', '火把補給', V.inc(['torch']),
        { arg: N(16, 4, 64), pre: [P.any('coal_or_charcoal', 'coal_or_charcoal', ['coal', 'charcoal'])] }),
    S('starterBase', '建造封閉小屋基地', '白天+hp>=12+石工具', '封閉小屋/門/床/工作台/熔爐/箱子/火把/食物備份',
        V.flag('starterBaseDone'), { pre: [P.health(12)] }),
    // Reflex in bot.js (not in SKILLS/BLOCKS43); registered so modes and
    // the planner can dispatch it through the same whitelist.
    S('fleeOrFight', '戰鬥保命:迎戰或逃跑', '敵對接近', '脫離敵對威脅', V.flag('hostileCleared'),
        { source: 'bot.js fleeOrFight reflex' }),
]);

export const SURVIVAL_SKILL_MAP = Object.freeze(
    Object.fromEntries(SURVIVAL_SKILLS.map(s => [s.id, s])));
export function getSurvivalSkill(id) { return SURVIVAL_SKILL_MAP[id] || null; }

// ---- snapshots / delta verification (pure) ----
// snapshot: { inventory:{name:count}, health, food, oxygen, pos:[x,y,z],
//             flags:{...}, babyAnimals, foodDeficitScore, storageExcess, ... }
function countMatching(inventory, patterns) {
    let total = 0;
    for (const [name, count] of Object.entries(inventory || {})) {
        if (patterns.some(p => p.startsWith('*_') ? name.endsWith(p.slice(1)) : name === p))
            total += count || 0;
    }
    return total;
}
export function inventoryDelta(before, after) {
    const delta = {};
    const keys = new Set([...Object.keys(before?.inventory || {}), ...Object.keys(after?.inventory || {})]);
    for (const k of keys) {
        const d = (after?.inventory?.[k] || 0) - (before?.inventory?.[k] || 0);
        if (d !== 0) delta[k] = d;
    }
    return delta;
}
// -> { verified: true|false|null, kind, detail }  (null = cannot verify)
export function verifyDelta(verify, before, after) {
    if (!verify || verify.kind === 'executorReported')
        return { verified: null, kind: verify?.kind || 'none', detail: verify?.note || 'no delta defined' };
    if (!before || !after)
        return { verified: null, kind: verify.kind, detail: 'missing before/after snapshot' };
    switch (verify.kind) {
        case 'inventoryIncrease':
        case 'inventoryDecrease': {
            const d = countMatching(after.inventory, verify.items) - countMatching(before.inventory, verify.items);
            const ok = verify.kind === 'inventoryIncrease' ? d > 0 : d < 0;
            return { verified: ok, kind: verify.kind, detail: `${verify.items.join('|')} delta=${d}` };
        }
        case 'flagTrue': return { verified: !!after.flags?.[verify.flag], kind: verify.kind, detail: `flags.${verify.flag}=${!!after.flags?.[verify.flag]}` };
        case 'flagFalse': return { verified: !after.flags?.[verify.flag], kind: verify.kind, detail: `flags.${verify.flag}=${!!after.flags?.[verify.flag]}` };
        case 'fieldIncrease': case 'fieldDecrease': {
            const d = (after[verify.field] ?? 0) - (before[verify.field] ?? 0);
            return { verified: verify.kind === 'fieldIncrease' ? d > 0 : d < 0, kind: verify.kind, detail: `${verify.field} delta=${d}` };
        }
        case 'fieldAtLeast':
            return { verified: (after[verify.field] ?? 0) >= verify.value, kind: verify.kind, detail: `${verify.field}=${after[verify.field]}` };
        case 'yAtLeast':
            return { verified: (after.pos?.[1] ?? -Infinity) >= verify.y, kind: verify.kind, detail: `y=${after.pos?.[1]}` };
        case 'positionMoved': {
            if (!before.pos || !after.pos) return { verified: null, kind: verify.kind, detail: 'missing pos' };
            const d = Math.hypot(after.pos[0] - before.pos[0], after.pos[2] - before.pos[2]);
            return { verified: d >= verify.minDist, kind: verify.kind, detail: `moved=${d.toFixed(1)}` };
        }
        case 'anyOf': {
            const parts = verify.of.map(v => verifyDelta(v, before, after));
            const verified = parts.some(p => p.verified === true) ? true
                : parts.every(p => p.verified === false) ? false : null;
            return { verified, kind: verify.kind, detail: parts.map(p => p.detail).join('; ') };
        }
        default: return { verified: null, kind: verify.kind, detail: 'unknown verify kind' };
    }
}
// -> { ok: true|false|null, missing:[ids], unchecked:[labels] }
// ok=null when no snapshot: preconditions were not checked, not passed.
export function checkPreconditions(skill, snapshot) {
    const unchecked = skill.requires && skill.requires !== '無' ? [skill.requires] : [];
    if (!snapshot) return { ok: null, missing: [], unchecked };
    const missing = [];
    for (const pre of skill.preconditions) {
        if (pre.minHealth != null && !(snapshot.health >= pre.minHealth)) missing.push(pre.id);
        else if (pre.anyOf && countMatching(snapshot.inventory, pre.anyOf) < (pre.minCount || 1)) missing.push(pre.id);
    }
    return { ok: missing.length === 0, missing, unchecked };
}
export function clampSkillArgs(skill, args = {}) {
    const out = { ...args };
    if (skill.arg) {
        const n = Number(args[skill.arg.name] ?? args.n ?? skill.arg.default);
        out[skill.arg.name] = Number.isFinite(n)
            ? Math.min(skill.arg.max, Math.max(skill.arg.min, Math.round(n))) : skill.arg.default;
    }
    return out;
}

// ---- dispatch (executor injected; nothing runs without one) ----
// executor: async (skillId, args, ctx) => boolean|any, or { [skillId]: fn }
// ctx: { agent?, args?, snapshotBefore?, snapshotAfter?, getSnapshot? }
export async function dispatchSurvivalSkill(id, executor, ctx = {}) {
    const skill = getSurvivalSkill(id);
    if (!skill) return { ok: false, status: 'unknown_skill', skillId: id, executed: false, verified: null };
    const fn = typeof executor === 'function' ? executor : executor?.[id];
    const strategy = strategyHintFor(id, ctx);
    if (typeof fn !== 'function')
        return { ok: false, status: 'not_wired', skillId: id, label: skill.label, executed: false, verified: null,
            strategy, nextStrategy: strategy, duskShoreSeal: ctx.duskShoreSeal ?? false,
            message: `NOT_WIRED: no survival executor injected for ${id}; skill not executed.` };
    const args = clampSkillArgs(skill, ctx.args || {});
    if (strategy) args.strategy = strategy;
    const before = ctx.snapshotBefore || (ctx.getSnapshot ? await ctx.getSnapshot() : null);
    // Death #69: dusk + in water -> executor seals on landing. Derived
    // from the before-snapshot so mode/plan/command dispatches all carry
    // it without each caller remembering to set the flag.
    const duskShoreSeal = ctx.duskShoreSeal ?? (before ? duskShoreSealOf(before) : false);
    if (duskShoreSeal) args.duskShoreSeal = true;
    const pre = checkPreconditions(skill, before);
    if (pre.ok === false)
        return { ok: false, status: 'precondition_failed', skillId: id, label: skill.label,
            executed: false, verified: null, missing: pre.missing, unchecked: pre.unchecked,
            strategy, nextStrategy: strategy, duskShoreSeal };
    let result;
    try {
        // INTENT_V1: a hung executor must not hold the slot forever even
        // when dispatch is called outside ActionManager's deadline.
        const run = Promise.resolve().then(() => fn(id, args,
            { ...ctx, skill, strategy, nextStrategy: strategy, duskShoreSeal }));
        run.catch(() => {}); // zombie rejection must not crash the process
        result = ctx.timeoutMs > 0
            ? await Promise.race([run, new Promise((_, rej) =>
                setTimeout(() => rej(new Error('EXECUTOR_TIMEOUT')), ctx.timeoutMs))])
            : await run;
    } catch (e) {
        const timedOut = String(e?.message || e) === 'EXECUTOR_TIMEOUT';
        return { ok: false, status: timedOut ? 'executor_timeout' : 'executor_failed',
            skillId: id, label: skill.label,
            executed: true, verified: null, error: String(e?.message || e),
            strategy, nextStrategy: strategy, duskShoreSeal };
    }
    const after = ctx.snapshotAfter || (ctx.getSnapshot ? await ctx.getSnapshot() : null);
    const check = verifyDelta(skill.verify, before, after);
    const delta = before && after ? inventoryDelta(before, after) : null;
    if (result === false)
        return { ok: false, status: 'executor_failed', skillId: id, label: skill.label,
            executed: true, verified: check.verified, verify: check, delta,
            strategy, nextStrategy: strategy, duskShoreSeal };
    if (check.verified === false)
        return { ok: false, status: 'verify_failed', skillId: id, label: skill.label,
            executed: true, verified: false, verify: check, delta,
            strategy, nextStrategy: strategy, duskShoreSeal };
    return { ok: true, status: check.verified === true ? 'ok' : 'unverified', skillId: id,
        label: skill.label, executed: true, verified: check.verified, verify: check, delta,
        unchecked: pre.unchecked, strategy, nextStrategy: strategy, duskShoreSeal };
}

export function resolveSurvivalExecutor(agent) {
    return agent?.survivalExecutor || agent?.bot?.survivalExecutor || null;
}
export function setSurvivalExecutor(agent, executor) {
    if (agent) agent.survivalExecutor = executor;
    if (agent?.bot) agent.bot.survivalExecutor = executor;
    return executor;
}

// Mindcraft command objects (commands/index.js shape). perform() routes
// through agent.actions.runAction when available so modes can interrupt,
// and reports NOT_WIRED verbatim instead of claiming success.
export const survivalList = SURVIVAL_SKILLS.map(skill => ({
    name: skill.command,
    description: `[survival] ${skill.label}. Requires: ${skill.requires}. Provides: ${skill.provides}.`
        + ' Runs only via injected survival executor; otherwise reports NOT_WIRED.',
    ...(skill.arg ? { params: { count: { type: 'int',
        description: `Target count (${skill.arg.min}-${skill.arg.max}, default ${skill.arg.default}).`,
        domain: [skill.arg.min, skill.arg.max, '[]'] } } } : {}),
    perform: async function (agent, count) {
        const executor = resolveSurvivalExecutor(agent);
        const ctx = { agent, args: skill.arg ? { count } : {},
            getSnapshot: agent?.bot ? () => snapshotFromBot(agent.bot) : null };
        let outcome = { status: 'superseded', executed: false, verified: false, message: 'superseded/deduped reflex' };
        const run = async (ictx) => { outcome = await dispatchSurvivalSkill(skill.id, executor, { ...ctx, token: ictx?.token }); return outcome; };
        if (agent?.actions?.enqueue && executor)
            // INTENT_V1: numeric priority/protected/timeout come from
            // SKILL_INTENT; a command can no longer preempt protected
            // lifesaving work by being labelled 'reflex'.
            await agent.actions.enqueue(`action:${skill.id}`, run, { skillId: skill.id });
        else if (agent?.actions?.runAction && executor)
            await agent.actions.runAction(`action:${skill.id}`, run);
        else await run();
        return `survival ${skill.id}: status=${outcome.status} executed=${outcome.executed}`
            + ` verified=${outcome.verified}`
            + (outcome.strategy ? ` strategy=${outcome.strategy}` : '')
            + (outcome.duskShoreSeal ? ' duskShoreSeal=true' : '')
            + (outcome.message ? ` ${outcome.message}` : '')
            + (outcome.missing ? ` missing=${outcome.missing.join(',')}` : '')
            + (outcome.verify ? ` verify=${outcome.verify.detail}` : '');
    },
}));

// ---- reflex modes (priority order mirrors bot.js MODES; offhand and
// anti-circle added from bot.js OFFHAND_V1 / 防繞圈 watchdog) ----
// `when(snapshot)` is pure; fields are those of snapshotFromBot plus
// watchdog-supplied stuckSeconds/netDisplacement/pathLength/yawTurns.
function mode(id, priority, label, trigger, skillId, interrupts, when) {
    return Object.freeze({ id, name: 'surv_' + id, priority, label, trigger,
        skillId, command: '!' + skillId, interrupts, on: true, when,
        description: `[survival reflex p${priority}] ${label}: ${trigger} -> !${skillId}.`
            + ' Inert until a survival executor is injected.' });
}
export const SURVIVAL_MODES = Object.freeze([
    // INTENT_V1 priorities: water_escape (98, protected) outranks combat
    // (96); combat/hunger/night triggers are suppressed while the head is
    // in water so they cannot fight the escape (death #59).
    // Death #69: night_shelter does not fire at all while in water (any
    // depth, not just head-submerged) -- sealing mid-swim is impossible
    // and fighting the escape drowns the bot. At dusk (mustShelter) any
    // in-water state instead triggers water_escape at top priority, and
    // the snapshot's duskShoreSeal flag tells the executor to seal the
    // moment it lands; night_shelter takes over on the first dry tick.
    mode('water_escape', 98, '逃水', 'oxygen<=16 or head in water, or dusk mustShelter while in water', 'escapeWater', ['all'],
        s => !!s.headInWater || (isInWaterSnapshot(s) && (s.oxygen ?? 20) <= 16)
            || (!!s.nightMustShelter && isInWaterSnapshot(s) && !s.flags?.sheltered)),
    mode('self_preservation', 96, '戰鬥保命', 'hp<=12 or hostile<=12 (not while drowning)', 'fleeOrFight', ['all'],
        s => !s.headInWater && (s.health <= 12 || (s.hostileDist != null && s.hostileDist <= 12 && (!s.enclosed || s.hostileDist <= 4)))),
    mode('night_shelter', 90, '夜間庇護', 'night spawn risk (mustShelter), only once ashore', 'nightShelter', ['all'],
        s => !!s.nightMustShelter && !s.flags?.sheltered && !isInWaterSnapshot(s)),
    mode('cowardice', 85, '拉距避敵', 'creeper<=10 or skeleton<=16 without shield', 'fleeOrFight', ['all'],
        s => (!s.enclosed || (s.creeperDist != null && s.creeperDist <= 4))
            && ((s.creeperDist != null && s.creeperDist <= 10)
            || (s.skeletonDist != null && s.skeletonDist <= 16 && !s.inventory?.shield))),
    mode('hunger', 80, '進食', 'food<=12, or hp<18 with cooked food (not in water)', 'eat', ['all'],
        s => !s.inWater && (s.food <= 12 || (s.health < 18 && countMatching(s.inventory, COOKED) > 0))),
    mode('anti_circle', 70, '防繞圈', '20s net<2 but path>6 or yaw>2 turns (watchdog fields)', 'unstuck', ['all'],
        s => (s.stuckSeconds ?? 0) >= 20 && (s.netDisplacement ?? Infinity) < 2
            && ((s.pathLength ?? 0) > 6 || (s.yawTurns ?? 0) > 2)),
    mode('food_reserve', 60, '食物儲備', 'cooked deficit and daytime safe', 'collectFood', [],
        s => (s.foodDeficit ?? 0) > 0 && !s.nightMustShelter && s.health >= 12),
    mode('item_collecting', 50, '撿拾掉落物', 'drops within 16', 'collectDrops', ['action:followPlayer'],
        s => !!s.dropsNear),
    mode('offhand', 40, '副手情境切換', 'offhand decision differs from equipped', 'equipArmor', [],
        s => !!s.offhandMismatch),
]);
export function evaluateSurvivalModes(snapshot = {}) {
    return SURVIVAL_MODES.filter(m => { try { return !!m.when(snapshot); } catch { return false; } });
}

// Defensive bot -> snapshot (no mineflayer import; works on plain fakes).
const HOSTILES = ['zombie', 'skeleton', 'spider', 'creeper', 'drowned', 'husk', 'stray',
    'witch', 'enderman', 'slime', 'phantom', 'pillager', 'vindicator', 'blaze', 'ghast'];
export function snapshotFromBot(bot, opts = {}) {
    const inventory = {};
    try {
        for (const i of bot.inventory.items()) inventory[i.name] = (inventory[i.name] || 0) + i.count;
        const off = bot.inventory.slots?.[45];
        if (off) inventory[off.name] = (inventory[off.name] || 0) + off.count;
    } catch {}
    const pos = bot.entity?.position
        ? [bot.entity.position.x, bot.entity.position.y, bot.entity.position.z] : null;
    const blockName = dy => { try { return bot.blockAt(bot.entity.position.offset(0, dy, 0))?.name; } catch { return null; } };
    const head = blockName(1), feet = blockName(0);
    // INTENT_V1: single pass over entities (was one full scan per query:
    // hostile/creeper/skeleton/item = 4 scans per snapshot, x9 modes).
    const nearestByName = {};
    try {
        if (bot.entity) for (const e of Object.values(bot.entities || {})) {
            if (!e?.position || !e.name) continue;
            const d = e.position.distanceTo(bot.entity.position);
            if (nearestByName[e.name] == null || d < nearestByName[e.name]) nearestByName[e.name] = d;
        }
    } catch {}
    const nearest = names => {
        let best = null;
        for (const n of names) {
            const d = nearestByName[n];
            if (d != null && (best == null || d < best)) best = d;
        }
        return best;
    };
    const tod = bot.time?.timeOfDay ?? null;
    // Approx of overlay nightRiskCalc (clear weather): spawn 13188-22812,
    // mustShelter also within 60s (1200 ticks) before spawn. Callers with
    // weather data pass opts.nightMustShelter to override.
    const nightApprox = tod != null && ((tod >= 13188 - 1200 && tod <= 22812));
    let enclosed = false;
    try { const pp = bot.entity.position.floored(); let sides = 0;
        for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
            const a = bot.blockAt(pp.offset(dx, 0, dz)), b = bot.blockAt(pp.offset(dx, 1, dz));
            if (a?.boundingBox === 'block' && b?.boundingBox === 'block') sides++;
        } enclosed = sides >= 3; } catch {}
    const inWater = head === 'water' || feet === 'water';
    const nightMustShelter = opts.nightMustShelter ?? nightApprox;
    const sheltered = !!(opts.flags?.sheltered ?? bot.museSheltered ?? bot.duetSheltered);
    // Death #69: dusk + in water + unsheltered -> seal on landing. Carried
    // top-level and under flags so executors reading either shape see it;
    // opts.duskShoreSeal overrides the derivation.
    const duskShoreSeal = opts.duskShoreSeal ?? !!(nightMustShelter && inWater && !sheltered);
    return {
        inventory, health: bot.health ?? 20, food: bot.food ?? 20,
        oxygen: bot.oxygenLevel ?? 20, pos, timeOfDay: tod,
        inWater, headInWater: head === 'water', duskShoreSeal,
        hostileDist: nearest(HOSTILES), creeperDist: nearest(['creeper']),
        skeletonDist: nearest(['skeleton', 'stray']),
        dropsNear: (nearest(['item']) ?? Infinity) <= 16,
        foodDeficit: Math.max(0, 8 - countMatching(inventory, COOKED)),
        offhandMismatch: !!opts.offhandMismatch,
        offhand: bot.inventory?.slots?.[45]?.name || null, enclosed,
        nightMustShelter,
        flags: { ...(opts.flags || {}), inWater, sheltered, duskShoreSeal },
        ...opts.extra,
    };
}
