# 直播 viewer 開源專案研究

整理於 2026-12-13。結論是保留 prismarine-viewer 核心，參考成熟專案的觀眾體驗設計，不整包換掉。第三方程式碼導入前先審查、固定版本。

## minecraft-agent-swarm

- 為直播設計的 mineflayer 多 bot 專案，1.21.4。Mission Control dashboard、每隻 bot 的 prismarine-viewer（follow、first-person、orbit 相機模式）、OBS overlay 顯示 health、food、position、inventory、thought、action，還有 TTS 與 Twitch 整合。
- 值得參考：overlay 資訊設計、dashboard 狀態呈現、相機模式切換、bot 思考與動作文字顯示。這些直接對應 HUD 與目前目標顯示需求。
- 不整包導入：它是多 bot swarm 與 Ollama 架構，我們是單 bot，搬架構成本高。學設計，自己實作。

## ghast-viewer

- Rust bot 框架 ghast 的 viewer，第一人稱、第三人稱、自由相機，含錄影、dash cam 與 replay，只讀不寫遊戲連線，沒人看時不耗資源，token 保護。
- 值得參考：相機模式、錄影重播、閒置零負擔、只讀安全設計。
- 不直接導入：需要換成 Rust bot 框架，與現有 mineflayer stack 不相容。

## prismarine-web-client 與 mcraft web

- 瀏覽器完整 MC client，mineflayer 加 prismarine-viewer 在瀏覽器跑，經 WebSocket proxy 連伺服器。mcraft web 是活躍 fork，支援到 1.21.8，F5 切換第一第三人稱。
- 值得參考：本機相機切換不重新載入的實作、完整 HUD 呈現。
- 不直接當直播：每位觀眾等於一個玩家連進伺服器，負載與離線模式冒名風險都高。直播維持只讀 viewer。

## BlueMap、Dynmap、squaremap

- 伺服器網頁地圖。BlueMap 是完整 3D 世界模型，Dynmap 是 2D 加等角視圖與聊天，squaremap 是輕量 2D 平面地圖。三者都即時更新、各有內建 web server。
- 定位是補充視角，不是第一人稱直播。BlueMap 適合展示基地全貌與世界進展，初期渲染與儲存較重。
- 導入需要新對外路徑或 port，必須先問使用者，不自己改 Cloudflare 或防火牆。

## CaYa Bot Panel 與 web-inventory

- CaYa 是 mineflayer 多 bot 控制面板，即時顯示狀態、背包、任務、血量飢餓座標與第一人稱畫面。控制端點強大，公開暴露需要驗證層。
- web-inventory 是 mineflayer 的網頁背包檢視插件。
- 值得參考：狀態可見性設計。控制功能不要公開。

## 採用決策

- 使用者 2026-12-13 明確允許：如果別人的架構更好，可以直接改用，不強制保留原本做法。評估標準是觀眾體驗：流暢、HUD、視角切換速度、載入速度、安全性、VM 負擔、維護成本。
- 候選架構包含：自訂 prismarine-viewer 前端、伺服器端渲染成影片串流（headless viewer 畫面擷取加 ffmpeg HLS 或 WebRTC，觀眾看影片，緩衝換流暢，HUD 合成進畫面）、mcraft web 旁觀 client、BlueMap 第二視角。換 bot 框架（如 ghast Rust）會失去 mineflayer 生態，除非證據顯示整體更好，否則不換 bot，只評估呈現層。
- 影片串流路線要注意：視角切換變成伺服器端切換或雙串流，觀眾不能各自切；ARM VM 軟體渲染負擔要實測；新對外路徑要先問使用者。
- 預設先評估 prismarine-viewer 自訂前端，自訂前端做 HUD、插值、本機瞬間切換視角；若影片串流實測明顯更流暢且負擔可接受，改用影片串流。
- 參考 agent-swarm 的 overlay 與 dashboard 資訊設計，ghast-viewer 的相機與重播概念，mcraft web 的本機切換。
- BlueMap 列為第二視角候選，使用者同意新路徑後再評估安裝與渲染負擔。
- 錄影重播與精華截圖列為後續，配合 100 天日記里程碑。

## YouTube 直播：已放棄（2026-12-14 使用者決定）

- 無 GPU、軟體渲染（854×480 約 24 FPS 上限）無法維持 YouTube 推流穩定，
  使用者 2026-12-14 決定放棄。RTMP 原型僅為歷史紀錄，不再排程推流、
  不安裝 mc-yt.service、不索取串流金鑰。
- 呈現層主力維持 $LIVESTREAM_HOST：絲滑 viewer 預設、真實畫面備選，
  流量保護上限（絲滑 20 人、真實串流 12 IP）不變。
- 除非使用者重新明確要求，不再評估 YouTube/Twitch 等外部平台推流；
  任務空間 YT 狀態固定顯示「已放棄」。
