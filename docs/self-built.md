# Complete self-built build (self-built branch)

The `self-built` branch preserves the complete self-built version as the migration source and reference; `main` is the external-project integration build, with Mindcraft as the core, model calls replaced by Muse, and self-built strengths integrated into its native architecture. Never overwrite `main` wholesale with `self-built`; wire self-built modules in one by one as Mindcraft modes/commands/intents, verify, then merge into `main`.

## Content map

| Area | Location |
|---|---|
| Self-built bot core, skills, reflexes, vision | `src/bot/` |
| Knowledge base, rules, strategy, and progression-route data | `data/`, `docs/skill/references/strategy-guide.md`, `docs/skill/references/advancement-route.md` |
| Skill list and imported skills | `docs/skill/references/skill-reference.md`, `docs/skill/references/imported-skills.md`, `src/bot/skills-approved/` |
| Memory and experience | `docs/skill/references/public-memory.md`, `docs/skill/references/agent-methods.md`, `data/rules.json` |
| Planner / harness | `docs/skill/references/planner-loop.md`, `docs/skill/references/harness.md`, `docs/muse-adapter.md`, `ARCHITECTURE.md` |
| Proactive audit and operations | `docs/operations.md`, `scripts/health-check.sh`, `scripts/deploy-guard.sh` |
| Danmaku FIFO / replies / adoption | `src/danmaku/`, `docs/skill/references/danmaku-review.md` |
| Viewer / HUD / frontend | `src/viewer/`, `src/frontend/`, `docs/skill/references/viewer-projects.md` |
| Cam / replay | `src/cam/`, `src/replay/` |
| Deployment and replication | `docs/replication.md`, `docs/deployment-ssh.md`, `deploy/systemd/`, `.env.example` |
| Architecture comparison and coverage | `docs/comparison.md`, `docs/coverage-matrix.md`, `docs/coverage-checklist.md` |
| Joining the integration | `CONTRIBUTING.md`, `ROADMAP.md`, `.github/` |
| Replication prompt for Muse | `docs/muse-replication-prompt.md` |

The public version contains no world saves, account credentials, reply tokens, real host IPs/hostnames, SSH key paths, or family/other private service information; deployment values always use placeholders and a local `.env`.
