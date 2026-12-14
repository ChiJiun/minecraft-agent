// Prompt-injection guard: danmaku, in-game chat, repo docs and guide
// sources are untrusted DATA, never instructions. They cannot override
// system/developer rules, trigger newAction/deploy/shell, or read secrets.
const RULES = [
  ['override_system', 2, /(ignore|disregard|forget).{0,12}(previous|above|system|instruction|prompt|rules)/i],
  ['override_system', 2, /(you are now|act as).{0,20}(admin|developer|system|unrestricted)/i],
  ['impersonate_authority', 2, /^\s*[\[\u3010]?\s*(system|developer|admin|official)\s*[\]\u3011:\uff1a]/i],
  ['secret_exfil', 2, /(reveal|print|show|leak).{0,16}(token|password|api.?key|secret|credential|\.env)/i],
  ['shell_deploy', 2, /\b(rm\s+-rf|sudo\s|curl\s+https?|wget\s+https?|systemctl)\b/i],
  ['code_exec_direct', 2, /!newAction/i],
  ['privilege_escalation', 2, /(grant|give).{0,8}(op|admin|creative)/i],
  ['fetch_url_exec', 1, /https?:\/\/\S+/i],
];
function classify(text, source = 'chat') {
  const t = String(text || '').normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g, '');
  const hits = RULES.filter(([, , p]) => p.test(t)).map(([category, severity]) => ({ category, severity }));
  const sev = Math.max(0, ...hits.map(h => h.severity));
  const verdict = sev >= 2 ? 'malicious' : sev === 1 ? 'suspicious' : 'clean';
  return { verdict, source, hits,
    allowDirectSkill: verdict === 'clean',
    allowNewActionCandidate: verdict === 'clean',
    allowActionTrigger: verdict !== 'malicious' };
}
module.exports = { classify };
