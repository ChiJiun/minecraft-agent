#!/usr/bin/env python3
"""彈幕 FIFO 佇列（2026-12-14 使用者要求：收到就回、依留言順序逐則處理）。

單一佇列檔 fifo-queue.json + flock 單一佇列鎖：
- 每則候選留言入列時配單調遞增 seq，依留言 ts 順序處理，不批次亂序。
- 同 ts 重複入列直接略過（防重複喚醒/重複回覆）。
- claim 只領最舊 pending 一則；已有 claimed 未 done 時其他 worker 領不到（單一處理者）。
- reply.sh 送出前檢查：replyTo 若在佇列中且前面還有 pending/claimed，擋下亂序。
- done 後推進水位線 state.json lastSince（單調，只進不退）。

用法:
  fifo.py enqueue <ts> [name] [text...]   入列（重複 ts 略過）
  fifo.py claim                           領最舊 pending（輸出 JSON；無可領 exit 3）
  fifo.py done <seq|ts>                   標記完成並推進水位線
  fifo.py status                          佇列狀態 JSON
  fifo.py seed-overdue                    依 reply-ledger 把 overdue/pending 依序入列
"""
import fcntl, json, os, pathlib, sys, time

BASE = pathlib.Path(os.environ.get("MC_DANMAKU_BASE", pathlib.Path(__file__).parent))
QUEUE = BASE / "fifo-queue.json"
LOCK = BASE / "fifo-queue.lock"
STATE = BASE / "state.json"
# SLA：claim 租約 60 秒。worker 死亡/模型佇列卡住時自動回收，避免單一 claimed
# 永久堵住整條 FIFO；原 worker 之後若送出，reply.sh 的 replyTo 去重擋重複。
CLAIM_LEASE_SECS = int(os.environ.get("MC_DANMAKU_CLAIM_LEASE_SECS", "60"))
SLA_SECS = int(os.environ.get("MC_DANMAKU_SLA_SECS", "60"))


def _load():
    try:
        q = json.load(open(QUEUE))
    except Exception:
        q = {"next_seq": 1, "entries": []}
    q.setdefault("next_seq", 1)
    q.setdefault("entries", [])
    return q


def _save(q):
    tmp = str(QUEUE) + ".tmp"
    json.dump(q, open(tmp, "w"), ensure_ascii=False, indent=1)
    os.replace(tmp, QUEUE)


def locked(fn):
    LOCK.touch(exist_ok=True)
    with open(LOCK, "r+") as lf:
        fcntl.flock(lf, fcntl.LOCK_EX)
        q = _load()
        out = fn(q)
        _save(q)
        return out


def enqueue(ts, name="", text=""):
    ts = int(ts)
    def fn(q):
        for e in q["entries"]:
            if e["ts"] == ts:
                return {"enqueued": False, "reason": "duplicate_ts", "seq": e["seq"],
                        "status": e["status"]}
        e = {"seq": q["next_seq"], "ts": ts, "name": str(name)[:16],
             "text": str(text)[:80], "status": "pending",
             "enqueued_at": int(time.time())}
        q["next_seq"] += 1
        q["entries"].append(e)
        # 保持 ts 順序即處理順序：新入列若 ts 較舊（補回），插到 pending 區依 ts 排序，
        # seq 只作唯一序號；處理順序以 (ts, seq) 為準。
        return {"enqueued": True, "seq": e["seq"], "ts": ts}
    return locked(fn)


def _ordered(q):
    return sorted(q["entries"], key=lambda e: (e["ts"], e["seq"]))


def _expire_claims(q, now=None):
    now = int(now or time.time())
    expired = []
    for e in q["entries"]:
        if (e["status"] == "claimed"
                and now - int(e.get("claimed_at", now)) >= CLAIM_LEASE_SECS):
            e["status"] = "pending"
            e["reclaim_count"] = int(e.get("reclaim_count", 0)) + 1
            e["last_claim_expired_at"] = now
            e.pop("claimed_at", None)
            expired.append(e["seq"])
    return expired


def expire_claims():
    return locked(lambda q: {"expired_seqs": _expire_claims(q),
                             "lease_secs": CLAIM_LEASE_SECS})


def claim():
    def fn(q):
        now = int(time.time())
        expired = _expire_claims(q, now)
        ordered = _ordered(q)
        open_entries = [e for e in ordered if e["status"] != "done"]
        for e in ordered:
            if e["status"] == "claimed":
                return {"claimed": False, "reason": "busy", "busy_seq": e["seq"],
                        "busy_ts": e["ts"],
                        "busy_age_secs": round(now - e["ts"] / 1000, 1),
                        "claim_age_secs": now - int(e.get("claimed_at", now)),
                        "lease_secs": CLAIM_LEASE_SECS,
                        "queue_depth": len(open_entries)}
            if e["status"] == "pending":
                e["status"] = "claimed"
                e["claimed_at"] = now
                age = round(now - e["ts"] / 1000, 1)
                return {"claimed": True, "seq": e["seq"], "ts": e["ts"],
                        "name": e.get("name", ""), "text": e.get("text", ""),
                        "age_secs": age, "sla_secs": SLA_SECS,
                        "sla_breach": age > SLA_SECS,
                        "queue_depth": len(open_entries),
                        "expired_claim_seqs": expired}
        return {"claimed": False, "reason": "empty", "expired_claim_seqs": expired}
    return locked(fn)


def done(key):
    key = int(key)
    def fn(q):
        hit = None
        for e in q["entries"]:
            if e["seq"] == key or e["ts"] == key:
                hit = e
                break
        if hit is None:
            return {"done": False, "reason": "not_found"}
        hit["status"] = "done"
        hit["done_at"] = int(time.time())
        # 推進水位線：只推到「從頭連續 done/duplicate/exempt」的最舊未完成之前
        wm = None
        for e in _ordered(q):
            if e["status"] == "done":
                wm = e["ts"]
            else:
                break
        if wm:
            try:
                st = json.load(open(STATE))
            except Exception:
                st = {}
            if wm > int(st.get("lastSince", 0)):
                st["lastSince"] = wm
                tmp = str(STATE) + ".tmp"
                json.dump(st, open(tmp, "w"), ensure_ascii=False, indent=1)
                os.replace(tmp, STATE)
        # 清理舊 done（保留最近 200 則防重複入列比對）
        dones = [e for e in q["entries"] if e["status"] == "done"]
        if len(dones) > 200:
            drop = {id(e) for e in sorted(dones, key=lambda e: e["ts"])[:-200]}
            q["entries"] = [e for e in q["entries"] if id(e) not in drop]
        return {"done": True, "seq": hit["seq"], "ts": hit["ts"], "watermark": wm}
    return locked(fn)


def check_order(reply_to):
    """reply.sh 用：回傳 (ok, reason)。佇列外留言放行（舊留言由其他守衛把關）。"""
    try:
        q = _load()
    except Exception:
        return True, ""
    entries = _ordered(q)
    target = next((e for e in entries if e["ts"] == int(reply_to)), None)
    if target is None:
        return True, ""
    if target["status"] == "done":
        return False, "fifo_already_done"
    for e in entries:
        if e["ts"] >= target["ts"]:
            break
        if e["status"] in ("pending", "claimed"):
            return False, f"fifo_out_of_order:seq{e['seq']}_ts{e['ts']}_first"
    return True, ""


def status(expire=False):
    if expire:
        expire_claims()
    q = _load()
    now = time.time()
    counts = {}
    for e in q["entries"]:
        counts[e["status"]] = counts.get(e["status"], 0) + 1
    pending = [{"seq": e["seq"], "ts": e["ts"], "name": e.get("name", ""),
                "text": e.get("text", ""), "status": e["status"],
                "age_secs": round(now - e["ts"] / 1000, 1),
                "claim_age_secs": (round(now - int(e["claimed_at"]), 1)
                                   if e.get("claimed_at") else None),
                "reclaim_count": int(e.get("reclaim_count", 0))}
               for e in _ordered(q) if e["status"] != "done"]
    overdue = [e for e in pending if e["age_secs"] > SLA_SECS]
    return {"next_seq": q["next_seq"], "counts": counts, "pending": pending,
            "queue_depth": len(pending), "sla_secs": SLA_SECS,
            "lease_secs": CLAIM_LEASE_SECS,
            "oldest_age_secs": pending[0]["age_secs"] if pending else None,
            "overdue_count": len(overdue),
            "sla_breach": bool(overdue)}


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "status"
    if cmd == "enqueue":
        print(json.dumps(enqueue(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "",
                                 " ".join(sys.argv[4:])), ensure_ascii=False))
    elif cmd == "claim":
        r = claim()
        if r["claimed"]:
            # 讀最新 state：回覆/採納判斷以當下遊戲狀態為準，不用舊 payload
            try:
                import subprocess
                raw = subprocess.run(
                    ["curl", "-s", "--max-time", "3",
                     "http://127.0.0.1:3007/status.json"],
                    capture_output=True, text=True).stdout
                s = json.loads(raw)
                # 精簡上下文：只給 quality（新鮮狀態/主線階段/相關背包/門檻/事實），
                # 不重複附 game/watermark，回覆 agent 不需 harness 架構與內部文件。
                try:
                    sys.path.insert(0, str(BASE))
                    import quality
                    r["quality"] = quality.context(r.get("text", ""), s)
                except Exception:
                    r["quality"] = None
            except Exception:
                r["quality"] = None
        print(json.dumps(r, ensure_ascii=False))
        sys.exit(0 if r["claimed"] else 3)
    elif cmd == "done":
        print(json.dumps(done(sys.argv[2]), ensure_ascii=False))
    elif cmd == "expire":
        print(json.dumps(expire_claims(), ensure_ascii=False))
    elif cmd == "seed-overdue":
        led = json.load(open(BASE / "reply-ledger.json"))["ledger"]
        todo = sorted((int(ts), v) for ts, v in led.items()
                      if v["status"] in ("overdue", "pending"))
        print(json.dumps([enqueue(ts, v.get("name", ""), v.get("text", ""))
                          for ts, v in todo], ensure_ascii=False))
    else:
        print(json.dumps(status(), ensure_ascii=False))
