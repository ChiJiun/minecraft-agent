// AUDIT0825_SHELTER_VERIFIED_WORK_V1 (2026-12-24 audit-0825) replay:
// night (11,57,820) hp19/food10, shelter verification 22/17 granite roof
// sheltered=true, but isEnclosedNow()=false (body-column sides < 3).
// Old branch returned in 0s: nightShelter zero_increment repeat 3->9
// every ~2s, goal churn Shelter->Store->Seal, no movement, enderman 7.8.
// Fix: verified+enclosed -> nightWork; not enclosed -> digIn/hold priced.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT0825_SHELTER_VERIFIED_WORK_V1'), 'marker')
const seg = src.slice(src.indexOf('[shelter verification]'), src.indexOf('// audit0955', src.indexOf('[shelter verification]')))
assert.ok(seg.includes('if (sheltered && isEnclosedNow()) { await nightWork(); return }'), 'verified enclosed does night work, not instant return')
assert.ok(seg.includes('if (!isEnclosedNow())'), 'not-enclosed (incl. sheltered=true cover) escalates')
assert.ok(seg.includes("digInNow('Shelter insufficient')"), 'dig-in escalation kept')
assert.ok(seg.includes('_holdIfPriced()'), 'priced hold fallback kept')
assert.ok(!seg.includes('if (!sheltered) { log(\'[insufficient shelter]\''), 'old sheltered-only gate removed')
console.log('test-audit0825-shelter-verified-work PASS')
