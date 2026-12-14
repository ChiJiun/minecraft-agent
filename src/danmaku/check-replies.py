#!/usr/bin/env python3
"""每則留言回覆狀態追蹤：一律回覆保障＋去重不重複回。
抓 danmaku 全量，逐則判定 replied/duplicate/exempt/pending/overdue，
寫 reply-ledger.json。overdue（>180 秒未回且非例外/非重複）時 exit 2 告警，
審查 worker 必須補回後重跑至 exit 0。
例外：官方回覆、測試員/系統測試、個資、洗版辱罵（記錄理由，不回）。
作弊要求須一句說明，不算例外。
去重（dedup.py）：相同/高度重複留言標 duplicate（已回覆過・合併計票），
不重複回、不算逾期；同人連發相同內容只回原留言那一次。
"""
import json, re, subprocess, sys, time, pathlib
BASE = pathlib.Path(__file__).parent
sys.path.insert(0, str(BASE))
from dedup import classify_all
URL = "http://127.0.0.1:3007/danmaku.json?since=0"
OVERDUE_SECS = 180
raw = subprocess.run(["curl", "-s", "--max-time", "10", URL],
                     capture_output=True, text=True, check=True).stdout
msgs = json.loads(raw)["messages"]
replied = {m["replyTo"] for m in msgs if m.get("official") and m.get("replyTo")}
dedup = classify_all(msgs)
now_ms = int(time.time() * 1000)
PII = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+|09\d{8}|[A-Z][12]\d{8}")
ledger, overdue = {}, []
for m in msgs:
    if m.get("official"):
        continue
    ts, name, text = m["ts"], m.get("name", ""), m.get("text", "")
    d = dedup.get(ts, {"duplicate_of": None, "votes": 1})
    if ts in replied:
        status, reason = "replied", ""
    elif name == "測試員" or "系統測試" in text or text in ("太快", "第二則太快", "cookie檢查"):
        status, reason = "exempt", "系統測試"
    elif PII.search(text):
        status, reason = "exempt", "個資不回不轉述"
    elif len(text) >= 12 and len(set(text)) == 1:
        status, reason = "exempt", "洗版灌水"
    elif d["duplicate_of"] is not None:
        status = "duplicate"
        reason = f"與留言{d['duplicate_of']}相同/高度重複，已回覆過・合併計票×{d['votes']}，不重複回"
    elif now_ms - ts > OVERDUE_SECS * 1000:
        status, reason = "overdue", f"逾{OVERDUE_SECS}秒未回，須補回"
        overdue.append((ts, name, text))
    else:
        status, reason = "pending", "待回覆"
    ledger[str(ts)] = {"name": name, "text": text[:80], "status": status,
                       "reason": reason, "duplicate_of": d["duplicate_of"],
                       "votes": d["votes"]}
json.dump({"checked_at_ms": now_ms, "ledger": ledger},
          open(BASE / "reply-ledger.json", "w"), ensure_ascii=False, indent=1)
counts = {}
for v in ledger.values():
    counts[v["status"]] = counts.get(v["status"], 0) + 1
print("counts:", counts)
for ts, name, text in overdue:
    print(f"OVERDUE {ts} {name}: {text}")
sys.exit(2 if overdue else 0)
