const fs=require('fs');const src=fs.readFileSync(process.env.HOME+'/workspace/minecraft/next/bot.js','utf8');
function extract(name){const i=src.indexOf('function '+name);if(i<0)throw new Error('missing '+name);let d=0;for(let j=src.indexOf('{',i);j<src.length;j++){if(src[j]==='{')d++;if(src[j]==='}'&&--d===0)return src.slice(i,j+1)}throw new Error('unclosed '+name)}
eval(extract('classifyTaskFailure'));
const cases=[
 ['mineIron','前置缺料 無石鎬',false,false,'missing_precondition'],
 ['explore','No path 不可達',false,false,'transient_path_or_target_moved'],
 ['collectFood','未達完成增量',false,false,'no_progress_timeout'],
 ['huntFood','黃昏政策',true,false,'policy_deferred'],
 ['gatherWood','COMBAT_REFLEX_INTERRUPT',false,true,'unsafe_context'],
 ['x','unknown_task',false,false,'capability_gap']];
let pass=0;for(const [n,r,p,i,want] of cases){const got=classifyTaskFailure(n,r,p,i);if(got!==want)throw new Error(`${n} ${got}!=${want}`);pass++}
for(const marker of ['SOURCE_PORT_V1','recordTaskExperience','preflightTask','taskFlowState','armorManager.equipAll','佇列邊界重驗'])if(!src.includes(marker))throw new Error('missing marker '+marker);
console.log(`SOURCE_PORT tests ${pass}/${cases.length} PASS markers PASS`);
