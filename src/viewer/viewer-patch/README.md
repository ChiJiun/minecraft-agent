# prismarine-viewer patch (2026-12-13, v2 HUD + smoothness + per-viewer view)

What changed:
- lib/mineflayer.js:
  - View: first-person by default; each viewer switches individually via the cookie `muse_view=first|third` (the server decides from the socket handshake cookie whether position packets carry pitch).
  - GET /view-mode queries the default mode; GET /toggle-view switches the default mode (a public endpoint anyone can use to switch the default; viewers who already have the cookie are unaffected).
  - GET /status.json and the socket.io `muse-status` event (HUD connections carry ?hud=1, every 500ms): health/food/xp/coordinates/target/9 hotbar slots/inventory summary.
  - socket.io transports explicitly set to ['websocket','polling'].
- public/index.html: HUD overlay (hotbar icons + counts + selection highlight, hearts, hunger, experience bar, crosshair, target/coordinates small text), view-switch button (writes the cookie, then reloads).
  Item icons use textures/1.21.4/items, falling back to blocks if not found, then to the name as text.
- public/index.js (rebuilt bundle): client position/view interpolation buffer 450ms, DPR capped at 1.25, websocket preferred, smooth third-person camera following.
  The original bundle is backed up as index.js.orig-bundle; the rebuild source is in lib/index.js (the copy in this directory).

Reapplying after an npm reinstall: copy mineflayer.js → node_modules/prismarine-viewer/lib/, and index.html and index.js → node_modules/prismarine-viewer/public/,
then `sudo systemctl restart mc-bot`. Original files: mineflayer.js.orig / index.html.orig / index.js.orig-bundle.

## Speed/floating fix (2026-12-13)
- Client interpolation buffer 450ms → 180ms; the first-person camera is positioned directly (without setFirstPersonCamera's per-frame 50ms tween catch-up, which was the main cause of laggy gliding/floating).
- Eye height 1.62, with view bobbing added (stride cycle about 2.2 blocks, amplitude 0.04, slight roll); window.__museStats() reports packet counts and applied speed.
- Backups: index.js.bak-pre-speedfix, client-index.js.bak-pre-speedfix. Only static files were replaced; mc-bot was not restarted.

## Vanilla view consistency (2026-12-13)
- FOV 75 → 70 (vanilla default), near plane 0.1 → 0.05; the bundle directly patches the PerspectiveCamera parameters and exposes window.__museCam/__museCamInfo.
- Sprint dynamic FOV: index.html estimates speed from coordinates, smoothly transitioning sprint FOV 70 → 77.
- Crosshair changed to the vanilla-style cross with mix-blend-mode:difference inversion; held-item model in the bottom-right corner (arm + item icon, swing/switch animation, hidden in third person); on wide screens the HUD is scaled up 1.18x to approach the vanilla GUI scale.
- Backups: index.js.bak-pre-viewfix, index.html.bak-pre-viewfix, client-index.js.bak-pre-viewfix. Only static files were replaced; mc-bot was not restarted. client-index.js is the corresponding source (the FOV settings will be included in the next webpack rebuild).

## Connection resilience (2026-12-13)
- Problem: agents frequently restarted mc-bot for deployments, disconnecting the viewer for about 30 seconds each time; the page immediately showed a red "connection lost" message,
  and on reconnect the server sent version again, triggering setVersion → resetWorld, clearing and reloading the terrain.
- index.html: a 4-second grace period with no display on disconnect, then an amber "reconnecting" banner showing seconds disconnected / attempt count, preserving the last frame and HUD;
  hudSocket explicitly reconnects indefinitely with exponential backoff (500ms → 5s); a watchdog treats status not updated for over 8 seconds as a dead connection,
  polls status.json during the outage, and proactively brings up the HUD and main socket once the server recovers; hiding the tab pauses without triggering the banner.
- bundle (patch-bundle.py patches the minified bundle directly): the main socket likewise reconnects with backoff;
  exposes window.__museSocket; version only calls setVersion+listen the first time, terrain is preserved on reconnect and chunks are overwritten by the existing listener,
  and a muse-reconnected event is dispatched. The index.js version parameter is bumped to v=20261213k to break the immutable cache.
- Backups: index.html.bak-pre-reconnect, index.js.bak-pre-reconnect (one copy each in public and viewer-patch).
  Only static files were replaced; mc-bot was not restarted. Note: distant old chunks are not proactively cleared after reconnect; when the bot returns there, the server sends new chunks to overwrite them.
