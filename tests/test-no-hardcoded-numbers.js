// NO_HARDCODED_NUMBERS_V1 (2026-12-16 user ruling: invented numeric rules
// must all be fixed). Guard against quota/threshold regressions:
// A = mechanism facts (recipes, hunger/oxygen/damage/speed, tool tiers,
// light spawning) may stay, labelled as mechanism.
// B = invented quotas/thresholds/targets must not return.
// C = safety/engineering parameters (timeouts, retries, cooldowns,
// anti-deadlock, runaway caps) may stay, labelled not-strategy.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const root = path.join(__dirname, '..');
const bot = fs.readFileSync(path.join(root, 'src/bot/bot.js'), 'utf8');
const survival = fs.readFileSync(path.join(root, 'src/mindcraft/src/agent/commands/survival.js'), 'utf8');
const overlay = fs.readFileSync(path.join(root, 'src/mindcraft/src/agent/overlay.js'), 'utf8');
const profile = JSON.parse(fs.readFileSync(path.join(root, 'src/mindcraft/profiles/muse.json'), 'utf8'));
const kb = fs.readFileSync(path.join(root, 'data/knowledge.json'), 'utf8');

// B regressions that caused real idle/quota behaviour
assert(!bot.includes("count('raw_iron') + count('iron_ingot') < 6"), 'no iron-count stop quota');
assert(!bot.includes("count('torch') < 16"), 'no torch top-up quota');
assert(!bot.includes("count('stick') < 8"), 'no stick top-up quota');
assert(!bot.includes("countAny(PLANKS) < 16"), 'no plank top-up quota');
assert(bot.includes('marginalCarryOf'), 'prep amounts priced by marginal value');
assert(!survival.includes('carry 8 + chest 16'), 'no 8+16 food quota in skill label');
assert(!kb.includes('Stage gates: only move to the next stage'), 'no KB stage gate');
assert(kb.includes('NO_HARDCODED_NUMBERS_V1'), 'KB meta rule: example numbers are context/mechanism, not quotas');

// session effort: planner-chosen, min 1 (opportunistic small sessions),
// max is an engineering runaway cap, default is fallback only
for (const m of survival.matchAll(/arg: N\((\d+), (\d+), (\d+)\)/g)) {
  assert.strictEqual(Number(m[2]), 1, 'session count min must be 1: ' + m[0]);
}
assert(survival.includes('not a stock quota'), 'session count labelled not-a-quota');

// stock Mindcraft modes replaced by surv_* must stay off in profile
for (const [k, v] of Object.entries(profile.modes)) assert.strictEqual(v, false, 'stock mode off: ' + k);

// harness preserves planner-chosen n and non-adjacent repeats
process.env.MC_DIR = fs.mkdtempSync(path.join(require('os').tmpdir(), 'mc-nohard-'));
const { validateTasks } = require('../src/harness/harness.js');
const tasks = validateTasks([
  { id: 'mineIron', label: 'mine a little', n: 2 },
  { id: 'craftChain', label: 'craft' },
  { id: 'mineIron', label: 'mine again', count: 3 },
  { id: 'mineIron', label: 'mine again', count: 3 },
  { id: 'gatherWood', label: 'one log', n: 0 },
]);
assert.deepStrictEqual(tasks.map(t => [t.id, t.n]), [
  ['mineIron', 2], ['craftChain', undefined], ['mineIron', 3], ['gatherWood', 1],
], 'n preserved/clamped, chain repeats kept, adjacent exact dup collapsed');

// offhand is continuous scoring, not hp/food/distance admission thresholds
assert(overlay.includes('continuous scores'), 'offhand continuous scoring');
assert(!overlay.includes('bot.health <= 12'), 'no offhand hp threshold');

assert(!/collectFood: \{ object: 'cooked_food', count:/.test(bot), 'no subgoal cooked count quota');
assert(!bot.includes('8 - countAny(COOKED_FOODS)'), 'no chest want top-up quota');
assert(!bot.includes('fieldReady = true'), 'no fake night tier');
assert(bot.includes('capabilityScore'), 'night capability continuous score');
console.log('test-no-hardcoded-numbers PASS');

// batch3: mainline argmax, no local mining dispatch, priced sessions,
// continuous threat + expected-utility combat
assert(bot.includes('function mainlineArgmaxDecision'), 'mainline argmax table');
assert(bot.includes('displayOnly: true'), 'stage is display label only');
assert(!bot.includes("push('mineIron'") && !bot.includes("push('staircaseMine'") && !bot.includes("push('mineCoal'"), 'planQueue does not dispatch mining');
assert(!bot.includes("count('raw_iron') + 6") && !bot.includes('ironB0 + 6'), 'no mineIron count+6 target');
assert(!/mineIron: n => \{[^}]*n \|\| 6/.test(bot), 'no mineIron n||6 default target');
assert(bot.includes('function miningInfoBriefLine'), 'mining facts in brief for planner');
assert(bot.includes('Local code does not queue mining by itself'), 'brief states planner queues mining');
assert(!bot.includes('const COMMIT_MIN_MS'), 'no fixed COMMIT_MIN table');
assert(bot.includes('function sessionCommitDecision'), 'session priced by marginal value');
assert(bot.includes('function threatScoreDecision'), 'continuous threat score');
assert(bot.includes('expected utility argmax'), 'combat expected utility');
assert(!bot.includes('if (s.hp <= 4) return'), 'no combat hp hard gate');
assert(!bot.includes('wc.chance < 0.4'), 'no win-chance hard gate');
function extractFn (name) { const mm = bot.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}')); assert.ok(mm, name); return eval('(' + mm[0].replace('function ' + name, 'function') + ')') }
const mainlineArgmaxDecision = extractFn('mainlineArgmaxDecision');
const ml1 = mainlineArgmaxDecision({ hasStonePick: true, baseReady: true, foodAcquireScore: 2, ironMissing: 3, diamondPick: false });
assert.strictEqual(ml1.stage, 'iron', 'iron gap argmax when food value low');
const ml2 = mainlineArgmaxDecision({ hasStonePick: true, baseReady: true, foodAcquireScore: 20, ironMissing: 3, diamondPick: false });
assert.strictEqual(ml2.stage, 'food', 'food gap argmax when marginal value high (no ladder)');
const ml3 = mainlineArgmaxDecision({ hasStonePick: true, baseReady: false, foodAcquireScore: 9, ironMissing: 0, diamondPick: true, incumbentStage: 'base' });
assert.strictEqual(ml3.stage, 'base', 'switching cost keeps incumbent near-tie');
const sessionCommitDecision = extractFn('sessionCommitDecision');
assert.ok(sessionCommitDecision('collectFood', { marginalValue: 12 }).commitSecs > sessionCommitDecision('collectFood', { marginalValue: 1 }).commitSecs, 'session grows with marginal value');
assert.ok(sessionCommitDecision('collectFood', { marginalValue: 12, danger: 1 }).commitSecs < sessionCommitDecision('collectFood', { marginalValue: 12 }).commitSecs, 'session shrinks with danger');
const MOB_STATS2 = { zombie: { hp: 20, dmg: 3, interval: 1 }, skeleton: { hp: 20, dmg: 3, interval: 1.6 } };
const threatScoreDecision = eval('(function (MOB_STATS) { return (' + bot.match(/function threatScoreDecision \(s = \{\}, h = \{\}\) \{[\s\S]*?\n\}/)[0].replace('function threatScoreDecision', 'function') + ') })')(MOB_STATS2);
const tNear = threatScoreDecision({ hp: 20, food: 20, armor: 0 }, { name: 'zombie', d: 3 });
const tFar = threatScoreDecision({ hp: 20, food: 20, armor: 0 }, { name: 'zombie', d: 14 });
const tNoLos = threatScoreDecision({ hp: 20, food: 20, armor: 0 }, { name: 'zombie', d: 3, los: false });
const tArmored = threatScoreDecision({ hp: 20, food: 20, armor: 4, shield: true }, { name: 'zombie', d: 3 });
assert.ok(tNear.score > tFar.score && tNoLos.score < tNear.score && tArmored.score < tNear.score, 'threat continuous in distance/LOS/defence');
console.log('test-no-hardcoded-numbers batch3 PASS');
