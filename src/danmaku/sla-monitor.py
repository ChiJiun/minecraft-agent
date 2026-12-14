#!/usr/bin/env python3
"""彈幕回覆 SLA 監控（2026-12-14）。

目標：一般留言回覆延遲 p50<15 秒、p95<60 秒；最舊未回 >60 秒即 SLA breach，
watcher 每 45 秒重喚醒 reviewer 補回（FIFO 順序、replyTo 去重，不亂序不重複）。

用法:
  sla-monitor.py [--json]            只量測：延遲分位、FIFO pending/overdue、quota、checker 計數
  sla-monitor.py --repair [--json]   量測前先跑 check-replies + seed-overdue 入列 + 回收逾租約 claim
exit: 0=無 breach；2=SLA breach（有 >60 秒未回）；1=量測失敗。
誠實限制：監控只能偵測與重喚醒，模型佇列本身的等待無法由腳本保證。
"""
import collections, json, math, pathlib, subprocess, sys, time

BASE = pathlib.Path(__file__).parent
sys.path.insert(0, str(BASE))
import fifo  # noqa: E402

SLA_P50, SLA_P95, SLA_OLDEST = 15, 60, 60
QUOTA_PER_HOUR = 240


def pct(values, p):
    if not values:
        return None
    a = sorted(values)
    return round(a[min(len(a) - 1, math.ceil(p / 100 * len(a)) - 1)], 1)


def fetch_messages():
    raw = subprocess.run(
        ["curl", "-s", "--fail", "--max-time", "10",
         "http://127.0.0.1:3007/danmaku.json?since=0"],
        capture_output=True, text=True, check=True).stdout
    return json.loads(raw)["messages"]


def repair():
    """補回前置：checker 對帳 -> overdue/pending 依序入 FIFO -> 回收逾租約 claim。
    不送任何回覆；送出仍由 reviewer 依 FIFO claim 逐則做。"""
    out = {}
    r = subprocess.run(["python3", str(BASE / "check-replies.py")],
                       capture_output=True, text=True, timeout=30)
    out["checker_exit"] = r.returncode
    out["checker_tail"] = r.stdout.strip().splitlines()[-3:]
    r = subprocess.run(["python3", str(BASE / "fifo.py"), "seed-overdue"],
                       capture_output=True, text=True, timeout=30)
    try:
        seeded = json.loads(r.stdout)
        out["seeded_new"] = sum(1 for x in seeded if x.get("enqueued"))
    except Exception:
        out["seeded_new"] = None
    out["expired_claims"] = fifo.expire_claims()
    return out


def measure():
    now_ms = int(time.time() * 1000)
    msgs = fetch_messages()
    replies = [m for m in msgs if m.get("official") and m.get("replyTo")]
    windows = {}
    for label, span in [("30m", 1800_000), ("1h", 3600_000), ("2h", 7200_000)]:
        lat = [(m["ts"] - m["replyTo"]) / 1000 for m in replies
               if m["replyTo"] >= now_ms - span]
        windows[label] = {
            "n": len(lat), "p50": pct(lat, 50), "p95": pct(lat, 95),
            "max": round(max(lat), 1) if lat else None,
            "within_15s_pct": round(100 * sum(x <= 15 for x in lat) / len(lat), 1) if lat else None,
            "within_60s_pct": round(100 * sum(x <= 60 for x in lat) / len(lat), 1) if lat else None,
        }
    st = fifo.status(expire=True)
    try:
        sent = json.load(open(BASE / "reply-state.json")).get("sent", [])
    except Exception:
        sent = []
    quota_used = sum(now_ms // 1000 - x["t"] < 3600 for x in sent)
    try:
        led = json.load(open(BASE / "reply-ledger.json"))
        checker = {"age_secs": round((now_ms - led["checked_at_ms"]) / 1000),
                   "counts": dict(collections.Counter(
                       v["status"] for v in led["ledger"].values()))}
    except Exception:
        checker = None
    breach = bool(st["sla_breach"])
    return {
        "checked_at_ms": now_ms,
        "targets": {"p50_secs": SLA_P50, "p95_secs": SLA_P95,
                    "oldest_unreplied_secs": SLA_OLDEST},
        "latency_windows": windows,
        "fifo": {"counts": st["counts"], "queue_depth": st["queue_depth"],
                 "oldest_age_secs": st["oldest_age_secs"],
                 "overdue_count": st["overdue_count"],
                 "pending": st["pending"][:12]},
        "quota": {"used_last_hour": quota_used, "limit_per_hour": QUOTA_PER_HOUR},
        "checker": checker,
        "sla_breach": breach,
    }


if __name__ == "__main__":
    result = {}
    if "--repair" in sys.argv:
        result["repair"] = repair()
    try:
        result.update(measure())
    except Exception as e:
        print(json.dumps({"error": str(e)}, ensure_ascii=False))
        sys.exit(1)
    if "--json" in sys.argv:
        print(json.dumps(result, ensure_ascii=False, indent=1))
    else:
        w = result["latency_windows"]
        print("延遲 p50/p95/max:",
              {k: (v["p50"], v["p95"], v["max"], v["n"]) for k, v in w.items()})
        print("FIFO:", result["fifo"]["counts"],
              "最舊未回秒:", result["fifo"]["oldest_age_secs"],
              "overdue:", result["fifo"]["overdue_count"])
        print("quota:", result["quota"], "checker:", result["checker"])
        print("SLA breach:", result["sla_breach"])
    sys.exit(2 if result["sla_breach"] else 0)
