# Muse Minecraft Livestream Frontend (Modularized + Version-Controlled)

The live `index.html` was originally a 144KB single-file monolith, and multiple agents editing the file directly kept overwriting each other (the advancements panel was once overwritten).
It is now split into 21 module fragments; the build concatenates them back into a single file for deployment, with the serving method and runtime behavior completely unchanged.

## Module map (src/, concatenated in MANIFEST.txt order)

| Module | Contents |
|---|---|
| `00-head.html` | doctype/head |
| `styles/10-base.css.html` | Base HUD/inventory/layout styles |
| `20-body-ui.html` | body UI elements (loading, buttons, HUD, inventory skeleton) |
| `js/10-view-loading.js.html` | View switching, loading overlay |
| `js/20-icons.js.html` | Icon lookup table and resolution (1384 items) |
| `js/30-hud.js.html` | hotbar, health/hunger, held item, status, sprint FOV |
| `js/40-inventory.js.html` | E inventory interface |
| `js/50-info-keys.js.html` | F5/Tab/F3/number-key read-only controls |
| `js/60-reconnect.js.html` | Disconnect reconnection, full capacity, idle release |
| `js/70-fidelity-steve.js.html` | Vanilla restoration layer: sky/lighting/particles/Steve skeleton/inventory preview |
| `styles/20-advancements.css.html` + `js/80-advancements.js.html` | Advancements panel |
| `styles/30-layout-v2.css.html`, `styles/40-layout-v3.css.html` | Layout (title pinned to top, info grid, buttons) |
| `js/85-stat-chip.js.html` | Viewer-count chip |
| `js/90-mode-switch.js.html` | Real/smooth dual-mode switching |
| `styles/50-danmaku.css.html` + `js/95-danmaku.js.html` | Danmaku and comment bar |
| `styles/60-ui-toggle.css.html` + `js/96-ui-toggle.js.html` | UI master toggle (👁/H) |
| `styles/70-chip-fix.css.html` | Viewer-count chip not obscured by the comment bar |

The fragments are exact slices (each including its own `<style>`/`<script>` tags; the main script's opening tag is in
`js/10-view-loading` and its closing tag in `js/60-reconnect`), and the concatenated result is byte-identical to the pre-split file.

## Revision workflow (all agents must follow this; do not edit the live file directly)

1. `git pull` (local repo) → edit the corresponding module file (only the modules that need changing).
2. `python3 build.py` to produce `dist/index.html`.
3. `./deploy.sh`: before deploying, compares the remote md5 against `DEPLOYED_HASH` and refuses if they differ (someone bypassed version control and edited the live file);
   only if they match does it back up the old version, statically upload to both the public and viewer-patch locations (without restarting mc-bot), verify the md5, and update `DEPLOYED_HASH`.
4. After screenshot-verifying desktop + mobile, `git add -A && git commit` (including DEPLOYED_HASH).

## When someone has bypassed version control and edited the live file

`./deploy.sh sync` to pull back the live version → `python3 split.py` to re-split it (for major structural changes, update split.py's SEGMENTS first)
→ `git diff` to inspect → commit → then follow the normal workflow. Do not force-overwrite it back.

## Boundaries

Deploys only to the two index.html paths under `/srv/minecraft`; port 3007 is unchanged, no new ports are opened,
and mc-bot/mc-server are not restarted. bot.js is not in this repo (see pending-changes and the deploy-guard bot workflow).
