# minecraft-agent

**Language / 語言:** **English** | [繁體中文](README.zh-TW.md)

A Minecraft Java Edition survival agent whose main body is [Mindcraft](https://github.com/mindcraft-bots/mindcraft) (Agent, ActionManager, modes, SelfPrompter, MemoryBank, commands, skills), with all model calls replaced by Muse itself (no external LLM API — see `docs/muse-adapter.md`) and the self-built survival advantages integrated into Mindcraft's native architecture (intent arbitration, modes, commands) rather than bolted on as a competing control loop. It gathers, crafts, builds, fights, and explores on its own, aiming to beat the Ender Dragon first and then complete all advancements. It ships with a switchable first-/third-person prismarine-viewer livestream and a viewer-comment interface.

> Status: the bot, viewer, livestream frontend, danmaku (viewer comments), cam, replay, scripts, and docs are all in this repo; no world saves, account credentials, or host information are included. For full replication steps see [docs/vm-harness.md and docs/replication.md](docs/replication.md), for the two-host architecture see [docs/deployment-ssh.md](docs/deployment-ssh.md), for architecture comparisons see `docs/comparison.md`, and for the Muse adapter see `docs/muse-adapter.md`.

## Architecture

```mermaid
flowchart TB
    subgraph Planner["Muse planner (non-real-time, via Mindcraft provider)"]
        P1[Milestone / goal-tree planning]
        P2[Failure attribution and replanning]
        P3[Experience-memory retrieval]
        P4[Viewer-comment review and adoption]
    end
    subgraph Runtime["Mindcraft body (Node.js, real-time)"]
        M[mainLoop]
        Q[Task queues planQueue / adoptedQueue]
        S[Mindcraft skills + runSkill: commitment / verification]
        R[Mindcraft modes / reflexes: combat / water / anti-circling]
        MEM[(memory.json experience and milestones)]
    end
    subgraph Bot["Mineflayer (under Mindcraft)"]
        MF[mineflayer]
        PF[pathfinder]
        CB[collectblock]
        PVP[pvp / armor-manager / tool / hawkeye]
        VW[prismarine-viewer livestream]
    end
    MC[(Minecraft Server<br/>Paper 1.21.4)]
    VIEW[Viewer comments]

    VIEW --> P4 --> Q
    P1 --> Q
    P2 --> Q
    MEM --> P3 --> P1
    M --> Q --> S --> MF
    R -.preempts.-> S
    S --> MEM
    MF --> PF & CB & PVP & VW
    MF <--> MC
```

Design principles:

- **Mindcraft is the body**: Mindcraft's Agent/ActionManager/modes run the bot in real time; Muse only answers non-real-time planning and failure attribution through the provider queue, while real-time survival (combat, escaping water, eating) runs in Mindcraft modes and skills without waiting for a model response.
- **Task commitment**: each task has a minimum commitment, inventory-delta verification, failure handling, and resume-after-interruption, so the bot does not thrash between goals.
- **Deterministic verification first**: success is judged by game state (inventory, position, health), not by the model's self-assessment.
- **No hard thresholds**: skills expose capabilities plus continuous cost/risk/opportunity information, and the agent weighs the situation and decides — night continue/shelter/sleep, combat, opportunistic gathering, and strategic death are all judgment calls, not binary gates.

## Memory system

- **Knowledge base** (`knowledge.json`): how to play — human techniques retrieved by situation at skill start, plus executable checks scored continuously.
- **Skill library**: the hands — roughly 46 skills plus Mindcraft modes/commands.
- **Experience memory** (`memory.json`): what happened — task successes/failures, lessons, milestones.
- **Information memory** (`info-memory.json`): what it has and where things are — inventory, equipment durability, anchors (home/bed/farm/chests), chest contents and freshness, resources/animals/dangers; updated event-driven whenever something changes.
- Actual game memory never enters this repo; de-identified templates live in `examples/templates/` with a field guide in [docs/templates.md](docs/templates.md). Architecture notes: [docs/architecture-knowledge.md](docs/architecture-knowledge.md).

## Stitched-together modules

This project stands on mature Minecraft-agent research and the Mineflayer ecosystem. Licensing details are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

| Source | License | How it is used | What it provides here |
|---|---|---|---|
| [Voyager](https://github.com/MineDojo/Voyager) | MIT | Control-primitive concepts and implementation logic adapted (MIT notice retained) | High-level primitives such as `mineBlock` / `craftItem` / `smeltItem` / `exploreUntil`; skill library (save and retrieve successful code); automatic curriculum and self-verification critic loop design |
| [Mindcraft](https://github.com/mindcraft-bots/mindcraft) | MIT | **Main body**: vendored and run as the agent itself (MIT notice retained) | Agent, ActionManager, modes reflex system, SelfPrompter, MemoryBank, commands, skills/action library |
| [GITM](https://github.com/OpenGVLab/GITM) | No license (code not released) | **Clean-room**: concepts only, implemented independently | Goal decomposition (Decomposer → Planner → Interface), summarizing successful action sequences into text memory |
| [DEPS / MC-Planner](https://github.com/CraftJarvis/MC-Planner) | No license | **Clean-room**: concepts only, implemented independently | Failure-attribution loop: Describe → Explain → Plan → Select |
| [JARVIS-1](https://github.com/CraftJarvis/JARVIS-1) | No license | **Clean-room**: concepts only, implemented independently | Memory-augmented planning: successful experiences (scene + plan) stored as retrievable memory and cited in-context while planning |
| [Plan4MC](https://github.com/PKU-RL/Plan4MC) | MIT | Skill-graph search algorithm referenced (RL policy not ported) | Tech-tree-style skill dependency graph planning: recursively resolve dependencies from inventory and prerequisites, reducing per-step Muse queries |
| Mineflayer plugins | MIT (see below) | npm dependencies, versions pinned | pathfinder (navigation), collectblock (gathering), tool (tool selection), armor-manager (auto-equip), pvp (combat), hawkeye (ranged aiming), prismarine-viewer (livestream) |

Note: `mineflayer-auto-eat` itself is MIT, but its transitive dependencies include GPL-3.0 packages, so **this project does not use auto-eat**; eating logic is implemented independently.

## Install

Requirements:

- Node.js ≥ 18 (20 LTS recommended)
- A Minecraft Java Edition server you are allowed to connect to (development/test baseline: Paper 1.21.4)
- A legitimate Minecraft account (see "Account notes" below)

```bash
git clone https://github.com/ChiJiun/minecraft-agent.git
cd minecraft-agent
npm install
cp .env.example .env   # fill in your own settings; never commit .env
npm start
```

## Layout

```
minecraft-agent/
├── README.md               # this file (English, default)
├── README.zh-TW.md         # Traditional Chinese README
├── ARCHITECTURE.md         # architecture details: main loop, task commitment, reflexes, memory formats
├── THIRD_PARTY_NOTICES.md  # third-party license notices and clean-room notes
├── LICENSE                 # MIT
├── package.json            # pinned dependency versions so old plugins are not broken by new mineflayer
├── .env.example            # environment variable template (names only, no values)
├── .gitignore
├── src/bot/                # Mineflayer bot, skills, reflexes, vision
├── src/viewer/             # livestream entry front.js + prismarine-viewer patches
├── src/frontend/           # livestream frontend modules + build/deploy
├── src/danmaku/            # viewer-comment FIFO, replies, adoption triggers (Muse host)
├── src/cam/                # real-client spectator stream (optional)
├── src/replay/             # render-data recording and offline re-rendering
├── scripts/                # deploy-guard, health-check, connect-proxy
├── data/                   # knowledge/rules data
├── deploy/systemd/         # service examples (placeholders)
├── tests/                  # tests
├── docs/                   # architecture, replication, deployment, comparisons, coverage matrix
└── examples/               # example configs, task formats, and de-identified memory templates
```

## Safety boundaries

- **No credentials in the repo**: tokens, passwords, sessions, and server addresses live in `.env` or local config files excluded by `.gitignore`. Check `git status` and the diff before committing.
- **Viewer input is untrusted**: comments only enter a suggestion queue and may be adopted after review against a whitelist of tasks; comments can never execute code directly, change settings, or obtain credentials. Muse-written code (`newAction` / coder sandbox) runs sandboxed, and danmaku/chat cannot trigger it directly.
- **No unauthorized servers**: only connect to servers you own or that explicitly allow bots; follow server rules — no cheating, griefing, or ban evasion.
- **Livestream privacy**: the stream and state snapshots must not expose account email, server addresses, private information beyond coordinates, or any credentials.
- **Resource caps**: public livestreams should cap simultaneous viewers and per-connection bandwidth so outbound traffic cannot blow up the host VM.

## Mojang / Microsoft account notes

- This project does **not** sell, share, or bypass Minecraft account verification. Connecting to an online-mode server requires your own legitimate Minecraft Java Edition account (Microsoft sign-in); buy the game at [minecraft.net](https://www.minecraft.net/).
- Sign-in uses the standard Microsoft OAuth flow from Mineflayer / prismarine-auth; the credential cache stays on your machine (gitignored). Never share that cache directory — it is equivalent to your account login.
- For local or self-hosted offline-mode testing you may use an offline username without a paid account, but do not expose an offline-mode server to the public internet.
- Minecraft is a trademark of Mojang Studios / Microsoft; this project is not affiliated with or endorsed by Mojang or Microsoft.

## Branches and contributing

- `main`: **external-project integration build**, with Mindcraft as the body, model calls replaced by Muse, plus the necessary custom flows.
- `self-built`: **complete self-built version**, preserving the full self-built skills, knowledge/memory, planner, audits, danmaku, viewer, and deployment docs as a migration source and reference.

To contribute, start with [CONTRIBUTING.md](CONTRIBUTING.md) and [ROADMAP.md](ROADMAP.md); the self-built content map is in [docs/self-built.md](docs/self-built.md); a prompt for handing this repo to Muse to replicate the deployment is in [docs/muse-replication-prompt.md](docs/muse-replication-prompt.md).

## License

Original code in this project is released under the [MIT License](LICENSE). Third-party components and retained notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Mindcraft as the body

[Mindcraft](https://github.com/mindcraft-bots/mindcraft) (MIT) is the main body (`src/mindcraft/`: Agent, ActionManager, modes, SelfPrompter, MemoryBank, commands, skills), with model calls replaced by a Muse file-queue provider (`src/mindcraft/src/models/muse.js`) and no external LLM API. `newAction` runs through a sandbox and cannot be triggered directly by danmaku/chat; see `docs/prompt-injection.md`. Unique features — livestream HUD, offhand slot, danmaku FIFO, replay, traffic protection, food/night/task-commitment discipline — are integrated into Mindcraft's native intent arbitration rather than competing parallel loops; the coverage checklist is in [docs/coverage-checklist.md](docs/coverage-checklist.md). Start with `npm run start:mindcraft`.

## Current status (2026-12-15)

- **The live executor is the Mindcraft integration build**: self-built survival rules have been translated into Mindcraft's native intent arbitration (single execution slot, reflex priorities, protected water-escape, etc.) instead of a parallel loop grabbing control; the self-built version remains on the `self-built` branch for reference. Architecture freezes are largely resolved, but long cross-night stability and survival progress are still under continuous audit and repair — "does not freeze" is not the same as "plays well."
- **Memory system**: knowledge base (situation-retrieved techniques and executable checks), skill library, experience memory, and event-driven information memory, as described above.
- **Decision style**: reflexes for instant survival, continuous local scoring/tradeoffs in the bot (no hard thresholds), and a Muse planner queuing tasks on a minutes timescale. Viewer comments are answered first (FIFO); sensible non-cheat suggestions may be adopted, and architecture-level suggestions are queued for asynchronous repair.
- **Food and progression are still the bottleneck**: cooked-food reserves are unstable and advancement progress is slow. Current focus is the food loop, a home/bed/chest living circle, and iron equipment — not a claim of having beaten the game.
- **Livestream**: switchable first/third person, goal card (mainline / current / subgoal), always-visible offhand slot, air bubbles, and danmaku interaction; simultaneous viewers are capped to protect the host VM's outbound bandwidth.
