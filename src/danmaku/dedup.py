#!/usr/bin/env python3
"""彈幕去重共用規則（2026-12-14 使用者要求「不用重複回覆相同留言」）。

一律回覆新留言；相同/高度重複留言不重複回，合併計票、標已回覆過。
同人連發相同內容只回一次（同批或跨批皆然）。

判定：正規化（NFKC、小寫、去標點空白、去尾助詞）後完全相同，
或長度>=4 且相似度>=0.86、或一方包含另一方且長度比>=0.7。
時間窗：短留言（正規化長度<=3，如招呼/加油）1 小時；其餘 6 小時。
只跟「已有官方回覆」或「同批較早出現」的留言比對——原留言還沒回時，
重複則指向原留言，由原留言那一則回覆涵蓋，不另回。
"""
import difflib
import re
import unicodedata

SHORT_WINDOW_MS = 3600 * 1000          # 短留言 1 小時
LONG_WINDOW_MS = 6 * 3600 * 1000       # 一般留言 6 小時
SIM_THRESHOLD = 0.86
CONTAIN_RATIO = 0.7
_TAIL_PARTICLES = "啊啦喔哦耶呢吧嗎了"


def normalize(text):
    t = unicodedata.normalize("NFKC", str(text or "")).strip().lower()
    t = re.sub(r"[\s\W_]+", "", t, flags=re.UNICODE)
    while len(t) > 2 and t[-1] in _TAIL_PARTICLES:
        t = t[:-1]
    return t


def window_ms(norm):
    return SHORT_WINDOW_MS if len(norm) <= 3 else LONG_WINDOW_MS


def similar(a, b):
    """a/b 為正規化後文字。"""
    if not a or not b:
        return False
    if a == b:
        return True
    if min(len(a), len(b)) < 4:
        return False
    if (a in b or b in a) and min(len(a), len(b)) / max(len(a), len(b)) >= CONTAIN_RATIO:
        return True
    return difflib.SequenceMatcher(None, a, b).ratio() >= SIM_THRESHOLD


def find_duplicate(msg, priors):
    """msg: 新留言 dict；priors: 可比對的較早觀眾留言 list（dict，含 ts/text）。
    回傳命中的原留言 dict 或 None。取最早命中者為原留言（計票歸組）。"""
    norm = normalize(msg.get("text"))
    if not norm:
        return None
    win = window_ms(norm)
    for p in sorted(priors, key=lambda x: int(x["ts"])):
        if int(p["ts"]) >= int(msg["ts"]):
            continue
        if int(msg["ts"]) - int(p["ts"]) > win:
            continue
        if similar(norm, normalize(p.get("text"))):
            return p
    return None


def classify_all(messages):
    """全量分類：回傳 {ts: {"duplicate_of": ts|None, "votes": int}}。
    原留言 = 同組最早則；votes = 同組總則數（原留言與重複則同步）。
    比對對象：已有官方回覆者，或同批（本函式輸入中）較早出現者。"""
    replied = {m["replyTo"] for m in messages if m.get("official") and m.get("replyTo")}
    audience = sorted([m for m in messages if not m.get("official")],
                      key=lambda m: int(m["ts"]))
    result = {}
    groups = {}   # 原留言 ts -> [成員 ts...]
    priors = []
    for m in audience:
        ts = int(m["ts"])
        dup = find_duplicate(m, priors)
        if dup is not None:
            root = result[int(dup["ts"])]["duplicate_of"] or int(dup["ts"])
            result[ts] = {"duplicate_of": root, "votes": 0}
            groups.setdefault(root, [root]).append(ts)
        else:
            result[ts] = {"duplicate_of": None, "votes": 1}
            groups.setdefault(ts, [ts])
        # 只跟同組原留言比對，避免鏈式相似把時間窗無限延長
        if dup is None:
            priors.append(m)
    for root, members in groups.items():
        for ts in members:
            result[ts]["votes"] = len(members)
    return result
