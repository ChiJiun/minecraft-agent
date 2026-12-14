// ATOMIC_WRITE_V1: non-blocking, crash-safe JSON/state file writes.
//
// writeFileSync + renameSync of state.json / events.json / memory.json /
// heartbeat ran on the main thread many times a minute (every task end,
// every event, every 2-5 s). Here each file has at most one write in
// flight; newer content arriving meanwhile replaces the pending content
// (latest wins), so a burst of 20 events costs one or two writes. Data may
// be a string or a function returning one (serialized only when the write
// actually starts). Each write goes to a unique tmp file, then rename, so
// readers never see a half-written file and two writers never share a tmp.
// Pending writes are flushed synchronously on process exit.
'use strict'
const fs = require('fs')
const fsp = fs.promises
const files = new Map()
let seq = 0
const stats = { requested: 0, written: 0, coalesced: 0, errors: 0, lastError: null }

function writeAtomic (file, data, { onDone } = {}) {
  stats.requested++
  let st = files.get(file)
  if (!st) { st = { pending: undefined, inflight: false, waiters: [] }; files.set(file, st) }
  if (st.pending !== undefined) stats.coalesced++
  st.pending = data
  if (onDone) st.waiters.push(onDone)
  if (!st.inflight) flush(file, st)
}

function materialize (data) { return typeof data === 'function' ? data() : data }

async function flush (file, st) {
  st.inflight = true
  while (st.pending !== undefined) {
    const data = st.pending; st.pending = undefined
    const waiters = st.waiters; st.waiters = []
    const tmp = file + '.tmp-' + process.pid + '-' + (++seq)
    let err = null
    try {
      const str = materialize(data)
      if (str == null) continue
      await fsp.writeFile(tmp, str)
      await fsp.rename(tmp, file)
      stats.written++
    } catch (e) {
      err = e; stats.errors++; stats.lastError = String(e && e.message)
      fsp.unlink(tmp).catch(() => {})
    }
    for (const w of waiters) { try { w(err) } catch {} }
  }
  st.inflight = false
}

function flushSync () {
  for (const [file, st] of files) {
    if (st.pending === undefined) continue
    try { const str = materialize(st.pending); st.pending = undefined; if (str != null) { const tmp = file + '.tmp-' + process.pid + '-exit'; fs.writeFileSync(tmp, str); fs.renameSync(tmp, file) } } catch {}
  }
}

// Serialized async appends (jsonl logs): one append in flight per file.
const appendChains = new Map()
function appendAsync (file, line) {
  const prev = appendChains.get(file) || Promise.resolve()
  const next = prev.then(() => fsp.appendFile(file, line)).catch(e => { stats.errors++; stats.lastError = String(e && e.message) })
  appendChains.set(file, next)
  return next
}

function idle () { for (const st of files.values()) if (st.inflight || st.pending !== undefined) return false; return true }

// Resolves once every pending write and append has landed (tests, shutdown).
async function drain () {
  for (let i = 0; i < 1000 && !idle(); i++) await new Promise(r => setTimeout(r, 5))
  await Promise.all([...appendChains.values()])
}

if (!globalThis.__museAtomicExitHook) { globalThis.__museAtomicExitHook = true; process.on('exit', flushSync) }

module.exports = { writeAtomic, appendAsync, flushSync, idle, drain, atomicStats: stats }
