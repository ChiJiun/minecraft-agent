// ATOMIC_WRITE_V1: async coalesced tmp+rename writes. Latest content wins,
// a burst costs few writes, no tmp files are left, readers never see a
// partial file, pending writes survive process.exit().
'use strict'
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path')
const { execFileSync } = require('child_process')
const { writeAtomic, appendAsync, idle, atomicStats } = require('../src/bot/runtime/atomic-write')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-'))
const f = path.join(dir, 'state.json')
;(async () => {
  let readerErrors = 0, reads = 0
  const reader = setInterval(() => { try { JSON.parse(fs.readFileSync(f, 'utf8')); reads++ } catch (e) { if (e.code !== 'ENOENT') readerErrors++ } }, 1)
  const big = 'x'.repeat(200000)
  for (let i = 0; i < 200; i++) { writeAtomic(f, () => JSON.stringify({ i, big })); if (i % 20 === 0) await new Promise(r => setImmediate(r)) }
  while (!idle()) await new Promise(r => setTimeout(r, 5))
  clearInterval(reader)
  assert.strictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).i, 199, 'latest wins')
  assert.ok(atomicStats.written < 60, 'burst coalesced: ' + atomicStats.written + ' writes for 200 requests')
  assert.strictEqual(readerErrors, 0, 'reader saw a partial file')
  assert.deepStrictEqual(fs.readdirSync(dir).filter(n => n.includes('.tmp')), [], 'no tmp left')
  // onDone callback + jsonl append order
  await new Promise(r => writeAtomic(f, '{"done":1}', { onDone: r }))
  const jl = path.join(dir, 'a.jsonl'); for (let i = 0; i < 50; i++) appendAsync(jl, i + '\n')
  await appendAsync(jl, 'end\n')
  assert.strictEqual(fs.readFileSync(jl, 'utf8').trim().split('\n').join(','), [...Array(50).keys(), 'end'].join(','))
  // pending write flushed on exit
  const g = path.join(dir, 'exit.json')
  execFileSync(process.execPath, ['-e', `const {writeAtomic}=require(${JSON.stringify(require.resolve('../src/bot/runtime/atomic-write'))}); writeAtomic(${JSON.stringify(g)}, '{"a":1}'); writeAtomic(${JSON.stringify(g)}, '{"a":2}'); process.exit(1)`], { stdio: 'ignore' }).toString?.()
})().catch(e => { if (e.status !== 1) throw e }).then(() => {
  const g = path.join(dir, 'exit.json')
  assert.strictEqual(JSON.parse(fs.readFileSync(g, 'utf8')).a, 2, 'flushSync on exit')
  console.log('ATOMIC_WRITE_V1 PASS written=' + atomicStats.written + ' coalesced=' + atomicStats.coalesced)
  fs.rmSync(dir, { recursive: true, force: true })
}).catch(e => { console.error('ATOMIC_WRITE_V1 FAIL', e); process.exit(1) })
