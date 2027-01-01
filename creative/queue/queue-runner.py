#!/usr/bin/env python3
"""Great-Works queue runner (creative profile only). Never-stop mechanism.

Deployment layout (host mom-a1, /srv/minecraft only, no new ports):
  /srv/minecraft/creative-build/progress.json        <- HUD file (existing path)
  /srv/minecraft/creative-build/queue/queue.json     <- catalog + statuses
  /srv/minecraft/creative-build/queue/state.json     <- runtime state (resumable)
  /srv/minecraft/creative-build/queue/queue-runner.py
  /srv/minecraft/creative-build/queue/works/<id>/manifest.json + stage-<id>-<slug>.txt
  /srv/minecraft/active-profile.env                   <- MC_PROFILE=creative|survival

Behaviour:
- survival (or unknown) profile: strict no-op, exit 0. Profile is re-checked
  before building and at every TPS checkpoint; a mid-build switch to
  survival pauses resumably instead of sending more commands.
- creative: if the current work's progress is 100% (or the legacy Sky
  Throne progress.json is complete), mark it completed and advance to the
  next work in the same run, so the livestream never sits on a finished
  goal. If the next work has stage files, build it via RCON (resumable,
  TPS-aware, like deploy/build.py); if not, mark it awaiting-design and
  publish that state to progress.json for the HUD (a design agent then
  drops works/<id>/manifest.json + stage files; the next tick builds).
- Idempotent: flock single-instance, atomic JSON writes, completed stages
  and sent-in-stage offsets are persisted; re-running never re-sends a
  completed stage and never advances twice for the same completion.
- Safety: stage files are data. Only fill/setblock commands are allowed;
  anything else (tp, gamemode, kill, op, execute, ...) aborts before any
  command is sent. Forceload is generated internally from the manifest
  bbox (size-capped). RCON password is read from server.properties
  on-host and never printed. Rate is capped; error-rate stop like build.py.
- Danmaku intake: viewer comments are untrusted inspiration only. They
  never execute code and never enter the queue directly; see
  danmaku_intake.py. Queue items with source=danmaku-suggestion must carry
  an evaluation record and pass the destructive-suggestion check below,
  or validation fails and nothing builds.

Usage:
  queue-runner.py [--root DIR] [--progress-file F] [--active-profile-file F]
                  [--dry-run] [--validate] [--status] [--rate 12]
                  [--allow-generator] [--max-advances 10]
Fake RCON for tests: QUEUE_RUNNER_FAKE_RCON=/path/log.jsonl (records
commands instead of opening a socket; never set this on the host).
"""
import argparse, fcntl, json, os, re, socket, struct, subprocess, sys, time

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ALLOWED_CMDS = ("fill", "setblock")
# Destructive-suggestion guard: a work whose name/theme asks to demolish,
# grief or destroy existing builds/world must never be queued or built.
DESTRUCTIVE_RE = re.compile(
    r"(拆掉|拆除|拆毀|破壞|炸掉|炸毀|夷平|推平|grief|demolish|destroy|blow\s*up|"
    r"tnt\s*(cannon|炸)|lava\s*(flood|淹)|淹沒|燒掉|燒毀)", re.IGNORECASE)
INJECTION_RE = re.compile(
    r"(ignore (all )?(previous|prior)|system prompt|run (this )?(command|code)|"
    r"execute|/op\b|/gamemode|/kill|sudo|rm\s+-rf|忽略(之前|以上)|執行(指令|程式|命令))",
    re.IGNORECASE)


def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%S%z")


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def atomic_write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def load_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def read_profile(path):
    """MC_PROFILE from active-profile.env; 'unknown' if unreadable."""
    try:
        for line in open(path, encoding="utf-8", errors="ignore"):
            if line.startswith("MC_PROFILE="):
                return line.strip().split("=", 1)[1].strip() or "unknown"
    except OSError:
        pass
    return "unknown"


# ---------------------------------------------------------------- validation
def bbox_overlap(a, b):
    return all(a["min"][i] <= b["max"][i] and b["min"][i] <= a["max"][i]
               for i in range(3))


def validate_queue(queue):
    """Return list of error strings (empty = valid)."""
    errs, works = [], queue.get("works", [])
    if len(works) < 1:
        errs.append("queue has no works")
    ids = [w.get("id") for w in works]
    if len(set(ids)) != len(ids):
        errs.append("duplicate work ids")
    for w in works:
        for field in ("id", "name", "theme", "scale", "status", "origin",
                      "bboxAbs", "stages"):
            if field not in w:
                errs.append(f"{w.get('id')}: missing {field}")
        for lang in ("zh", "en"):
            if not (w.get("name") or {}).get(lang):
                errs.append(f"{w.get('id')}: name.{lang} missing")
        if w.get("status") not in ("completed", "in-progress", "next",
                                    "queued", "awaiting-design"):
            errs.append(f"{w.get('id')}: bad status {w.get('status')!r}")
        if not w.get("stages"):
            errs.append(f"{w.get('id')}: no stages outline")
        text = json.dumps([w.get("name"), w.get("theme")], ensure_ascii=False)
        if DESTRUCTIVE_RE.search(text) or INJECTION_RE.search(text):
            errs.append(f"{w.get('id')}: destructive/injection content refused")
        if w.get("source") == "danmaku-suggestion":
            ev = w.get("evaluation") or {}
            for k in ("relevance", "feasibility", "constructiveness",
                      "rationale"):
                if k not in ev:
                    errs.append(f"{w.get('id')}: danmaku item missing "
                                f"evaluation.{k}")
            if ev.get("destructive") is not False:
                errs.append(f"{w.get('id')}: danmaku item must record "
                            "evaluation.destructive=false")
    for w in works:
        for other in w.get("connectionOverlapWith", []):
            if other not in ids:
                errs.append(f"{w.get('id')}: connectionOverlapWith "
                            f"unknown work {other!r}")
    for i, a in enumerate(works):
        for b in works[i + 1:]:
            # Declared connection overlap is intentional (e.g. World Tree
            # root bridge landing on the Sky Throne east isle, x74..78);
            # every other pair of site bboxes must be disjoint.
            if b["id"] in a.get("connectionOverlapWith", []) or \
                    a["id"] in b.get("connectionOverlapWith", []):
                continue
            if "bboxAbs" in a and "bboxAbs" in b and \
                    bbox_overlap(a["bboxAbs"], b["bboxAbs"]):
                errs.append(f"bbox overlap: {a['id']} vs {b['id']}")
    return errs


def substep_at(stage, index):
    """Manifest substage containing command index (build.py parity)."""
    subs = stage.get("substeps") or []
    acc = 0
    for sub in subs:
        if index < acc + sub.get("commands", 0):
            return sub
        acc += sub.get("commands", 0)
    return subs[-1] if subs else None


def camera_for(sub):
    if not sub or not sub.get("camera"):
        return None
    pos, look = sub["camera"]["position"], sub["camera"]["lookAt"]
    # Pull 35% closer so the build stays in viewer chunk radius (build.py).
    pulled = [round(look[i] + (pos[i] - look[i]) * 0.65, 1)
              for i in range(3)]
    pulled[1] = round(pulled[1] + 12, 1)
    return {"position": pulled, "lookAt": look}


def validate_stage_commands(cmds, work_id):
    for c in cmds:
        head = c.strip().lstrip("/").split(None, 1)[0].lower() if c.strip() else ""
        if head not in ALLOWED_CMDS:
            raise ValueError(
                f"{work_id}: refused non-build command {c[:60]!r} "
                f"(only {'/'.join(ALLOWED_CMDS)} allowed)")


# --------------------------------------------------------------------- RCON
class Rcon:
    def __init__(self, server_props="/srv/minecraft/server/server.properties"):
        fake = os.environ.get("QUEUE_RUNNER_FAKE_RCON")
        self.fake_path = fake or None
        if self.fake_path:
            return
        props = {}
        for line in open(server_props, encoding="utf-8", errors="ignore"):
            if "=" in line and not line.startswith("#"):
                k, v = line.strip().split("=", 1)
                props[k] = v
        self.sock = socket.create_connection(
            ("127.0.0.1", int(props.get("rcon.port", "25575"))), timeout=30)
        self._id = 0
        if self._send(3, props.get("rcon.password", "")) is None:
            raise SystemExit("RCON login failed")

    def _send(self, typ, payload):
        self._id += 1
        rid = self._id
        data = struct.pack("<ii", rid, typ) + payload.encode() + b"\x00\x00"
        self.sock.sendall(struct.pack("<i", len(data)) + data)
        out = b""
        while True:
            hdr = self._recv(4)
            if not hdr:
                return None
            (length,) = struct.unpack("<i", hdr)
            body = self._recv(length)
            pid, _ = struct.unpack("<ii", body[:8])
            if pid == -1:
                return None
            out += body[8:-2]
            if len(body) < 4096:
                break
        return out.decode("utf-8", errors="replace")

    def _recv(self, n):
        buf = b""
        while len(buf) < n:
            chunk = self.sock.recv(n - len(buf))
            if not chunk:
                break
            buf += chunk
        return buf

    def cmd(self, c):
        if self.fake_path:
            with open(self.fake_path, "a", encoding="utf-8") as f:
                f.write(json.dumps({"cmd": c}) + "\n")
            return "Successfully filled" if c.startswith("fill") else \
                "Changed the block" if c.startswith("setblock") else \
                "20.0" if c == "tps" else "ok"
        return self._send(2, c) or ""


# ------------------------------------------------------------------- runner
class Runner:
    def __init__(self, args):
        self.args = args
        self.root = os.path.abspath(args.root)
        self.queue_path = os.path.join(self.root, "queue.json")
        self.state_path = os.path.join(self.root, "state.json")
        self.progress_path = os.path.abspath(args.progress_file)
        self.queue = load_json(self.queue_path)
        if self.queue is None:
            raise SystemExit(f"queue.json not found/unreadable: {self.queue_path}")
        self.state = load_json(self.state_path, {}) or {}
        self.works = sorted(self.queue["works"], key=lambda w: w.get("order", 0))

    # -- state helpers (all writes skipped in dry-run) --
    def save(self):
        if self.args.dry_run:
            return
        atomic_write_json(self.queue_path, self.queue)
        self.state["updatedAt"] = now_iso()
        atomic_write_json(self.state_path, self.state)

    def publish_progress(self, work, status, stage=None, sent=0, total=0,
                         stage_cmds=0, sent_in_stage=0, task=None,
                         camera=None, completed_stages=None, errors=0,
                         blocks_placed=0):
        nxt = self.next_after(work) if work else None
        queued = [w for w in self.works if w["status"] in
                  ("queued", "next", "awaiting-design", "in-progress")]
        prog = {
            "project": work["name"] if work else
                {"zh": "偉大工程佇列", "en": "Great Works Queue"},
            "workId": work["id"] if work else None,
            "status": status,
            "stage": stage["id"] if stage else 0,
            "stageCount": len(work["stages"]) if work else 0,
            "stageName": stage["name"] if stage else
                {"zh": "設計下一件偉大工程", "en": "Designing the next Great Work"},
            "stageGoal": (stage.get("goal") if stage else None) or
                {"zh": "工程設計中，佇列永不停", "en": "Design in progress; the queue never stops"},
            "task": task or (stage.get("goal") if stage else None) or
                {"zh": "設計下一件偉大工程", "en": "Designing the next Great Work"},
            "nextStage": None,
            "nextWork": nxt["name"] if nxt else None,
            "nextWorkId": nxt["id"] if nxt else None,
            "queue": [{"id": w["id"], "order": w.get("order"),
                       "name": w["name"], "status": w["status"]}
                      for w in self.works],
            "queueRemaining": len(queued),
            "replenishNeeded": len([w for w in self.works
                                     if w["status"] == "queued"]) <=
                self.queue.get("policy", {}).get("replenishWhenQueuedAtMost", 2),
            "sentInStage": sent_in_stage, "stageCommands": stage_cmds,
            "totalSent": sent, "totalCommands": total,
            "pct": round(100.0 * sent / total, 2) if total else 0.0,
            "blocksPlacedApprox": blocks_placed, "errors": errors,
            "completedStages": completed_stages or [],
            "camera": camera or self.default_camera(work),
            "updatedAt": now_iso(),
        }
        if stage and work:
            later = [s for s in work["stages"] if s["id"] > stage["id"]]
            prog["nextStage"] = later[0]["name"] if later else \
                (nxt["name"] if nxt else None)
        if not self.args.dry_run:
            atomic_write_json(self.progress_path, prog)
            if work:
                wdir = os.path.join(self.root, "works", work["id"])
                os.makedirs(wdir, exist_ok=True)
                atomic_write_json(os.path.join(wdir, "progress.json"), prog)
        return prog

    def default_camera(self, work):
        if not work:
            return {"position": [42, 196, 56], "lookAt": [0, 180, 0]}
        o, bb = work["origin"], work["bboxAbs"]
        span = max(bb["max"][0] - bb["min"][0], bb["max"][2] - bb["min"][2])
        d = round(span * 0.75) + 30
        look = [o["x"], min(bb["max"][1], o["y"] + 60), o["z"]]
        return {"position": [o["x"] + d, look[1] + 25, o["z"] + d],
                "lookAt": look}

    def next_after(self, work):
        later = [w for w in self.works
                 if w.get("order", 0) > work.get("order", 0)
                 and w["status"] != "completed"]
        return later[0] if later else None

    def current_work(self):
        cid = self.state.get("currentWorkId")
        for w in self.works:
            if w["id"] == cid and w["status"] != "completed":
                return w
        for status in ("in-progress", "awaiting-design", "next", "queued"):
            for w in self.works:
                if w["status"] == status:
                    return w
        return None

    def progress_is_complete_for(self, work):
        """True if published progress shows this work at 100%.

        Legacy Sky Throne progress.json has no workId: match by project
        name, or accept status=complete+pct=100 when the current work is
        the first queue entry.
        """
        p = load_json(self.progress_path, {}) or {}
        if p.get("status") != "complete" or float(p.get("pct", 0)) < 100.0:
            return False
        if p.get("workId"):
            return p["workId"] == work["id"]
        proj = p.get("project") or {}
        return proj.get("zh") == work["name"]["zh"] or \
            proj.get("en") == work["name"]["en"]

    def work_files_ready(self, work):
        wdir = os.path.join(self.root, "works", work["id"])
        manifest = load_json(os.path.join(wdir, "manifest.json"))
        if not manifest or not manifest.get("stages"):
            return None
        for s in manifest["stages"]:
            f = os.path.join(wdir, f"stage-{s['id']}-{s['slug']}.txt")
            if not os.path.exists(f):
                return None
        return manifest

    def maybe_generate(self, work):
        """Run works/<id>/generate.py if present and explicitly allowed.

        The generator is repo/host code deployed by the coordinator, never
        viewer-comment text. Danmaku suggestions can only become queue
        items via danmaku_intake.py evaluation; they are never executed.
        """
        gen = os.path.join(self.root, "works", work["id"], "generate.py")
        if not (self.args.allow_generator and os.path.exists(gen)
                and not self.args.dry_run):
            return
        log(f"running generator for {work['id']}")
        subprocess.run([sys.executable, gen], cwd=os.path.dirname(gen),
                       timeout=1800, check=True)

    def mark_completed(self, work):
        work["status"] = "completed"
        work.setdefault("completedAt", now_iso())
        done = self.state.setdefault("completedWorkIds", [])
        if work["id"] not in done:
            done.append(work["id"])
        self.state.setdefault("history", []).append(
            {"at": now_iso(), "event": "completed", "workId": work["id"]})
        log(f"WORK COMPLETE {work['id']} {work['name']['zh']}")

    # -- building one work (resumable; returns 'complete'|'awaiting-design'|
    #    'paused-profile'|'error-stop') --
    def build_work(self, work, manifest):
        wdir = os.path.join(self.root, "works", work["id"])
        stages = sorted(manifest["stages"], key=lambda s: s["id"])
        total = manifest.get("totals", {}).get("commands") or \
            sum(s["commands"] for s in stages)
        # Pre-validate every stage file before sending anything.
        stage_cmds = {}
        for s in stages:
            path = os.path.join(wdir, f"stage-{s['id']}-{s['slug']}.txt")
            cmds = [l.strip().lstrip("/") for l in
                    open(path, encoding="utf-8") if l.strip()]
            validate_stage_commands(cmds, work["id"])
            if len(cmds) != s["commands"]:
                raise ValueError(f"{work['id']} stage {s['id']}: manifest "
                                 f"says {s['commands']} commands, file has "
                                 f"{len(cmds)}")
            stage_cmds[s["id"]] = cmds
        if self.args.dry_run:
            log(f"[dry-run] would build {work['id']}: {len(stages)} stages, "
                f"{total} commands")
            return "awaiting-design"

        prev = load_json(os.path.join(wdir, "progress.json"), {}) or {}
        if prev.get("workId") != work["id"]:
            prev = {}
        done_stages = set(prev.get("completedStages", []))
        resume_stage, resume_index = prev.get("stage"), prev.get("sentInStage", 0)
        errors_total = prev.get("errors", 0)
        rate = min(self.args.rate, 25.0)

        rcon = Rcon(self.args.server_props)
        log("RCON connected; list =>", rcon.cmd("list").strip()[:120])
        bb = manifest.get("bboxAbs") or work["bboxAbs"]
        if bb["max"][0] - bb["min"][0] > 1024 or \
                bb["max"][2] - bb["min"][2] > 1024:
            raise ValueError(f"{work['id']}: bbox too large for forceload")
        log("forceload =>", rcon.cmd(
            f"forceload add {bb['min'][0]} {bb['min'][2]} "
            f"{bb['max'][0]} {bb['max'][2]}").strip()[:120])

        def blocks_approx(stage, sent_in_stage):
            blocks = sum(x.get("blocksPlaced", 0) for x in stages
                         if x["id"] in done_stages and x["id"] != stage["id"])
            acc = 0
            for sb in stage.get("substeps") or []:
                if sent_in_stage < acc + sb.get("commands", 0):
                    frac = max(0, sent_in_stage - acc) / max(
                        1, sb.get("commands", 1))
                    return blocks + int(sb.get("blocks", 0) * min(1.0, frac))
                blocks += sb.get("blocks", 0)
                acc += sb.get("commands", 0)
            return blocks

        for s in stages:
            if s["id"] in done_stages:
                continue
            if read_profile(self.args.active_profile_file) != "creative":
                log("profile no longer creative; pausing resumably")
                return "paused-profile"
            cmds = stage_cmds[s["id"]]
            start = resume_index if s["id"] == resume_stage else 0
            sent_total = sum(x["commands"] for x in stages
                             if x["id"] in done_stages) + start
            errors_stage = recent = recent_errors = since_tps = 0
            sub0 = substep_at(s, start)
            self.publish_progress(
                work, "building", s, sent_total, total, len(cmds), start,
                task=(sub0 or {}).get("task"), camera=camera_for(sub0),
                completed_stages=sorted(done_stages), errors=errors_total,
                blocks_placed=blocks_approx(s, start))
            t0 = time.time()
            for i in range(start, len(cmds)):
                resp = rcon.cmd(cmds[i])
                sent_total += 1
                recent += 1
                since_tps += 1
                low = resp.lower()
                if resp.strip() and not any(k in low for k in (
                        "successfully", "already", "changed the block",
                        "could not set the block", "no blocks were filled")):
                    errors_stage += 1
                    errors_total += 1
                    recent_errors += 1
                    if errors_stage <= 5:
                        log("CMD-ERR", i, cmds[i][:80], "=>", resp.strip()[:160])
                if recent >= 300:
                    if recent_errors > 15:
                        sub = substep_at(s, i)
                        self.publish_progress(
                            work, "error-stop", s, sent_total, total,
                            len(cmds), i + 1, task=(sub or {}).get("task"),
                            camera=camera_for(sub),
                            completed_stages=sorted(done_stages),
                            errors=errors_total,
                            blocks_placed=blocks_approx(s, i + 1))
                        log(f"ERROR RATE HIGH {recent_errors}/300; stopping")
                        return "error-stop"
                    recent = recent_errors = 0
                if (i + 1) % 25 == 0 or i + 1 == len(cmds):
                    sub = substep_at(s, i)
                    self.publish_progress(
                        work, "building", s, sent_total, total, len(cmds),
                        i + 1, task=(sub or {}).get("task"),
                        camera=camera_for(sub),
                        completed_stages=sorted(done_stages),
                        errors=errors_total,
                        blocks_placed=blocks_approx(s, i + 1))
                if since_tps >= 300:
                    since_tps = 0
                    if read_profile(self.args.active_profile_file) != "creative":
                        log("profile switched mid-build; pausing resumably")
                        return "paused-profile"
                    m = re.search(r"(\d+\.\d+)", rcon.cmd("tps"))
                    tps1 = float(m.group(1)) if m else 20.0
                    log(f"{work['id']} stage {s['id']} {i+1}/{len(cmds)} "
                        f"total {sent_total}/{total} tps1m={tps1} "
                        f"rate={rate}/s errors={errors_stage}")
                    if tps1 < 16:
                        rate = max(6.0, rate / 2)
                        time.sleep(5)
                    elif tps1 > 19 and rate < min(self.args.rate, 25.0):
                        rate = min(min(self.args.rate, 25.0), rate * 1.5)
                delay = t0 + (i - start + 1) / rate - time.time()
                if delay > 0:
                    time.sleep(delay)
            done_stages.add(s["id"])
            resume_stage, resume_index = None, 0
            last = s["id"] == stages[-1]["id"]
            nxt_stage = None if last else stages[stages.index(s) + 1]
            nxt_sub = substep_at(nxt_stage, 0) if nxt_stage else None
            self.publish_progress(
                work, "complete" if last else "stage-done",
                s if last else nxt_stage, sent_total, total,
                len(cmds) if last else nxt_stage["commands"],
                len(cmds) if last else 0,
                task={"zh": f"{work['name']['zh']}竣工——下一件偉大工程即將開始",
                      "en": f"{work['name']['en']} is complete — the next "
                            "Great Work begins"} if last
                     else (nxt_sub or {}).get("task"),
                camera=camera_for(nxt_sub) if nxt_stage else
                    camera_for(substep_at(s, len(cmds) - 1)),
                completed_stages=sorted(done_stages), errors=errors_total,
                blocks_placed=blocks_approx(s, len(cmds)))
            log(f"STAGE DONE {work['id']} {s['id']} {s['name']['zh']}")
        return "complete"

    def run(self):
        errs = validate_queue(self.queue)
        if errs:
            for e in errs:
                log("QUEUE INVALID:", e)
            return 2
        profile = read_profile(self.args.active_profile_file)
        if profile != "creative":
            log(f"profile={profile}: no-op (queue runner is creative-only)")
            return 0
        advances = 0
        while True:
            work = self.current_work()
            if work is None:
                self.state.update(currentWorkId=None, status="queue-exhausted")
                self.publish_progress(None, "queue-exhausted")
                self.save()
                log("QUEUE EXHAUSTED: replenish required (never-stop policy)")
                return 0
            self.state["currentWorkId"] = work["id"]
            if self.progress_is_complete_for(work) and \
                    work["status"] != "completed":
                self.mark_completed(work)
                advances += 1
                self.save()
                if advances > self.args.max_advances:
                    log("max advances reached; next tick continues")
                    return 0
                continue  # advance to next work in the same run
            self.maybe_generate(work)
            manifest = self.work_files_ready(work)
            if manifest is None:
                if work["status"] != "awaiting-design":
                    work["status"] = "awaiting-design"
                    self.state.setdefault("history", []).append(
                        {"at": now_iso(), "event": "awaiting-design",
                         "workId": work["id"]})
                self.state["status"] = "awaiting-design"
                prog = self.publish_progress(work, "awaiting-design")
                self.save()
                log(f"{work['id']} awaiting-design "
                    f"(drop works/{work['id']}/manifest.json + stage files); "
                    f"nextWork={prog['nextWork']} "
                    f"replenishNeeded={prog['replenishNeeded']}")
                return 0
            work["status"] = "in-progress"
            self.state["status"] = "building"
            self.save()
            result = self.build_work(work, manifest)
            if result == "complete":
                self.mark_completed(work)
                advances += 1
                self.save()
                if advances > self.args.max_advances:
                    return 0
                continue
            self.state["status"] = result
            self.save()
            return 0 if result in ("paused-profile", "awaiting-design") else 2


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", default=SCRIPT_DIR)
    ap.add_argument("--progress-file",
                    default=os.path.join(SCRIPT_DIR, "..", "progress.json"))
    ap.add_argument("--active-profile-file",
                    default="/srv/minecraft/active-profile.env")
    ap.add_argument("--server-props",
                    default="/srv/minecraft/server/server.properties")
    ap.add_argument("--rate", type=float, default=12.0)
    ap.add_argument("--max-advances", type=int, default=10)
    ap.add_argument("--allow-generator", action="store_true")
    ap.add_argument("--dry-run", action="store_true",
                    help="validate + print plan; no writes, no RCON")
    ap.add_argument("--validate", action="store_true")
    ap.add_argument("--status", action="store_true")
    args = ap.parse_args(argv)

    runner = Runner(args)
    if args.validate:
        errs = validate_queue(runner.queue)
        print(json.dumps({"valid": not errs, "errors": errs,
                          "works": [(w["id"], w["status"])
                                    for w in runner.works]},
                         ensure_ascii=False, indent=1))
        return 0 if not errs else 2
    if args.status:
        cur = runner.current_work()
        print(json.dumps({
            "profile": read_profile(args.active_profile_file),
            "current": cur["id"] if cur else None,
            "works": [(w["id"], w["status"]) for w in runner.works],
            "queued": sum(1 for w in runner.works if w["status"] == "queued"),
            "replenishNeeded": sum(1 for w in runner.works
                                   if w["status"] == "queued") <=
                runner.queue.get("policy", {}).get("replenishWhenQueuedAtMost", 2),
        }, ensure_ascii=False, indent=1))
        return 0
    if args.dry_run:
        profile = read_profile(args.active_profile_file)
        cur = runner.current_work()
        plan = {"dryRun": True, "profile": profile,
                "action": "no-op" if profile != "creative" else
                    ("advance+awaiting-design/build" if cur and
                     runner.progress_is_complete_for(cur) else
                     "build-or-await-design"),
                "current": cur["id"] if cur else None,
                "currentStatus": cur["status"] if cur else None,
                "stageFilesReady": bool(cur and runner.work_files_ready(cur)),
                "next": (runner.next_after(cur) or {}).get("id") if cur else None}
        print(json.dumps(plan, ensure_ascii=False, indent=1))
        return 0

    lock_path = os.path.join(runner.root, ".queue-runner.lock")
    with open(lock_path, "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            log("another queue-runner instance holds the lock; exiting")
            return 0
        return runner.run()


if __name__ == "__main__":
    sys.exit(main())
