#!/usr/bin/env python3
"""依 MANIFEST.txt 順序串接模組片段，產出 dist/index.html。
片段是 exact slices（含各自的 <style>/<script> 標籤），串接結果與線上版 byte-identical，
所以拆模組不改變任何執行行為；改功能只改對應模組檔再 build。

回歸保護（2026-12-14 背包 Steve 消失事件）：crack 修復把右括號寫進行尾註解，
整段 fidelity script SyntaxError，背包 Steve/天空/裂紋全滅卻照樣部署。
build 現在強制：每個 inline <script> 過 node --check，且關鍵標記必須存在，否則拒絕產出。"""
import hashlib, os, re, subprocess, sys, tempfile

here = os.path.dirname(os.path.abspath(__file__))
manifest = [l.strip() for l in open(os.path.join(here, "MANIFEST.txt")) if l.strip()]
out = b""
for path in manifest:
    out += open(os.path.join(here, path[4:] if path.startswith("src/") else path), "rb").read()
html = out.decode("utf-8", "replace")

# 關鍵功能標記：被覆蓋/刪掉就擋 build
for marker in ["buildInvSteve", "inv-player", "steveImg", "token-banner", "duet-buttons-unified", "terrain-ready", "loading-skip", "updateViaCache", "gamma-btn", "RENDER_FIDELITY_V1"]:
    if marker not in html:
        sys.exit(f"BUILD FAIL: missing marker {marker!r} (背包 Steve 預覽被蓋掉?)")

scripts = re.findall(r"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>", html, re.S)
for i, js in enumerate(scripts):
    if not js.strip():
        continue
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as f:
        f.write(js)
        tmp = f.name
    r = subprocess.run(["node", "--check", tmp], capture_output=True, text=True)
    os.unlink(tmp)
    if r.returncode != 0:
        sys.exit(f"BUILD FAIL: inline script #{i} syntax error:\n{r.stderr[:800]}")

os.makedirs(os.path.join(here, "dist"), exist_ok=True)
open(os.path.join(here, "dist/index.html"), "wb").write(out)
print(f"built dist/index.html {len(out)} bytes md5={hashlib.md5(out).hexdigest()} modules={len(manifest)} scripts_checked={len(scripts)}")
