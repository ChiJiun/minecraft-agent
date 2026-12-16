// ARCH_AUDIT_BATCH1 (P1-4): comment-swallow guard. A line comment marker
// placed before live code silently deletes that code (kbLiveCtx inWater/
// oxygen, combatLoop shield equip, snapshot fields, circuit fallback).
// This scanner flags code-shaped text after a // on a line that already
// has code before it. Legit marker explanations ("MARKER: prose") pass.
const fs = require('fs'); const path = require('path'); const assert = require('assert');

function findCommentSwallows(src) {
  const hits = [];
  src.split('\n').forEach((line, i) => {
    const idx = line.indexOf('//');
    if (idx < 0) return;
    const before = line.slice(0, idx);
    const after = line.slice(idx + 2);
    if (!before.trim()) return; // whole-line comment
    if (/https?:/.test(before)) return;
    const codeAfter =
      /\bawait\s+[A-Za-z_$]/.test(after) ||
      /;\s*if\s*\(/.test(after) ||
      /\b[A-Z][A-Z0-9_]*_V\d+\s+[A-Za-z_$][\w$]*\s*:\s*(\(|[A-Za-z_$][\w$]*\s*\(|\d|true|false|null|\[|\{)/.test(after) || // MARKER field: value
      /\s{3,}[A-Za-z_$][\w$]*\s*:\s*(\(|[A-Za-z_$][\w$]*\s*\(|\[)/.test(after); // padded field:
    if (codeAfter) hits.push({ line: i + 1, text: line.trim().slice(0, 200) });
  });
  return hits;
}

const root = path.join(__dirname, '..');
const files = ['src/bot/bot.js', 'src/harness/harness.js'];
// Also scan the deploy candidate when present (next/bot.js is what ships).
const nextBot = path.join(root, '..', '..', 'next', 'bot.js');
for (const f of files) {
  const hits = findCommentSwallows(fs.readFileSync(path.join(root, f), 'utf8'));
  assert.deepStrictEqual(hits, [], f + ' comment swallows: ' + JSON.stringify(hits));
}
if (fs.existsSync(nextBot)) {
  const hits = findCommentSwallows(fs.readFileSync(nextBot, 'utf8'));
  assert.deepStrictEqual(hits, [], 'next/bot.js comment swallows: ' + JSON.stringify(hits));
}
// Specific regressions from the audit must stay fixed.
const bot = fs.readFileSync(path.join(root, 'src/bot/bot.js'), 'utf8');
assert(/inWater: physicallyInWater\(\), oxygen:/.test(bot), 'kbLiveCtx inWater/oxygen live');
assert(!/\/\/[^\n]*if \(has\('shield'\)/.test(bot), 'shield equip not in comment');
assert(/exploreGate: exploreGateDecision/.test(bot), 'snapshot exploreGate live');
// Scanner self-check: synthetic swallow is caught, prose passes.
assert.strictEqual(findCommentSwallows("x(), // MARKER_V1 inWater: foo(),").length, 1);
assert.strictEqual(findCommentSwallows("x() // MARKER_V1: explanation (prose only)").length, 0);
console.log('test-comment-swallow PASS');
