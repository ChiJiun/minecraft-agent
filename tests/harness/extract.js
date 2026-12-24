// Pull a top-level declaration's source out of src/bot/bot.js by name so
// tests exercise the exact production code without booting the runtime.
'use strict'
const fs = require('fs'), path = require('path')
const SRC = fs.readFileSync(path.join(__dirname, '../../src/bot/bot.js'), 'utf8')

// Index just past the bracket that closes the one at `open` (one of ( [ {),
// skipping strings, template literals and comments.
function matchClose (src, open) {
  let depth = 0
  for (let j = open; j < src.length; j++) {
    const c = src[j]
    if (c === '/' && src[j + 1] === '/') { j = src.indexOf('\n', j); if (j < 0) break; continue }
    if (c === '/' && src[j + 1] === '*') { j = src.indexOf('*/', j + 2) + 1; continue }
    if (c === "'" || c === '"' || c === '`') {
      for (j++; j < src.length && src[j] !== c; j++) if (src[j] === '\\') j++
      continue
    }
    if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') { depth--; if (depth === 0) return j + 1 }
  }
  throw new Error('unbalanced at ' + open)
}

function extractFunction (name) {
  const re = new RegExp('^(async )?function ' + name + ' ?\\(', 'm')
  const m = re.exec(SRC); if (!m) throw new Error('function not found: ' + name)
  const paramsEnd = matchClose(SRC, m.index + m[0].length - 1)
  return SRC.slice(m.index, matchClose(SRC, SRC.indexOf('{', paramsEnd)))
}

// Top-level `const NAME = ...` up to the end of its statement (first newline
// or `;` outside brackets/strings/comments).
function extractConst (name) {
  const re = new RegExp('^const ' + name + ' =', 'm')
  const m = re.exec(SRC); if (!m) throw new Error('const not found: ' + name)
  for (let j = m.index + m[0].length; j < SRC.length; j++) {
    const c = SRC[j]
    if (c === '(' || c === '[' || c === '{' || c === "'" || c === '"' || c === '`') {
      if (c === "'" || c === '"' || c === '`') { for (j++; j < SRC.length && SRC[j] !== c; j++) if (SRC[j] === '\\') j++; continue }
      j = matchClose(SRC, j) - 1; continue
    }
    if (c === '/' && SRC[j + 1] === '/') return SRC.slice(m.index, j)
    if (c === '\n' || c === ';') return SRC.slice(m.index, j)
  }
  return SRC.slice(m.index)
}

// Either form, by name.
function extractDecl (name) {
  return new RegExp('^(async )?function ' + name + ' ?\\(', 'm').test(SRC) ? extractFunction(name) : extractConst(name)
}

function load (names, scope) {
  const keys = Object.keys(scope)
  const body = names.map(extractDecl).join('\n') + '\nreturn {' + names.join(',') + '}'
  return new Function(...keys, body)(...keys.map(k => scope[k]))
}
module.exports = { extractFunction, extractConst, extractDecl, load, SRC }

// Evaluate one declaration as a value in the global scope (helpers it calls
// are looked up as globals, so define those the same way).
function globalDecl (name) {
  const s = extractDecl(name)
  const expr = s.startsWith('const ') ? s.slice(s.indexOf('=') + 1) : s
  return (0, eval)('(' + expr + ')')
}
module.exports.globalDecl = globalDecl

// Define bot.js helpers as globals for code extracted with new Function /
// eval. Needed for helpers that production code guards with
// `typeof X === 'function'`: missing, the guard silently takes the old path.
function defineGlobals (names) {
  for (const n of names) globalThis[n] = globalDecl(n)
}
module.exports.defineGlobals = defineGlobals
