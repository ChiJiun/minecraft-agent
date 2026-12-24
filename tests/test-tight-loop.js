// Tight-loop / single-thread blocking guards (2026-12-14 freeze root causes).
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');
const bot = fs.readFileSync(path.join(root, 'src/bot/bot.js'), 'utf8');
globalThis.MOB_STATS = require('./harness/extract').globalDecl('MOB_STATS') // test harness: bot.js helper the extracted code calls
globalThis.death238RangedApproachDecision = require('./harness/extract').globalDecl('death238RangedApproachDecision') // test harness: bot.js helper the extracted code calls
globalThis.hostileObservationInfo = require('./harness/extract').globalDecl('hostileObservationInfo') // test harness: bot.js helper the extracted code calls
const am = fs.readFileSync(path.join(root, 'src/mindcraft/src/agent/action_manager.js'), 'utf8');
const modes = fs.readFileSync(path.join(root, 'src/mindcraft/src/agent/modes.js'), 'utf8');
const overlay = fs.readFileSync(path.join(root, 'src/mindcraft/src/agent/overlay.js'), 'utf8');
const watchdog = fs.readFileSync(path.join(root, 'scripts/mindcraft-watchdog.sh'), 'utf8');

// 1. lookAt force=true sync-block guard installed globally
assert.ok(bot.includes('__lookAtGuarded'), 'lookAt guard missing');
assert.ok(bot.includes('_origLookAt(point, false)'), 'lookAt must force=false');
assert.ok(!/bot\.lookAt\([^)]*,\s*true\)/.test(bot), 'no force lookAt call sites');

// 2. sleep() interrupt must not kill digIn/reflex/mainLoop idle
assert.ok(bot.includes('!globalThis.__digInBusy'), 'digIn interrupt guard');
// audit0355: combat interrupt only in a skill, not water escape; DEATH241 lets a
// fresh shore-yield (<15s) interrupt escapeWater, so check the guard line as a whole.
assert.ok(bot.split('\n').some(l => l.includes("(currentSkill || globalThis.__execOwner)") && l.includes("currentSkill !== 'escapeWater'") && l.includes("currentSkill !== 'fleeOrFight'") && l.includes('globalThis.__combatReflex') && l.includes('__shoreYield241At')), 'combat interrupt only in skill, never interrupts water escape (audit0355, DEATH241 shore-yield exception)');
assert.ok(bot.includes('await new Promise(r => setTimeout(r, 50))'), 'mainLoop idle raw sleep');

// 3. daytime skeleton = barrierFlee, not digIn (combatDecision unit via extract)
function extractFn (name) { const mm = bot.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}')); assert.ok(mm, name + ' extract'); return eval('(' + mm[0].replace('function ' + name, 'function') + ')') }
const surroundScore = extractFn('surroundScore');
const MOB_STATS = { zombie: { hp: 20, dmg: 3, interval: 1 }, skeleton: { hp: 20, dmg: 3, interval: 1.6 }, creeper: { hp: 20, dmg: 20, interval: 1.5 } };
const combatWinChance = extractFn('combatWinChance');
const threatScoreDecision = extractFn('threatScoreDecision');
const combatDecision = extractFn('combatDecision');
assert.strictEqual(combatDecision({ hp: 16, armor: 0, shield: false, weapon: true, nightExposed: false, nightTier: 0, hostiles: [{ name: 'skeleton', d: 10 }] }).action, 'barrierFlee');
assert.strictEqual(combatDecision({ hp: 16, armor: 0, shield: false, weapon: true, nightExposed: true, nightTier: 1, hostiles: [{ name: 'skeleton', d: 10 }] }).action, 'digIn');
assert.ok(bot.includes('nightExposed: (() => { const r = nightRisk(); return (r.surfaceSpawn || r.leadWindow || r.deepDark) && !isEnclosedNow() })()'), 'snapshot nightExposed = spawn-risk only, not daytime hostileClose (audit0325)');

// 4. every while(true) body yields (await) somewhere in its body (the
// sleep() guard list grew past the old 14-line window)
const lines = bot.split('\n');
lines.forEach((l, i) => {
  if (/while\s*\(\s*true\s*\)/.test(l)) {
    let depth = 0, end = i
    for (let j = i; j < lines.length; j++) {
      depth += (lines[j].match(/\{/g) || []).length - (lines[j].match(/\}/g) || []).length
      if (j > i && depth <= 0) { end = j; break }
    }
    const body = lines.slice(i, end + 1).join('\n');
    assert.ok(/await/.test(body), 'while(true) without await at line ' + (i + 1));
  }
});

// 5. serialization: reflex never parallel, superseded promises resolved
assert.ok(am.includes('superseded reflex'), 'superseded reflex resolves');
assert.ok(am.includes('AsyncLocalStorage'), 'ALS nested context');
assert.ok(am.includes('setImmediate'), 'pump yields between actions');
assert.ok(!am.includes('Promise.resolve().then(run)'), 'no reflex parallel bypass');

// 6. modes fire-and-forget (agent.update not blocked minutes)
assert.ok(!/await this\.execute\(/.test(modes) || modes.includes('fire'), 'modes not awaited inline');

// 7. heartbeat + throttled publish
assert.ok(overlay.includes('mindcraft-heartbeat.json'), 'heartbeat file');
assert.ok(overlay.includes('>= 10000'), 'publish throttled 10s');

// 8. watchdog: stale -> diagnostic -> restart once -> rollback
assert.ok(watchdog.includes('SIGUSR2') || watchdog.includes('USR2'), 'watchdog diagnostic');
assert.ok(watchdog.includes('rollback') && watchdog.includes('mc-bot'), 'watchdog rollback path');
assert.ok(watchdog.includes('-le 60'), 'watchdog 60s threshold');

// 9. state snapshot atomic unique tmp
assert.ok(bot.includes("_stateTmpSeq"), 'unique state tmp');

console.log('test-tight-loop PASS');
