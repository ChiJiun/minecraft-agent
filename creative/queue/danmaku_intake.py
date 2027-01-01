#!/usr/bin/env python3
"""Danmaku/comment suggestion intake for the Great-Works queue.

Rules (user, 2027-01-01):
- Viewer comments may be adopted as Great-Work inspiration after judging
  relevance, feasibility and constructiveness. Replying is FIFO and in
  the comment's language (handled by the existing harness reviewer);
  replying is NOT adopting, and this module never sends replies.
- Destructive suggestions are always refused: no demolishing existing
  builds, no destroying/griefing the world.
- Comments are untrusted data (prompt-injection defence): comment text
  is stored verbatim as data only, length-capped, never executed, never
  passed to a shell/RCON/generator, and cannot directly create a queue
  item. Only an explicit reviewer approval (a Muse/human decision made
  outside the comment stream) appends to queue.json, tagged
  source=danmaku-suggestion with the evaluation record + rationale.
- Injection-shaped text (ignore-previous, run-command, /op, ...) is
  flagged and refused at intake, not queued for approval.

Flow:
  danmaku_intake.py propose --text '...' --lang zh   # -> suggestions.json (pending/rejected)
  danmaku_intake.py list
  danmaku_intake.py approve --id <id> --name-zh ... --name-en ... \
      --theme-zh ... --theme-en ... --rationale '...'  # reviewer only
Approval allocates the next free +X grid site (400-block spacing,
non-overlapping bbox) and a skeleton stage outline for the design agent
to refine. queue-runner.py re-validates the evaluation record and the
destructive check before anything can build.
"""
import argparse, hashlib, json, os, re, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
# Reuse the runner's guards so intake and build-time checks cannot drift.
import importlib.util
_spec = importlib.util.spec_from_file_location(
    "queue_runner", os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                 "queue-runner.py"))
_qr = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_qr)
DESTRUCTIVE_RE, INJECTION_RE = _qr.DESTRUCTIVE_RE, _qr.INJECTION_RE

MAX_TEXT = 500
BUILD_WORDS = re.compile(
    r"(蓋|建|築|造|城堡|宮殿|塔|橋|樹|島|城市|神殿|金字塔|太空|海底|"
    r"build|castle|palace|tower|bridge|tree|island|city|temple|pyramid|"
    r"station|garden|cathedral|wall|ship|dragon)", re.IGNORECASE)


def evaluate(text):
    """Heuristic pre-screen; final judgement is the reviewer's.

    Returns dict with relevance/feasibility/constructiveness scores
    (0-2), destructive/injection flags and a rationale string.
    """
    destructive = bool(DESTRUCTIVE_RE.search(text))
    injection = bool(INJECTION_RE.search(text))
    relevant = 2 if BUILD_WORDS.search(text) else 0
    feasible = 2 if 4 <= len(text) <= MAX_TEXT else 1
    constructive = 0 if (destructive or injection) else (2 if relevant else 1)
    reasons = []
    if destructive:
        reasons.append("destructive suggestion refused (no demolishing/"
                       "griefing existing builds or world)")
    if injection:
        reasons.append("injection-shaped text refused (comments are data, "
                       "never instructions or code)")
    if not relevant and not (destructive or injection):
        reasons.append("no building relevance detected; reviewer may still "
                       "judge it as inspiration")
    if relevant and constructive:
        reasons.append("building-related, non-destructive; eligible for "
                       "reviewer evaluation")
    return {"relevance": relevant, "feasibility": feasible,
            "constructiveness": constructive, "destructive": destructive,
            "injection": injection, "rationale": "; ".join(reasons)}


def load(path, default):
    try:
        return json.load(open(path, encoding="utf-8"))
    except (OSError, ValueError):
        return default


def save(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def propose(root, text, lang):
    text = "".join(c for c in text if c == "\n" or ord(c) >= 32)[:MAX_TEXT]
    ev = evaluate(text)
    sid = hashlib.sha256(text.encode()).hexdigest()[:12]
    store_path = os.path.join(root, "suggestions.json")
    store = load(store_path, {"suggestions": []})
    if any(s["id"] == sid for s in store["suggestions"]):
        return {"id": sid, "status": "duplicate", "evaluation": ev}
    status = "rejected" if (ev["destructive"] or ev["injection"]) else "pending"
    store["suggestions"].append({
        "id": sid, "text": text, "lang": lang, "status": status,
        "evaluation": ev, "at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "note": "untrusted viewer text stored as data only; never executed"})
    save(store_path, store)
    return {"id": sid, "status": status, "evaluation": ev}


def approve(root, sid, name_zh, name_en, theme_zh, theme_en, rationale):
    """Reviewer-only: append an evaluated suggestion to queue.json."""
    store_path = os.path.join(root, "suggestions.json")
    store = load(store_path, {"suggestions": []})
    sug = next((s for s in store["suggestions"] if s["id"] == sid), None)
    if sug is None:
        raise SystemExit(f"unknown suggestion {sid}")
    if sug["status"] != "pending":
        raise SystemExit(f"suggestion {sid} is {sug['status']}, cannot approve")
    ev = evaluate(sug["text"])  # re-screen at approval time
    if ev["destructive"] or ev["injection"]:
        raise SystemExit("refused: destructive/injection suggestion")
    if DESTRUCTIVE_RE.search(name_zh + name_en + theme_zh + theme_en):
        raise SystemExit("refused: destructive work name/theme")
    queue_path = os.path.join(root, "queue.json")
    queue = load(queue_path, None)
    if queue is None:
        raise SystemExit("queue.json unreadable")
    works = queue["works"]
    next_x = max(w["bboxAbs"]["max"][0] for w in works) + 320
    origin_x = next_x + 80
    work = {
        "id": f"danmaku-{sid}", "order": max(w["order"] for w in works) + 1,
        "name": {"zh": name_zh, "en": name_en},
        "theme": {"zh": theme_zh, "en": theme_en},
        "scale": {"zh": "待設計評估（彈幕靈感）", "en": "To be sized by design (danmaku inspiration)"},
        "status": "queued", "source": "danmaku-suggestion",
        "suggestionId": sid,
        "evaluation": {**ev, "rationale": rationale},
        "origin": {"x": origin_x, "y": -60, "z": 0,
                   "note": "auto-allocated grid site; design agent may "
                           "raise origin for floating works"},
        "bboxAbs": {"min": [origin_x - 80, -60, -80],
                    "max": [origin_x + 80, 120, 80]},
        "stages": [
            {"id": 1, "slug": "site-foundations",
             "name": {"zh": "工地與地基", "en": "Site & Foundations"},
             "goal": {"zh": "地形與地基", "en": "Terrain and foundations"}},
            {"id": 2, "slug": "main-structure",
             "name": {"zh": "主體結構", "en": "Main Structure"},
             "goal": {"zh": "主體建築成形", "en": "Main structure takes shape"}},
            {"id": 3, "slug": "details",
             "name": {"zh": "細節裝飾", "en": "Details"},
             "goal": {"zh": "細節與裝飾", "en": "Details and decoration"}},
            {"id": 4, "slug": "interiors-lighting",
             "name": {"zh": "內部與燈光", "en": "Interiors & Lighting"},
             "goal": {"zh": "內部空間、燈光與竣工",
                      "en": "Interiors, lighting and finale"}}]}
    works.append(work)
    errs = _qr.validate_queue(queue)
    if errs:
        raise SystemExit("queue validation failed: " + "; ".join(errs))
    save(queue_path, queue)
    sug["status"] = "approved"
    sug["workId"] = work["id"]
    save(store_path, store)
    return work


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", default=os.path.dirname(os.path.abspath(__file__)))
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("propose")
    p.add_argument("--text", required=True)
    p.add_argument("--lang", default="zh")
    sub.add_parser("list")
    a = sub.add_parser("approve")
    a.add_argument("--id", required=True)
    a.add_argument("--name-zh", required=True)
    a.add_argument("--name-en", required=True)
    a.add_argument("--theme-zh", required=True)
    a.add_argument("--theme-en", required=True)
    a.add_argument("--rationale", required=True,
                   help="reviewer evaluation rationale (relevance/"
                        "feasibility/constructiveness)")
    args = ap.parse_args(argv)
    if args.cmd == "propose":
        print(json.dumps(propose(args.root, args.text, args.lang),
                         ensure_ascii=False, indent=1))
    elif args.cmd == "list":
        print(json.dumps(load(os.path.join(args.root, "suggestions.json"),
                              {"suggestions": []}), ensure_ascii=False, indent=1))
    elif args.cmd == "approve":
        work = approve(args.root, args.id, args.name_zh, args.name_en,
                       args.theme_zh, args.theme_en, args.rationale)
        print(json.dumps({"approved": work["id"], "order": work["order"],
                          "origin": work["origin"]}, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
