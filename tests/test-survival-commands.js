// Survival commands/modes registry: coverage vs bot.js SKILLS/BLOCKS43,
// honest NOT_WIRED behaviour, injected-executor dispatch + delta verify,
// reflex mode priority/evaluation. No bot, no network, no executor faked
// as real: every execution below is an explicit test double.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

(async () => {
  const S = await import('../src/mindcraft/src/agent/commands/survival.js');
  const { SURVIVAL_SKILLS, SURVIVAL_MODES, survivalList } = S;

  // --- coverage: every bot.js SKILLS/BLOCKS43 id is registered ---
  const bot = fs.readFileSync(path.join(root, 'src/bot/bot.js'), 'utf8');
  const skillsBlock = bot.match(/const SKILLS = \{([\s\S]*?)\n\}/)[1];
  const skillIds = [...skillsBlock.matchAll(/^  (\w+): \{ requires:/gm)].map(m => m[1]);
  const blocksIds = [...bot.match(/const BLOCKS43 = \[(.*?)\]/)[1].matchAll(/'(\w+)'/g)].map(m => m[1]);
  assert.ok(skillIds.length >= 45, 'SKILLS count ' + skillIds.length); // grows with new skills (46 after BOAT_SKILL_V1); coverage checked below
  assert.deepStrictEqual([...blocksIds].sort(), [...skillIds].sort());
  const registered = SURVIVAL_SKILLS.map(s => s.id);
  for (const id of skillIds) assert(registered.includes(id), `missing skill ${id}`);
  assert(registered.includes('fleeOrFight'), 'fleeOrFight reflex registered');
  assert.strictEqual(new Set(registered).size, registered.length, 'unique ids');
  assert.strictEqual(survivalList.length, SURVIVAL_SKILLS.length);
  assert.strictEqual(new Set(survivalList.map(c => c.name)).size, survivalList.length, 'unique commands');
  for (const s of SURVIVAL_SKILLS) {
    assert.strictEqual(s.command, '!' + s.id);
    assert(s.label && s.requires && s.provides && s.verify && s.verify.kind, s.id);
    assert(s.preconditions.length >= 1, s.id);
    const cmd = survivalList.find(c => c.name === s.command);
    assert(cmd && typeof cmd.perform === 'function' && cmd.description.includes(s.label), s.id);
    if (s.arg) assert.strictEqual(cmd.params.count.type, 'int', s.id);
  }
  // weak verify is declared, not disguised as a delta
  const weak = SURVIVAL_SKILLS.filter(s => s.verify.kind === 'executorReported').map(s => s.id).sort();
  assert.deepStrictEqual(weak, ['collectDrops', 'discardJunk', 'dragonFight', 'enchantGear',
    'farmAutomation', 'pillarUp', 'bridgeSneak', 'placeTorch', 'tradeVillager', 'respawnChest', 'fleeOrFight'].sort()); // fleeOrFight weak: AUDIT2025 live (watch/barrier are correct outcomes)

  // --- not wired: nothing executes, status says so ---
  let r = await S.dispatchSurvivalSkill('gatherWood', null);
  assert.deepStrictEqual([r.ok, r.status, r.executed], [false, 'not_wired', false]);
  assert(r.message.includes('NOT_WIRED'));
  r = await S.dispatchSurvivalSkill('nope', async () => true);
  assert.strictEqual(r.status, 'unknown_skill');
  const gatherCmd = survivalList.find(c => c.name === '!gatherWood');
  const unwiredMsg = await gatherCmd.perform({ bot: {} }, 6);
  assert(unwiredMsg.includes('status=not_wired') && unwiredMsg.includes('executed=false'), unwiredMsg);

  // --- precondition gate: executor must not be called ---
  let calls = 0;
  const counting = async () => { calls++; return true; };
  r = await S.dispatchSurvivalSkill('mineIron', counting,
    { snapshotBefore: { inventory: {}, health: 20, food: 20 } });
  assert.strictEqual(r.status, 'precondition_failed');
  assert(r.missing.includes('stone_pickaxe+'));
  assert.strictEqual(calls, 0);
  // no snapshot => preconditions unchecked (null), never silently passed
  assert.strictEqual(S.checkPreconditions(S.getSurvivalSkill('mineIron'), null).ok, null);

  // --- verified delta via injected executor + snapshot sequence ---
  const snaps = [
    { inventory: { oak_log: 1 }, health: 20, food: 20 },
    { inventory: { oak_log: 7 }, health: 20, food: 20 },
  ];
  let seenArgs = null;
  r = await S.dispatchSurvivalSkill('gatherWood',
    async (id, args) => { seenArgs = args; return true; },
    { args: { count: 999 }, getSnapshot: () => snaps.shift() });
  assert.deepStrictEqual([r.ok, r.status, r.verified], [true, 'ok', true]);
  assert.strictEqual(seenArgs.count, 16, 'count clamped to bot.js max');
  assert.strictEqual(r.delta.oak_log, 6);

  // executor claims success but delta absent => verify_failed
  const flat = () => ({ inventory: { coal: 2, stone_pickaxe: 1 }, health: 20, food: 20, flags: {} });
  r = await S.dispatchSurvivalSkill('mineCoal', async () => true,
    { snapshotBefore: flat(), snapshotAfter: flat() });
  assert.deepStrictEqual([r.ok, r.status, r.verified], [false, 'verify_failed', false]);

  // no snapshots => executed but unverified; weak skill stays unverified
  r = await S.dispatchSurvivalSkill('tradeVillager', async () => true);
  assert.deepStrictEqual([r.ok, r.status, r.verified], [true, 'unverified', null]);
  // executor false / throw / map form
  r = await S.dispatchSurvivalSkill('explore', async () => false);
  assert.strictEqual(r.status, 'executor_failed');
  r = await S.dispatchSurvivalSkill('explore', async () => { throw new Error('boom'); });
  assert.strictEqual(r.status, 'executor_failed'); assert.strictEqual(r.error, 'boom');
  r = await S.dispatchSurvivalSkill('eat', { eat: async () => true },
    { snapshotBefore: { inventory: { bread: 1 }, health: 20, food: 10 },
      snapshotAfter: { inventory: {}, health: 20, food: 15 } });
  assert.deepStrictEqual([r.status, r.verified], ['ok', true]);

  // --- command perform through agent.actions.runAction ---
  let actionLabel = null;
  const agent = { bot: { health: 20, food: 20, inventory: { items: () => [], slots: [] }, entities: {} },
    actions: { runAction: async (label, fn) => { actionLabel = label; await fn(); return { message: '' }; } } };
  S.setSurvivalExecutor(agent, async () => true);
  assert.strictEqual(S.resolveSurvivalExecutor(agent), agent.survivalExecutor);
  const msg = await survivalList.find(c => c.name === '!scanSurroundings').perform(agent);
  assert.strictEqual(actionLabel, 'action:scanSurroundings');
  assert(msg.includes('status=verify_failed'), msg); // fake bot has no lastScan flag: not faked verified

  // --- reflex modes: priority order + required categories ---
  const prios = SURVIVAL_MODES.map(m => m.priority);
  assert.deepStrictEqual(prios, [...prios].sort((a, b) => b - a), 'priority desc');
  // INTENT_V1: water_escape outranks combat (death #59: combat reflex
  // interrupted escapeWater); combat/hunger suppressed while drowning.
  assert.deepStrictEqual(SURVIVAL_MODES.map(m => m.id),
    ['water_escape', 'self_preservation', 'night_shelter', 'cowardice',
     'hunger', 'anti_circle', 'food_reserve', 'item_collecting', 'offhand']);
  for (const m of SURVIVAL_MODES) {
    assert(S.getSurvivalSkill(m.skillId), `${m.id} -> registered skill`);
    assert.strictEqual(m.name, 'surv_' + m.id);
  }
  const activeIds = snap => S.evaluateSurvivalModes(
    { health: 20, food: 20, oxygen: 20, inventory: {}, flags: {}, ...snap }).map(m => m.id);
  assert.deepStrictEqual(activeIds({}), []);
  assert(activeIds({ inWater: true, headInWater: true }).includes('water_escape'));
  assert(activeIds({ nightMustShelter: true }).includes('night_shelter'));
  assert(!activeIds({ nightMustShelter: true, flags: { sheltered: true } }).includes('night_shelter'));
  assert(activeIds({ hostileDist: 5 }).includes('self_preservation'));
  assert(activeIds({ creeperDist: 8 }).includes('cowardice'));
  assert(!activeIds({ skeletonDist: 12, inventory: { shield: 1 } }).includes('cowardice'));
  assert(activeIds({ food: 10, inventory: { bread: 1 } }).includes('hunger'));
  assert(!activeIds({ food: 10 }).includes('hunger'), 'audit-1455: no edible item -> hunger mode stays off');
  assert(activeIds({ offhandMismatch: true }).includes('offhand'));
  assert(activeIds({ stuckSeconds: 25, netDisplacement: 1, pathLength: 9 }).includes('anti_circle'));
  assert(!activeIds({ stuckSeconds: 25, netDisplacement: 5, pathLength: 9 }).includes('anti_circle'));
  // simultaneous triggers come back in priority order
  assert.deepStrictEqual(
    activeIds({ health: 10, headInWater: true, inWater: true, food: 8, offhandMismatch: true }),
    ['water_escape', 'offhand'], 'drowning: only water escape (+offhand) fires');

  // --- snapshotFromBot on a plain fake ---
  const fakeBot = { health: 18, food: 14, oxygenLevel: 9, time: { timeOfDay: 14000 },
    entity: { position: { x: 1, y: 63, z: 2, offset: () => ({}), distanceTo: () => 3 } },
    inventory: { items: () => [{ name: 'bread', count: 2 }], slots: { 45: { name: 'torch', count: 4 } } },
    blockAt: () => ({ name: 'water' }),
    entities: { 1: { name: 'zombie', position: { distanceTo: () => 3 } } } };
  const snap = S.snapshotFromBot(fakeBot);
  assert.strictEqual(snap.inventory.bread, 2);
  assert.strictEqual(snap.inventory.torch, 4, 'offhand counted');
  assert(snap.headInWater && snap.hostileDist === 3 && snap.nightMustShelter);

  // --- wiring into Mindcraft (fs-level; importing index/modes pulls deps) ---
  const index = fs.readFileSync(path.join(root, 'src/mindcraft/src/agent/commands/index.js'), 'utf8');
  assert(index.includes("from './survival.js'") && index.includes('concat(actionsList, survivalList)'));
  const modes = fs.readFileSync(path.join(root, 'src/mindcraft/src/agent/modes.js'), 'utf8');
  assert(modes.includes('SURVIVAL_MODES') && modes.includes('...survival_modes_list'));
  assert(modes.includes('if (!executor) return'), 'survival modes inert when unwired');
  const overlay = fs.readFileSync(path.join(root, 'src/mindcraft/src/agent/overlay.js'), 'utf8');
  assert(overlay.includes('survivalModesActive') && overlay.includes('survivalExecutorWired'));

  console.log(`survival-commands tests PASS (${SURVIVAL_SKILLS.length} skills, ${SURVIVAL_MODES.length} modes)`);
})().catch(e => { console.error(e); process.exit(1); });
