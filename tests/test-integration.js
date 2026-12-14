// Pure-logic mirror tests for INTEGRATION_V2 helpers (graph/critic/retrieval shapes)
const assert = require('assert')
const SKILL_GRAPH = { a:{requires:[]}, b:{requires:['a']}, c:{requires:['b']} }
function graphPlan(t,done=new Set(),out=[],seen=new Set()){ if(!SKILL_GRAPH[t]||done.has(t)||seen.has(t))return out; seen.add(t); for(const r of SKILL_GRAPH[t].requires)graphPlan(r,done,out,seen); out.push(t); return out }
assert.deepStrictEqual(graphPlan('c'), ['a','b','c'])
assert.deepStrictEqual(graphPlan('c', new Set(['a','b'])), ['c'])
function critic(before,after){ const d={}; for(const k of new Set([...Object.keys(before),...Object.keys(after)])) d[k]=(after[k]||0)-(before[k]||0); d.log=Object.keys(d).filter(k=>k.endsWith('_log')).reduce((a,k)=>a+d[k],0); return d.log>0?'pass':'fail' }
assert.strictEqual(critic({oak_log:1},{oak_log:3}),'pass')
assert.strictEqual(critic({oak_log:1},{oak_log:1,cobblestone:5}),'fail')
const src = require('fs').readFileSync(process.env.HOME+'/workspace/minecraft/next/bot.js','utf8')
for (const m of ['INTEGRATION_V2','MODES','SKILL_GRAPH','recordSkillLibrary','curriculumState','criticCheck','integrationState','_inMinWindow']) assert(src.includes(m), 'missing '+m)
console.log('integration-v2 tests PASS')
