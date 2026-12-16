# Knowledge base and skill library

- `data/knowledge.json`: the full knowledge base (24 categories of human techniques, 647 rules, importedAt=2026-12-16-basic-rules-v1, including a dedicated `basicGameRules` category (40 rules: health/hunger/saturation, oxygen bubbles, light-level-0 spawning, tool harvest tiers, durability, armor/shield, death-drop despawn, farming, enchanting, portals, progression spine)), including gear/food priorities, hostile-mob rules, tech tree, skill mappings, strategy, and sources.
- `data/human-techniques-import.json`: the standalone humanTechniques import file, kept in sync with knowledge.json.
- `docs/skill-library/`: skill-library docs (SKILL.md and references: playbook, planner-loop, strategy-guide, advancement-route, skill-reference, harness, danmaku-review, etc.), with host addresses, livestream domains, and connection details removed; fill them in from env at deployment.
- Actual game memory (base/chest coordinates, inventory, deaths, task history) is runtime state and does not go into the repo; see `examples/memory.example.json` for the format.
- Knowledge base and memory are separate: the knowledge base teaches how, memory records what was experienced. Never overwrite the live memory.json with the repo version at deployment.

- BASIC_RULES_V1: basic rules are always retrieved (one cited slot guaranteed, situation-specific rules lead) and wired as continuous executable checks (`basic-oxygen-bubbles`, `basic-light-zero-spawn`, `basic-sprint-hunger`, `basic-tool-durability`, `basic-armor-equip`, `basic-death-drops-timer`, `basic-crop-bonemeal`, `basic-totem-offhand`) that bias queue ordering; they inform judgment, never gate it.
