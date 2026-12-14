// Mindcraft-main entry: Mindcraft Agent/ActionManager/modes/memory/skills are
// the framework; Muse is the only model (file queue); overlay adds livestream,
// danmaku queues, food/night/offhand/task-commitment state. No external LLM API;
// !newAction code is Muse-generated and sandbox-only; no new public port.
import fs from 'fs';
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
const agent = new Agent();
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
