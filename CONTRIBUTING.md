# Contributing / Joining the integration

Help integrate minecraft-agent's self-built survival skills, knowledge base, planner, audit, danmaku, and viewer fully into the Mindcraft core. Read [README.md](README.md), [ARCHITECTURE.md](ARCHITECTURE.md), [ROADMAP.md](ROADMAP.md), and [docs/coverage-checklist.md](docs/coverage-checklist.md) first.

## Branches

| Branch | Purpose | Rules |
|---|---|---|
| `main` | External-project integration build | Mindcraft is the core, model calls are replaced by Muse, and this project's necessary flows are layered on top; this is the main public version. |
| `self-built` | Complete self-built build | Preserves the full self-built skills, knowledge/memory, planner, audit, danmaku, viewer, and deployment docs for reference, migration, and others joining the integration. |

PRs that change the Mindcraft core or wire self-built modules into it target `main`; PRs that complete or fix the self-built build target `self-built`. Move self-built modules to `main` one at a time after tests and live/livestream verification — never overwrite `main` wholesale with `self-built`.

## Before you start

1. Comment on the issue to claim it, so several people do not build the same module; if there is no issue, open one with the Integration task template.
2. State the module to migrate or change, source files, target files, and how it will be verified.
3. Check licenses for external code first: compatible licenses such as MIT/ISC must keep their notices and update `THIRD_PARTY_NOTICES.md`; unlicensed projects may only be clean-room reimplemented as concepts, never copied.
4. Model calls stay on the Muse adapter; do not add external LLM API keys or paid-service dependencies.
5. Never commit tokens, passwords, sessions, account caches, world saves, real host IPs/hostnames, SSH key paths, or family/other private service information; configuration always uses the placeholders in `.env.example`.

## Local development

Requires Node.js ≥ 18 (20 LTS recommended) and a self-hosted Paper 1.21.4 test server. See [docs/replication.md](docs/replication.md) for replication and deployment.

```bash
git clone https://github.com/ChiJiun/minecraft-agent.git
cd minecraft-agent
git switch main          # integration build; use switch self-built for the self-built build
npm install
cp .env.example .env
npm test
```

Only connect to servers you own or that explicitly allow bots. Connecting to an online-mode server requires your own legitimate Minecraft account; do not commit credential caches to the repo.

## Integration principles

- Mindcraft is the core: Agent, ActionManager, modes, SelfPrompter, MemoryBank, commands, skills.
- Self-built features attach as overlays/modes/commands; do not build a parallel task state machine. Only one active task at a time.
- Keep the existing strengths: task commitment with delta verification, food core, night mob-spawn risk, context-based offhand switching, danmaku FIFO, viewer/HUD, replay, traffic protection, proactive audit.
- Every skill documents preconditions, success criteria, failure classification, retry cap, and how it resumes after interruption; claiming success from log text alone is forbidden.
- The reflex layer handles only real-time survival; the planner handles only non-real-time planning and failure attribution. After an emergency interruption, the original subgoal must be resumable.
- Viewer changes need desktop and mobile screenshots; bot-behavior changes need test or log evidence, distinguishing verified, awaiting natural verification, and unfinished.

## PR checklist

- Correct target branch; the description covers the problem, approach, affected modules, and verification evidence.
- `npm test` passes; new skills come with new or updated tests.
- `node --check` on changed JavaScript; matching syntax checks for Python/shell changes.
- The diff is checked for secrets, host information, world saves, and runtime state.
- Third-party code has updated license notices; docs and roadmap status are updated in sync.
- Do not present unverified integration as done; list behaviors awaiting natural triggering explicitly.

## Good first issues

Work labeled `good first issue` should be small in scope, with clear files and automatable acceptance, suitable for a first contribution. See [ROADMAP.md](ROADMAP.md#good-first-issues) for examples and how to pick one. Comment on the issue to claim it and link the issue from your PR; if stuck, report what you tried and the error message first — do not work around it with unauthorized code or external APIs.
