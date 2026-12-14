#!/usr/bin/env python3
"""採納判斷非同步佇列（2026-12-14 FIFO 要求）：回覆先、採納後，不阻塞下一則回覆。

reviewer 回覆送出後把採納參數丟進本佇列即返回（毫秒級），背景 runner 依序
執行 adopted-trigger.py（白名單直達 bot / 複雜策略 planner trigger）。
單一 runner flock 防重疊；佇列 adopt-queue.jsonl，結果 adopt-async.log。

用法（參數同 adopted-trigger.py）:
  adopt-async.py --priority normal|urgent --summary "摘要" [--tasks a,b]
                 [--comment-ts N] [--votes N] [--urgent-survival]
  adopt-async.py --run   背景 runner（內部用）
"""
import fcntl, json, os, pathlib, subprocess, sys, time

BASE = pathlib.Path(__file__).parent
QUEUE = BASE / "adopt-queue.jsonl"
LOCK = BASE / "adopt-queue.lock"
RUN_LOCK = BASE / "adopt-runner.lock"
LOG = BASE / "adopt-async.log"


def enqueue(args):
    LOCK.touch(exist_ok=True)
    with open(LOCK, "r+") as lf:
        fcntl.flock(lf, fcntl.LOCK_EX)
        with open(QUEUE, "a") as f:
            f.write(json.dumps({"args": args, "enqueued_at": int(time.time())},
                               ensure_ascii=False) + "\n")
    # 啟動 detached runner（已在跑則其 flock 會讓新 runner 直接退出，佇列由舊 runner 消化）
    subprocess.Popen([sys.executable, str(pathlib.Path(__file__).resolve()), "--run"],
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     start_new_session=True)
    print(json.dumps({"queued": True, "args": args}, ensure_ascii=False))


def run():
    RUN_LOCK.touch(exist_ok=True)
    with open(RUN_LOCK, "r+") as lf:
        try:
            fcntl.flock(lf, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        while True:
            LOCK.touch(exist_ok=True)
            with open(LOCK, "r+") as qf:
                fcntl.flock(qf, fcntl.LOCK_EX)
                lines = QUEUE.read_text().splitlines() if QUEUE.exists() else []
                if not lines:
                    return
                job, rest = lines[0], lines[1:]
                QUEUE.write_text("\n".join(rest) + ("\n" if rest else ""))
            args = json.loads(job)["args"]
            t0 = time.time()
            r = subprocess.run([sys.executable, str(BASE / "adopted-trigger.py")] + args,
                               capture_output=True, text=True, timeout=120)
            with open(LOG, "a") as log:
                log.write(json.dumps(
                    {"at": int(time.time()), "secs": round(time.time() - t0, 1),
                     "args": args, "rc": r.returncode,
                     "out": r.stdout.strip()[-300:], "err": r.stderr.strip()[-300:]},
                    ensure_ascii=False) + "\n")


if __name__ == "__main__":
    if sys.argv[1:] == ["--run"]:
        run()
    else:
        enqueue(sys.argv[1:])
