#!/usr/bin/env python3
"""安全推進審查水位線 state.json lastSince（2026-12-14 審查效率修復）。

舊問題：worker 回覆後常未推進 lastSince，watcher 對帳每 45 秒把水位線
退回舊值，同一批舊留言反覆喚醒、重複回覆燒官方額度。
本工具抓全量彈幕，逐則判定 replied/duplicate/exempt（與 check-replies 同規則），
水位線只推到「從頭連續已處理」的最舊未回留言之前，單調只進不退。
輸出 JSON：{watermark, oldest_unreplied_ts, counts}。watcher 對帳改呼叫本工具，
只有真的有未回留言才退回該則之前重喚醒，且同則 10 分鐘內只重喚醒一次。
"""
import fcntl, json, os, pathlib, re, subprocess, sys, time

BASE = pathlib.Path(__file__).parent
sys.path.insert(0, str(BASE))
from dedup import classify_all

URL = os.environ.get("LIVE_URL", "http://127.0.0.1:3007").rstrip("/") + "/danmaku.json?since=0"
PII = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+|09\d{8}|[A-Z][12]\d{8}")


def main():
    raw = subprocess.run(["curl", "-s", "--max-time", "10", URL],
                         capture_output=True, text=True, check=True).stdout
    msgs = json.loads(raw)["messages"]
    replied = {m["replyTo"] for m in msgs if m.get("official") and m.get("replyTo")}
    dedup = classify_all(msgs)
    audience = sorted([m for m in msgs if not m.get("official")],
                      key=lambda m: int(m["ts"]))
    counts, safe, oldest_unreplied = {}, 0, None
    for m in audience:
        ts, name, text = int(m["ts"]), m.get("name", ""), m.get("text", "")
        if ts in replied:
            status = "replied"
        elif name == "測試員" or "系統測試" in text \
                or text in ("太快", "第二則太快", "cookie檢查") \
                or PII.search(text) \
                or (len(text) >= 12 and len(set(text)) == 1):
            status = "exempt"
        elif dedup.get(ts, {}).get("duplicate_of") is not None:
            status = "duplicate"
        else:
            status = "unreplied"
        counts[status] = counts.get(status, 0) + 1
        if oldest_unreplied is None:
            if status == "unreplied":
                oldest_unreplied = ts
            else:
                safe = ts
    state_path = BASE / "state.json"
    lock_path = BASE / "state.lock"
    lock_path.touch(exist_ok=True)
    with open(lock_path, "r+") as lf:
        fcntl.flock(lf, fcntl.LOCK_EX)
        try:
            st = json.load(open(state_path))
        except Exception:
            st = {}
        old = int(st.get("lastSince", 0))
        # safe 是已處理觀眾留言 ts；舊水位線可能落在官方回覆 ts 上（其後無觀眾留言遺漏），
        # 取 max 保持單調；但若最舊未回比舊水位線還舊，水位線退到它之前才不漏。
        if oldest_unreplied is not None and oldest_unreplied <= old:
            new = max(safe, oldest_unreplied - 1) if safe < oldest_unreplied else safe
            new = min(new, oldest_unreplied - 1)
        else:
            new = max(old, safe)
        if new != old:
            st["lastSince"] = new
            tmp = str(state_path) + ".tmp"
            json.dump(st, open(tmp, "w"), ensure_ascii=False, indent=1)
            os.replace(tmp, state_path)
    print(json.dumps({"watermark": new, "old_watermark": old,
                      "oldest_unreplied_ts": oldest_unreplied,
                      "counts": counts, "checked_at": int(time.time())},
                     ensure_ascii=False))


if __name__ == "__main__":
    main()
