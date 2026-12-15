# Knowledge base and skill library

- `data/knowledge.json`: the full knowledge base (51 categories of human techniques, 494 rules, importedAt=2026-12-15-guide1258), including gear/food priorities, hostile-mob rules, tech tree, skill mappings, strategy, and sources.
- `data/human-techniques-import.json`: the standalone humanTechniques import file, kept in sync with knowledge.json.
- `docs/skill-library/`: skill-library docs (SKILL.md and references: playbook, planner-loop, strategy-guide, advancement-route, skill-reference, harness, danmaku-review, etc.), with host addresses, livestream domains, and connection details removed; fill them in from env at deployment.
- Actual game memory (base/chest coordinates, inventory, deaths, task history) is runtime state and does not go into the repo; see `examples/memory.example.json` for the format.
- Knowledge base and memory are separate: the knowledge base teaches how, memory records what was experienced. Never overwrite the live memory.json with the repo version at deployment.
