# 技能參考（給規劃者，KradleBench 式積木清單 43+27）

技能是積木不是策略：規劃者組裝任務鏈（plan-queue.json，≤6），bot 執行。
安全閘門：白名單 43、參數夾限（n）、2 小時新鮮度、連續失敗 2 次熔斷、
夜晚只允許 sleep/cookFood/eat/organizeInventory/placeTorch/unstuck/returnBase/nightShelter/sealShelter/equipArmor/discardJunk/chestStore/craftTorches/collectDrops/scanSurroundings/escapeWater/returnBed。
state.json 每 3 秒含 blocks43 清單與 world 27 查詢結果；核准技能 ctx.world 可呼叫查詢函式。

## Skills 43
| 任務 id | requires | provides |
|---|---|---|
| gatherWood | 附近有樹 | 原木 |
| craftChain | 原木/木板/鵝卵石 | 工具與工作台 |
| mineStone | 木鎬以上 | 鵝卵石 |
| huntFood | 附近有動物 | 食物 |
| getWoolBed | 羊或羊毛3+木板3 | 床與重生點 |
| cookFood | 熔爐+生肉+燃料 | 熟食 |
| mineIron | 石鎬+露天鐵礦 | 生鐵 |
| smeltIron | 熔爐+生鐵+燃料 | 鐵錠 |
| craftIronGear | 鐵錠+木棍/木板 | 鐵鎬/鐵劍/盾 |
| escapeEnclosed | 白天 | 離開封閉空間 |
| nightShelter | 方塊或天然掩體 | 安全過夜 |
| explore | 白天 | 新地形資訊 |
| staircaseMine | 石鎬+食物+火把 | 地下鐵礦/煤炭 |
| farmStart | 種子+鋤+水邊泥土 | 小麥農場 |
| animalPen | 柵欄12+ | 動物圈 |
| treehouse | 木板40+ | 樹屋平台主結構 |
| organizeInventory | 背包有物品 | 盔甲穿戴+快捷欄配置+堆疊整理+箱子存取 |
| farmCycle | 農場+成熟作物 | 收割+重種+食物 |
| breedAnimals | 同種動物2隻+飼料 | 繁殖幼體 |
| tradeVillager | 村民+綠寶石或交易物 | 村民交易物資 |
| enchantGear | 附魔台+青金石+經驗等級 | 附魔裝備 |
| mineCoal | 石鎬+露天煤礦 | 煤炭燃料/火把 |
| placeTorch | 火把或煤+木棍 | 照明 |
| collectSeeds | 草叢 | 小麥種子 |
| buildNetherPortal | 黑曜石10+打火石 | 地獄門框 |
| unstuck | 被困/地下 | 脫困回地表 |
| returnBase | 基地/床座標記憶 | 回到基地 |
| pillarUp | 墊高方塊 | 柱高脫困/瞭望 |
| bridgeSneak | 方塊+安全血量 | 潛行搭橋前進 |
| scanVillage | 村莊附近 | 村民/工作站/床座標記憶 |
| farmAutomation | 農場 | 照明+圍欄檢查後收割 |
| dragonFight | 弓+箭32+緩降+hp18 | 終界龍戰鬥（門檻未達拒絕） |
| eat | 背包有食物 | 飽食回復 |
| sleep | 床可達+夜晚 | 跳夜+重生點 |
| collectDrops | 附近有掉落物 | 撿拾掉落物進背包 |
| equipArmor | 背包有盔甲/盾 | 穿戴最佳盔甲+副手盾 |
| discardJunk | 背包有過量垃圾 | 釋放背包空間 |
| chestStore | 基地箱子可達 | 存貴重/取備份 |
| escapeWater | 在水中 | 游出水面/上岸 |
| scanSurroundings | 無 | 周遭實體/方塊掃描記憶 |
| returnBed | 床座標記憶 | 回到床邊 |
| sealShelter | 墊高方塊 | 封閉庇護所 |
| craftTorches | 煤/木炭+木棍 | 火把補給 |
| （核准技能） | 見 skills-approved metadata | 見 provides |

## World 查詢 27（state.world）
- `getPosition`
- `getHealth`
- `getFood`
- `getHeldItem`
- `getInventory`
- `getEquipment`
- `getHotbar`
- `getFreeSlots`
- `getTime`
- `getWeather`
- `getBiome`
- `getDimension`
- `getNearbyEntities`
- `getNearbyHostiles`
- `getNearestHostile`
- `getNearbyBlocks`
- `getBlockAtFeet`
- `getBlockBelow`
- `getBlockAboveHead`
- `getLightLevel`
- `isInWater`
- `isOnGround`
- `getVelocity`
- `getGoalQueue`
- `getAdvancements`
- `getMemoryAnchors`
- `getThreat`

## World 觀察（state.json schemaVersion 2）
- 自身：pos/yaw/pitch/velocity/onGround/dimension/biome、hp/food、xp、heldItem、weather、time/phase/day/isNight
- 背包：inventory、slots 46、equipment、hotbar、freeSlots
- 環境：nearbyEntities、nearbyBlocks、threat、world 27 查詢結果
- 任務：goal、queue、recentFailures/Completed、failureBreaker、milestones、advancements、blocks43
- 事件與評測：recentEvents、metrics、eventBus

## 其他介面檔案（game VM /srv/minecraft/bot/）
- events.json / planner-trigger.json / metrics.json / rules.json / experience.json / planner-notes.md / turn-history.json
- plan-queue.json / plan-result.json：規劃任務佇列與執行結果
