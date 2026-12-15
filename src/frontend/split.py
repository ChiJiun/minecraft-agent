#!/usr/bin/env python3
"""把現行 index.html 依行界切成模組片段（exact slices，build 串回 byte-identical）。
只在重新同步線上版本時用：先把線上檔存成 index.live.html 再跑本腳本。
切分點依 2026-12-13 線上版結構；線上結構大改時需更新 SEGMENTS。
注意：src/js/68-vanilla-render.js.html 是 2026-12-14 之後新增、還沒部署的模組，
部署後再用 split.py 重切時要在 60-reconnect 與 70-fidelity 之間補一段 SEGMENTS。"""
import os

# (start_line, end_line, module_path) 1-indexed inclusive
SEGMENTS = [
    (1, 6, "src/00-head.html"),
    (7, 111, "src/styles/10-base.css.html"),
    (112, 158, "src/20-body-ui.html"),
    (159, 188, "src/js/10-view-loading.js.html"),
    (189, 274, "src/js/20-icons.js.html"),
    (275, 387, "src/js/30-hud.js.html"),
    (388, 455, "src/js/40-inventory.js.html"),
    (456, 499, "src/js/50-info-keys.js.html"),
    (500, 591, "src/js/60-reconnect.js.html"),
    (592, 1239, "src/js/70-fidelity-steve.js.html"),
    (1240, 1266, "src/styles/20-advancements.css.html"),
    (1267, 1314, "src/js/80-advancements.js.html"),
    (1315, 1380, "src/styles/30-layout-v2.css.html"),
    (1381, 1388, "src/js/85-stat-chip.js.html"),
    (1389, 1442, "src/js/90-mode-switch.js.html"),
    (1443, 1472, "src/styles/40-layout-v3.css.html"),
    (1473, 1493, "src/styles/50-danmaku.css.html"),
    (1494, 1549, "src/js/95-danmaku.js.html"),
    (1550, 1554, "src/styles/60-ui-toggle.css.html"),
    (1555, 1569, "src/js/96-ui-toggle.js.html"),
    (1570, 1576, "src/styles/70-chip-fix.css.html"),
]

def main():
    here = os.path.dirname(os.path.abspath(__file__))
    data = open(os.path.join(here, "index.live.html"), "rb").read()
    lines = data.split(b"\n")
    # split(b"\n") 後最後一段是結尾換行後的空字串；行號對應 lines[i-1]
    total = len(lines) - 1 if lines[-1] == b"" else len(lines)
    assert SEGMENTS[-1][1] == total, f"行數不符: segments 到 {SEGMENTS[-1][1]}, 檔案 {total} 行"
    prev = 0
    for a, b, path in SEGMENTS:
        assert a == prev + 1, f"切分不連續: {path} 從 {a} 開始，前段到 {prev}"
        prev = b
        chunk = b"\n".join(lines[a - 1:b]) + b"\n"
        full = os.path.join(here, path)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        open(full, "wb").write(chunk)
        print(f"{path}: lines {a}-{b}, {len(chunk)} bytes")
    with open(os.path.join(here, "src/MANIFEST.txt"), "w") as f:
        for _, _, path in SEGMENTS:
            f.write(path + "\n")
    print("MANIFEST written:", len(SEGMENTS), "modules")

if __name__ == "__main__":
    main()
