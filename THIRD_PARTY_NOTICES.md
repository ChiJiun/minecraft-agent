# Third-Party Notices

本專案原創程式碼以 MIT License 釋出（見 [LICENSE](LICENSE)）。以下第三方專案的採用方式分三類：**MIT 移植（保留原版權與授權聲明）**、**npm 依賴**、以及**無授權專案的 clean-room 概念借鑑（不複製任何程式碼、文字或資料）**。

授權審計基準日：2026-12-14。本文不是法律意見。

## 1. MIT 移植：保留版權與授權聲明

凡移植或改寫下列專案的程式碼，原始版權聲明與 MIT 授權文字隨程式碼保留；逐檔來源（repo + commit）應在移植時註記於檔案標頭或本文件。

### Voyager

- Repo: https://github.com/MineDojo/Voyager
- License: MIT — https://github.com/MineDojo/Voyager/blob/main/LICENSE
- 採用：control primitives（`mineBlock`、`craftItem`、`smeltItem`、`placeItem`、`killMob`、`exploreUntil` 等）的實作邏輯（針對 Minecraft 1.21.4 registry／物品名調整）、skill library 機制、automatic curriculum 與 self-verification critic 迴圈設計。
- 註：Voyager 為研究專案，非 NVIDIA 官方產品；本專案不宣稱任何背書關係。

### Mindcraft

- Repo: https://github.com/mindcraft-bots/mindcraft
- License: MIT (Copyright (c) 2024 Kolby Nottingham)
- 採用：skills / action 函式庫、modes 反射系統、memory bank、task / profile JSON 格式（移植時一併評估其 `patches/` 對 node_modules 的修補）。

### Plan4MC

- Repo: https://github.com/PKU-RL/Plan4MC
- License: MIT
- 採用：僅 skill dependency graph 與 skill search 演算法概念／程式；其 RL policy、MineCLIP reward 與預訓練模型不移植、不散布。

## 2. 無授權專案：clean-room，只借鑑概念

下列專案**沒有 LICENSE**（預設 all rights reserved），本專案不複製其任何程式碼、prompt、README／論文文字、圖表或資料檔；相關功能皆為自行設計與實作，僅在概念層面受其啟發，特此致謝並聲明：

| 專案 | Repo | 借鑑的概念（自行實作） |
|---|---|---|
| GITM | https://github.com/OpenGVLab/GITM | 目標分解三層架構（Decomposer → Planner → Interface）；成功動作序列摘要成 text memory |
| DEPS (MC-Planner) | https://github.com/CraftJarvis/MC-Planner | 失敗歸因迴圈 Describe → Explain → Plan → Select（註：其 README 的 license badge 指向 MineCLIP，不構成該 repo 的授權） |
| JARVIS-1 | https://github.com/CraftJarvis/JARVIS-1 | memory-augmented planning：成功經驗存成可檢索記憶、規劃時引用（不使用其 memory.json） |

## 3. npm 依賴（MIT）

版本 pin 死於 `package.json`。各套件授權以其 npm / GitHub 頁面為準：

| 套件 | 版本 | 授權 | Repo |
|---|---|---|---|
| mineflayer | 4.39.1 | MIT | https://github.com/PrismarineJS/mineflayer |
| mineflayer-pathfinder | 2.4.5 | MIT | https://github.com/PrismarineJS/mineflayer-pathfinder |
| mineflayer-collectblock | 1.6.0 | MIT | https://github.com/PrismarineJS/mineflayer-collectblock |
| mineflayer-tool | 1.2.0 | MIT | https://github.com/PrismarineJS/mineflayer-tool |
| mineflayer-armor-manager | 2.0.1 | MIT | https://github.com/PrismarineJS/MineflayerArmorManager |
| mineflayer-pvp | 1.3.2 | MIT | https://github.com/PrismarineJS/mineflayer-pvp |
| minecrafthawkeye | 1.2.5 | MIT | https://github.com/sefirosweb/minecrafthawkeye |
| prismarine-viewer | 1.33.0 | MIT | https://github.com/PrismarineJS/prismarine-viewer |
| vec3 | 0.1.10 | MIT | https://github.com/PrismarineJS/vec3 |

註：部分舊插件未在 Minecraft 1.21.4 上跑官方 CI，「可載入」經本專案 smoke test 驗證，不代表上游保證。

| socket.io / socket.io-client | 4.x | MIT | https://github.com/socketio/socket.io |
| express | 4.x | MIT | https://github.com/expressjs/express |
| hls.js（直播頁載入，未 vendor 進 repo） | 1.x | Apache-2.0 | https://github.com/video-dev/hls.js |
| Paper（伺服器軟體，未 vendor 進 repo） | 1.21.4 | GPL-3.0（PaperMC） | https://github.com/PaperMC/Paper |

`src/viewer/viewer-patch/` 是本專案對 prismarine-viewer（MIT）的 patch；
prismarine-viewer 本體與其 bundle 不 vendor 進 repo，以 npm 依賴取得。

## 4. 明確不使用的套件：mineflayer-auto-eat

`mineflayer-auto-eat` 本體為 MIT，但其 runtime 傳遞依賴 `@nxg-org/mineflayer-util-plugin` 為 **GPL-3.0**。為使本專案能以 MIT 乾淨散布，**不引入 auto-eat 及其 GPL 依賴鏈**；進食邏輯（依飢餓值與食物優先序自行進食）為本專案自行實作（可參考 Mindcraft / Voyager 的 MIT 食物處理）。

## 5. 商標

Minecraft 是 Mojang Studios / Microsoft 的商標。本專案與 Mojang、Microsoft、NVIDIA、OpenGVLab、CraftJarvis 及上述各專案維護者無隸屬關係，未獲其背書。
