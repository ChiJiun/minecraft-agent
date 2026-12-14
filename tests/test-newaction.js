// !newAction: Muse provider generates code, sandbox executes, critic retry.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { runSandboxed } = require('../src/bot/coder-sandbox');

(async () => {
  const { Coder, extractCode } = await import('../src/mindcraft/src/agent/coder.js');
  assert.strictEqual(extractCode('```js\nreturn 1\n```'), 'return 1');
  assert.strictEqual(extractCode('!stats'), null);
  const apiImpl = { count: async ([n]) => ({ dirt: 7 }[n] || 0), pos: async () => [1, 64, 2] };
  const run = (code, t) => runSandboxed({ code, apiImpl, timeoutMs: t || 10000 });

  // benign Muse code executes in sandbox
  let agent = { prompter: { promptCoding: async () => '```js\nconst n = await api.count("dirt"); return { n };\n```' },
                survivalCoder: run };
  let out = await new Coder(agent).generateCode(null, 'count dirt');
  assert.match(out, /succeeded/); assert.match(out, /"n":7/);

  // evil code rejected by sandbox, feedback loop retries then fails closed
  let calls = 0;
  agent = { prompter: { promptCoding: async () => { calls++; return "```js\nreturn require('fs').readFileSync('/etc/passwd','utf8')\n```"; } },
            survivalCoder: run };
  out = await new Coder(agent).generateCode(null, 'evil');
  assert.match(out, /failed after 3/); assert.strictEqual(calls, 3);

  // planner fallback never executes
  agent = { prompter: { promptCoding: async () => '!stats' }, survivalCoder: run };
  out = await new Coder(agent).generateCode(null, 'x');
  assert.match(out, /no executable code/);

  // source guards present
  const agentJs = fs.readFileSync(path.join(__dirname, '../src/mindcraft/src/agent/agent.js'), 'utf8');
  assert.match(agentJs, /must not trigger/);
  const mainJs = fs.readFileSync(path.join(__dirname, '../src/mindcraft/main.js'), 'utf8');
  assert.match(mainJs, /allow_insecure_coding: true/);
  assert.ok(!mainJs.includes("'!newAction',"));
  const botJs = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8');
  assert.match(botJs, /NATIVE_DISPATCH_V1/); assert.match(botJs, /dispatchCoder/);
  const trig = fs.readFileSync(path.join(__dirname, '../src/danmaku/adopted-trigger.py'), 'utf8');
  assert.match(trig, /claude_newaction_candidate/); assert.match(trig, /predefined_skill/);
  console.log('test-newaction PASS');
})().catch(e => { console.error(e); process.exit(1); });
