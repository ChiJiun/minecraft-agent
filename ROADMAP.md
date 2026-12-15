# Roadmap / Integration TODOs

## Branch roles

- `main`: **the external-project integration build**. Mindcraft is the core, model calls are replaced by Muse, and the necessary flows are layered on top: livestream, danmaku, safety, food, night behavior, offhand, replay.
- `self-built`: **the complete self-built build**. It fully preserves the self-built skills, knowledge/memory, planner, audit, danmaku, viewer, deployment, and architecture docs, as the migration source and reference version.

The integration direction is to wire `self-built` modules one by one into `main` as Mindcraft modes/commands/overlays and keep them once verified — not to overwrite wholesale. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to participate.

## Done

- [x] Mindcraft vendored as the core with its MIT license kept; external LLM providers removed in favor of the Muse file-queue provider.
- [x] `!newAction` arbitrary code writing disabled; no external LLM API.
- [x] Public-release cleanup of the self-built bot, viewer, frontend, danmaku, cam, replay, scripts, data, and deployment docs.
- [x] Task commitment, delta critic, checkpoint, failure classification, experience memory, preflight, and skill-graph concepts integrated.
- [x] Food core (8 cooked food carried + 16 in chest), night mob-spawn risk, context-based offhand switching, danmaku FIFO, traffic protection, and replay saving.
- [x] Architecture comparison, coverage matrix, replication guide, and SSH deployment notes (placeholders, no private host information).

## In progress: wiring self-built skills into the Mindcraft core

- [ ] Full coverage inventory of survival commands/modes: gathering, crafting, food, sealing in, escaping water, combat, mining, storage, building.
- [ ] For each skill: preconditions, success delta, failure classification, retry cap, checkpoint resume, and automated tests.
- [ ] Align the planner queue with Mindcraft SelfPrompter/ActionManager: a single active task, never overwriting the current subgoal.
- [ ] Align the danmaku adoption allowlist with Mindcraft commands, keeping FIFO, dedupe, SLA, and safety gates.
- [ ] Unify viewer/HUD state sources so self-built bot and Mindcraft overlay fields do not drift.
- [ ] Briefly switch to the Mindcraft core for live verification: login, movement, gathering, night, danmaku, HUD, reconnect; roll back to the self-built build on failure.
- [ ] Once the switch verifies, mark `main` as the official integration build; `self-built` keeps preserving the complete self-built version.

## Survival and main line to verify

- [ ] Actual cooked-food income and reserves: 8 carried, 16 in chest, including natural verification of hunting/cooking/farming/fishing.
- [ ] Bed, small base, chest storage, and a death-recovery kit actually built and verified by screenshot.
- [ ] Iron shield remade, full iron armor, iron pickaxe, enchanting route.
- [ ] Natural verification of night capability tiers: sleep in a bed, work in a lit base, limited night travel, seal in.
- [ ] Natural offhand verification: shield blocking, torch placement, eating at low health, totem.
- [ ] Natural combat verification: retreat from multiple mobs, kiting creepers, skeleton cover, escaping endermen.
- [ ] Main line: iron gear → diamond/enchanting → Nether fortress → Eyes of Ender → Ender Dragon; all advancements are post-game cleanup.

## Viewer / danmaku / replay

- [ ] Periodic screenshot regression checks for viewer desktop/mobile/reconnect/loading.
- [ ] Accumulate new danmaku reply-latency samples; verify the p95 target and declining quality flags.
- [ ] Full replay player: jump to deaths/advancements, export, long-term retention policy.
- [ ] Traffic-protection load test and viewer-cap notice verification.

## Docs and community

- [x] CONTRIBUTING, issue/PR templates, roadmap, and good-first-issue notes.
- [ ] CI: syntax checks, unit tests, secret scanning, docs link checks.
- [ ] Example config and a minimal runnable demo: Paper + bot + viewer, with no private host information.
- [ ] Auto-generated module-migration status table so the roadmap does not drift from the code.

## Good first issues

A `good first issue` suits a first contribution: small scope, clear files, no deployment or account access, automatable acceptance. Comment on the issue to claim it first; the PR should link the issue and attach test evidence.

| Example | Scope | Acceptance |
|---|---|---|
| Add failure-classification tests for one skill | `tests/` + the matching command | `npm test` passes, covering missing precondition / no progress / dangerous interruption |
| Docs link and placeholder check | `README.md`, `docs/` | No dead links, no real host information |
| HUD missing-field fallback | `src/frontend/` | Desktop/mobile screenshots, no broken images or overflow |
| Knowledge-base dedupe and format validation | `data/knowledge.json` + tests | Valid JSON, correct category counts |
| Danmaku dedupe edge cases | `src/danmaku/` + tests | Similar comments merged, different meanings not wrongly dropped |
| Fill in example task queues | `examples/` + docs | Examples parse; allowlisted task names are correct |

Not suitable as good first issues: switching the production bot, changing deployment/firewall/public ports, handling account credentials, bulk-copying unauthorized external code, or changes that need private host information to verify.
