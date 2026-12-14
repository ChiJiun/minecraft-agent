// Pull a top-level function's source out of src/bot/bot.js by name so the
// harness profiles the exact production code without booting the runtime.
'use strict'
const fs = require('fs'), path = require('path')
const SRC = fs.readFileSync(path.join(__dirname, '../../src/bot/bot.js'), 'utf8')
function extractFunction (name) {
  const re = new RegExp('^(async )?function ' + name + ' \\(', 'm')
  const m = re.exec(SRC); if (!m) throw new Error('function not found: ' + name)
  let i = SRC.indexOf('{', m.index), depth = 0
  for (let j = i; j < SRC.length; j++) {
    const c = SRC[j]
    if (c === '{') depth++
    else if (c === '}') { depth--; if (depth === 0) return SRC.slice(m.index, j + 1) }
  }
  throw new Error('unbalanced: ' + name)
}
function load (names, scope) {
  const keys = Object.keys(scope)
  const body = names.map(extractFunction).join('\n') + '\nreturn {' + names.join(',') + '}'
  return new Function(...keys, body)(...keys.map(k => scope[k]))
}
module.exports = { extractFunction, load, SRC }
