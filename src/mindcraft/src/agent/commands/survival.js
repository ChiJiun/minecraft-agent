// Survival skill registry: the monolith bot.js SKILLS/BLOCKS43 whitelist
// (46 ids) plus the fleeOrFight reflex, exposed as Mindcraft commands.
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
// AUDIT1725_RANGED_NO_FIRE_EVIDENCE_V1 (2026-12-19 audit-1725): mirror
// of bot.js rangedNoFireEvidenceDecision for the native surv_cowardice
// mode, which previously fired on skeletonDist<=16 alone and preempted
// gatherWood 9 times for one unreachable/no-LOS skeleton at 13-15.9
// blocks that never landed damage while fleeOrFight chose watch.
// Continuous evidence: observation time without damage (capped at time
// since last hit), hostile's own closing calm, hp margin, and firing
// geometry (no LOS / enclosed = no firing line; open near LOS = real
// line, far-edge LOS with no shots = non-acquisition). Fresh damage,
// closing, near LOS, low hp, or a fresh sighting collapse it. The mode
// trigger compares against the shared 0.62 reflex-hold engineering
// scale (AUDIT1325) so native mode, watchdog, and requestReflex agree
// before any layer kills a field task.
export function rangedNoFireEvidence1725(i = {}) {
    const ranged = ['skeleton', 'stray', 'pillager', 'witch', 'drowned'].includes(i.hostileName);
    if (!ranged) return { evidence: 0, factor: 1, geometry: 0, obsSecs: 0 };
    let obsSecs = Math.max(0, i.obsSecs ?? i.stillSecs ?? 0);
    if (i.recentDamageMs != null) obsSecs = Math.min(obsSecs, Math.max(0, i.recentDamageMs) / 1000);
    const calm = 1 / (1 + Math.exp((((i.hostileClosingSpeed ?? i.closingSpeed) || 0) - 1.0) / 0.4));
    const hpMargin = Math.max(0.2, Math.min(1, ((i.hp ?? 20) - 4) / 16));
    const dist = i.hostileDist ?? i.dist ?? 99;
    const geometry = i.los === false || i.enclosed ? 1 : 1 / (1 + Math.exp(-(dist - 10) / 2));
    const evidence = (1 - Math.exp(-obsSecs / 25)) * calm * hpMargin * geometry;
    return { evidence: +evidence.toFixed(3), factor: +Math.exp(-2.6 * evidence).toFixed(3),
        geometry: +geometry.toFixed(3), obsSecs: +obsSecs.toFixed(1), calm: +calm.toFixed(3) };
}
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
const EDIBLE = [...COOKED, ...RAW_FOOD, 'apple', 'sweet_berries', 'glow_berries',
    'carrot', 'potato', 'melon_slice', 'cookie', 'pumpkin_pie', 'mushroom_stew',
    'beetroot_soup', 'rabbit_stew', 'dried_kelp', 'honey_bottle', 'chorus_fruit'];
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
    // AUDIT0755: hp is fractional (regen/starve ticks); hp=0.967 is alive.
    // minHealth:1 made every survival dispatch precondition_fail missing=alive
    // at hp<1, deadlocking a 1HP bot that most needed flee/food/craft.
    alive: () => ({ id: 'alive', label: 'alive (hp>0)', minHealth: Number.EPSILON }),
};
const N = (def, min, max) => ({ name: 'count', default: def, min, max }); // NO_HARDCODED_NUMBERS_V1: count = planner-chosen session effort; min=1 (opportunistic small sessions allowed), max = engineering runaway cap (C), default = fallback only, never a stock quota/target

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
    S('gatherWood', 'Chop trees for logs', 'trees nearby', 'logs', V.inc(LOGS), { arg: N(6, 1, 16) }),
    S('craftChain', 'Craft tool chain', 'logs/planks/cobblestone', 'tools and crafting table',
        V.inc(['wooden_pickaxe', 'stone_pickaxe', 'stone_sword', 'furnace', 'crafting_table'])),
    S('mineStone', 'Mine stone for cobblestone', 'wooden pickaxe or better', 'cobblestone', V.inc(['cobblestone', 'cobbled_deepslate']),
        { arg: N(11, 1, 32), pre: [P.any('pickaxe', 'pickaxe', PICKAXES)] }),
    S('huntFood', 'Hunt adult animals', 'adult animals nearby, keep breeders', 'raw meat/food income', V.inc([...RAW_FOOD, ...COOKED]),
        { pre: [P.any('weapon', 'weapon', WEAPONS)] }),
    S('collectFood', 'Collect/cook/store food by marginal value (no stock quota)', 'safe daytime or cooking/storing inside shelter', 'food stock facts + marginal value (hunt/fish/gather/farm/ranch/cook/store); amount judged from stock, hunger, risk and slots',
        V.any(V.inc(COOKED), V.flag('farm'), V.flag('animalPen'))),
    S('getWoolBed', 'Get wool and make a bed', 'sheep, or 3 wool + 3 planks', 'bed and respawn point', V.inc(['*_wool', '*_bed'])),
    S('cookFood', 'Cook raw food', 'furnace + raw food + fuel', 'cooked food', V.inc(COOKED),
        { pre: [P.any('raw_food', 'raw_food', RAW_FOOD), P.any('fuel', 'fuel', FUEL)] }),
    S('mineIron', 'Mine exposed iron ore', 'stone pickaxe + exposed iron ore', 'raw iron', V.inc(['raw_iron']),
        { arg: N(6, 1, 16), pre: [P.any('stone_pickaxe+', 'stone_pickaxe+', STONE_PICK_PLUS)] }),
    S('smeltIron', 'Smelt raw iron', 'furnace + raw iron + fuel', 'iron ingots', V.inc(['iron_ingot']),
        { pre: [P.any('raw_iron', 'raw_iron', ['raw_iron']), P.any('fuel', 'fuel', FUEL)] }),
    S('craftIronGear', 'Craft iron gear (shield first)', 'iron ingots + sticks/planks', 'iron pickaxe/iron sword/shield',
        V.inc(['iron_pickaxe', 'iron_sword', 'shield', 'iron_chestplate', 'iron_leggings', 'iron_boots', 'iron_helmet']),
        { pre: [P.any('iron_ingot', 'iron_ingot', ['iron_ingot'])] }),
    S('escapeEnclosed', 'Exit enclosed space', 'daytime', 'exit enclosed space', V.flagFalse('enclosed')),
    S('nightShelter', 'Seal in / shelter overnight', 'blocks or natural cover', 'safe night', V.flag('sheltered')),
    S('explore', 'Explore new terrain', 'daytime', 'new terrain info', V.posMoved(10), { arg: N(45, 1, 80) }),
    S('staircaseMine', 'Staircase-mine underground', 'stone pickaxe + food + torches', 'underground iron/coal', V.inc(['raw_iron', 'iron_ingot']),
        { pre: [P.any('pickaxe', 'pickaxe', PICKAXES)] }),
    S('farmStart', 'Start a wheat farm', 'seeds + hoe + dirt near water', 'wheat farm', V.flag('farm')),
    S('animalPen', 'Build an animal pen', 'fences for chosen pen size (recipe cost is mechanism, size is judged)', 'animal pen', V.flag('animalPen'),
        {}),
    S('treehouse', 'Build treehouse platform', 'planks for chosen platform size (size judged from stock/risk)', 'treehouse platform main structure', V.flag('treehouse'),
        {}),
    S('organizeInventory', 'Organize inventory and hotbar', 'items in inventory', 'armor worn + hotbar layout + stack tidying + chest access', V.flag('hotbarOk')),
    S('farmCycle', 'Farm harvest and replant', 'farm + mature crops', 'harvest + replant + food',
        V.inc(['wheat', 'carrot', 'potato', 'beetroot', 'wheat_seeds', 'beetroot_seeds', ...COOKED])),
    S('breedAnimals', 'Breed livestock', '2 same-species animals + feed', 'bred juveniles', V.fieldInc('babyAnimals')),
    S('tradeVillager', 'Trade with villagers', 'villager + emeralds or trade goods', 'villager trade supplies',
        V.weak('bot.js runner verify is () => true; no delta defined')),
    S('enchantGear', 'Enchant gear', 'enchanting table + lapis + XP levels', 'enchanted gear',
        V.weak('bot.js runner verify is () => true; no delta defined')),
    S('mineCoal', 'Mine coal for fuel/torches', 'stone pickaxe + exposed coal ore', 'coal fuel/torches', V.inc(['coal']),
        { arg: N(6, 1, 16), pre: [P.any('pickaxe', 'pickaxe', PICKAXES)] }),
    S('placeTorch', 'Place torches for lighting', 'torch, or coal + stick', 'lighting',
        V.weak('bot.js runner verify is () => true; placed-torch delta not tracked')),
    S('collectSeeds', 'Collect wheat seeds', 'grass', 'wheat seeds', V.inc(['wheat_seeds']), { arg: N(12, 1, 16) }),
    S('buildNetherPortal', 'Build nether portal frame', '10 obsidian + flint and steel', 'nether portal frame', V.dec(['obsidian']),
        { pre: [P.min('obsidian10', 'obsidian>=10', ['obsidian'], 10)] }),
    S('unstuck', 'Escape back to surface', 'trapped/underground', 'escape back to surface', V.any(V.flag('onSurface'), { kind: 'yAtLeast', y: 62 })),
    S('returnBase', 'Return to base', 'base/bed coordinates in memory', 'back at base', V.flag('atBase')),
    S('pillarUp', 'Pillar up to escape/look out', 'pillar blocks', 'pillar-up escape/lookout',
        V.weak('bot.js runner verify is () => true; height delta not tracked'),
        { arg: N(6, 1, 12), pre: [P.any('blocks', 'pillar blocks', BLOCKS)] }),
    S('bridgeSneak', 'Sneak-bridge forward', 'blocks; hp/armor/fall risk are information for the agent', 'sneak-bridge forward',
        V.weak('bot.js runner verify is () => true; crossing delta not tracked'),
        { arg: N(6, 1, 16), pre: [P.any('blocks', 'bridge blocks', BLOCKS)] }),
    S('scanVillage', 'Scan village anchors', 'near a village', 'villager/workstation/bed coordinate memory', V.flag('village')),
    S('farmAutomation', 'Farm lighting/fence check, then harvest', 'farm', 'lighting + fence check, then harvest',
        V.weak('bot.js runner verify is () => true; no delta defined')),
    S('dragonFight', 'Ender dragon fight', 'bow; arrows/slow-falling/hp/armor are risk information, not an admission quota', 'ender dragon fight',
        V.weak('bot.js runner verify is () => true; threshold gate lives in executor'),
        { pre: [P.any('bow', 'bow', ['bow'])] }),
    S('eat', 'Eat to restore hunger', 'food in inventory', 'hunger restored', V.any(V.fieldInc('food'), { kind: 'fieldAtLeast', field: 'food', value: 18 }),
        { pre: [P.any('food', 'food', [...COOKED, ...RAW_FOOD])] }),
    S('sleep', 'Sleep to skip night and set respawn', 'bed reachable + night', 'skip night + respawn point', V.flag('slept')),
    S('collectDrops', 'Pick up nearby drops', 'drops nearby', 'drops picked into inventory',
        V.weak('bot.js runner verify is () => true; pickup delta not tracked'), { arg: N(14, 1, 24) }),
    S('equipArmor', 'Wear best armor + offhand shield', 'armor/shield in inventory', 'best armor worn + offhand shield', V.flag('armorOptimal')),
    S('discardJunk', 'Discard excess junk', 'excess junk in inventory', 'inventory space freed',
        V.weak('bot.js runner verify is () => true; freed-slot delta not tracked')),
    S('chestStore', 'Chest: store valuables / retrieve backup', 'base chest reachable', 'store valuables / retrieve backup',
        V.any(V.flag('chestKnown'), { kind: 'fieldDecrease', field: 'foodScarcityScore' },
            { kind: 'fieldDecrease', field: 'storageExcess' })),
    S('escapeWater', 'Swim to surface / get ashore', 'in water', 'swim to surface / get ashore', V.flagFalse('inWater')),
    S('scanSurroundings', 'Scan surrounding entities/blocks', 'none', 'surrounding entity/block scan memory', V.flag('lastScan')),
    S('returnBed', 'Return to bed', 'bed coordinates in memory', 'back at bed', V.flag('atBed')),
    S('sealShelter', 'Seal shelter', 'pillar blocks', 'sealed shelter', V.flag('sheltered'),
        { pre: [P.any('blocks', 'seal blocks', BLOCKS)] }),
    S('craftTorches', 'Craft torch resupply', 'coal/charcoal + sticks', 'torch resupply', V.inc(['torch']),
        { arg: N(16, 1, 64), pre: [P.any('coal_or_charcoal', 'coal_or_charcoal', ['coal', 'charcoal'])] }),
    S('starterBase', 'Build sealed hut base', 'daytime; hp/tools/food are risk information', 'sealed hut/door/bed/table/furnace/chest/torches/food backup',
        V.flag('starterBaseDone')),
    S('respawnChest', 'Respawn supply chest: store backup kit / retrieve after death', 'respawn anchor info + chest/planks, or empty inventory retrieving kit', 'respawn supply chest stocked or kit retrieved',
        V.weak('bot.js runner verifies the respawn chest anchor in memory; no snapshot delta defined')),
    // Reflex in bot.js (not in SKILLS/BLOCKS43); registered so modes and
    // the planner can dispatch it through the same whitelist.
    // AUDIT2025: watch/barrier decisions are correct outcomes while a
    // hostile remains near; hostileCleared verify turned them into
    // verify_failed circuit failures. Executor-reported only.
    S('fleeOrFight', 'Combat survival: fight or flee', 'hostile approaching', 'clear of hostile threat', V.weak('bot.js fleeOrFight decision (watch/flee/fight) is the outcome; hostile may remain near'),
        { source: 'bot.js fleeOrFight reflex' }),
]);

export const SURVIVAL_SKILL_MAP = Object.freeze(
    Object.fromEntries(SURVIVAL_SKILLS.map(s => [s.id, s])));
export function getSurvivalSkill(id) { return SURVIVAL_SKILL_MAP[id] || null; }

// ---- snapshots / delta verification (pure) ----
// snapshot: { inventory:{name:count}, health, food, oxygen, pos:[x,y,z],
//             flags:{...}, babyAnimals, foodScarcityScore, storageExcess, ... }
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
    const unchecked = skill.requires && skill.requires !== 'none' ? [skill.requires] : [];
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
    // AUDIT2025_POLICY_DEFER_SURVIVAL_DISPATCH_V1: executor policy
    // deferral is a decision, not a failure. Preserve it verbatim instead
    // of letting delta-verify rewrite it to verify_failed (which the
    // ActionManager then counted as a circuit failure: fleeOrFight
    // 66->1084 failures in 30min, farmCycle/organize/mineIron deferrals
    // opening circuits while sealed at night with food=0).
    if (result && typeof result === 'object' && result.status === 'policy_deferred')
        return { ok: false, status: 'policy_deferred', skillId: id, label: skill.label,
            executed: true, verified: null, verify: null, delta: null,
            strategy, nextStrategy: strategy, duskShoreSeal };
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
        description: `Session effort count chosen by the agent from stock/gap/marginal value/time/risk (${skill.arg.min}-${skill.arg.max}; max is an engineering runaway cap, default ${skill.arg.default} is only a fallback when no count is given, not a stock quota).`,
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
// anti-circle added from bot.js OFFHAND_V1 / anti-circling watchdog) ----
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
    mode('water_escape', 98, 'Water escape', 'oxygen<=16 or head in water, or dusk mustShelter while in water', 'escapeWater', ['all'],
        s => !!s.headInWater || (isInWaterSnapshot(s) && (s.oxygen ?? 20) <= 16)
            || (!!s.nightMustShelter && isInWaterSnapshot(s) && !s.flags?.sheltered)),
    // Death #70 / audit-1455: low hp ALONE must not fire this reflex.
    // With no hostile nearby fleeOrFight can only executor_fail, and the
    // interrupt blocks the hunt/eat that would restore hp (hp12 + cow 3
    // blocks away, huntFood interrupted at 0s repeatedly). Require an
    // actual hostile: <=12 always, or <=16 when already low hp.
    mode('self_preservation', 96, 'Combat survival', 'hostile<=12, or hp<=12 with hostile<=16 (not while drowning)', 'fleeOrFight', ['all'],
        s => !s.headInWater && s.hostileDist != null
            && ((s.hostileDist <= 12 && (!s.enclosed || s.hostileDist <= 4))
                || (s.health <= 12 && s.hostileDist <= 16 && !s.enclosed))),
    mode('night_shelter', 90, 'Night shelter', 'night spawn risk (mustShelter), only once ashore', 'nightShelter', ['all'],
        s => !!s.nightMustShelter && !s.flags?.sheltered && !isInWaterSnapshot(s)),
    mode('cowardice', 85, 'Keep distance from hostiles', 'creeper<=10 or skeleton<=16 without shield and no-fire evidence low (AUDIT1725)', 'fleeOrFight', ['all'],
        s => (!s.enclosed || (s.creeperDist != null && s.creeperDist <= 4))
            && ((s.creeperDist != null && s.creeperDist <= 10)
            || (s.skeletonDist != null && s.skeletonDist <= 16 && !s.inventory?.shield
                && (s.skeletonNoFireEvidence ?? 0) <= 0.62))), // AUDIT1725 long-observed no-damage skeleton is watch info; snapshot carries the continuous evidence, absent evidence keeps the old trigger
    // audit-1455: no edible item in inventory -> eat can only
    // precondition_fail and interrupt the hunt that would get food.
    mode('hunger', 80, 'Eat', 'food<=12 with edible item, or hp<18 with cooked food (not in water)', 'eat', ['all'],
        s => !s.inWater && !s.flags?.foodChainBusy && countMatching(s.inventory, EDIBLE) > 0 // HUNGER_REFLEX_MUTEX_V1: food chain already solving it
            && (s.food <= 12 || (s.health < 18 && countMatching(s.inventory, COOKED) > 0))),
    mode('anti_circle', 70, 'Anti-circling', '20s net<2 but path>6 or yaw>2 turns (watchdog fields)', 'unstuck', ['all'],
        s => (s.stuckSeconds ?? 0) >= 20 && (s.netDisplacement ?? Infinity) < 2
            && ((s.pathLength ?? 0) > 6 || (s.yawTurns ?? 0) > 2)),
    mode('food_reserve', 60, 'Food stock marginal value', 'food acquire score high and daytime safe (no stock quota)', 'collectFood', [],
        s => { // FOOD_NIGHT_CALIB_V2: threshold rises continuously as spawn approaches,
            // and more when unarmed/bedless (audit dusk case: 151s to spawn, no sword/bed)
            const tod = s.timeOfDay ?? 6000
            const secsToSpawn = tod < 13188 ? (13188 - tod) / 20 : 9999
            const duskPressure = 3.5 * Math.exp(-secsToSpawn / 180)
            const inv = s.inventory || {}
            const armed = Object.keys(inv).some(n => n.endsWith('_sword') || n.endsWith('_axe'))
            const hasBed = Object.keys(inv).some(n => n.endsWith('_bed'))
            const exposed = (!armed && !hasBed) ? 1.5 * Math.exp(-secsToSpawn / 300) : 0
            return (s.foodAcquireScore ?? 0) >= 7.5 + duskPressure + exposed && !s.nightMustShelter && s.health >= 12
        }),
    mode('item_collecting', 50, 'Pick up drops', 'drops within 16', 'collectDrops', ['action:followPlayer'],
        s => !!s.dropsNear),
    mode('offhand', 40, 'Offhand context switch', 'offhand decision differs from equipped', 'equipArmor', [],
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
    const nearestEntityByName = {};
    try {
        if (bot.entity) for (const e of Object.values(bot.entities || {})) {
            if (!e?.position || !e.name) continue;
            const d = e.position.distanceTo(bot.entity.position);
            if (nearestByName[e.name] == null || d < nearestByName[e.name]) { nearestByName[e.name] = d; nearestEntityByName[e.name] = e; }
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
    // AUDIT1725: nearest ranged hostile no-fire evidence for surv_cowardice.
    // Observation/closing/damage trackers are maintained by bot.js in the
    // same process (AUDIT0955 observation continuity); absent trackers
    // price as a fresh sighting (evidence 0, old trigger preserved).
    let skeletonNoFireEvidence = 0;
    try {
        const _skel = ['skeleton', 'stray'].map(n => nearestEntityByName[n]).filter(Boolean)
            .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0];
        if (_skel) {
            const _key = String(_skel.id != null ? _skel.id : _skel.name);
            const _track = (globalThis.__hostileTrack || {})[_key];
            const _stillSecs = _track && _track.name === _skel.name && Date.now() - (_track.lastAt || _track.since) <= 15000
                ? Math.max(0, (Date.now() - _track.since) / 1000) : 0;
            const _closing = (globalThis.__hostileClosingTrack || {})[_key]?.closing ?? 0;
            let _los = true; try { _los = bot.canSeeEntity(_skel); } catch {}
            skeletonNoFireEvidence = rangedNoFireEvidence1725({
                hostileName: _skel.name, hostileDist: _skel.position.distanceTo(bot.entity.position),
                los: _los, enclosed, stillSecs: _stillSecs, hostileClosingSpeed: _closing,
                recentDamageMs: globalThis.__lastDamageAt ? Date.now() - globalThis.__lastDamageAt : null,
                hp: bot.health ?? 20 }).evidence;
        }
    } catch {}
    return {
        skeletonNoFireEvidence,
        inventory, health: bot.health ?? 20, food: bot.food ?? 20,
        oxygen: bot.oxygenLevel ?? 20, pos, timeOfDay: tod,
        inWater, headInWater: head === 'water', duskShoreSeal,
        hostileDist: nearest(HOSTILES), creeperDist: nearest(['creeper']),
        skeletonDist: nearest(['skeleton', 'stray']),
        dropsNear: (nearest(['item']) ?? Infinity) <= 16,
        // ARCH_AUDIT_BATCH1: same de-quota scale as bot foodStockDecision.
        // The old 18*exp(-carry/42)+urgency baseline kept surv_food_reserve
        // (>=10) permanently true at carry=0 even when full/stocked in chest.
        // Chest stock is not visible here, so this is an upper bound; the
        // bot's own foodReserve score (with chest access) overrides via opts.
        foodAcquireScore: +((2.5 + 8 * Math.max(0, Math.min(1, (18 - (bot.food ?? 20)) / 18)) + Math.min(3, Math.max(0, 12 - (bot.health ?? 20)) * 0.25)) * Math.exp(-countMatching(inventory, COOKED) * 20.8 / 55)).toFixed(2),
        foodScarcityScore: +(6 * Math.exp(-countMatching(inventory, COOKED) * 20.8 / 45) + Math.max(0, Math.min(1, (18 - (bot.food ?? 20)) / 18)) * 6).toFixed(2),
        offhandMismatch: !!opts.offhandMismatch,
        offhand: bot.inventory?.slots?.[45]?.name || null, enclosed,
        nightMustShelter,
        flags: { ...(opts.flags || {}), inWater, sheltered, duskShoreSeal, enclosed,
            // AUDIT2025: hostileCleared was verified but never populated,
            // so every fleeOrFight dispatch verify_failed. Cleared =
            // no hostile inside the reflex trigger range (<=16).
            hostileCleared: (nearest(HOSTILES) ?? Infinity) > 16,
            foodChainBusy: !!(opts.flags?.foodChainBusy ?? globalThis.__foodChainBusy ?? globalThis.__eatInFlight) }, // HUNGER_REFLEX_MUTEX_V1
        ...opts.extra,
    };
}
