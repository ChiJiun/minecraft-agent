import * as skills from './library/skills.js';
import * as world from './library/world.js';
import * as mc from '../utils/mcdata.js';
import settings from './settings.js'
import convoManager from './conversation.js';
import { SURVIVAL_MODES, dispatchSurvivalSkill, resolveSurvivalExecutor, snapshotFromBot } from './commands/survival.js';
import { nightRiskCalc, offhandDecision } from './overlay.js';

// Survival reflexes (bot.js modes/offhand/anti-circle) in priority order.
// Names are surv_* to avoid colliding with the stock modes above; each is
// inert (update returns immediately) until a survival executor is
// injected via setSurvivalExecutor -- it never fakes execution. When an
// executor is wired, disable overlapping stock modes (self_preservation,
// cowardice, self_defense, unstuck) with !setMode to avoid double reflexes.
const survival_modes_list = SURVIVAL_MODES.map(m => ({
    name: m.name,
    description: m.description,
    interrupts: m.interrupts,
    priority: m.priority, // INTENT_V1: numeric intent priority for execute()
    skillId: m.skillId,
    on: m.on,
    active: false,
    update: async function (agent, shared) {
        const executor = resolveSurvivalExecutor(agent);
        if (!executor) return; // not wired: registered, not executed
        if (m.priority < 60 && agent.actions.executing) return; // low-priority modes only when idle
        // INTENT_V1: one snapshot per 300ms tick, shared by all modes.
        // Previously every surv_* mode recomputed snapshotFromBot +
        // offhandDecision (entity/inventory scans x9 per tick), a sync
        // load spike on the shared VM exactly when reflexes fired.
        const _dec = shared?.offhandDecision ?? offhandDecision(agent.bot);
        const snapshot = shared?.snapshot ?? snapshotFromBot(agent.bot, {
            nightMustShelter: nightRiskCalc(agent.bot.time?.timeOfDay ?? 0).mustShelter,
            offhandMismatch: !!_dec && agent.bot.inventory.slots[45]?.name !== _dec.name,
            flags: { sheltered: !!agent.memory_bank?.survival?.shelter, foodChainBusy: globalThis.__foodChainBusy || null }, // HUNGER_REFLEX_MUTEX_V1: bot.js runSkill sets it
        });
        if (m.id === 'offhand') {
            // INTENT_V1: equip goes through the single slot like
            // everything else (was a direct bot.equip bypass that could
            // race craft/place hand use).
            if (!snapshot.offhandMismatch || Date.now() - (this._lastOffhandAt || 0) < 3000) return;
            this._lastOffhandAt = Date.now();
            const it = agent.bot.inventory.items().find(i => i.name === _dec.name);
            if (it) execute(this, agent, async () => {
                try { await agent.bot.equip(it, 'off-hand'); say(agent, `offhand -> ${_dec.name} (${_dec.purpose})`); } catch {}
            });
            return;
        }
        if (!m.when(snapshot)) return;
        const nowMs = Date.now();
        if (nowMs - (this._lastDispatchAt || 0) < (m.priority >= 90 ? 10000 : 5000)) return; // NATIVE_SOAK reflex throttle: interrupt spam aborted digging
        this._lastDispatchAt = nowMs;
        execute(this, agent, async (ctx) => {
            const r = await dispatchSurvivalSkill(m.skillId, executor,
                { agent, snapshotBefore: snapshot, token: ctx?.token,
                  getSnapshot: () => snapshotFromBot(agent.bot) });
            say(agent, `survival mode ${m.id}: ${r.status}`);
            return r;
        });
    }
}));

async function say(agent, message) {
    agent.bot.modes.behavior_log = (agent.bot.modes.behavior_log + message + '\n').slice(-4000);
    if (agent.shut_up || !settings.narrate_behavior) return;
    agent.openChat(message);
}

// a mode is a function that is called every tick to respond immediately to the world
// it has the following fields:
// on: whether 'update' is called every tick
// active: whether an action has been triggered by the mode and hasn't yet finished
// paused: whether the mode is paused by another action that overrides the behavior (eg followplayer implements its own self defense)
// update: the function that is called every tick (if on is true)
// when a mode is active, it will trigger an action to be performed but won't wait for it to return output

// the order of this list matters! first modes will be prioritized
// while update functions are async, they should *not* be awaited longer than ~100ms as it will block the update loop
// to perform longer actions, use the execute function which won't block the update loop
const modes_list = [
    ...survival_modes_list,
    {
        name: 'self_preservation', // stock mode: OFF by default, surv_* native reflex replaces it
        description: 'Respond to drowning, burning, and damage at low health. Interrupts all actions.',
        interrupts: ['all'],
        on: false,
        active: false,
        fall_blocks: ['sand', 'gravel', 'concrete_powder'], // includes matching substrings like 'sandstone' and 'red_sand'
        update: async function (agent) {
            const bot = agent.bot;
            let block = bot.blockAt(bot.entity.position);
            let blockAbove = bot.blockAt(bot.entity.position.offset(0, 1, 0));
            if (!block) block = {name: 'air'}; // hacky fix when blocks are not loaded
            if (!blockAbove) blockAbove = {name: 'air'};
            if (blockAbove.name === 'water') {
                // INTENT_V1: was a direct setControlState('jump') bypass
                // racing the running intent. Route through the slot as a
                // protected water-escape intent (surv_water_escape is the
                // primary path; this stock mode is off by default).
                if (!bot.pathfinder.goal && !agent.actions.executing) {
                    execute(this, agent, async () => {
                        bot.setControlState('jump', true);
                        await new Promise(r => setTimeout(r, 1000));
                        bot.setControlState('jump', false);
                    });
                }
            }
            else if (this.fall_blocks.some(name => blockAbove.name.includes(name))) {
                execute(this, agent, async () => {
                    await skills.moveAway(bot, 2);
                });
            }
            else if (block.name === 'lava' || block.name === 'fire' ||
                blockAbove.name === 'lava' || blockAbove.name === 'fire') {
                say(agent, 'I\'m on fire!');
                // if you have a water bucket, use it
                let waterBucket = bot.inventory.findInventoryItem('water_bucket');
                if (waterBucket) {
                    execute(this, agent, async () => {
                        let success = await skills.placeBlock(bot, 'water_bucket', block.position.x, block.position.y, block.position.z);
                        if (success) say(agent, 'Placed some water, ahhhh that\'s better!');
                    });
                }
                else {
                    execute(this, agent, async () => {
                        let waterBucket = bot.inventory.findInventoryItem('water_bucket');
                        if (waterBucket) {
                            let success = await skills.placeBlock(bot, 'water_bucket', block.position.x, block.position.y, block.position.z);
                            if (success) say(agent, 'Placed some water, ahhhh that\'s better!');
                            return;
                        }
                        let nearestWater = world.getNearestBlock(bot, 'water', 20);
                        if (nearestWater) {
                            const pos = nearestWater.position;
                            let success = await skills.goToPosition(bot, pos.x, pos.y, pos.z, 0.2);
                            if (success) say(agent, 'Found some water, ahhhh that\'s better!');
                            return;
                        }
                        await skills.moveAway(bot, 5);
                    });
                }
            }
            else if (Date.now() - bot.lastDamageTime < 3000 && (bot.health < 5 || bot.lastDamageTaken >= bot.health)) {
                say(agent, 'I\'m dying!');
                execute(this, agent, async () => {
                    await skills.moveAway(bot, 20);
                });
            }
            else if (agent.isIdle() && !agent.actions.queue.length) {
                bot.clearControlStates(); // idle only: never clear a queued/running intent's controls
            }
        }
    },
    {
        name: 'unstuck', // stock mode: OFF by default, surv_* native reflex replaces it
        description: 'Attempt to get unstuck when in the same place for a while. Interrupts some actions.',
        interrupts: ['all'],
        on: false,
        active: false,
        prev_location: null,
        distance: 2,
        stuck_time: 0,
        last_time: Date.now(),
        max_stuck_time: 20,
        prev_dig_block: null,
        update: async function (agent) {
            if (agent.isIdle()) { 
                this.prev_location = null;
                this.stuck_time = 0;
                return; // don't get stuck when idle
            }
            const bot = agent.bot;
            const cur_dig_block = bot.targetDigBlock;
            if (cur_dig_block && !this.prev_dig_block) {
                this.prev_dig_block = cur_dig_block;
            }
            if (this.prev_location && this.prev_location.distanceTo(bot.entity.position) < this.distance && cur_dig_block == this.prev_dig_block) {
                this.stuck_time += (Date.now() - this.last_time) / 1000;
            }
            else {
                this.prev_location = bot.entity.position.clone();
                this.stuck_time = 0;
                this.prev_dig_block = null;
            }
            const max_stuck_time = cur_dig_block?.name === 'obsidian' ? this.max_stuck_time * 2 : this.max_stuck_time;
            if (this.stuck_time > max_stuck_time) {
                say(agent, 'I\'m stuck!');
                this.stuck_time = 0;
                execute(this, agent, async () => {
                    const crashTimeout = setTimeout(() => { console.log("[modes] unstuck moveAway slow, not killing process") }, 10000); // EXEC_SERIAL_V2
                    await skills.moveAway(bot, 5);
                    clearTimeout(crashTimeout);
                    say(agent, 'I\'m free.');
                });
            }
            this.last_time = Date.now();
        },
        unpause: function () {
            this.prev_location = null;
            this.stuck_time = 0;
            this.prev_dig_block = null;
        }
    },
    {
        name: 'cowardice', // stock mode: OFF by default, surv_* native reflex replaces it
        description: 'Run away from enemies. Interrupts all actions.',
        interrupts: ['all'],
        on: false,
        active: false,
        update: async function (agent) {
            const enemy = world.getNearestEntityWhere(agent.bot, entity => mc.isHostile(entity), 16);
            if (enemy && await world.isClearPath(agent.bot, enemy)) {
                say(agent, `Aaa! A ${enemy.name.replace("_", " ")}!`);
                execute(this, agent, async () => {
                    await skills.avoidEnemies(agent.bot, 24);
                });
            }
        }
    },
    {
        name: 'self_defense', // stock mode: OFF by default, surv_* native reflex replaces it
        description: 'Attack nearby enemies. Interrupts all actions.',
        interrupts: ['all'],
        on: false,
        active: false,
        update: async function (agent) {
            const enemy = world.getNearestEntityWhere(agent.bot, entity => mc.isHostile(entity), 8);
            if (enemy && await world.isClearPath(agent.bot, enemy)) {
                say(agent, `Fighting ${enemy.name}!`);
                execute(this, agent, async () => {
                    await skills.defendSelf(agent.bot, 8);
                });
            }
        }
    },
    {
        name: 'hunting', // stock mode: OFF by default, surv_* native reflex replaces it
        description: 'Hunt nearby animals when idle.',
        interrupts: ['action:followPlayer'],
        on: false,
        active: false,
        update: async function (agent) {
            const huntable = world.getNearestEntityWhere(agent.bot, entity => mc.isHuntable(entity), 8);
            if (huntable && await world.isClearPath(agent.bot, huntable)) {
                execute(this, agent, async () => {
                    say(agent, `Hunting ${huntable.name}!`);
                    await skills.attackEntity(agent.bot, huntable);
                });
            }
        }
    },
    {
        name: 'item_collecting', // stock mode: OFF by default, surv_* native reflex replaces it
        description: 'Collect nearby items when idle.',
        interrupts: ['action:followPlayer'],
        on: false,
        active: false,

        wait: 2, // number of seconds to wait after noticing an item to pick it up
        prev_item: null,
        noticed_at: -1,
        update: async function (agent) {
            let item = world.getNearestEntityWhere(agent.bot, entity => entity.name === 'item', 8);
            let empty_inv_slots = agent.bot.inventory.emptySlotCount();
            if (item && item !== this.prev_item && await world.isClearPath(agent.bot, item) && empty_inv_slots > 1) {
                if (this.noticed_at === -1) {
                    this.noticed_at = Date.now();
                }
                if (Date.now() - this.noticed_at > this.wait * 1000) {
                    say(agent, `Picking up item!`);
                    this.prev_item = item;
                    execute(this, agent, async () => {
                        await skills.pickupNearbyItems(agent.bot);
                    });
                    this.noticed_at = -1;
                }
            }
            else {
                this.noticed_at = -1;
            }
        }
    },
    {
        name: 'torch_placing', // stock mode: OFF by default, surv_* native reflex replaces it
        description: 'Place torches when idle and there are no torches nearby.',
        interrupts: ['action:followPlayer'],
        on: false,
        active: false,
        cooldown: 5,
        last_place: Date.now(),
        update: function (agent) {
            if (world.shouldPlaceTorch(agent.bot)) {
                if (Date.now() - this.last_place < this.cooldown * 1000) return;
                execute(this, agent, async () => {
                    const pos = agent.bot.entity.position;
                    await skills.placeBlock(agent.bot, 'torch', pos.x, pos.y, pos.z, 'bottom', true);
                });
                this.last_place = Date.now();
            }
        }
    },
    {
        name: 'elbow_room', // stock mode: OFF by default, surv_* native reflex replaces it
        description: 'Move away from nearby players when idle.',
        interrupts: ['action:followPlayer'],
        on: false,
        active: false,
        distance: 0.5,
        update: async function (agent) {
            const player = world.getNearestEntityWhere(agent.bot, entity => entity.type === 'player', this.distance);
            if (player) {
                execute(this, agent, async () => {
                    // wait a random amount of time to avoid identical movements with other bots
                    const wait_time = Math.random() * 1000;
                    await new Promise(resolve => setTimeout(resolve, wait_time));
                    if (player.position.distanceTo(agent.bot.entity.position) < this.distance) {
                        await skills.moveAwayFromEntity(agent.bot, player, this.distance);
                    }
                });
            }
        }
    },
    {
        name: 'idle_staring', // stock mode: OFF by default, surv_* native reflex replaces it
        description: 'Animation to look around at entities when idle.',
        interrupts: [],
        on: false,
        active: false,

        staring: false,
        last_entity: null,
        next_change: 0,
        update: function (agent) {
            if (!agent.isIdle() || agent.actions.queue.length) return; // never steal gaze from an intent
            const entity = agent.bot.nearestEntity();
            let entity_in_view = entity && entity.position.distanceTo(agent.bot.entity.position) < 10 && entity.name !== 'enderman';
            if (entity_in_view && entity !== this.last_entity) {
                this.staring = true;
                this.last_entity = entity;
                this.next_change = Date.now() + Math.random() * 1000 + 4000;
            }
            if (entity_in_view && this.staring) {
                let isbaby = entity.type !== 'player' && entity.metadata[16];
                let height = isbaby ? entity.height/2 : entity.height;
                agent.bot.lookAt(entity.position.offset(0, height, 0));
            }
            if (!entity_in_view)
                this.last_entity = null;
            if (Date.now() > this.next_change) {
                // look in random direction
                this.staring = Math.random() < 0.3;
                if (!this.staring) {
                    const yaw = Math.random() * Math.PI * 2;
                    const pitch = (Math.random() * Math.PI/2) - Math.PI/4;
                    agent.bot.look(yaw, pitch, false);
                }
                this.next_change = Date.now() + Math.random() * 10000 + 2000;
            }
        }
    },
    {
        name: 'cheat',
        description: 'Use cheats to instantly place blocks and teleport.',
        interrupts: [],
        on: false,
        active: false,
        update: function (agent) { /* do nothing */ }
    }
];

const STOCK_MODE_PRIORITY = { self_preservation: 96, unstuck: 70, cowardice: 85,
    self_defense: 85, hunting: 55, item_collecting: 50, torch_placing: 45, elbow_room: 30 };
let _lastModeLogAt = {};
async function execute(mode, agent, func, timeout = -1) {
    if (agent.self_prompter.isActive())
        agent.self_prompter.stopLoop();
    let interrupted_action = agent.actions.currentActionLabel;
    mode.active = true;
    // INTENT_V1: fire-and-forget enqueue with the mode's numeric
    // priority. agent.update() awaits mode.update(), so awaiting a
    // minutes-long skill here froze modes/heartbeat (EXEC_SINGLE_V3);
    // preemption is decided by ActionManager.canPreempt, so a reflex
    // can no longer interrupt protected lifesaving work (death #59).
    const priority = mode.priority ?? STOCK_MODE_PRIORITY[mode.name]
        ?? (mode.interrupts?.includes('all') ? 90 : 30);
    agent.actions.enqueue(`mode:${mode.name}`, async (ctx) => func(ctx),
        { timeout: timeout > 0 ? timeout : undefined, priority,
          skillId: mode.skillId || undefined,
          onPreempt: priority >= 80 ? 'drop' : 'requeue' })
        .then(code_return => {
            mode.active = false;
            const now = Date.now();
            if (now - (_lastModeLogAt[mode.name] || 0) >= 30000) {
                _lastModeLogAt[mode.name] = now;
                console.log(`Mode ${mode.name} finished, status: ${code_return?.status || code_return?.message}`);
            }
            const should_reprompt = interrupted_action && !agent.actions.resume_func
                && !agent.self_prompter.isActive() && !code_return?.interrupted;
            if (should_reprompt) {
                let role = convoManager.inConversation() ? agent.last_sender : 'system';
                let logs = agent.bot.modes.flushBehaviorLog();
                agent.handleMessage(role, `(AUTO MESSAGE)Your previous action '${interrupted_action}' was interrupted by ${mode.name}.\n        Your behavior log: ${logs}\nRespond accordingly.`);
            }
        }).catch(() => { mode.active = false; });
}

let _agent = null;
const modes_map = {};
for (let mode of modes_list) {
    modes_map[mode.name] = mode;
}

class ModeController {
    /*
    SECURITY WARNING:
    ModesController must be reference isolated. Do not store references to external objects like `agent`.
    This object is accessible by LLM generated code, so any stored references are also accessible.
    This can be used to expose sensitive information by malicious prompters.
    */
    constructor() {
        this.behavior_log = '';
    }

    exists(mode_name) {
        return modes_map[mode_name] != null;
    }

    setOn(mode_name, on) {
        modes_map[mode_name].on = on;
    }

    isOn(mode_name) {
        return modes_map[mode_name].on;
    }

    pause(mode_name) {
        modes_map[mode_name].paused = true;
    }

    unpause(mode_name) {
        const mode = modes_map[mode_name];
        //if  unpause func is defined and mode is currently paused
        if (mode.unpause && mode.paused) {
            mode.unpause();
        }
        mode.paused = false;
    }

    unPauseAll() {
        for (let mode of modes_list) {
            if (mode.paused) console.log(`Unpausing mode ${mode.name}`);
            this.unpause(mode.name);
        }
    }

    getMiniDocs() { // no descriptions
        let res = 'Agent Modes:';
        for (let mode of modes_list) {
            let on = mode.on ? 'ON' : 'OFF';
            res += `\n- ${mode.name}(${on})`;
        }
        return res;
    }

    getDocs() {
        let res = 'Agent Modes:';
        for (let mode of modes_list) {
            let on = mode.on ? 'ON' : 'OFF';
            res += `\n- ${mode.name}(${on}): ${mode.description}`;
        }
        return res;
    }

    async update() {
        if (_agent.isIdle()) {
            this.unPauseAll();
        }
        // INTENT_V1: compute the survival snapshot + offhand decision
        // once per tick and share them; yield between modes so a heavy
        // mode check cannot starve the event loop in one sync burst.
        let shared = null;
        try {
            const dec = offhandDecision(_agent.bot);
            shared = { offhandDecision: dec, snapshot: snapshotFromBot(_agent.bot, {
                nightMustShelter: nightRiskCalc(_agent.bot.time?.timeOfDay ?? 0).mustShelter,
                offhandMismatch: !!dec && _agent.bot.inventory.slots[45]?.name !== dec.name,
                flags: { sheltered: !!_agent.memory_bank?.survival?.shelter, foodChainBusy: globalThis.__foodChainBusy || null }, // HUNGER_REFLEX_MUTEX_V1: bot.js runSkill sets it
            }) };
        } catch {}
        for (let mode of modes_list) {
            let interruptible = mode.interrupts.some(i => i === 'all') || mode.interrupts.some(i => i === _agent.actions.currentActionLabel);
            if (mode.on && !mode.paused && !mode.active && (_agent.isIdle() || interruptible)) {
                await mode.update(_agent, shared);
                await new Promise(r => setImmediate(r));
            }
            if (mode.active) break;
        }
    }

    flushBehaviorLog() {
        const log = this.behavior_log;
        this.behavior_log = '';
        return log;
    }

    getJson() {
        let res = {};
        for (let mode of modes_list) {
            res[mode.name] = mode.on;
        }
        return res;
    }

    loadJson(json) {
        for (let mode of modes_list) {
            if (json[mode.name] != undefined) {
                mode.on = json[mode.name];
            }
        }
    }
}

export function initModes(agent) {
    _agent = agent;
    // the mode controller is added to the bot object so it is accessible from anywhere the bot is used
    agent.bot.modes = new ModeController();
    if (agent.task) {
        agent.bot.restrict_to_inventory = agent.task.restrict_to_inventory;
    }
    let modes_json = agent.prompter.getInitModes();
    if (modes_json) {
        agent.bot.modes.loadJson(modes_json);
    }
}
