// Mindcraft-main integration tests: provider fallback, overlay pure logic,
// no external LLM providers vendored, newAction sandbox-only.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
(async () => {
  process.env.MUSE_MODEL_TIMEOUT_MS = '10';
  process.env.MUSE_MODEL_DIR = '/tmp/muse-model-test';
  const { Muse } = await import('../src/mindcraft/src/models/muse.js');
  const p = new Muse();
  assert.strictEqual(await p.sendRequest([], 'sys'), '!stats');
  assert.strictEqual((await p.embed('oak log stone')).length, 64);
  const models = fs.readdirSync(path.join(root, 'src/mindcraft/src/models'));
  assert.deepStrictEqual(models.sort(), ['_model_map.js', 'muse.js', 'prompter.js']);
  const main = fs.readFileSync(path.join(root, 'src/mindcraft/main.js'), 'utf8');
  assert(main.includes('allow_insecure_coding: true')); // Muse provider + sandbox
  assert(!main.includes("'!newAction',")); // unblocked, sandbox-only
  const overlay = fs.readFileSync(path.join(root, 'src/mindcraft/src/agent/overlay.js'), 'utf8');
  for (const k of ['nightRiskCalc', 'foodReserve', 'offhandDecision', 'state.json', 'adopted-queue.json', 'nativeFlows', 'mindcraft-state.json']) assert(overlay.includes(k), k);
  console.log('mindcraft-main tests PASS');
})().catch(e => { console.error(e); process.exit(1); });
