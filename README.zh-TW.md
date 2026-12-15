# minecraft-agent

**語言 / Language:** [English](README.md) | **繁體中文**

一個以 [Mindcraft](https://github.com/mindcraft-bots/mindcraft) 為主體（Agent、ActionManager、modes、SelfPrompter、MemoryBank、commands、skills）、模型呼叫全換 Muse 自己（不接外部 LLM API，見 docs/muse-adapter.md），自建生存優點整合進 Mindcraft 原生架構（intent 仲裁、modes、commands），不是外掛一層 competing 控制迴圈的 Minecraft Java Edition 生存 agent：自己採集、合成、建造、戰鬥、探索，目標是通關（擊敗終界龍）並逐步完成全部進度（advancements）。附第一／第三人稱可切換的 prismarine-viewer 直播畫面與觀眾留言互動介面。

> 狀態：bot、viewer、直播前端、彈幕、cam、replay、scripts 與文件已完整搬入 repo；不含世界存檔、帳號憑證或主機資訊。完整複製操作見 [docs/vm-harness.md、docs/replication.md](docs/replication.md)，雙主機架構見 [docs/deployment-ssh.md](docs/deployment-ssh.md)，架構比較見 docs/comparison.md，Muse adapter 見 docs/muse-adapter.md。

## 架構

```mermaid
flowchart TB
    subgraph Planner["Muse planner (非即時, 經 Mindcraft provider)"]
        P1[里程碑 / 目標樹規劃]
        P2[失敗歸因與重規劃]
        P3[經驗記憶檢索]
        P4[觀眾留言審核與採納判斷]
    end
    subgraph Runtime["Mindcraft 主體 (Node.js, 即時)"]
        M[mainLoop 主迴圈]
        Q[任務佇列 planQueue / adoptedQueue]
        S[Mindcraft skills + runSkill: 承諾 / 驗證]
        R[Mindcraft modes / 反射: 戰鬥 / 水中 / 防繞圈]
        MEM[(memory.json 經驗與里程碑)]
    end
    subgraph Bot["Mineflayer (Mindcraft 之下)"]
        MF[mineflayer]
        PF[pathfinder]
        CB[collectblock]
        PVP[pvp / armor-manager / tool / hawkeye]
        VW[prismarine-viewer 直播畫面]
    end
    MC[(Minecraft Server<br/>Paper 1.21.4)]
    VIEW[觀眾留言]

    VIEW --> P4 --> Q
    P1 --> Q
    P2 --> Q
    MEM --> P3 --> P1
    M --> Q --> S --> MF
    R -.搶占.-> S
    S --> MEM
    MF --> PF & CB & PVP & VW
    MF <--> MC
```

設計原則：

- **Mindcraft 為主體**：Mindcraft 的 Agent/ActionManager/modes 即時運行 bot；Muse 只經 provider 佇列回答非即時規劃與失敗歸因，即時生存（戰鬥、逃水、吃東西）由 Mindcraft modes 與 skills 在本地完成，不等待模型回應。
- **任務承諾（task commitment）**：每個任務有最小執行時間、背包增量（delta）驗證、失敗熔斷與中斷後恢復，避免在目標之間反覆橫跳。
- **確定性驗證優先**：成功與否由遊戲狀態（背包、位置、血量）判定，不由模型自評。

## 模組縫合表

本專案站在成熟 Minecraft agent 研究與 Mineflayer 生態之上。授權判定詳見 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

| 來源 | 授權 | 採用方式 | 用在本專案的什麼 |
|---|---|---|---|
| [Voyager](https://github.com/MineDojo/Voyager) | MIT | 移植 control primitives 概念與實作邏輯（保留 MIT 聲明） | `mineBlock` / `craftItem` / `smeltItem` / `exploreUntil` 等高階原語；skill library（成功程式碼存檔＋檢索）；automatic curriculum 與 self-verification critic 迴圈設計 |
| [Mindcraft](https://github.com/mindcraft-bots/mindcraft) | MIT | **主體**：vendored 後直接作為 agent 本體運行（保留 MIT 聲明） | Agent、ActionManager、modes 反射系統、SelfPrompter、MemoryBank、commands、skills/action 函式庫 |
| [GITM](https://github.com/OpenGVLab/GITM) | 無授權（未釋出程式碼） | **clean-room**：只借鑑概念，自行實作 | 目標分解（Decomposer → Planner → Interface 三層）、成功動作序列摘要成 text memory |
| [DEPS / MC-Planner](https://github.com/CraftJarvis/MC-Planner) | 無授權 | **clean-room**：只借鑑概念，自行實作 | 失敗歸因迴圈：Describe → Explain → Plan → Select |
| [JARVIS-1](https://github.com/CraftJarvis/JARVIS-1) | 無授權 | **clean-room**：只借鑑概念，自行實作 | memory-augmented planning：成功經驗（場景＋計畫）存成可檢索記憶，規劃時 in-context 引用 |
| [Plan4MC](https://github.com/PKU-RL/Plan4MC) | MIT | 參考 skill-graph 搜尋演算法（RL policy 不移植） | 科技樹式 skill dependency graph 規劃：依背包與前置條件遞迴找依賴，減少每步詢問 Muse |
| Mineflayer 插件群 | MIT（見下） | npm 依賴，版本 pin 死 | pathfinder（尋路）、collectblock（收集）、tool（選工具）、armor-manager（自動穿裝）、pvp（戰鬥）、hawkeye（遠程瞄準）、prismarine-viewer（直播畫面） |

注意：`mineflayer-auto-eat` 本體雖為 MIT，但其傳遞依賴含 GPL-3.0 套件，因此**本專案不使用 auto-eat**，進食邏輯自行實作。

## 安裝

需求：

- Node.js ≥ 18（建議 20 LTS）
- 一台你有權連線的 Minecraft Java Edition 伺服器（開發與測試基準：Paper 1.21.4）
- 一個合法的 Minecraft 帳號（見下方「帳號說明」）

```bash
git clone https://github.com/ChiJiun/minecraft-agent.git
cd minecraft-agent
npm install
cp .env.example .env   # 填入你自己的設定，.env 不要提交到 git
npm start
```

## 部署：Muse 主機、遊戲 VM 與 Cloudflare

參考部署把工作拆在兩台機器上，Cloudflare 是唯一公開入口。單機也能全部跑在本機；拆開是為了讓遊戲即時持續運行，Muse 只回答非即時的模型請求。

| 組件 | 跑在哪 | 角色 |
|---|---|---|
| Muse 主機 / Muse VM | Muse 運行的地方 | 經 LLM 檔案佇列做 planner / reviewer / critic / `newAction` 推論；開發、審計與部署指令。不用外部 LLM API。 |
| 遊戲 VM | 你自己的 VM | Paper 1.21.4 伺服器（只聽 localhost）、Mindcraft bot、直播 viewer、彈幕 harness、replay，以 systemd 服務運行（`deploy/systemd/`）。 |
| Cloudflare | 你的 Cloudflare zone | 公開 DNS + Tunnel/反向代理只連到 viewer port，外加靜態資源 Cache Rule。Paper 與 bot 內部 port 永不公開。 |

流程：

1. **遊戲 VM**：安裝 Paper 1.21.4 監聽 `127.0.0.1:25565`，clone 本 repo、`npm install`、填 `.env`（範本 `.env.example`，真實值不要提交），啟用 server、bot（`mc-mindcraft`）、viewer（`mc-viewer`，預設 port 3007）、harness（`mc-harness`）的 systemd unit。bot 只連本機 Paper。
2. **Muse 主機 ↔ 遊戲 VM**：Muse 主機原始 outbound TCP 受限，SSH 經 Tailscale 私有網路——本機小程式（`scripts/connect-proxy.py`）轉送進 Tailscale tunnel，SSH `ProxyCommand` 指向它。host、user、key 路徑只放本機設定，不進 repo。細節：[docs/deployment-ssh.md](docs/deployment-ssh.md)。
3. **LLM 檔案佇列**：VM harness 寫 `request-<id>.json`（role：planner / reviewer / critic / newaction）；Muse 主機用 `scripts/llm-sync.py pull` 拉回，Muse 回答後 `llm-sync.py push` 送回 `response-<id>.json`。逾時有 fallback（reviewer 備援回覆、planner 該輪放棄、autopilot 繼續），不會卡死。細節：[docs/vm-harness.md](docs/vm-harness.md)。
4. **部署修復**：一律經 `scripts/deploy-guard.sh`（mutex、語法檢查、備份、bot 危險時拒絕部署、驗證進世界 + viewer HTTP 200）。前端/靜態檔部署不重啟 bot。每次部署的修復也推送 GitHub。
5. **Cloudflare 公開入口**：你的網域（例如 `mc.<your-domain>`）只指向 viewer——遊戲 VM 用 Cloudflare Tunnel（或反向代理）連到 `localhost:3007`，DNS 記錄開 proxy。不要公開 Paper（25565）或 bot 內部 port，並在 viewer 限制同時觀看人數與單連線頻寬，避免 outbound 流量爆掉 VM。
6. **Cloudflare Cache Rule（載入速度）**：Cloudflare 後面 `.json` 預設不快取，重型靜態資源會 miss CDN。經站長授權後，加一條 Cache Rule 只匹配直播 hostname 與靜態路徑（`blocksStates/*`、`worker.js`、JS/CSS/圖片/wasm/字型）——Eligible for cache、Edge TTL 約 1 個月。排除 HTML、status、彈幕、socket 路徑，即時資料永不快取。Origin 已把 `blocksStates/<version>.json` 設 immutable、`sw.js`/`index.html` 設 no-cache；改 `sw.js` 時 bump service worker 版本 query，避免 CDN 鎖住舊 worker。細節：[docs/replication.md](docs/replication.md) §6。
7. **授權邊界**：建立 tunnel、DNS 記錄、Cache Rule 或任何新公開 URL/port/防火牆變更，都要先經站長/VM 擁有者明確確認。遊戲 VM 若與家人共用，只碰 Minecraft 目錄與其服務。

完整複製清單：[docs/replication.md](docs/replication.md) 與 [docs/muse-replication-prompt.md](docs/muse-replication-prompt.md)。

## 目錄

```
minecraft-agent/
├── README.md               # 本文件
├── ARCHITECTURE.md         # 架構細節：Mindcraft 主體、任務承諾、modes 反射、記憶格式
├── THIRD_PARTY_NOTICES.md  # 第三方授權聲明與 clean-room 說明
├── LICENSE                 # MIT
├── package.json            # 依賴版本 pin 死，避免舊插件被新版 mineflayer 弄壞
├── .env.example            # 環境變數範本（只有變數名，沒有值）
├── .gitignore
├── src/bot/                # Mineflayer bot 本體、技能、反射、vision
├── src/viewer/             # 直播入口 front.js + prismarine-viewer patch
├── src/frontend/           # 直播前端模組 + build/deploy
├── src/danmaku/            # 彈幕 FIFO、回覆、採納觸發（Muse 主機）
├── src/cam/                # 真實客戶端旁觀串流（可選）
├── src/replay/             # 渲染資料錄製與離線重渲染
├── scripts/                # deploy-guard、health-check、connect-proxy
├── data/                   # knowledge/rules 等知識資料
├── deploy/systemd/         # 服務範例（placeholder）
├── tests/                  # 測試
├── docs/                   # 架構、複製操作、部署、比較、覆蓋矩陣
└── examples/               # 範例設定與任務格式
```

## 安全邊界

- **憑證不進 repo**：token、密碼、session、伺服器位址一律放在 `.env` 或本機設定檔，並由 `.gitignore` 排除。提交前請檢查 `git status` 與 diff。
- **觀眾輸入視為不可信**：留言只能進入「建議佇列」，經審核與白名單任務對照後才可能被採納；留言永遠不能直接執行程式碼、改設定或取得憑證。Muse 寫程式（coder sandbox）功能預設關閉或受白名單與沙箱限制。
- **不連未授權伺服器**：只連你自己擁有或明確允許 bot 的伺服器；遵守伺服器規則，不用於作弊、 griefing 或繞過封鎖。
- **直播隱私**：直播畫面與狀態快照不應露出帳號 email、伺服器位址、座標以外的私人資訊或任何憑證。
- **資源上限**：公開直播時應設同時觀看人數與單連線流量上限，避免出口頻寬被打爆。

## Mojang / Microsoft 正版帳號說明

- 本專案**不販售、不共享、不繞過** Minecraft 帳號驗證。連線 online-mode 伺服器需要你自己的合法 Minecraft Java Edition 帳號（Microsoft 帳號登入），請至 [minecraft.net](https://www.minecraft.net/) 購買正版。
- 登入流程使用 Mineflayer / prismarine-auth 的標準 Microsoft OAuth 流程；憑證快取只存在你的本機（已列入 `.gitignore`），不要把快取目錄分享給任何人——那等同於你的帳號登入權。
- 若只在本機或自架的 offline-mode 伺服器測試，可使用離線使用者名稱，不需要正版帳號；但請勿把 offline-mode 伺服器公開到網際網路。
- Minecraft 是 Mojang Studios / Microsoft 的商標；本專案與 Mojang、Microsoft 無隸屬關係，也未獲其背書。

## 分支與參與整合

- `main`：**外部專案整合版**，以 Mindcraft 為主體，模型呼叫換成 Muse，自建優點整合進其原生架構。
- `self-built`：**自建完整版**，保存完整自建技能、知識／記憶、planner、審計、彈幕、viewer 與部署文件，作為搬移來源與對照。

想參與整合先看 [CONTRIBUTING.md](CONTRIBUTING.md) 與 [ROADMAP.md](ROADMAP.md)；自建版內容地圖見 [docs/self-built.md](docs/self-built.md)；把 repo 連結交給 Muse 複製部署的提示見 [docs/muse-replication-prompt.md](docs/muse-replication-prompt.md)。

## 授權

本專案原創程式碼以 [MIT License](LICENSE) 釋出。第三方元件的授權與保留聲明見 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## Mindcraft 主體化

以 [Mindcraft](https://github.com/mindcraft-bots/mindcraft)（MIT）為主體
（`src/mindcraft/`：Agent、ActionManager、modes、SelfPrompter、MemoryBank、
commands、skills），模型呼叫換成 Muse 檔案佇列 provider
（`src/mindcraft/src/models/muse.js`），不接外部 LLM API，newAction 經 sandbox 執行，彈幕/聊天不能直接觸發；見 docs/prompt-injection.md。
直播 HUD、副手、彈幕 FIFO、回放、流量保護、食物/夜間/任務承諾等獨有功能
整合進 Mindcraft 原生架構，覆蓋清單見 [docs/coverage-checklist.md](docs/coverage-checklist.md)。
啟動：`npm run start:mindcraft`。

## 現況（2026-12-15）

- **線上 executor 是 Mindcraft 整合版**：自建生存規則已譯入 Mindcraft 原生
  intent 仲裁（單一執行槽、反射優先序、受保護的逃水等），不再是平行迴圈搶控制；自建版保留在 `self-built` 分支對照。架構凍結問題已大幅緩解，
  但長期跨夜穩定與生存推進仍在持續審計修復中，不要把「不卡死」等同「玩得好」。
- **記憶系統**：知識庫 `knowledge.json` 教怎麼做（依局面檢索相關攻略與
  可執行檢查）、技能庫是手、經驗記憶 `memory.json` 記任務成敗與教訓、
  資訊記憶 `info-memory.json` 記自己有什麼、東西在哪（事件驅動更新）。
  實際遊戲記憶不進 repo，去隱私範例見 `examples/templates/` 與
  [docs/templates.md](docs/templates.md)；架構說明見
  [docs/architecture-knowledge.md](docs/architecture-knowledge.md)。
- **決策方式**：Mindcraft modes 反射即時保命、bot 本地連續評分權衡（不設硬門檻）、
  Muse planner 分鐘級排佇列；觀眾留言先回覆，有道理且不作弊的建議可採納，
  架構級建議會排入非同步修復。
- **食物與主線仍是瓶頸**：熟食儲備不穩定、成就推進慢；目前重點是食物閉環、
  基地/床/箱子生活圈與鐵裝備，而不是宣稱已通關。
- **直播**：第一／第三人稱可切換、目標欄（主線／當前／小目標）、副手欄、
  氧氣泡泡與彈幕互動；公開直播設同時觀看人數上限保護 VM 出口頻寬。
