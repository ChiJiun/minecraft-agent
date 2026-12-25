// AUDIT0825_SHORE_DEFER_EVIDENCE_V1: live geometry 2026-12-22 daytime
// hp20/food13 empty-handed, only tree score90.79 base44.35 wetCost46.44
// vuln1.598 alternative29.6 -> defer at evidence0. AUDIT0855_DEATH205
// superseded the old evidence->chop step (it chopped a drowned-held tree
// and died): repeated zero-increment rotations now price explore-inland,
// never the lethal wet chop; dry candidate always chops; continuity.
const fs=require('fs'),path=require('path');
const src=fs.readFileSync(path.join(__dirname,'../src/bot/bot.js'),'utf8');
const seg=src.slice(src.indexOf('function audit1855Vulnerability'),src.indexOf('// AUDIT1855_DEATH178 dawn sealed-exit'));
const {audit1855GatherWoodChoiceDecision}=new Function(seg+';return {audit1855GatherWoodChoiceDecision}')();
const cand={score:90.79,base:44.35,waterPenalty:29.01,drownedPenalty:17.27,wetness:0.73};
const a=audit1855GatherWoodChoiceDecision({candidates:[cand],vulnerability:1.598,deferEvidence:0});
console.log('ev0',a.action,a.wetCost,a.alternativeCost); if(a.action!=='defer')process.exit(1);
const b=audit1855GatherWoodChoiceDecision({candidates:[cand],vulnerability:1.598,deferEvidence:3,deferWaitedMs:240000});
console.log('ev3',b.action,b.wetCost,b.alternativeCost,b.exploreCost); if(b.action!=='explore')process.exit(1);
if(!(b.exploreCost<a.alternativeCost))process.exit(1); // evidence priced waiting out
if(b.alternativeCost!==a.alternativeCost)process.exit(1); // wait price itself unchanged
const dry=audit1855GatherWoodChoiceDecision({candidates:[{score:90,base:44,wetness:0}],vulnerability:2});
if(dry.action!=='chop')process.exit(1);
let prev=Infinity;for(let e=0;e<=6;e++){const r=audit1855GatherWoodChoiceDecision({candidates:[cand],vulnerability:1.598,deferEvidence:e});if(r.exploreCost>prev)process.exit(1);if(r.action==='chop')process.exit(1);prev=r.exploreCost} // explore cost falls with evidence; wet chop never forced
console.log('PASS audit0825 shore defer evidence');
