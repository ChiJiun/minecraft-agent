// Mindcraft-main entry: Mindcraft Agent/ActionManager/modes/memory/skills are
// the framework; Muse is the only model (file queue); overlay adds livestream,
// danmaku queues, food/night/offhand/task-commitment state. No external LLM API,
// no insecure coding, no new public port (viewer stays on VIEWER_PORT).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Agent } from './src/agent/agent.js';
import settings, { setSettings } from './src/agent/settings.js';
import { attachOverlay } from './src/agent/overlay.js';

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
    allow_insecure_coding: false,
    allow_vision: false,
    blocked_actions: ['!newAction', '!checkBlueprint', '!checkBlueprintLevel', '!getBlueprint', '!getBlueprintLevel'],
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
const agent = new Agent();
const origStart = agent.start.bind(agent);
agent.start = async (...a) => { const r = origStart(...a); const t = setInterval(() => { if (agent.bot) { clearInterval(t); attachOverlay(agent); } }, 500); return r; };
agent.start(true, null, 0).then(() => {
    const goal = process.env.MUSE_GOAL || 'Survive and progress toward beating the Ender Dragon, then all advancements. Keep cooked food reserve, shelter before hostile-spawn darkness, upgrade tools and armor.';
    const t = setInterval(() => { if (agent.bot?.entity) { clearInterval(t); agent.self_prompter.start(goal); } }, 2000);
});
