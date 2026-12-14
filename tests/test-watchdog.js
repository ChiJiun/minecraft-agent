// WATCHDOG_V2: rollback only, never a restart loop.
//  - scripts/mindcraft-watchdog.sh with a fake systemctl: stale heartbeat that
//    recovers -> no action; still stale -> disable mc-mindcraft + enable
//    mc-bot, and never `restart`.
//  - SIGUSR2 has a handler (default action used to kill the process).
//  - bot.js physics watchdog: loop stall is not a disconnect, no exit in
//    EMBEDDED mode, exit budget 2 per 30 min.
'use strict'
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path')
const { spawnSync, spawn } = require('child_process')
const root = path.join(__dirname, '..')
const script = path.join(root, 'scripts/mindcraft-watchdog.sh')
function setup () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-'))
  const calls = path.join(dir, 'calls')
  const fake = path.join(dir, 'systemctl')
  fs.writeFileSync(fake, `#!/usr/bin/env bash\necho "$*" >> ${calls}\ncase "$1" in is-active) exit 0;; show) echo 999999;; esac\nexit 0\n`, { mode: 0o755 })
  const hb = path.join(dir, 'hb.json'); fs.writeFileSync(hb, '{}')
  const old = (Date.now() / 1000) - 120; fs.utimesSync(hb, old, old)
  return { dir, calls, fake, hb, env: { ...process.env, HB: hb, LOG: path.join(dir, 'wd.log'), RECHECK_SECS: '2', SYSTEMCTL: fake } }
}
// A: still stale -> rollback, no restart
{
  const s = setup()
  const r = spawnSync('bash', [script], { env: s.env, encoding: 'utf8' })
  const calls = fs.readFileSync(s.calls, 'utf8')
  assert.ok(/disable --now mc-mindcraft/.test(calls) && /enable --now mc-bot/.test(calls), 'rollback expected: ' + calls)
  assert.ok(!/restart/.test(calls), 'must never restart: ' + calls)
  assert.ok(/rollback/.test(r.stdout))
}
// B: heartbeat recovers during the re-check -> no action
{
  const s = setup()
  const child = spawn('bash', [script], { env: s.env })
  setTimeout(() => fs.writeFileSync(s.hb, '{"fresh":1}'), 700)
  child.on('exit', () => {
    const calls = fs.readFileSync(s.calls, 'utf8')
    assert.ok(!/disable|enable|restart/.test(calls), 'recovered stall must not act: ' + calls)
    // C: static guards
    const main = fs.readFileSync(path.join(root, 'src/mindcraft/main.js'), 'utf8')
    assert.ok(/process\.on\('SIGUSR2'/.test(main), 'SIGUSR2 diagnostic handler')
    const bot = fs.readFileSync(path.join(root, 'src/bot/bot.js'), 'utf8')
    const wd = bot.slice(bot.indexOf('WATCHDOG_V2'), bot.indexOf("bot.on('kicked'"))
    assert.ok(/loopGapMs > staleMs - 10000/.test(wd), 'loop stall is not a disconnect')
    assert.ok(/if \(EMBEDDED\) \{[^}]*return \}/.test(wd), 'no exit in EMBEDDED mode')
    assert.ok(/exits\.length >= 2/.test(wd), 'exit budget')
    console.log('WATCHDOG_V2 PASS')
  })
}
