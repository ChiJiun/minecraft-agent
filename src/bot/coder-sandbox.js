// Coder 沙盒（差距3，Mindcraft Coder / KradleBench 沙盒即時執行的方法，保留安全邊界）
// 規劃者寫的 JS 技能在「受限子程序 + vm」即時執行：
//  - 靜態審查先擋禁用 API（require/process/fs/net/child_process/eval/Function/import/constructor...）
//  - 子程序以 Node permission model 啟動（--experimental-permission，只准讀 runner 本身），
//    即使程式逃出 vm，也寫不了檔案、開不了子程序/worker；env 清空。
//  - vm 內只有白名單 api（經 IPC 回主程序執行並夾限參數），無 require/process/global/Buffer/fetch/timer。
//  - 同步無限迴圈由 vm timeout 打斷；async 逾時由主程序 kill 子程序；API 呼叫次數有上限。
//  - 結果（成功/錯誤/日誌）回 coder-result.json，規劃者依錯誤改程式重送（Voyager 迭代）。
//  - 成功且宣告 skill id/requires/provides 的程式由 bot 端寫入 skills-approved/，
//    之後每次執行仍走本沙盒（不再 require 進主程序），5 秒熱載入加入白名單。
const { fork } = require('child_process')
const path = require('path')

const MAX_CODE_BYTES = 32768
const BANNED = [
  [/\brequire\s*\(/, 'require()'],
  [/\bprocess\b/, 'process'],
  [/child_process/, 'child_process'],
  [/\beval\s*\(/, 'eval()'],
  [/\bFunction\s*\(/, 'Function()'],
  [/\bimport\s*\(/, 'dynamic import'],
  [/^\s*import\s/m, 'import'],
  [/\bfs\b/, 'fs'],
  [/\bnet\b|\bhttp\b|\bhttps\b|\bfetch\b|\bXMLHttpRequest\b|\bWebSocket\b/, 'network'],
  [/https?:\/\//, 'network URL'],
  [/\bconstructor\b/, 'constructor'],
  [/__proto__|__defineGetter__|__lookupGetter__/, 'proto access'],
  [/\bglobalThis\b|\bglobal\b/, 'global'],
  [/\bBuffer\b/, 'Buffer'],
  [/setInterval|setTimeout|setImmediate/, 'timers (use api.sleep)'],
  [/\.chat\s*\(/, 'chat (no chat commands)'],
  [/\bmodule\b|\bexports\b/, 'module/exports (declare via return value)']
]

function reviewCode (code) {
  const problems = []
  if (typeof code !== 'string' || !code.trim()) problems.push('empty code')
  else if (Buffer.byteLength(code) > MAX_CODE_BYTES) problems.push('code > 32KB')
  else for (const [re, label] of BANNED) if (re.test(code)) problems.push('banned: ' + label)
  return problems
}

// apiImpl: { opName: async (argsArray) => JSON-serializable result }，主程序端白名單實作+夾限
// 回傳 { ok, value, error, logs, apiCalls, durationMs, rejected? }
function runSandboxed ({ code, apiImpl, timeoutMs = 60000, maxApiCalls = 200, log = () => {} }) {
  return new Promise(resolve => {
    const problems = reviewCode(code)
    if (problems.length) {
      log('[Coder sandbox] Static review rejected', problems.join('; '))
      return resolve({ ok: false, rejected: true, error: 'review_rejected: ' + problems.join('; '), logs: [], apiCalls: 0, durationMs: 0 })
    }
    const runner = path.join(__dirname, 'sandbox-runner.js')
    const t0 = Date.now()
    let child
    try {
      child = fork(runner, [], {
        execArgv: [parseInt(process.versions.node) >= 23 ? '--permission' : '--experimental-permission', `--allow-fs-read=${runner}`],
        env: {},
        silent: true
      })
    } catch (e) {
      return resolve({ ok: false, error: 'fork_failed: ' + e.message, logs: [], apiCalls: 0, durationMs: Date.now() - t0 })
    }
    const logs = []
    let apiCalls = 0
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(killer)
      try { child.kill('SIGKILL') } catch {}
      resolve({ logs: logs.slice(-50), apiCalls, durationMs: Date.now() - t0, ...result })
    }
    const killer = setTimeout(() => {
      log('[Coder sandbox] timeout, kill subprocess', timeoutMs + 'ms')
      finish({ ok: false, error: `timeout_${timeoutMs}ms` })
    }, timeoutMs)
    child.stdout.on('data', d => { for (const line of String(d).split('\n')) if (line.trim()) logs.push(line.slice(0, 300)) })
    child.stderr.on('data', d => { for (const line of String(d).split('\n')) if (line.trim() && !/ExperimentalWarning|trace-warnings/.test(line)) logs.push('[stderr] ' + line.slice(0, 300)) })
    child.on('error', e => finish({ ok: false, error: 'child_error: ' + e.message }))
    child.on('exit', (codeExit, signal) => {
      if (!settled) finish({ ok: false, error: `child_exit code=${codeExit} signal=${signal}` })
    })
    child.on('message', async msg => {
      if (!msg || typeof msg !== 'object') return
      if (msg.type === 'log') { logs.push(String(msg.text).slice(0, 300)); return }
      if (msg.type === 'done') { finish({ ok: !!msg.ok, value: msg.value ?? null, error: msg.error || null }); return }
      if (msg.type === 'api') {
        apiCalls++
        const reply = (ok, value, error) => { try { child.send({ type: 'api-result', seq: msg.seq, ok, value: value ?? null, error: error || null }) } catch {} }
        if (apiCalls > maxApiCalls) return reply(false, null, `api_call_limit_${maxApiCalls}`)
        const fn = apiImpl[msg.op]
        if (typeof fn !== 'function') return reply(false, null, 'unknown_api_op: ' + msg.op)
        try { reply(true, await fn(Array.isArray(msg.args) ? msg.args : [])) } catch (e) { reply(false, null, String(e && e.message || e).slice(0, 300)) }
      }
    })
    try { child.send({ type: 'run', code, timeoutMs: Math.max(1000, timeoutMs - 500), ops: Object.keys(apiImpl) }) } catch (e) { finish({ ok: false, error: 'send_failed: ' + e.message }) }
  })
}

module.exports = { reviewCode, runSandboxed, MAX_CODE_BYTES }
