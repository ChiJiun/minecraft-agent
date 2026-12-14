// Coder 沙盒子程序 runner：以 Node permission model 啟動（只准讀本檔），
// vm 內執行規劃者程式。vm 全域只有白名單 api（IPC 回主程序）與 console.log，
// 無 require/process/global/Buffer/fetch/timer；codeGeneration 關閉 eval/Function。
// 程式格式：async 函式體，可用 api.* 與 return 回傳值；
// 宣告技能入庫時 return { skill: { id, requires, provides }, ... }。
const vm = require('vm')

let seq = 0
const pending = new Map()
process.on('message', msg => {
  if (!msg || typeof msg !== 'object') return
  if (msg.type === 'api-result') {
    const p = pending.get(msg.seq)
    if (p) { pending.delete(msg.seq); msg.ok ? p.resolve(msg.value) : p.reject(new Error(msg.error || 'api_error')) }
    return
  }
  if (msg.type === 'run') run(msg).catch(e => send({ type: 'done', ok: false, error: String(e && e.message || e).slice(0, 500) }))
})

function send (m) { try { process.send(m) } catch {} }
function bridge (op, args) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    send({ type: 'api', seq: id, op, args })
  })
}

async function run ({ code, timeoutMs, ops }) {
  const sandbox = Object.create(null)
  sandbox.console = Object.freeze({
    log: (...a) => send({ type: 'log', text: a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ').slice(0, 300) })
  })
  // api 物件在 vm 內建立（函式為 vm realm），底層 bridge 只傳 JSON 參數
  const ctx = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } })
  sandbox.__bridge = bridge
  sandbox.__ops = ops
  vm.runInContext(`
    const bridgeFn = __bridge
    const api = {}
    for (const op of __ops) api[op] = (...args) => bridgeFn(op, args)
    api.sleep = ms => bridgeFn('sleep', [ms])
    globalThis.api = Object.freeze(api)
    delete globalThis.__bridge
    delete globalThis.__ops
  `, ctx)
  let fn
  try {
    fn = vm.runInContext(`(async () => {\n${code}\n})`, ctx, { timeout: Math.min(timeoutMs, 10000) })
  } catch (e) {
    return send({ type: 'done', ok: false, error: 'compile: ' + String(e.message || e).slice(0, 500) })
  }
  try {
    // 同步無限迴圈：vm timeout 只管同步段；async 段由主程序逾時 kill 整個子程序
    const value = await fn()
    let safe = null
    try { safe = value === undefined ? null : JSON.parse(JSON.stringify(value)) } catch { safe = String(value).slice(0, 500) }
    send({ type: 'done', ok: true, value: safe })
  } catch (e) {
    send({ type: 'done', ok: false, error: String(e && e.message || e).slice(0, 500) })
  }
  setTimeout(() => process.exit(0), 50)
}
