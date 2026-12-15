// ENTITY_PERCEPTION_V1: bot sensed wandering_trader at 23.3 blocks in
// state.nearbyEntities, but harness slimState stripped it, so the danmaku
// reviewer answered "state does not show nearby entities". NPCs must be
// sensed/recorded/tradeable like animals and hostiles.
const fs = require('fs'), path = require('path'), assert = require('assert');
process.env.MC_DIR = process.env.MC_DIR || '/tmp';
const { slimState } = require('../src/harness/harness.js');
const slim = slimState({ hp: 20, nearbyEntities: [
  { name: 'wandering_trader', dist: 23.3, pos: [-24, 64, 937] },
  { name: 'trader_llama', dist: 24.1 }, { name: 'item', dist: 2 },
  { name: 'cow', dist: 30 }, { name: 'zombie', dist: 16.7 },
] });
assert.ok(slim.nearbyEntities.some(e => e.name === 'wandering_trader' && e.dist === 23.3), 'reviewer sees wandering trader');
assert.ok(!slim.nearbyEntities.some(e => e.name === 'item'), 'drops filtered');
assert.deepStrictEqual(slimState({}).nearbyEntities, [], 'empty state safe');

const bot = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8');
assert.ok(bot.includes("NPC_ENTITIES = ['villager', 'wandering_trader', 'trader_llama'"), 'NPC list');
assert.ok(bot.includes('npcs: ents.filter'), 'info-memory nearby.npcs');
assert.ok(bot.includes('NPC_ENTITIES.includes(e.name)) } catch'), 'entitySpawn/Gone includes NPCs');
assert.ok(bot.includes(".sort((a, b) => a.dist - b.dist).slice(0, 24)"), 'nearbyEntities sorted before cap');
assert.ok(bot.includes("['villager', 'wandering_trader'].includes(e.name)"), 'tradeVillager accepts wandering trader');
const harness = fs.readFileSync(path.join(__dirname, '../src/harness/harness.js'), 'utf8');
assert.ok(harness.includes('Never claim the state does not show nearby entities'), 'reviewer prompt uses nearbyEntities');
console.log('test-entity-perception PASS');
