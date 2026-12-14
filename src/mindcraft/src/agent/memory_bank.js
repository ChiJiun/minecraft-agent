import fs from 'fs';
import path from 'path';
import { writeAtomic } from '../../../bot/runtime/atomic-write.js'; // ATOMIC_WRITE_V1

// Native MemoryBank: stock places + survival memory (base/bed/chest, food
// reserve, night risk, offhand, task commitment/checkpoint, lessons,
// brain log, audit stats). Persisted as JSON; bridges bot memory.json
// places so Mindcraft native memory and survival runtime share anchors.
export class MemoryBank {
	constructor(file = process.env.MUSE_MEMORY_BANK_FILE || null) {
		this.memory = {};
		this.survival = {
			base: null, bed: null, chest: null, shelter: null,
			foodReserve: null, nightRisk: null, offhand: null,
			commitment: null, pendingResume: [], lessons: [],
			brainLog: [], audit: { actions: 0, interrupts: 0, deaths: 0, lagMaxMs: 0 },
		};
		this.file = file;
		if (file) this.loadFile(file);
	}

	rememberPlace(name, x, y, z) {
		this.memory[name] = [x, y, z];
		if (['base', 'bed', 'chest', 'shelter'].includes(name))
			this.survival[name] = { x, y, z };
		this.saveFile();
	}

	recallPlace(name) {
		return this.memory[name];
	}

	// Sync anchors/state from survival runtime memory.json + state.json.
	syncSurvival(botMemory = {}, state = {}) {
		for (const k of ['base', 'bed', 'chest', 'shelter']) {
			const v = botMemory[k];
			if (v && typeof v.x === 'number') {
				this.survival[k] = v;
				this.memory[k] = [v.x, v.y, v.z];
			}
		}
		if (state.foodReserve) this.survival.foodReserve = state.foodReserve;
		if (state.nightRisk) this.survival.nightRisk = state.nightRisk;
		if (state.offhand) this.survival.offhand = state.offhand;
		if (state.taskCommit) this.survival.commitment = state.taskCommit;
		if (Array.isArray(botMemory.lessons)) this.survival.lessons = botMemory.lessons.slice(-20);
		if (botMemory.metrics?.deaths != null) this.survival.audit.deaths = botMemory.metrics.deaths;
	}

	setCommitment(commitment) {
		this.survival.commitment = commitment;
		this.saveFile();
	}

	addBrainLog(entry) {
		this.survival.brainLog.push({ at: new Date().toISOString(), ...entry });
		this.survival.brainLog = this.survival.brainLog.slice(-100);
	}

	getJson() {
		return { places: this.memory, survival: this.survival };
	}

	loadJson(json) {
		if (!json) return;
		if (json.places || json.survival) {
			this.memory = json.places || {};
			Object.assign(this.survival, json.survival || {});
		} else {
			this.memory = json; // stock format compat
		}
	}

	loadFile(file) {
		try { this.loadJson(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch {}
	}

	saveFile() {
		if (!this.file) return;
		try {
			// ATOMIC_WRITE_V1: called on every action start/end (setCommitment); async, coalesced, unique tmp
			if (!this._dirReady) { fs.mkdirSync(path.dirname(this.file), { recursive: true }); this._dirReady = true; }
			writeAtomic(this.file, () => JSON.stringify(this.getJson(), null, 2));
		} catch {}
	}

	getKeys() {
		return Object.keys(this.memory).join(', ')
	}
}
