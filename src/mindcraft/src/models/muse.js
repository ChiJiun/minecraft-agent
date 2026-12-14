// Muse model provider for Mindcraft: model calls go to Muse itself via a
// local file queue (no external LLM API, no API key).
// Contract: write request-<id>.json {id,at,system,turns} into MUSE_MODEL_DIR,
// Muse planner writes response-<id>.json {id,text}. On timeout, return a
// deterministic safe fallback so reflexes/self-prompter never hang forever.
import { promises as fs } from 'fs';
import path from 'path';
import crypto from 'crypto';

export class Muse {
    static prefix = 'muse';
    constructor(model_name, url, params) {
        this.model_name = model_name || 'muse';
        this.dir = process.env.MUSE_MODEL_DIR || path.join(process.cwd(), 'muse-model-queue');
        this.timeoutMs = Number(process.env.MUSE_MODEL_TIMEOUT_MS || 180000);
    }
    async sendRequest(turns, systemMessage, stop_seq = '***') {
        await fs.mkdir(this.dir, { recursive: true });
        const id = Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex');
        const req = path.join(this.dir, `request-${id}.json`);
        const res = path.join(this.dir, `response-${id}.json`);
        await fs.writeFile(req + '.tmp', JSON.stringify({ id, at: new Date().toISOString(), model: this.model_name, system: systemMessage || '', turns: turns || [] }));
        await fs.rename(req + '.tmp', req);
        const deadline = Date.now() + this.timeoutMs;
        while (Date.now() < deadline) {
            try {
                const data = JSON.parse(await fs.readFile(res, 'utf8'));
                if (typeof data.text === 'string' && data.text) return data.text;
            } catch {}
            await new Promise(r => setTimeout(r, 1000));
        }
        // Safe fallback: ask for stats (query command, no world change) so the
        // self-prompter loop stays alive until Muse planner responds.
        return '!stats';
    }
    async sendVisionRequest(messages, systemMessage, imageBuffer) {
        return this.sendRequest(messages, systemMessage + '\n[vision image provided to Muse via livestream screenshot pipeline]');
    }
    async embed(text) {
        // Deterministic local embedding (word hashing); no external API.
        const v = new Array(64).fill(0);
        for (const w of String(text).toLowerCase().split(/[^a-z0-9_]+/)) {
            if (!w) continue;
            let h = 0; for (const c of w) h = (h * 31 + c.charCodeAt(0)) >>> 0;
            v[h % 64] += 1;
        }
        const n = Math.hypot(...v) || 1;
        return v.map(x => x / n);
    }
}
