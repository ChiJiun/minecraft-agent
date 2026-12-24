# 直播錄影（STREAM_RECORD_V1）

把「真實畫面」直播（mc-cam 產生的 HLS，`/srv/minecraft/bot/stream/live.m3u8`）每小時錄成一個 mp4，
只保留最新 2 段（這小時正在錄的 + 上一小時），舊的自動刪。

- 不重新編碼（`-c copy`），只是把直播已經編好的畫面搬進檔案。
- 在 VM 上直接讀本機檔案，不經過網路，也不佔觀眾名額。
- 「絲滑 3D」模式是觀眾瀏覽器自己畫的，伺服器沒有影片；錄到的是「真實畫面」那一路（640x360、24fps）。
  mc-cam 沒在跑時就沒有東西可錄，腳本會每 5–60 秒重試，不會亂刪已錄好的檔。

## 資源佔用（實測 + 推算）

| 項目 | 數字 |
| --- | --- |
| CPU | 錄影時約 0.3%（x86 實測），每小時做一次縮圖總覽約 1–20 秒 |
| 記憶體 | ffmpeg 約 55 MB |
| 位元率 | 約 1.2 Mbps（mc-cam 設 1200k、上限 1400k） |
| 每小時檔案 | 約 0.55 GB，最多約 0.63 GB |
| 硬碟總佔用 | 保留 2 段時約 1.1–1.3 GB；另有 3 GB 上限與「至少留 2 GB 空間」保險 |
| 網路 | VM 上 0（讀本機檔）；在別台電腦錄則約 1.2 Mbps 下載，一天約 13 GB |

## 安裝（VM，只動 /srv/minecraft）

```sh
sudo mkdir -p /srv/minecraft/record /srv/minecraft/recordings
sudo cp src/record/record-stream.sh /srv/minecraft/record/
sudo chown -R ubuntu:ubuntu /srv/minecraft/record /srv/minecraft/recordings
sudo cp deploy/systemd/mc-record.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mc-record
tail -f /srv/minecraft/recordings/record.log
```

VM 系統沒有 ffmpeg 時，腳本會自動改用 `/srv/minecraft/client-proto/rootfs/usr/bin/ffmpeg`（mc-cam 用的那份）。

停用：`sudo systemctl disable --now mc-record`，再刪掉 `/srv/minecraft/recordings`。

## 拿走錄好的檔

上一小時的完整檔在 `/srv/minecraft/recordings/mc-YYYYMMDD-HH0000.mp4`（台北時間，檔名是開始時間）。
只有最新兩段會留著，要留存就在下一個整點前抓走，例如：

```sh
scp vm:/srv/minecraft/recordings/mc-20261225-140000.mp4 .
```

檔案是分段式 mp4，錄到一半斷電也能播。

## 縮圖總覽（可選，預設關閉）

設 `SHEET_DIR` 後，每到整點會把上一小時抽 12 張畫面（只解關鍵幀）拼成一張 `last-hour.jpg`，
旁邊有 `last-hour.json`（時段、實際有錄到幾秒）。每小時覆蓋，只留最新一張。

若設成 `/srv/minecraft/bot/stream/thumbs`，mc-viewer 會照現有 `/stream/*` 規則把它公開在
`https://mc.chijiun.com/stream/thumbs/last-hour.jpg`，任何人都看得到上一小時的 12 張截圖。
直播本身已經公開，但這等於多留了一小時的回看，要不要開由擁有者決定。

## 在一般電腦上錄

需要 bash 和 ffmpeg（Linux/macOS；Windows 用 WSL）：

```sh
OUT_DIR=$HOME/mc-recordings ./src/record/record-stream.sh
```

找不到本機 HLS 時會自動改錄 `https://mc.chijiun.com/stream/live.m3u8`。這會佔一個觀眾名額（mc-viewer 的 MAX_STREAM_IPS）。

## 設定

腳本開頭有所有環境變數說明：`SEG_SECONDS`、`KEEP_SEGMENTS`、`MAX_TOTAL_MB`、`MIN_FREE_MB`、`STALL_SECONDS`、`SHEET_DIR` 等。
