#!/usr/bin/env bash
# 審查 Muse 官方回覆（唯一入口）: reply.sh [--source review|game] [--overdue] [--allow-duplicate] "文字" [replyTo_ts]
# FIFO: replyTo 在佇列中且前面有未回留言 -> 擋亂序；送出成功自動 fifo done 推進水位線，
#   下一則不等採納（採納走 adopt-async.py 非同步）。
# 防重複: 同 replyTo 只回一次（repliedTo 索引 6 小時，換句話也擋）；ledger replied/duplicate/exempt 擋。
# 額度: 240/小時、間隔 1 秒（SLA p95<60 秒；舊 90/小時在忙碌時段本身就是瓶頸）；
#   已送 >=200 時 >10 分鐘舊留言非 --overdue 不燒額度。
# 批次: reply.sh [--overdue] --batch，每行「文字<TAB>replyTo_ts」依序送出。
# 防呆: --help/-h 只印用法不送出；任何未知 --旗標一律拒絕，絕不當回覆文字送出。
set -euo pipefail
usage() { echo "用法: reply.sh [--source review|game] [--overdue] [--allow-duplicate] \"文字\" [replyTo_ts] | reply.sh --batch" >&2; }
source="review"; overdue=0; allow_dup=0
while [ $# -gt 0 ]; do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --source) source="${2:?需要 review 或 game}"; shift 2 ;;
    --overdue) overdue=1; shift ;;
    --allow-duplicate) allow_dup=1; shift ;;
    --batch) break ;;
    --*) echo "未知旗標: $1（不送出）" >&2; usage; exit 2 ;;
    *) break ;;
  esac
done
case "$source" in review|game) ;; *) echo "source 只能 review 或 game" >&2; exit 1;; esac
if [ "${1:-}" = "--batch" ]; then
  [ $# -eq 1 ] || { echo "--batch 後不可加參數（不送出）" >&2; usage; exit 2; }
  first=1
  while IFS=$'\t' read -r btext breply || [ -n "$btext" ]; do
    [ -n "$btext" ] || continue
    case "$btext" in --*) echo "批次文字以 -- 開頭，拒絕送出: $btext" >&2; continue;; esac
    [ "$first" = 1 ] || sleep 1
    first=0
    extra=(); [ "$overdue" = 1 ] && extra+=(--overdue); [ "$allow_dup" = 1 ] && extra+=(--allow-duplicate)
    "$0" --source "$source" "${extra[@]}" "$btext" "$breply" || echo "批次單則失敗，保留待補: $btext" >&2
  done
  exit 0
fi
[ $# -ge 1 ] && [ $# -le 2 ] || { usage; exit 2; }
text="$1"; reply_to="${2:-}"
case "$text" in ""|--*) echo "回覆文字不可為空或以 -- 開頭（不送出）" >&2; usage; exit 2;; esac
case "$reply_to" in ""|*[!0-9]*) [ -z "$reply_to" ] || { echo "replyTo_ts 必須是數字（不送出）" >&2; exit 2; };; esac
token_file="$HOME/.config/mc-danmaku/reply-token"
base="${DANMAKU_DIR:-$(cd "$(dirname "$0")" && pwd)}"; state="$base/reply-state.json"
# 單一送出鎖：判定+送出+記帳原子化，防多 worker 同時送出重複/亂序/額度競態。
exec 9>"$base/reply-send.lock"
flock -w 15 9 || { echo "取得回覆送出鎖逾時，保留待補" >&2; exit 1; }
[ -f "$token_file" ] || { echo "缺 token 檔" >&2; exit 1; }
mkdir -p "$base"; [ -f "$state" ] || echo '{"sent":[],"repliedTo":{}}' > "$state"
decision=$(python3 - "$state" "$base" "$text" "$reply_to" "$overdue" "$allow_dup" <<'PY'
import json, sys, time, hashlib, pathlib
state=json.load(open(sys.argv[1])); base=pathlib.Path(sys.argv[2])
text, reply_to=sys.argv[3], sys.argv[4]; overdue, allow_dup=sys.argv[5]=="1", sys.argv[6]=="1"
now=time.time(); sent=[x for x in state.get("sent",[]) if now-x["t"]<3600]
replied_to={k:v for k,v in state.get("repliedTo",{}).items() if now-v<6*3600}
key=hashlib.sha256((text+"|"+reply_to).encode()).hexdigest()[:16]
if any(x["key"]==key for x in sent): print("dup"); sys.exit()
if reply_to and not allow_dup:
    if reply_to in replied_to or any(str(x.get("replyTo"))==reply_to for x in sent):
        print("dup_replyto"); sys.exit()
    try:
        led=json.load(open(base/"reply-ledger.json"))["ledger"]
        st=led.get(reply_to,{}).get("status")
        if st in ("replied","duplicate","exempt"): print("ledger_"+st); sys.exit()
    except SystemExit: raise
    except Exception: pass
    try:
        sys.path.insert(0,str(base)); from fifo import check_order
        ok,reason=check_order(int(reply_to))
        if not ok: print(reason); sys.exit()
    except SystemExit: raise
    except Exception: pass
    if len(sent)>=200 and not overdue and now*1000-int(reply_to)>600000:
        print("old_low_priority"); sys.exit()
if sent and now-sent[-1]["t"]<1: print("too_fast"); sys.exit()
if len(sent)>=240: print("hourly_cap"); sys.exit()
print("ok")
PY
)
case "$decision" in
  ok) ;;
  dup) echo "略過：相同回覆已送出"; exit 0 ;;
  dup_replyto) echo "略過：該留言已回覆過，不重複回"; exit 0 ;;
  ledger_*) echo "略過：ledger 已標 ${decision#ledger_}，不重複回"; exit 0 ;;
  fifo_already_done) echo "略過：FIFO 該則已完成"; exit 0 ;;
  fifo_out_of_order*) echo "擋下：FIFO 亂序，前面還有未回留言（$decision）" >&2; exit 1 ;;
  old_low_priority) echo "略過：額度吃緊，舊留言不燒額度（逾期待補加 --overdue）" >&2; exit 1 ;;
  too_fast) echo "略過：距上則官方回覆不足 1 秒" >&2; exit 1 ;;
  hourly_cap) echo "略過：官方回覆達每小時 240 則上限" >&2; exit 1 ;;
  *) echo "略過：$decision" >&2; exit 1 ;;
esac
payload=$(python3 -c 'import json,sys; d={"text":sys.argv[1],"source":sys.argv[3]}; d.update({"replyTo":int(sys.argv[2])} if sys.argv[2] else {}); print(json.dumps(d,ensure_ascii=False))' "$text" "$reply_to" "$source")
curl --fail --silent --show-error --max-time 10 -X POST ${LIVE_URL:-http://127.0.0.1:3007}/danmaku/reply \
  -H 'Content-Type: application/json' -H "x-dm-reply-token: $(cat "$token_file")" --data "$payload"
echo
python3 - "$state" "$base" "$text" "$reply_to" <<'PYEOF'
import json, sys, time, hashlib, pathlib
state=json.load(open(sys.argv[1])); base=pathlib.Path(sys.argv[2]); now=time.time()
key=hashlib.sha256((sys.argv[3]+"|"+sys.argv[4]).encode()).hexdigest()[:16]
sent=[x for x in state.get("sent",[]) if now-x["t"]<3600]
sent.append({"t":now,"key":key,"replyTo":sys.argv[4] or None})
replied_to={k:v for k,v in state.get("repliedTo",{}).items() if now-v<6*3600}
if sys.argv[4]: replied_to[sys.argv[4]]=now
json.dump({"sent":sent,"repliedTo":replied_to},open(sys.argv[1],"w"))
if sys.argv[4]:
    try:
        sys.path.insert(0,str(base)); from fifo import done
        print("fifo:",json.dumps(done(int(sys.argv[4])),ensure_ascii=False))
    except Exception as e: print("fifo done 失敗:",e,file=sys.stderr)
PYEOF
