#!/usr/bin/env python3
"""依 src/MANIFEST.txt 順序串接模組片段，產出 dist/index.html。
片段是 exact slices（含各自的 <style>/<script> 標籤），串接結果與線上版 byte-identical，
所以拆模組不改變任何執行行為；改功能只改對應模組檔再 build。

回歸保護（2026-12-14 背包 Steve 消失事件）：crack 修復把右括號寫進行尾註解，
整段 fidelity script SyntaxError，背包 Steve/天空/裂紋全滅卻照樣部署。
build 現在強制：每個 inline <script> 過 node --check，且關鍵標記必須存在，否則拒絕產出。"""
import hashlib, os, re, subprocess, sys, tempfile

here = os.path.dirname(os.path.abspath(__file__))
manifest = [l.strip() for l in open(os.path.join(here, "src/MANIFEST.txt")) if l.strip()]
out = b""
for path in manifest:
    out += open(os.path.join(here, path), "rb").read()
html = out.decode("utf-8", "replace")

# 關鍵功能標記：被覆蓋/刪掉就擋 build
for marker in ["buildInvSteve", "inv-player", "steveImg", "token-banner", "duet-buttons-unified", "gamma-btn", "THIRD_ZOOM_V1", "__duetThirdZoom", "THIRD_ORBIT_V1", "__duetThirdOrbit",
               # CRACK_PARTICLES_V2 破壞粒子/裂紋回歸守衛（2026-12-16 使用者：常常被改壞）
               "CRACK_PARTICLES_V2", "__duetCrackParticles", "crackParticleColor", "crackSpawnRate",
               "destroy_stage_", "vertexColors: true",
               # WORLD_ARMOR_V1 第三人稱防具渲染回歸守衛（2026-12-16 使用者：穿防具要看得到）
               "WORLD_ARMOR_V1", "__duetWorldArmor", "updateWorldArmor",
               # THIRD_SURROUND_V2 第三人稱察看周遭回歸守衛
               "THIRD_SURROUND_V2", "__duetThirdSurround", "thirdCamScore", "__duetThirdFov", "third-inspecting",
               # HUD_GOAL_HIERARCHY_V1 goal card layers Main/Stage/Current/Step
               "HUD_GOAL_HIERARCHY_V1", "HUD_TYPOGRAPHY_V1", "HUD_I18N_V1", "HUD_I18N_V2", "HUD_TYPOGRAPHY_SYSTEM_V2", "HUD_I18N_V3", "HUD_I18N_V4", "HUD_LANG_LOGIC_V5", "HUD_WEIGHT_V3", "FULL_TEXT_AUDIT_V1", "__duetResolveHudLang", "__duetLocalizeDateText", "__duetBiomeName", "--fw-display", "__duetApplyHudLangStatic", "duet-hud-lang", "ADV_ZH", "lang-btn", "muse-hud-lang", "goal-stage", "goal-pending", "goal-step", "Main goal:"]:
    if marker not in html:
        sys.exit(f"BUILD FAIL: missing marker {marker!r} (背包 Steve 預覽被蓋掉?)")

# CRACK_PARTICLES_V2 禁止回歸寫法：低 FPS 全關粒子、整池單色
for banned, why in [("if (!lowFps && crackHit)", "lowFps 全關破壞粒子（PERF_SMOOTH_V1 回歸）"),
                    ("particles.material.color.set", "整池單色粒子（應逐粒子 vertexColors）")]:
    if banned in html:
        sys.exit(f"BUILD FAIL: crack particles regression {banned!r}: {why}")
if "crackSpawnRate(lowFps)" not in html or "alphaTest: 0.5" not in html:
    sys.exit("BUILD FAIL: crack particles spawn-rate/alphaTest guard missing")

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
