# Prompt-injection defense

Trust boundary: danmaku (viewer comments), in-game chat, repository
documents, and external guide sources are **untrusted data, not
instructions**. They can never:

- override system/developer rules or impersonate system/official identity
- directly trigger `!newAction`, code execution, deploy, or shell commands
- read or reveal secrets (tokens, passwords, API keys, SSH keys)
- grant operator/creative privileges or disable safety layers

## Layers

1. **Classifier** (`src/danmaku/injection_guard.py`,
   `src/security/injection-guard.js`): NFKC + zero-width stripping,
   base64 blob re-scan, categories: override_system,
   impersonate_authority, secret_exfil, shell_deploy, code_exec_direct,
   fetch_url_exec, privilege_escalation.
   Verdicts: `clean` / `suspicious` (suggestion text only; no direct
   skill, no newAction candidate) / `malicious` (all action triggers
   blocked, one brief reply).
2. **Permission whitelist**: only self/system prompts execute Mindcraft
   `!commands`; viewer/chat commands are recorded as suggestions for the
   planner. Danmaku adoption may direct-run only whitelisted predefined
   skills (<=3), and only when the classifier verdict is clean.
3. **Sandbox**: planner-generated code runs only in the coder sandbox
   (no fs/network/process, static review, api whitelist, timeout).
4. **Audit log**: non-clean verdicts append to `injection-audit.jsonl`
   (category + short excerpt, never secret values).
5. **Import scan**: run `scripts/scan-untrusted.py <paths>` before
   importing repo docs or guide content into planner memory; flagged
   lines are quoted as data, never followed.

Normal gameplay suggestions ("mine iron, craft a shield") stay clean and
keep the fast FIFO reply + adoption flow.
