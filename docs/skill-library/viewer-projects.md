# Livestream viewer open-source project research

Compiled 2026-12-13. Conclusion: keep the prismarine-viewer core, reference mature projects' viewer-experience design, and do not replace it wholesale. Audit third-party code and pin versions before importing.

## minecraft-agent-swarm

- A Mineflayer multi-bot project designed for livestreaming, 1.21.4. Mission Control dashboard, per-bot prismarine-viewer (follow, first-person, orbit camera modes), OBS overlay showing health, food, position, inventory, thought, and action, plus TTS and Twitch integration.
- Worth referencing: overlay information design, dashboard state presentation, camera-mode switching, bot thought/action text display. These map directly onto the HUD and current-goal display needs.
- Do not import wholesale: it is a multi-bot swarm with an Ollama architecture; we run a single bot, so porting the architecture costs too much. Learn the design, implement it ourselves.

## ghast-viewer

- Viewer for the Rust bot framework ghast: first person, third person, free camera, with recording, dash cam, and replay; read-only on the game connection, zero resource use when nobody watches, token protection.
- Worth referencing: camera modes, recording/replay, zero idle burden, read-only safety design.
- Do not import directly: it requires switching to a Rust bot framework, incompatible with the current Mineflayer stack.

## prismarine-web-client and mcraft web

- A full browser MC client: Mineflayer plus prismarine-viewer running in the browser, connected to the server through a WebSocket proxy. mcraft web is an active fork supporting up to 1.21.8, with F5 first/third-person switching.
- Worth referencing: local camera switching without reloading, complete HUD presentation.
- Do not use directly as the livestream: every viewer equals a player connected to the server, with high load and offline-mode impersonation risk. The livestream stays a read-only viewer.

## BlueMap, Dynmap, squaremap

- Server web maps. BlueMap is a full 3D world model, Dynmap is 2D plus isometric view and chat, squaremap is a lightweight 2D flat map. All update in real time with built-in web servers.
- Positioned as a supplementary view, not the first-person livestream. BlueMap suits showing the whole base and world progress; initial rendering and storage are heavy.
- Importing needs a new public path or port and the user's approval first; do not change Cloudflare or the firewall yourself.

## CaYa Bot Panel and web-inventory

- CaYa is a Mineflayer multi-bot control panel showing live status, inventory, tasks, health/hunger/coordinates, and a first-person view. Its control endpoints are powerful; public exposure needs an auth layer.
- web-inventory is a Mineflayer web inventory-viewing plugin.
- Worth referencing: status-visibility design. Never expose control functions publicly.

## Adoption decisions

- The user explicitly allowed on 2026-12-13: if someone else's architecture is better, switch to it directly; keeping the original approach is not mandatory. Evaluation criteria are viewer experience: smoothness, HUD, view-switch speed, load speed, safety, VM burden, maintenance cost.
- Candidate architectures: custom prismarine-viewer frontend; server-side rendering to a video stream (headless viewer capture + ffmpeg HLS or WebRTC, viewers watch video, buffering for smoothness, HUD composited into the picture); mcraft web spectator client; BlueMap as a second view. Switching bot frameworks (e.g. ghast/Rust) loses the Mineflayer ecosystem, so unless evidence shows it is better overall, do not switch the bot — evaluate only the presentation layer.
- Video-stream route caveats: view switching becomes server-side switching or dual streams, so viewers cannot each switch; ARM VM software-rendering burden must be measured; a new public path needs the user's approval first.
- Default: evaluate a custom prismarine-viewer frontend first — HUD, interpolation, instant local view switching. If measured video streaming is clearly smoother at acceptable burden, switch to video streaming.
- Reference agent-swarm's overlay and dashboard information design, ghast-viewer's camera and replay concepts, and mcraft web's local switching.
- BlueMap is a second-view candidate; evaluate installation and rendering burden only after the user approves a new path.
- Recording/replay and highlight screenshots are follow-ups, paired with the 100-day diary milestone.

## YouTube livestream: abandoned (user decision, 2026-12-14)

- No GPU and software rendering (854×480, about 24 FPS ceiling) cannot keep a YouTube push stream stable; the user decided on 2026-12-14 to abandon it. The RTMP prototype is historical record only: no more stream-push scheduling, no mc-yt.service installation, no stream-key requests.
- The presentation mainstay remains <viewer-host>: smooth viewer by default, real view as the option, traffic-protection caps unchanged (smooth 20 viewers, real stream 12 IPs).
- Unless the user explicitly asks again, do not evaluate YouTube/Twitch or other external-platform streaming; the task-space YT status permanently shows "abandoned" (in Chinese).
