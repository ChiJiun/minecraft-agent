// AUDIT1855_POLICY_DEFER_CIRCUIT_V1 replay: 2026-12-16 10:53-10:57Z empty
// inventory daytime: gatherWood/organizeInventory/craftChain deferred for
// chest food 128 blocks away (migration deferring chestStore itself),
// each deferral recorded as ActionManager circuit failure; fleeOrFight
// watch opened after 1229 failures; respawn danger sealed bot in daytime
// hole for a skeleton 16 blocks below.
const fs=require('fs'),assert=require('assert')
const bot=fs.readFileSync(__dirname+'/../src/bot/bot.js','utf8')
const am=fs.readFileSync(__dirname+'/../src/mindcraft/src/agent/action_manager.js','utf8')
// deferral marking + outer translation, internal boolean preserved
assert(bot.includes('function markPolicyDefer')&&bot.includes('function takePolicyDefer'))
assert(bot.includes("const _pd = innerResult === false && takePolicyDefer(name)")&&bot.includes("return _pd ? { status: 'policy_deferred' }")) // RECOVERY_CONTINUITY_V1 flag form
assert(bot.includes("takePolicyDefer(id) ? { status: 'policy_deferred' }"))
assert(bot.includes("takePolicyDefer('fleeOrFight') ? { status: 'policy_deferred' }"))
assert((bot.match(/return markPolicyDefer\(name\)/g)||[]).length>=5,'early defer paths marked')
assert(bot.includes('if (!verified && policyCancelled) markPolicyDefer(name)') || bot.includes('if (!verified && (policyCancelled || _policyCooled)) markPolicyDefer(name)')) // AUDIT1925 widened the condition
// ActionManager: policy_deferred neither success nor circuit failure
assert(am.includes("const policyDeferred = value?.status === 'policy_deferred'"))
assert(am.includes('const neutralOutcome = policyDeferred'), 'AUDIT2025 neutral outcome includes policy deferral')
assert(am.includes('else if (!neutralOutcome && !entry.token.cancelled && !entry.token.preemptedBy)'), 'breaker skips neutral outcomes')
assert(am.includes('else if (!neutralOutcome) this.audit.failed++'), 'audit.failed skips neutral outcomes')
// restock deadlock: migration-deferred chest counts as cooling
assert(bot.includes('chestRetrievalBlockedNow()')) // RECOVERY_CONTINUITY_V1 enclosed+migration block also priced
const seg=bot.slice(bot.indexOf('function mineRestockDecision'),bot.indexOf('function mineRestockDecisionNow'))
const {mineRestockDecision}=new Function(seg+';return {mineRestockDecision}')()
const replay=mineRestockDecision({urgency:7.29,carryCooked:0,chestCooked:4,chestDist:128})
assert.strictEqual(replay.action,'restock','replay: far chest still priced restock when reachable')
const blocked=mineRestockDecision({urgency:7.29,carryCooked:0,chestCooked:4,chestDist:128,chestCooling:true})
assert.strictEqual(blocked.action,'mine','chest retrieval blocked: do not defer gatherWood, work locally')
// respawn danger vertical pricing
const m=bot.match(/function respawnDangerDecision[\s\S]*?\n}\nfunction respawnDangerNow/)
eval(m[0].replace(/\nfunction respawnDangerNow$/,''))
const deaths=Array.from({length:5},(_,i)=>({ageMs:3600000,dist:30,ranged:false}))
const below=respawnDangerDecision({recentDeaths:deaths,hostiles:[{name:'skeleton',d:19.9,dy:-16}],emptyInventory:true,shield:false,weapon:false,night:false,distToRespawn:60})
assert.notStrictEqual(below.action,'digInOrLeave','skeleton 16 below must not seal daytime bot: '+JSON.stringify(below))
const level=respawnDangerDecision({recentDeaths:deaths,hostiles:[{name:'skeleton',d:19.9,dy:0}],emptyInventory:true,shield:false,weapon:false,night:false,distToRespawn:60})
assert(level.score>below.score,'same-level ranged scores higher than cave-below')
const pillager=respawnDangerDecision({recentDeaths:[{ageMs:60000,dist:2,ranged:true}],hostiles:[{name:'pillager',d:2.2,dy:0},{name:'pillager',d:3,dy:1}],emptyInventory:true,shield:false,weapon:false,night:true,distToRespawn:1})
assert.strictEqual(pillager.action,'digInOrLeave','pillager loop still digs in')
console.log('test-audit1855-policy-defer-circuit PASS',below,level)
