# 複製專案驗收清單

別人只丟 repo 連結給 Muse 時，用這份清單驗收是否真的複製成功。每一項都要有證據；HTTP 200、log 或文件存在不能單獨證明畫面與行為正常。

## Fresh clone

- [ ] `git clone https://github.com/ChiJiun/minecraft-agent.git` 成功，分支定位正確：`main` 外部整合版、`self-built` 自建完整版。
- [ ] `bash scripts/bootstrap-check.sh --test` 通過（Muse 主機不需 Java；遊戲 VM 用 `BOOTSTRAP_ROLE=game bash scripts/bootstrap-check.sh --test` 強制檢查 Java ≥21）。
- [ ] `.env` 由 `.env.example` 建立，值是自己的設定；repo diff 無 token、密碼、session、世界存檔或真實主機資訊。
- [ ] Node.js、Java、Paper 1.21.4 與依賴版本符合文件；外部程式碼授權已讀 `THIRD_PARTY_NOTICES.md`。

## VM／Paper／bot

- [ ] Paper 只聽 localhost 或私人網路；offline-mode 未公開到網際網路。
- [ ] online-mode 使用自己的合法 Minecraft 帳號；憑證快取只在本機。
- [ ] bot 登入、移動、採集、合成、進食、夜間保命、重連有 log／狀態證據。
- [ ] 任務承諾、delta 驗證、失敗分類、checkpoint 恢復至少各驗證一次；未自然觸發者標待驗證。

## Viewer／彈幕／回放

- [ ] viewer 第一／第三人稱、HUD、快捷欄、副手格、背包、手機版面截圖正常。
- [ ] 載入、重連、觀眾上限與流量保護驗證完成。
- [ ] 冷/暖快取 loading 量測 terrain-ready 秒數（目標暖快取 <5 秒）；未達要給實測數字與卡點（如 CDN Cache Rule 未設）。
- [ ] `blocksStates/<版本>.json` 回 immutable 長快取、`sw.js`/`index.html` 回 no-cache；背包圖示全載入或顯示名稱 fallback，無破圖。
- [ ] socket.io client 載入失敗時頁面不黑屏（io 防護），console 無 `io is not defined`。
- [ ] 彈幕留言只進建議佇列；官方回覆 FIFO、去重、白名單採納與安全閘驗證完成。
- [ ] 回放錄製與離線重渲染至少驗證一段；長期保存與磁碟上限已說明。

## 排程與營運

- [ ] systemd 服務範例已改成自己的 user／路徑，逐一啟動並看 log。
- [ ] planner、審計、彈幕備援、知識更新排程頻率與停止方式已向使用者說明，見 [schedules.md](schedules.md)。
- [ ] 部署有備份、語法檢查、互斥鎖與回滾；不在戰鬥、低血或夜間暴露時重啟。
- [ ] 回報分開已驗證、待自然驗證、未完成，附 commit、測試、log 與截圖。
