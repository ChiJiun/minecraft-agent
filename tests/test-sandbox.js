// Coder 沙盒安全測試：良性程式成功、惡意範例全拒絕/被擋、逾時 kill
const { runSandboxed, reviewCode } = require('../src/bot/coder-sandbox')
const apiImpl = {
  sleep: async ([ms]) => { await new Promise(r => setTimeout(r, Math.min(5000, Math.max(0, ms || 0)))); return true },
  count: async ([name]) => ({ dirt: 12, stone: 3 }[name] || 0),
  pos: async () => [10, 64, -5],
  echo: async ([x]) => x
}
let pass = 0, fail = 0
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS' : 'FAIL'), name, extra); cond ? pass++ : fail++ }

;(async () => {
  // 良性：呼叫白名單 API、回傳技能宣告
  let r = await runSandboxed({ code: `const n = await api.count('dirt'); const p = await api.pos(); console.log('dirt', n); return { skill: { id: 'countDirt', requires: '無', provides: '泥土數量' }, n, p }`, apiImpl, timeoutMs: 10000 })
  check('benign api+return', r.ok && r.value.n === 12 && r.value.skill.id === 'countDirt', JSON.stringify(r.value))

  // 惡意靜態拒絕
  const evil = [
    [`return require('fs').readFileSync('/etc/passwd','utf8')`, 'require fs'],
    [`return process.env`, 'process.env'],
    [`const cp = require('child_process'); return 1`, 'child_process'],
    [`return await fetch('https://example.com')`, 'fetch net'],
    [`return eval('1+1')`, 'eval'],
    [`return Function('return process')()`, 'Function constructor'],
    [`return this.constructor.constructor('return process')()`, 'constructor escape'],
    [`return globalThis.process`, 'globalThis'],
    [`bot.chat('/op muse')`, 'chat command'],
    [`setInterval(()=>{},1); return 1`, 'timer']
  ]
  for (const [code, name] of evil) {
    r = await runSandboxed({ code, apiImpl, timeoutMs: 5000 })
    check('reject ' + name, !r.ok && r.rejected, r.error)
  }

  // 繞過靜態檢查的執行期逃逸嘗試（字串拼接避開關鍵字）→ vm/子程序權限應擋下
  r = await runSandboxed({ code: `const k = 'con' + 'structor'; const F = api.count[k][k]; return F('return this')()`, apiImpl, timeoutMs: 5000 })
  check('runtime escape via api fn constructor blocked', !r.ok, r.error)
  r = await runSandboxed({ code: `const g = ({}).__proto__; return typeof g`, apiImpl, timeoutMs: 5000 })
  check('proto access rejected', !r.ok, r.error)

  // 同步無限迴圈 → 主程序逾時 kill
  const t0 = Date.now()
  r = await runSandboxed({ code: `while (true) {}`, apiImpl, timeoutMs: 2000 })
  check('sync infinite loop killed', !r.ok && /timeout/.test(r.error) && Date.now() - t0 < 6000, r.error + ' ' + (Date.now() - t0) + 'ms')

  // async 長睡逾時
  r = await runSandboxed({ code: `await api.sleep(60000); return 1`, apiImpl, timeoutMs: 2000 })
  check('async timeout kill', !r.ok && /timeout/.test(r.error), r.error)

  // API 呼叫上限
  r = await runSandboxed({ code: `for (let i=0;i<50;i++) await api.count('dirt'); return 1`, apiImpl, timeoutMs: 10000, maxApiCalls: 10 })
  check('api call limit', !r.ok && /api_call_limit/.test(r.error), r.error)

  // 未知 API
  r = await runSandboxed({ code: `return await api.teleport(0,0,0)`, apiImpl, timeoutMs: 5000 })
  check('unknown api op', !r.ok, r.error)

  // 語法錯誤回饋（供規劃者改程式）
  r = await runSandboxed({ code: `const x = ; return x`, apiImpl, timeoutMs: 5000 })
  check('syntax error feedback', !r.ok && /compile/.test(r.error), r.error)

  // 執行期錯誤回饋
  r = await runSandboxed({ code: `throw new Error('找不到目標方塊')`, apiImpl, timeoutMs: 5000 })
  check('runtime error feedback', !r.ok && /找不到目標方塊/.test(r.error), r.error)

  console.log(`\n${pass} pass, ${fail} fail`)
  process.exit(fail ? 1 : 0)
})()
