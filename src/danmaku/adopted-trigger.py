#!/usr/bin/env python3
"""採納卡寫入後立即觸發 planner wake，並記錄延遲時間戳。

用法:
  adopted-trigger.py --priority normal|urgent --summary "摘要" \
      [--tasks staircaseMine,craftTorches] [--comment-ts 1797184987058] \
      [--votes 16] [--urgent-survival]
白名單簡單動作（DIRECT_TASKS，≤3 個）-> 直寫 adopted-queue.json，bot 優先拾取/中斷低優先任務，不等 planner（目標採納到動作 <60 秒）
複雜/混合策略 -> planner-trigger（普通 danmaku_adopted、緊急 danmaku_urgent）
不覆寫未 ack 的死亡/低血等更高優先觸發：改併入其 detail.pendingAdopted。
"""
import argparse, json, os, shlex, subprocess, sys, time
from datetime import datetime, timezone

SSH = ["ssh", "-i", os.path.expanduser(os.environ.get("SSH_KEY_PATH", "~/.ssh/id_ed25519")),
       "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=8", "-o", "BatchMode=yes",
       os.environ.get("GAME_VM_SSH", "user@game-vm")]

DIRECT_TASKS = {'eat','escapeWater','sealShelter','nightShelter','sleep','placeTorch','craftTorches','equipArmor','collectDrops','gatherWood','mineStone','craftChain','huntFood','cookFood','mineCoal','mineIron','explore','unstuck','organizeInventory','discardJunk'}
REMOTE_DIRECT = r'''
import json, os, sys, tempfile, time
plan = json.loads(sys.stdin.read())
path = "/srv/minecraft/bot/adopted-queue.json"
# 去重:同任務簽名 10 分鐘內已直注過就合併跳過(票數累加記錄)
try: cur = json.load(open(path))
except Exception: cur = {}
sig = ",".join(t["id"] for t in plan["tasks"])
cur_sig = ",".join(t.get("id","") for t in cur.get("tasks",[]))
age = time.time() - (cur.get("adoptedEpoch") or 0)
if cur_sig == sig and 0 <= age < 600 and cur.get("id") != plan["id"]:
    print(json.dumps({"merged": True, "type": "danmaku_direct", "at": cur.get("createdAt"), "dedup": True}))
    raise SystemExit
fd, tmp = tempfile.mkstemp(dir="/srv/minecraft/bot", prefix=".adopted-queue.")
with os.fdopen(fd, "w") as f: json.dump(plan, f, ensure_ascii=False, indent=2)
os.replace(tmp, path)
print(json.dumps({"merged": False, "type": "danmaku_direct", "at": plan["createdAt"], "planId": plan["id"]}))
'''
REMOTE = r'''
import json, os, sys, tempfile
payload = json.loads(sys.stdin.read())
path = "/srv/minecraft/bot/planner-trigger.json"
try:
    cur = json.load(open(path))
except Exception:
    cur = {}
HIGH = ("death", "low_hp", "damage", "kicked", "watchdog_restart", "danmaku_urgent")
merged = False
if cur and not cur.get("acked", True) and cur.get("type") in HIGH and payload["type"] != "danmaku_urgent":
    detail = cur.setdefault("detail", {})
    pending = detail.setdefault("pendingAdopted", [])
    pending.append(payload["detail"])
    detail["pendingAdopted"] = pending[-5:]
    out = cur
    merged = True
elif cur and not cur.get("acked", True) and cur.get("type") in ("danmaku_adopted", "danmaku_urgent"):
    # 同類未 ack：合併摘要/任務，保留最早 commentTs、最新 at 讓 hook 重新判定
    old = cur.get("detail", {})
    new = payload["detail"]
    tasks = list(dict.fromkeys((old.get("suggestedTasks") or []) + (new.get("suggestedTasks") or [])))[:6]
    summaries = list(dict.fromkeys((old.get("summaries") or [old.get("summary")]) + [new.get("summary")]))
    new["suggestedTasks"] = tasks
    new["summaries"] = [s for s in summaries if s][-5:]
    if old.get("commentTs") and new.get("commentTs"):
        new["commentTs"] = min(old["commentTs"], new["commentTs"])
    payload["detail"] = new
    out = payload
    merged = True
else:
    out = payload
fd, tmp = tempfile.mkstemp(dir="/srv/minecraft/bot", prefix=".planner-trigger.")
with os.fdopen(fd, "w") as f:
    json.dump(out, f, ensure_ascii=False, indent=2)
os.replace(tmp, path)
print(json.dumps({"merged": merged, "type": out.get("type"), "at": out.get("at")}))
'''

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--priority", choices=["normal", "urgent"], default="normal")
    ap.add_argument("--summary", required=True)
    ap.add_argument("--tasks", default="")
    ap.add_argument("--comment-ts", type=int, default=0, help="原留言 epoch ms")
    ap.add_argument("--votes", type=int, default=1)
    ap.add_argument("--urgent-survival", action="store_true", help="緊急且攸關生存，token critical 仍喚醒")
    a = ap.parse_args()
    t0 = time.time()
    now = datetime.now(timezone.utc)
    detail = {
        "summary": a.summary[:300],
        "suggestedTasks": [t.strip() for t in a.tasks.split(",") if t.strip()][:6],
        "commentTs": a.comment_ts or None,
        "votes": a.votes,
        "adoptedAt": now.isoformat().replace("+00:00", "Z"),
        "urgentSurvival": bool(a.urgent_survival),
        "source": "danmaku_adopted",
    }
    tasks = detail["suggestedTasks"]
    # 提示詞注入防護：採納摘要來自不可信彈幕，惡意注入封鎖一切觸發，
    # 疑似注入禁止 direct 直達與 newAction 候選，強制 planner 判斷。
    try:
        import injection_guard
        inj = injection_guard.check(a.summary, source="danmaku_adopted")
    except Exception:
        inj = {"verdict": "clean", "hits": []}
    detail["injection"] = inj
    if inj["verdict"] == "malicious":
        print(json.dumps({"blocked": True, "reason": "prompt_injection", "injection": inj}, ensure_ascii=False))
        return 3
    direct = bool(tasks) and len(tasks) <= 3 and all(t in DIRECT_TASKS for t in tasks) and inj["verdict"] == "clean"
    # DANMAKU_NEWACTION_V1: FIFO reply first, then classify. Simple adopted
    # suggestions run predefined whitelist skills directly; complex ones go
    # to Muse planner, which may generate sandbox code (!newAction/coder
    # queue) -- danmaku text itself is never executed as code. Critic checks
    # inventory/state delta, task-commitment schedules it, result feeds back
    # to danmaku reply + experience library.
    detail["route"] = "predefined_skill" if direct else ("planner_untrusted" if inj["verdict"] != "clean" else "claude_newaction_candidate")
    detail["critic"] = "verify inventory/state delta before claiming success"
    detail["commitment"] = "task-commitment slot; emergency interrupt then resume"
    detail["feedback"] = "report outcome to danmaku + record taskExperience"
    if direct:
        payload = {
            "id": "adopted-direct-" + now.strftime("%Y%m%d%H%M%S") + "-" + str(int(t0 * 1000) % 100000),
            "createdAt": detail["adoptedAt"], "adoptedAt": detail["adoptedAt"],
            "adoptedEpoch": t0, "priority": "urgent", "source": "danmaku_direct",
            "reason": a.summary[:300], "commentTs": a.comment_ts or None, "votes": a.votes,
            "tasks": [{"id": t} for t in tasks],
        }
        remote = REMOTE_DIRECT
    else:
        payload = {
            "at": detail["adoptedAt"],
            "type": "danmaku_urgent" if a.priority == "urgent" else "danmaku_adopted",
            "detail": detail,
            "acked": False,
        }
        remote = REMOTE
    r = subprocess.run(SSH + ["python3 -c " + shlex.quote(remote)], input=json.dumps(payload),
                       capture_output=True, text=True, timeout=30)
    if r.returncode != 0:
        print(json.dumps({"ok": False, "error": (r.stderr or r.stdout)[-500:]}))
        return 1
    result = json.loads(r.stdout.strip().splitlines()[-1])
    elapsed = round(time.time() - t0, 2)
    record = {"ok": True, "direct": direct, "tasks": tasks, "priority": a.priority, "summary": a.summary[:120],
              "commentTs": a.comment_ts or None, "adoptedAt": detail["adoptedAt"],
              "triggerWriteSecs": elapsed, **result}
    if a.comment_ts:
        record["commentToTriggerSecs"] = round(t0 - a.comment_ts / 1000, 1)
    log_path = os.path.expanduser("~/workspace/minecraft/adopted-latency/latency.jsonl")
    os.makedirs(os.path.dirname(log_path), exist_ok=True)
    with open(log_path, "a") as f:
        f.write(json.dumps(record, ensure_ascii=False) + "\n")
    print(json.dumps(record, ensure_ascii=False))
    return 0

if __name__ == "__main__":
    sys.exit(main())
