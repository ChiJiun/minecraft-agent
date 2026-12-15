# 匯入技能登記

匯入於 2026-12-13，執行期知識庫在 遊戲 VM `<MC_HOME>/bot/knowledge.json`，bot 啟動時載入並 log 數量。

## 來源與授權

- Voyager trial3 公開技能庫，MineDojo/Voyager commit 55e45a880755d0c8c66ca7fb5fe7962ac8974f89，MIT。55 個技能名稱與模式審查後改寫到本 bot 介面。原技能依賴 Voyager control primitives（placeItem、smeltItem、mineBlock、exploreUntil、killMob、craftItem），不能直接執行，沒有整包盲裝。
- Mindcraft modes 反射層設計，MIT。9 個反射模式優先序改寫：self_preservation、unstuck、cowardice、self_defense、hunting、item_collecting、torch_placing、elbow_room、idle_staring。
- minecraft-agent-swarm 技能清單與 overlay 設計參考，MIT。
- JARVIS-1、GITM、DEPS 只導入記憶與錯誤修正方法，不導入模型權重。
- Skulk、haksnbot、ClawCraft、minecraft-builder-skill 本輪未直接安裝，理由見下方 2026-12-13 技能包審查。

## 2026-12-13 技能包審查與匯入（第二輪）

已 pin 版安裝到 遊戲 VM `<MC_HOME>/bot`（package.json save-exact，--ignore-scripts，備份 package.json.bak-skillpacks-20261213），程式整合進 `<workspace>/minecraft/next/bot.js` 待批次部署（patch 腳本 `<workspace>/minecraft/skill-packs/apply-patch.py`）：

- mineflayer-armor-manager@2.0.1，MIT。撿到盔甲自動穿戴升級、equipAll。原始碼審查無網路/eval/安裝腳本。
- mineflayer-tool@1.2.0，MIT。依方塊與附魔選最佳工具，digBlock 優先使用、失敗退回原 equipBest。
- mineflayer-collectblock@1.6.0，MIT。礦脈整串採集 collectVein、背包滿存基地箱子。
- mineflayer-pvp@1.3.2，MIT。戰鬥追擊走位、攻擊冷卻、盾擋 creeper；只在血量≥14、有劍、非 creeper/enderman/witch/skeleton 時迎戰，其餘照舊逃跑。
- minecrafthawkeye@1.3.9，ISC。弓/弩拋物線瞄準；只在有弓+箭≥3、skeleton 距離 8–32、血量≥12 時還擊。
- Mindcraft skills.js 未匯入部分（MIT）改寫：tradeWithVillager→tradeVillager（只做綠寶石換食物或農作物換綠寶石的安全政策）、useItemOnEntity→breedAnimals（牛羊豬雞兔餵食繁殖）。
- CaYa Bot Panel farm_cycle 設計（MIT）與 minecraft-mcp autoFarm/enchantItem/buildNetherPortal 工具設計改寫：farmCycle（小麥/胡蘿蔔/馬鈴薯/甜菜收割重種）、enchantGear（青金石+等級閘門）、buildNetherPortalFrame（只搭門框不自動點火進地獄）。
- 規劃白名單新增 farmCycle、breedAnimals、tradeVillager、enchantGear，夜晚自動延後。

驗證：五插件 tarball 原始碼 grep 無 child_process/eval/fetch/安裝腳本；遊戲 VM 以 mock bot 注入五插件全 OK 且 namespace 齊全；next/bot.js node --check 通過；安裝過程未重啟 mc-bot，直播維持 200。npm audit 12 moderate（多為既有 mineflayer/prismarine-auth 鏈，新增 hawkeye 的 uuid moderate），無 high/critical。
部署狀態：冷卻已滿，但審查完成時 bot 夜晚地下 hp9.5，依部署紀律等天亮安全狀態與背包管理同批一次部署，尚未上線驗證實戰效果。

跳過/延後與理由：
- mineflayer-auto-eat@5.0.3 MIT：ESM 需 dynamic import，且與現有 eatIfNeeded（飽食<18 或血量<16）重疊，收益低。
- mineflayer-farm：npm 無此套件（404），農場改用 farmCycle 改寫。
- mineflayer-movement@0.4.4 MIT：PvP 走位但 2023 年未更新、與 pathfinder 控制衝突風險，pvp 插件已涵蓋追擊。
- mineflayer-schem@1.5.2 MIT：schematic 建造強，但依賴重、需 schematic 檔來源，樹屋里程碑時再評估。
- mineflayer-web-inventory@2.2.1 MIT：需新 port 且有控制面，違反不開新公開 port 與唯讀原則。
- mineflayer-statemachine@1.7.0 MIT：含 express/socket.io 伺服器，現有佇列/熔斷已涵蓋。
- mineflayer-bloodhound@0.0.2：無授權標示，跳過。
- @nxg-org/mineflayer-smooth-look@1.2.4 MIT：與現有 lookAtSmooth 重疊。
- Skulk/haksnbot-tools/ClawCraft：MCP/HTTP 控制面或他人伺服器設定，與現有規劃迴圈重疊且控制面過寬，只參考工具設計。
- minecraft-builder-skill：產生 NBT 結構檔的 agent skill，非 bot 執行期技能，建造規劃時可參考。
- agent-swarm 57 技能：需 Ollama 多 bot 架構，只參考清單，技能已由 Voyager/Mindcraft 覆蓋。

## 已改寫並部署的技能

- mineThreeIronOre、mineFiveCoalOre 改寫為 mineOre，支援 iron_ore、deepslate_iron_ore、coal_ore、deepslate_coal_ore，驗證掉落進背包。
- smeltRawIron 改寫為 smeltGeneric，熔爐冶煉並驗證產出。
- cookRawBeef、cookChicken、cookRawMutton 改寫為 cookFood。
- killThreeSheep 改寫為 hunt('sheep') 加 getWoolBed，羊毛優先做床。
- craftStoneTools、craftIronPickaxe、craftIronSword、craftShield 改寫進 ensureBasics，含火把。
- eatCookedMuttonIfHungry 改寫為 eatIfNeeded，飽食小於 18 或血量小於 16 就吃，回血需要飽食至少 18。
- Mindcraft unstuck 改寫為 escapeIfEnclosed，四面兩層加屋頂挖開脫困。
- 通用記憶：科技樹 7 步、礦物高度 8 種、怪物應對 5 類、食物優先序、裝備優先序、死亡檢討 7 條，全部結構化進 knowledge.json。

## 驗證結果

- knowledge.json JSON 驗證通過，bot.js 語法檢查通過，部署後啟動 log 顯示知識匯入 Voyager技能 55、Mindcraft反射 9、科技樹 7、礦物高度 8、怪物規則 5。
- 脫困驗證：bot 被庇護所困住探索移動 0 格，修復後移動 37.2 格離開，挖石成功。
- 合成鏈閘門修復後工作台放置成功，但 stone_pickaxe 合成仍逾時，疑似合成視窗未關閉，已備修復等天亮部署，不在夜晚危險時刻重啟。
- 直播 https://<viewer-host> 部署後回 200。

## 背包管理（2026-12-13 補入）

- Voyager 55 技能中與背包相關的只有 equipIronHelmet、equipIronChestplate、equipIronLeggingsAndBoots、equipShield、openChestAndCheckContents、craftChest，沒有通用整理/丟棄/快捷欄配置技能——這就是 bot 之前不操作背包的原因：匯入時只改寫了採集/合成/冶煉/狩獵，equip 系列未改寫。
- Mindcraft skills.js 有 equip（依物品類型自動選槽，盾→副手）、discard（bot.toss）、putInChest/takeFromChest/viewChest（openContainer deposit/withdraw），但沒有自動整理政策。
- 改寫實作 organizeInventory：自動穿最好盔甲（材質階級+耐久）、副手盾、快捷欄固定配置（1劍2鎬3斧4食物5火把6方塊7床/桶8工作台/熔爐9弓/備用食物）、合併堆疊、空間不足丟垃圾/過量物資、基地箱子存貴重物品與取回所需（只認 memory.chest/基地附近箱子，不用礦坑箱子）、craftChest 備倉庫。加入規劃白名單，主迴圈白天定期（10分鐘）或空間不足/盔甲可升級時自動整理，state.json 暴露 equipment/hotbar/freeSlots。
- 同批修合成產出未進背包：craft() 不再外部 closeWindow（與 mineflayer craft plugin 內部 windowCraftingTable 狀態不同步會造成 missing ingredient/點擊落空）、產出輪詢等待、結果格救援取出；有鵝卵石直接石鎬跳過木鎬；柵欄 2 次合成材料檢查對齊（需木板8+木棍4）。
