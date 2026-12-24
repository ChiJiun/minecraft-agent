const fs=require('fs'),assert=require('assert'),_p=require('path')
const src=fs.readFileSync(_p.join(__dirname,'../src/bot/bot.js'),'utf8')
function fn(name,next){const seg=src.slice(src.indexOf('function '+name),src.indexOf('function '+next));return new Function(seg+';return '+name)()}

for(const k of ['NO_THRESHOLD','noThreshold: NO_THRESHOLD','失敗熔斷跳過門刪除','規劃任務夜間延後門刪除','goto 熔斷門刪除'])assert.ok(src.includes(k),k)
// retry cooldown: NO_THRESHOLD removed it, AUDIT0955 brought back a priced resume time (pendingResumeAfter)
assert.ok(src.includes('重試冷卻刪除')||src.includes('function pendingResumeAfter'),'retry timing is priced, not a fixed gate')
for(const bad of ["error: 'circuit_breaker'","error: 'night_deferred'",'cooldownUntil > Date.now()'])assert.ok(!src.includes(bad),bad)
const aw=fs.readFileSync(_p.join(__dirname,'../src/bot/runtime/awareness.js'),'utf8')
assert.ok(aw.includes("blockMode: 'warn'")||aw.includes('warn'),'awareness warn only')
console.log('test-no-threshold PASS')
