#!/usr/bin/env python3
"""Muse-host transport ONLY: sync LLM file-queue requests/responses with the
game VM. All harness logic (danmaku FIFO, adoption, planner triggers, reply
posting) runs resident on the VM (mc-harness). Muse host only answers LLM
requests: pull -> inbox/, Muse writes outbox/response-<id>.json -> push.

Env: GAME_VM_HOST (user@host), SSH_KEY_PATH, CONNECT_PROXY (optional
ProxyCommand helper), LLM_QUEUE_LOCAL (default ~/workspace/minecraft/llm-queue)
"""
import base64, json, os, subprocess, sys, pathlib

LOCAL = pathlib.Path(os.environ.get("LLM_QUEUE_LOCAL", os.path.expanduser("~/workspace/minecraft/llm-queue")))
INBOX, OUTBOX, DONE = LOCAL / "inbox", LOCAL / "outbox", LOCAL / "done"
REMOTE_DIRS = ["/srv/minecraft/harness/llm-queue",
               "/srv/minecraft/mindcraft/src/mindcraft/muse-model-queue"]

def ssh_cmd():
    cmd = ["ssh", "-o", "ConnectTimeout=10", "-o", "BatchMode=yes"]
    key = os.environ.get("SSH_KEY_PATH")
    if key: cmd += ["-i", os.path.expanduser(key)]
    proxy = os.environ.get("CONNECT_PROXY")
    if proxy: cmd += ["-o", f"ProxyCommand=python3 {os.path.expanduser(proxy)} %h %p"]
    cmd.append(os.environ.get("GAME_VM_HOST", "ubuntu@game-vm"))
    return cmd

PULL_REMOTE = r'''
import json, os, time
dirs = ["/srv/minecraft/harness/llm-queue", "/srv/minecraft/mindcraft/src/mindcraft/muse-model-queue"]
out = []
for d in dirs:
    try: names = os.listdir(d)
    except Exception: continue
    for n in names:
        if not (n.startswith("request-") and n.endswith(".json")): continue
        rid = n[len("request-"):-len(".json")]
        if os.path.exists(os.path.join(d, "response-" + rid + ".json")): continue
        p = os.path.join(d, n)
        if time.time() - os.path.getmtime(p) > 900: continue  # stale, provider fell back
        try: req = json.load(open(p))
        except Exception: continue
        req["_dir"] = d
        out.append(req)
print(json.dumps(out, ensure_ascii=False))
'''

PUSH_REMOTE = r'''
import json, os, sys, tempfile
import base64; items = json.loads(base64.b64decode(sys.argv[1]))
for it in items:
    d = it["_dir"]; rid = it["id"]
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=d, prefix=".response-")
    with os.fdopen(fd, "w") as f: json.dump({"id": rid, "text": it["text"]}, f, ensure_ascii=False)
    os.replace(tmp, os.path.join(d, "response-" + rid + ".json"))
print(json.dumps({"pushed": len(items)}))
'''

def pull():
    for d in (INBOX, OUTBOX, DONE): d.mkdir(parents=True, exist_ok=True)
    r = subprocess.run(ssh_cmd() + ["python3", "-"], input=PULL_REMOTE, capture_output=True, text=True, timeout=60)
    if r.returncode != 0:
        print(json.dumps({"error": r.stderr[-300:]})); return 1
    reqs = json.loads(r.stdout or "[]")
    new = 0
    for req in reqs:
        p = INBOX / f"request-{req['id']}.json"
        if not p.exists() and not (DONE / p.name).exists():
            p.write_text(json.dumps(req, ensure_ascii=False, indent=2)); new += 1
    print(json.dumps({"pending": len(reqs), "new": new,
                      "roles": sorted({q.get("role", "mindcraft") for q in reqs})}))
    return 0

def push():
    items = []
    for p in sorted(OUTBOX.glob("response-*.json")):
        rid = p.name[len("response-"):-len(".json")]
        req_p = INBOX / f"request-{rid}.json"
        if not req_p.exists(): continue
        req = json.loads(req_p.read_text()); resp = json.loads(p.read_text())
        items.append({"id": rid, "text": resp.get("text", ""), "_dir": req.get("_dir", REMOTE_DIRS[0])})
    if not items:
        print(json.dumps({"pushed": 0})); return 0
    r = subprocess.run(ssh_cmd() + ["python3", "-", base64.b64encode(json.dumps(items).encode()).decode()], input=PUSH_REMOTE,
                       capture_output=True, text=True, timeout=60)
    if r.returncode != 0:
        print(json.dumps({"error": r.stderr[-300:]})); return 1
    for it in items:
        rid = it["id"]
        (INBOX / f"request-{rid}.json").rename(DONE / f"request-{rid}.json")
        (OUTBOX / f"response-{rid}.json").rename(DONE / f"response-{rid}.json")
    print(r.stdout.strip())
    return 0

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "pull"
    sys.exit(pull() if cmd == "pull" else push() if cmd == "push" else 2)
