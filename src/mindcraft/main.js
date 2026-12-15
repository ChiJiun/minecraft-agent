// Mindcraft-main entry: Mindcraft Agent/ActionManager/modes/memory/skills are
// the framework; Muse is the only model (file queue); overlay adds livestream,
// danmaku queues, food/night/offhand/task-commitment state. No external LLM API;
// !newAction code is Muse-generated and sandbox-only; no new public port.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { Agent } from './src/agent/agent.js';
import settings, { setSettings } from './src/agent/settings.js';
import { attachOverlay } from './src/agent/overlay.js';
import { setSurvivalExecutor } from './src/agent/commands/survival.js';
import { createRequire } from 'module';

const here = path.dirname(fileURLToPath(import.meta.url));
const profile = JSON.parse(fs.readFileSync(path.join(here, 'profiles/muse.json'), 'utf8'));
setSettings({
    minecraft_version: process.env.MC_VERSION || '1.21.4',
    host: process.env.MC_HOST || '127.0.0.1',
    port: Number(process.env.MC_PORT || 25565),
    auth: process.env.MC_AUTH || 'offline',
    base_profile: 'survival',
    profile,
    load_memory: true,
    init_message: null,
    only_chat_with: [],
    speak: false,
    chat_ingame: false,
    language: 'en',
    render_bot_view: false, // overlay starts prismarine-viewer on VIEWER_PORT
    allow_insecure_coding: true, // Muse provider + sandbox only (coder.js)
    allow_vision: false,
    blocked_actions: ['!checkBlueprint', '!checkBlueprintLevel', '!getBlueprint', '!getBlueprintLevel'],
    code_timeout_mins: 5,
    relevant_docs_count: 5,
    max_messages: 15,
    num_examples: 2,
    max_commands: -1,
    show_command_syntax: 'full',
    narrate_behavior: false,
    chat_bot_messages: false,
    spawn_timeout: 60,
    block_place_delay: 0,
    log_all_prompts: false,
    task: null,
});
process.env.MUSE_SURVIVAL_RUNTIME = '1'; // set before overlay attaches
process.env.MUSE_MEMORY_BANK_FILE = process.env.MUSE_MEMORY_BANK_FILE || '/srv/minecraft/bot/memory-bank.json';
// NO_BLOCK_V1 cpu-prof diagnostics: watchdog SIGUSR2 previously had NO
// handler, so Node's default action killed the process instead of
// diagnosing. Now: write a diagnostic snapshot + 10s CPU profile.
// Also auto-profile 5s when event-loop lag spikes >800ms (rate-limited),
// which captures the recurring sync blocking point after it recovers.
import inspector from 'inspector';
let _profiling = false, _lastProfileAt = 0;
function cpuProfile(reason, secs = 10, force = false) {
    // INTENT_V1: manual SIGUSR2 always profiles (was silently swallowed
    // by the 10-minute cooldown, so the 2026-12-15 freeze produced no
    // profile); auto lag profiles keep a 60s cooldown. Profile dir
    // falls back to tmp when the VM path is not writable.
    if (_profiling || (!force && Date.now() - _lastProfileAt < 60000)) return;
    _profiling = true; _lastProfileAt = Date.now();
    try {
        let dir = process.env.MUSE_PROFILE_DIR || '/srv/minecraft/mindcraft/profiles';
        try { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); }
        catch { dir = path.join(os.tmpdir(), 'muse-profiles'); fs.mkdirSync(dir, { recursive: true }); }
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        fs.writeFileSync(path.join(dir, `diag-${stamp}.json`), JSON.stringify({
            reason, at: stamp, pid: process.pid, skill: globalThis.__currentSkill || null,
            loopLagMs: globalThis.__loopLagMs || 0, actionDepth: globalThis.__museActionDepth || 0,
            action: globalThis.__mindcraftAgent?.actions?.currentActionLabel || null,
            queue: (globalThis.__mindcraftAgent?.actions?.queue || []).map(q => q.actionLabel),
            lag: globalThis.__mindcraftAgent?.actions?.lagStats?.() || null,
            breaker: globalThis.__mindcraftAgent?.actions?.breaker?.snapshot?.() || null,
            memory: process.memoryUsage(),
        }, null, 2));
        const session = new inspector.Session();
        session.connect();
        session.post('Profiler.enable', () => session.post('Profiler.start', () => {
            setTimeout(() => session.post('Profiler.stop', (err, { profile }) => {
                try { if (!err) fs.writeFileSync(path.join(dir, `cpu-${reason}-${stamp}.cpuprofile`), JSON.stringify(profile)); } catch {}
                try { session.disconnect(); } catch {}
                _profiling = false;
                console.log('[cpu-prof] wrote profile reason=', reason);
            }), secs * 1000);
        }));
    } catch (e) { _profiling = false; console.error('[cpu-prof] failed', e.message); }
}
process.on('SIGUSR2', () => cpuProfile('sigusr2', 10, true));
// Own drift sampler: __loopLagMs was only set by the embedded runtime,
// so before/without it the lag-spike profile could never fire.
let _lagExpected = Date.now() + 250;
setInterval(() => {
    const now = Date.now();
    const lag = Math.max(0, now - _lagExpected);
    _lagExpected = now + 250;
    globalThis.__loopLagMs = Math.max(lag, globalThis.__loopLagMs || 0);
    if (lag > 800) cpuProfile('lag-spike', 5);
    else if (lag < 100) globalThis.__loopLagMs = lag;
}, 250).unref?.();
const agent = new Agent();
globalThis.__mindcraftAgent = agent;
const origStart = agent.start.bind(agent);
// MINDCRAFT_EMBEDDED_V1: after spawn, attach the survival runtime to the
// same bot instance and inject it as the commands/modes executor. The
// runtime autopilot + Muse plan-queue drive progression; SelfPrompter
// stays off so two planners never fight over the single execution slot.
function attachRuntime() {
    if (!agent.bot?.entity) return false;
    try {
        globalThis.__museBot = agent.bot;
        globalThis.__mindcraftActions = agent.actions; // NATIVE_DISPATCH_V1 single queue
        // NO_BLOCK_V1 dual-mutex merge: bot runtime skills (autopilot +
        // reflex intervals) enqueue here instead of a second private queue.
        globalThis.__museEnqueue = (label, fn, opts) => agent.actions.enqueue(label, fn, opts);
        // INTENT_V1 contract for the embedded runtime: when this flag is
        // set, its autopilot/reflexes must submit intents via
        // __museEnqueue only -- no direct pathfinder/dig/place/goto and
        // no private queue (dual-loop freeze root cause).
        globalThis.__museSingleDriver = true;
        process.env.MUSE_SINGLE_DRIVER = '1';
        process.env.MUSE_EMBEDDED = '1';
        process.env.MUSE_SURVIVAL_RUNTIME = '1';
        const require = createRequire(import.meta.url);
        const runtimePath = process.env.MUSE_RUNTIME_PATH || path.join(here, '../bot/bot.js');
        const runtime = require(runtimePath);
        setSurvivalExecutor(agent, async (id, args) => runtime.dispatchSurvival(id, args));
        agent.survivalCoder = async (code, timeoutMs) => runtime.dispatchCoder(code, timeoutMs);
        if (agent.bot) agent.bot.survivalCoder = agent.survivalCoder;
        for (const m of ['self_preservation', 'cowardice', 'self_defense', 'unstuck', 'hunting', 'torch_placing', 'item_collecting', 'elbow_room']) {
            try { agent.bot.modes.setOn(m, false); } catch {}
        }
        console.log('[mindcraft] survival runtime attached, executor wired, framework=mindcraft');
    } catch (e) { console.error('[mindcraft] runtime attach failed', e); }
    return true;
}
agent.start = async (...a) => { const r = origStart(...a); const t = setInterval(() => { if (agent.bot) { clearInterval(t); attachOverlay(agent); const t2 = setInterval(() => { if (attachRuntime()) clearInterval(t2); }, 1000); } }, 500); return r; };
agent.start(true, null, 0);
