// WATER_DIG_LOCK_V1: bobbing while digging must keep crosshair on target.
// Root cause: mineflayer bot.dig lookAt only once at start; eye height
// bobbing with fixed pitch drifts crosshair off block, progress resets.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')

const m = src.match(/function waterDigLockDecision[\s\S]*?\n}/)
assert.ok(m, 'waterDigLockDecision exists')
const decide = eval('(' + m[0].replace('function waterDigLockDecision', 'function') + ')')

// Decision logic
assert.strictEqual(decide({ cursorOnTarget: true, angularDrift: 0.01, inWater: true, eyeInWater: false, vy: 0 }).reaim, false, 'on target small drift: no reaim')
assert.strictEqual(decide({ cursorOnTarget: false, angularDrift: 0.2, inWater: true, eyeInWater: false, vy: 0 }).reaim, true, 'drifted off target: reaim')
assert.strictEqual(decide({ cursorOnTarget: true, angularDrift: 0.1, inWater: true, eyeInWater: false, vy: 0 }).reaim, true, 'angular drift: reaim before losing target')
assert.strictEqual(decide({ inWater: true, eyeInWater: true, vy: 0.2 }).jump, true, 'eye submerged: jump up')
assert.strictEqual(decide({ inWater: true, eyeInWater: false, vy: -0.1 }).jump, true, 'sinking: jump')
assert.strictEqual(decide({ inWater: true, eyeInWater: false, vy: 0.2 }).jump, false, 'rising fast eye out: release jump, reduce bob amplitude')
assert.strictEqual(decide({ inWater: false, vy: 0 }).jump, null, 'on land: do not touch jump')
assert.strictEqual(decide({ elapsedMs: 3000, digMs: 6000 }).progress, 0.5)
assert.strictEqual(decide({ elapsedMs: 9000, digMs: 6000 }).progress, 1)

// Wiring: lock interval, locked aim, resume attempts, cleanup
for (const s of ['WATER_DIG_LOCK_V1', 'lockedAim', 'digLockCorrections', '[underwater digging locked]', 'clearDigTimers', 'maxAttempts = opts.keepJump ? 6 : 3']) { // log tag English since EN_I18N_V1
  assert.ok(src.includes(s), 'wired: ' + s)
}
assert.ok(/setInterval\(\(\) => \{[\s\S]{0,400}waterDigLockDecision/.test(src), '100ms lock interval calls decision')

// Simulation: bobbing eye, target block centre 2 blocks ahead at eye level.
// Fixed pitch (old): crosshair y at target plane drifts with eye bob.
// Lock (new): reaim pitch each 100ms tick, crosshair stays on block.
function sim (lock) {
  let onTargetTicks = 0; let corrections = 0
  const targetY = 64.5; const dist = 2
  let pitch = Math.atan2(targetY - 64.5, dist) // start aligned, eye 64.5
  for (let t = 0; t < 6000; t += 100) {
    const eyeY = 64.5 + 0.65 * Math.sin(t / 450) // jump-held bobbing +-0.65 (aim point near block edge drifts off sooner)
    const vy = Math.cos(t / 450) * 0.14
    const crossY = eyeY + Math.tan(pitch) * dist
    const onTarget = Math.abs(crossY - targetY) < 0.5
    if (onTarget) onTargetTicks++
    if (lock) {
      const wantPitch = Math.atan2(targetY - eyeY, dist)
      const dec = decide({ cursorOnTarget: onTarget, angularDrift: Math.abs(wantPitch - pitch), inWater: true, eyeInWater: eyeY < 64.2, vy })
      if (dec.reaim) { pitch = wantPitch; corrections++ }
    }
  }
  return { onTargetTicks, corrections, total: 60 }
}
const oldSim = sim(false); const newSim = sim(true)
assert.ok(oldSim.onTargetTicks < oldSim.total, `old fixed-pitch drifts off target (${oldSim.onTargetTicks}/${oldSim.total})`)
assert.ok(newSim.onTargetTicks >= 58, `lock keeps crosshair on target (${newSim.onTargetTicks}/${newSim.total}, corrections=${newSim.corrections})`)
assert.ok(newSim.corrections > 0, 'lock actually reaimed during bobbing')
console.log(`test-water-dig-lock PASS old=${oldSim.onTargetTicks}/60 new=${newSim.onTargetTicks}/60 corrections=${newSim.corrections}`)
