// NO_BLOCK_V1 stress test: chunked scans must not starve the event loop,
// and the merged single-slot queue must never run two outer skills at once
// under concurrent autopilot + mode + reflex pressure.
import assert from 'assert';

const yieldLoop = () => new Promise(r => setImmediate(r));
async function chunkedScan(items, fn, budgetMs = 4) {
  let sliceStart = Date.now();
  for (const item of items) {
    fn(item);
    if (Date.now() - sliceStart >= budgetMs) { await yieldLoop(); sliceStart = Date.now(); }
  }
}
function lagSampler() {
  const lags = []; let expected = Date.now() + 50;
  const t = setInterval(() => { const now = Date.now(); lags.push(Math.max(0, now - expected)); expected = now + 50; }, 50);
  return { lags, stop: () => clearInterval(t) };
}
// Simulate blockAt cost: ~0.02ms each busy work. Old findLandCandidates:
// 65x65 parity-halved x up to 7 dy x 3 blockAt ~= 44k calls synchronously.
function fakeBlockAt() { let x = 0; for (let i = 0; i < 2000; i++) x += Math.sqrt(i); return x; }

async function testChunkedScan() {
  const cells = [];
  for (let dx = -32; dx <= 32; dx += 2) for (let dz = -32; dz <= 32; dz += 2) cells.push([dx, dz]);
  const s = lagSampler();
  const t0 = Date.now();
  await chunkedScan(cells, () => { for (let dy = 0; dy < 7; dy++) { fakeBlockAt(); fakeBlockAt(); fakeBlockAt(); } });
  const elapsed = Date.now() - t0;
  await new Promise(r => setTimeout(r, 120)); s.stop();
  const maxLag = Math.max(...s.lags, 0);
  console.log(`chunked scan ${cells.length} cells elapsed=${elapsed}ms maxLag=${maxLag}ms`);
  assert(maxLag < 200, `event loop starved: maxLag ${maxLag}ms`);
}

async function testSingleSlotUnderPressure() {
  // Minimal model of merged queue: one chain, reflex jumps queue + sets
  // interrupt flag, current skill aborts at next sleep slice.
  let running = null, maxConcurrent = 0, concurrent = 0;
  const queue = []; const done = [];
  let interrupt = false;
  const sleep = async ms => { const end = Date.now() + ms; while (Date.now() < end) { if (interrupt) throw new Error('INTERRUPT'); await new Promise(r => setTimeout(r, 10)); } };
  function pump() {
    if (running || !queue.length) return;
    const e = queue.shift(); running = e;
    (async () => {
      concurrent++; maxConcurrent = Math.max(maxConcurrent, concurrent);
      try { await e.fn(); done.push(e.name + ':ok'); }
      catch { done.push(e.name + ':interrupted'); }
      finally { concurrent--; running = null; interrupt = false; setImmediate(pump); }
    })();
  }
  function enqueue(name, fn, reflex = false) {
    if (reflex && running) { interrupt = true; queue.unshift({ name, fn }); }
    else queue.push({ name, fn });
    pump();
  }
  // autopilot long skill + mode skill + snapshot-like periodic work + reflex
  enqueue('collectFood', () => sleep(2000));
  enqueue('mode:hunting', () => sleep(500));
  enqueue('autopilot:gatherWood', () => sleep(500));
  await new Promise(r => setTimeout(r, 100));
  enqueue('escapeWater', () => sleep(100), true);
  enqueue('fleeOrFight', () => sleep(100), true);
  // wait drain
  const t0 = Date.now();
  while ((running || queue.length) && Date.now() - t0 < 8000) await new Promise(r => setTimeout(r, 50));
  console.log('single-slot done=', done.join(','), 'maxConcurrent=', maxConcurrent);
  assert.strictEqual(maxConcurrent, 1, 'two outer skills ran in parallel');
  assert(done[0] === 'collectFood:interrupted', 'reflex did not interrupt current skill');
  assert(done.includes('escapeWater:ok') || done.includes('fleeOrFight:ok'), 'reflex never ran');
  assert(!running && !queue.length, 'queue deadlocked / never drained');
}

async function testSnapshotCache() {
  let scans = 0; let cache = { at: 0, bucket: '', data: {} };
  function nearbyCached(bucket) {
    if (cache.bucket === bucket && Date.now() - cache.at < 12000) return cache.data;
    scans++; cache = { at: Date.now(), bucket, data: { oak_log: [[1, 2, 3]] } };
    return cache.data;
  }
  for (let i = 0; i < 50; i++) nearbyCached('0,0,0'); // snapshot every 3s + world query
  assert.strictEqual(scans, 1, `snapshot scan not deduped: ${scans} scans`);
  nearbyCached('1,0,0');
  assert.strictEqual(scans, 2, 'position bucket change must rescan');
  console.log('snapshot cache dedupe ok');
}

async function testDeadlineAbandon() {
  // Hung fn must not hold the slot: deadline race abandons and drains.
  const race = (fn, ms) => Promise.race([fn(), new Promise(r => setTimeout(() => r('abandoned'), ms))]);
  const r = await race(() => new Promise(() => {}), 100);
  assert.strictEqual(r, 'abandoned');
  console.log('deadline abandon ok');
}
await testDeadlineAbandon();
await testChunkedScan();
await testSingleSlotUnderPressure();
await testSnapshotCache();
console.log('test-no-block PASS');
