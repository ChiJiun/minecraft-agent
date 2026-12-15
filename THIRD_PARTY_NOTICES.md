# Third-Party Notices

This project's original code is released under the MIT License (see [LICENSE](LICENSE)). Third-party projects are adopted in three ways: **MIT ports (retaining the original copyright and license notices)**, **npm dependencies**, and **clean-room conceptual inspiration from unlicensed projects (copying no code, text, or data)**.

License audit baseline date: 2026-12-14. This document is not legal advice.

## 1. MIT ports: copyright and license notices retained

Wherever code from the following projects is ported or adapted, the original copyright notice and MIT license text are retained with the code; per-file sources (repo + commit) should be noted in the file header or this document at porting time.

### Voyager

- Repo: https://github.com/MineDojo/Voyager
- License: MIT — https://github.com/MineDojo/Voyager/blob/main/LICENSE
- Adopted: the implementation logic of the control primitives (`mineBlock`, `craftItem`, `smeltItem`, `placeItem`, `killMob`, `exploreUntil`, etc.) (adjusted for the Minecraft 1.21.4 registry/item names), the skill library mechanism, and the automatic curriculum and self-verification critic loop design.
- Note: Voyager is a research project, not an official NVIDIA product; this project claims no endorsement relationship.

### Mindcraft

- Repo: https://github.com/mindcraft-bots/mindcraft
- License: MIT (Copyright (c) 2024 Kolby Nottingham)
- Adopted: the skills / action function library, the modes reflex system, the memory bank, and the task / profile JSON formats (its `patches/` modifications to node_modules are also evaluated when porting).

### Plan4MC

- Repo: https://github.com/PKU-RL/Plan4MC
- License: MIT
- Adopted: only the skill dependency graph and skill search algorithm concepts/code; its RL policy, MineCLIP reward, and pretrained models are not ported or distributed.

## 2. Unlicensed projects: clean-room, concepts only

The following projects **have no LICENSE** (all rights reserved by default). This project copies none of their code, prompts, README/paper text, figures, or data files; the related features are all independently designed and implemented, inspired only at the conceptual level, with thanks and this statement:

| Project | Repo | Concept drawn on (independently implemented) |
|---|---|---|
| GITM | https://github.com/OpenGVLab/GITM | Three-layer goal decomposition architecture (Decomposer → Planner → Interface); summarizing successful action sequences into text memory |
| DEPS (MC-Planner) | https://github.com/CraftJarvis/MC-Planner | Failure-attribution loop Describe → Explain → Plan → Select (note: its README's license badge points to MineCLIP and does not constitute a license for that repo) |
| JARVIS-1 | https://github.com/CraftJarvis/JARVIS-1 | Memory-augmented planning: storing successful experience as retrievable memory and citing it during planning (its memory.json is not used) |

## 3. npm dependencies (MIT)

Versions are pinned in `package.json`. Each package's license is as stated on its npm / GitHub page:

| Package | Version | License | Repo |
|---|---|---|---|
| mineflayer | 4.39.1 | MIT | https://github.com/PrismarineJS/mineflayer |
| mineflayer-pathfinder | 2.4.5 | MIT | https://github.com/PrismarineJS/mineflayer-pathfinder |
| mineflayer-collectblock | 1.6.0 | MIT | https://github.com/PrismarineJS/mineflayer-collectblock |
| mineflayer-tool | 1.2.0 | MIT | https://github.com/PrismarineJS/mineflayer-tool |
| mineflayer-armor-manager | 2.0.1 | MIT | https://github.com/PrismarineJS/MineflayerArmorManager |
| mineflayer-pvp | 1.3.2 | MIT | https://github.com/PrismarineJS/mineflayer-pvp |
| minecrafthawkeye | 1.2.5 | MIT | https://github.com/sefirosweb/minecrafthawkeye |
| prismarine-viewer | 1.33.0 | MIT | https://github.com/PrismarineJS/prismarine-viewer |
| vec3 | 0.1.10 | MIT | https://github.com/PrismarineJS/vec3 |

Note: some older plugins do not run official CI on Minecraft 1.21.4; "loadable" is verified by this project's smoke tests and does not imply an upstream guarantee.

| socket.io / socket.io-client | 4.x | MIT | https://github.com/socketio/socket.io |
| express | 4.x | MIT | https://github.com/expressjs/express |
| hls.js (loaded by the livestream page, not vendored into the repo) | 1.x | Apache-2.0 | https://github.com/video-dev/hls.js |
| Paper (server software, not vendored into the repo) | 1.21.4 | GPL-3.0 (PaperMC) | https://github.com/PaperMC/Paper |

`src/viewer/viewer-patch/` is this project's patch to prismarine-viewer (MIT);
prismarine-viewer itself and its bundle are not vendored into the repo and are obtained as an npm dependency.

## 4. Explicitly unused package: mineflayer-auto-eat

`mineflayer-auto-eat` itself is MIT, but its runtime transitive dependency `@nxg-org/mineflayer-util-plugin` is **GPL-3.0**. So that this project can be cleanly distributed under MIT, **auto-eat and its GPL dependency chain are not introduced**; the eating logic (eating autonomously based on hunger level and food priority) is implemented by this project itself (Mindcraft's / Voyager's MIT food handling may be referenced).

## 5. Trademarks

Minecraft is a trademark of Mojang Studios / Microsoft. This project is not affiliated with, and is not endorsed by, Mojang, Microsoft, NVIDIA, OpenGVLab, CraftJarvis, or the maintainers of the projects above.
