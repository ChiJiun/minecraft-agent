// Runs every tests/test-*.js|mjs (plus soak-mindcraft.mjs) one by one, keeps
// going past a failure so one broken test cannot hide the rest, and exits 1
// if any failed. New test files are picked up automatically; nothing has to
// be added to package.json. Usage: npm test [-- name-filter]
'use strict'
const { spawnSync } = require('child_process')
const fs = require('fs'), path = require('path')
const dir = __dirname
const filter = process.argv[2] || ''
const files = fs.readdirSync(dir)
  .filter(f => (/^test-.*\.(m?js)$/.test(f) || f === 'soak-mindcraft.mjs') && f.includes(filter))
  .sort()
const env = { ...process.env, SOAK_MS: process.env.SOAK_MS || '15000' } // compressed soak: 15s in the chain, npm run test:soak for the long run
const failed = []; let known = 0
const t0 = Date.now()
for (const f of files) {
  const t = Date.now()
  const r = spawnSync(process.execPath, [path.join(dir, f)], { cwd: path.join(dir, '..'), env, encoding: 'utf8', timeout: 300000 })
  const out = (r.stdout || '') + (r.stderr || '')
  const k = (out.match(/^KNOWN-ISSUE /gm) || []).length; known += k
  const ok = r.status === 0
  if (!ok) failed.push(f)
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${f} (${((Date.now() - t) / 1000).toFixed(1)}s)${k ? ` [${k} known issue]` : ''}`)
  if (!ok) console.log(out.split('\n').filter(l => !/^\s+at /.test(l)).slice(-15).map(l => '     ' + l).join('\n'))
}
console.log(`\n${files.length - failed.length}/${files.length} passed in ${((Date.now() - t0) / 1000).toFixed(0)}s` +
  (known ? `, ${known} known decision issue line(s) (tests/KNOWN_ISSUES.md)` : ''))
if (failed.length) { console.log('failed: ' + failed.join(' ')); process.exit(1) }
