# Minecraft 攻略策略（全成就路線，給規劃者）

2026-12-13 搜尋整理，版本基準 Java 1.21.4（bot 固定版本）。
原則：攻略給「人類速通/生存」的最優順序，規劃者要翻譯成 bot 能執行的
白名單任務鏈；人類技巧（MLG 水桶、床炸龍 one-cycle、lava casting）
bot 做不到或風險過高，列為不採用，改用穩健替代。
核心目標全成就（projects.md，bot 計數 105）；成就彼此獨立、樹只是引導，
可跳序解鎖，所以排序看前置成本與風險，不看樹的先後。

## 總路線（階段門檻，過門才進下一階段）

### 階段 0 開局（Day 1）
順序：原木 5-10 → 工作台 → **只做木鎬**（其他木工具浪費）→ 鵝卵石 20+
→ 石鎬/石斧/石劍/熔爐 → 煤或木炭 → 火把 → 食物 → 床（3 羊毛+3 木板）
→ 天黑前庇護。村莊是開局捷徑：床、乾草捆（小麥）、作物、鐵傀儡鐵、
工作站都可拿，發現村莊先記錄座標。
- 對應任務：gatherWood → craftChain → mineStone → huntFood/getWoolBed → sleep
- 門檻：石工具全套、床已設重生點、熟食 ≥10、火把 ≥16。

### 階段 1 鐵器時代（Day 2-3）
鐵礦最佳 Y≈16（地下）或高山露天；煤 Y≈96/懸崖面。
**前幾塊鐵的分配順序（攻略共識）**：盾（1 鐵+6 木板，最大保命升級）
→ 鐵鎬（3）→ 水桶（3）→ 全套鐵甲（24）→ 鐵劍/剪刀/鐵砧。
同時：箱子倉庫、小麥/馬鈴薯田、動物欄（牛羊雞各留 2 隻繁殖，不殺光）、
甘蔗田（紙→書→附魔/村民）。
- 對應任務：staircaseMine → smeltIron → craftIronGear、farmStart、animalPen
- 門檻：鐵甲全套+盾+水桶、食物自給、基地有床/箱/熔爐/工作台。
- 成就：smelt_iron、obtain_armor、iron_tools、plant_seed、breed_an_animal、kill_a_mob。

### 階段 2 鑽石與附魔
鑽石 Y=-59 分支礦道（間隔 2-3 格），紅石同層；金 Y≈-16、青金石 Y≈0。
鑽石優先序：鑽石鎬（黑曜石/附魔台前置）→ 附魔台（2 鑽+1 書+4 黑曜石）
→ 鑽石甲。附魔台需 15 書架（45 皮革+135 紙）才開 30 級；
經驗來源：村民交易、下界石英、熔爐。
附魔目標：鎬 效率IV+耐久III+幸運III（另一把絲綢之觸）、
甲 保護IV+耐久III、靴 羽落IV、弓 力量V+無限或修補。
**修補（Mending）附魔台刷不到，只能村民圖書管理員交易**——這是村民線
不可替代的原因。
- 對應任務：staircaseMine（深層）、enchantGear；缺：branchMineDiamond、
  craftEnchantTable、bookshelfFarm（待新增技能）。
- 成就：mine_diamond、shiny_gear、enchant_item、form_obsidian、lava_bucket。

### 階段 3 村民經濟（與階段 2 並行，越早越好）
- 職業工作站：圖書管理員=講台、製箭師=製箭台（木棍換綠寶石，早期印鈔）、
  農夫=堆肥桶（作物換綠寶石）、盔甲匠=高爐、武器匠=砂輪（鑽石裝備交易）。
- **刷交易**：村民未交易前打掉工作站再放下可重刷交易表，
  圖書管理員刷到修補/保護IV/幸運III 再鎖定（交易一次即鎖）。
- **治癒殭屍村民**（弱化藥水+金蘋果）：1.20.2 後單次治癒即達折扣上限，
  重複治癒無額外折扣（舊攻略「治癒 5 次」已過時，勿用）；
  折扣後附魔書可低至 1 綠寶石。治癒同時解 Zombie Doctor 成就。
- 村莊英雄（打贏襲擊）折扣與治癒折扣疊加，持續 40 分鐘。
- 安全：村民關交易廳單間（工作站+床），防殭屍/雷擊變女巫；
  村民繁殖需床+食物（麵包/胡蘿蔔/馬鈴薯）。
- 對應任務：tradeVillager（現安全政策只許綠寶石換食物/作物換綠寶石，
  **需擴充**：買附魔書、刷講台、治癒流程，待新增技能）。
- 成就：trade、zombie_doctor、hero_of_the_village、summon_iron_golem。

### 階段 4 下界
入門門檻：鐵甲以上+盾+弓+食物+方塊 2 組；**穿一件金甲**（豬靈不主動攻擊）。
優先序：要塞（烈焰桿=終界之眼+釀造、凋零骷髏頭 2.5% 掉率、地獄疣）
→ 堡壘（金、遠古殘骸、獄髓升級模板在藏寶室）→ 豬靈以物易物
（金錠換終界珍珠，約 4.7% 出 2-4 顆；速通靠這個，bot 可用但要金儲備）。
遠古殘骸 Y=15-16 分支挖（不露天生成，洞穴找不到）；床炸/TNT 炸礦
效率高但 bot 風險高，**先用鎬挖，抗火藥水齊全後再評估**。
抗火藥水（岩漿膏釀造）是下界保險絲；水桶在下界無效（蒸發）。
下界移動 1 格=主世界 8 格，Subspace Bubble 成就靠傳送門長距離移動。
- 對應任務：buildNetherPortal（白名單已有）；缺：netherFortress、
  blazeHunt、piglinBarter、ancientDebrisMine、brewPotion（待新增）。
- 成就：enter_the_nether、find_fortress、obtain_blaze_rod、brew_potion、
  return_to_sender、uneasy_alliance、netherite_armor、hot_tourist。

### 階段 5 終界龍
門檻：附魔鑽石裝、力量弓+箭 2-3 組（或無限）、緩降藥水 2-3 瓶
（攻略共識：比獄髓甲更保命）、水桶、金蘋果、終界珍珠、方塊；
進終界前在要塞旁睡床設重生點，貴重物不帶（掉虛空全失）。
打法兩階段：先射爆 10 顆水晶（8 顆露天地面射、2 顆鐵籠需爬柱拆籠，
水晶爆炸傷害高勿貼身）→ 龍棲息噴泉時側面砍頭、飛行時弓射頭。
**床炸 one-cycle 是速通技巧，bot 不採用**（時機精度要求高、爆炸自傷）。
末影人：不直視或戴雕刻南瓜，水桶可逼退。
- 缺：strongholdLocate（終界之眼三角定位）、dragonFight、endCityLoot。
- 成就：follow_ender_eye、enter_the_end、kill_dragon、dragon_egg、
  dragon_breath、elytra、levitate、respawn_dragon。

### 階段 6 後期全成就清掃
- 凋零→信標（create_beacon/full_beacon）：凋零在地下長隧道或基岩下打，
  滿信標需 164 個礦物塊，鐵農場/金農場先行。
- 自動化：鐵農場（村民+殭屍）、經驗農場、刷怪塔、村民繁殖機——
  服務信標、附魔、交易經濟；先小後大可驗證。
- 挑戰型成就排最後且需專門場地：
  - How Did We Get Here（全效果同時，公認最難）：需信標群+導管+海豚+
    潛影貝+監守者+遠古守衛者+襲擊+試煉等全套佈置，長效藥水先、短效最後；
    1.21 效果數約 27 種，執行前查當版清單。
  - Adventuring Time（全生態域）、Two by Two（全動物繁殖）、
    A Balanced Diet（全食物）、Monsters Hunted（全敵對生物）：
    都是清單型，靠探索紀錄與養殖場逐步勾，規劃者維護缺口清單。
  - Arbalistic、Sniper Duel 等技巧型：裝備齊全後專門排程。
- 試煉密室（1.21）：重錘、風彈、ominous 試煉，裝備附魔齊全後再進。

## 礦物高度速查（1.21.4）
| 礦 | 最佳 Y | 備註 |
|---|---|---|
| 煤 | 96（懸崖面可見） | 木鎬可挖 |
| 鐵 | 16（高山 232） | 石鎬以上 |
| 銅 | 48 | 滴水石洞大礦脈 |
| 金 | -16（惡地地表） | |
| 青金石 | 0 | |
| 紅石/鑽石 | -59 | 鑽石鐵鎬以上，分支礦道 |
| 綠寶石 | 高山 | 或村民交易取得 |
| 遠古殘骸 | 下界 15-16 | 鑽石鎬，不露天 |

## 速通技巧取捨（bot 適用性）
- 採用：村莊開局搜刮、盾優先、豬靈換珍珠（有金儲備時）、
  要塞沿 Z 軸找（要塞沿南北向生成帶）、圖書管理員刷修補。
- 不採用：lava casting 澆鑄傳送門（精度/岩漿風險，改挖黑曜石或
  水桶澆鑄需專門技能驗證後再議）、床炸龍、MLG 水桶、
  速通式裸裝下界（bot 死亡成本=裝備全失+直播中斷，穩健優先）。

## 已套用 / 待套用
已套用（現有任務鏈與規則已涵蓋）：
- 開局順序、石工具→床→食物門檻（階段 0 任務鏈）
- 鐵分配順序與盾（craftIronGear）、礦物高度（knowledge.json）
- 農場/動物欄/繁殖/交易（farmStart/animalPen/breedAnimals/tradeVillager）
- 附魔（enchantGear）、下界門框（buildNetherPortal）
待套用（需新增技能或擴充白名單，依階段順序開發）：
1. 深層分支挖鑽（Y=-59）+ 附魔台/書架鏈
2. 村民擴充：刷講台鎖修補、治癒殭屍村民、交易廳
3. 下界：要塞探索、烈焰人、豬靈交易、釀造、遠古殘骸
4. 要塞定位、打龍、終界城
5. 凋零/信標、鐵農場等自動化、挑戰成就場地

## 2026-12-14 增補（階段 0→1，bot hp 低/無食物/無鐵時最相關）

已寫入 遊戲 VM `knowledge.json` humanTechniques（12 類 75 條，
importedAt=2026-12-14；bot 啟動時讀取，下次重啟同步 memory seed，
本次不為知識更新中斷直播重啟）：
- **營火**（3 木棍+1 煤/木炭+3 原木）：同時煮 4 份、30 秒/份、
  完全不耗燃料、不給經驗；煤缺時批量煮肉首選，勿踩（會受傷）。
- **煙燻爐**（熔爐+4 原木）：食物 2 倍速（5 秒/份），每份燃料
  與熔爐相同、經驗約半。**高爐**（熔爐+5 鐵+3 平滑石）煉礦
  2 倍速但耗 5 鐵，鐵器優先序完成前不做。
- **回血兩段**：飽食 20 且飽和度>0 → 1HP/0.5 秒；18–19 →
  1HP/4 秒；<18 不回血。低血吃到 20 保留飽和度，勿只吃到 18。
  飽和度先於飽食消耗、且不超過目前飽食值。
- **食物價值**（飽食/飽和）：熟牛排/熟豬排 8/12.8、熟羊肉/
  熟鮭魚 6/9.6、熟雞 6/7.2、麵包 5/6；生牛肉僅 3/1.8。
  疾跑跳躍最耗飢餓，低飽食撤退用走的。
- **骨粉催熟小麥**：濕潤耕地（水源 4 格內）+光照≥9，
  收割立刻補種；bot 有骨頭與種子時可快速換麵包。
- **盾牌前搖 0.25 秒**（5 tick）才生效，盾只擋正面 180°；
  接近骷髏前先舉盾。斧頭怪打中舉起的盾使盾失效 5 秒。
  deflect_arrow 有盾後白天 hp≥15 面對骷髏擋一箭即可。
- **鐵礦死區 Y73–79** 幾乎無鐵；鐵露天不減產，洞口/崖壁
  露天鐵優先掃，再下挖 Y16 分支礦道；高山帶 Y80+ 峰值 232。

## 來源
- 成就總覽與樹結構：https://minecraft.wiki/w/L 、
  https://minespecs.com/blog/advancements-explained/ 、
  https://minecraft.pl/en/advancements
- 生存開局到打龍路線：https://regenerate-now.com/blog/news/minecraft-mastery-a-friendly-guide-from-spawn-to-dragon 、
  https://www.insightsweave.com/entertainment/025.html 、
  https://minecraft.wiki/w/Tutorials/Nomadic_experience
- 速通路線與技巧：https://minecraft.pl/en/guides/speedrun 、
  https://minecraftwiki.wiki/guides/minecraft-speedrun-guide/
- 礦物高度（1.21.4 資料）：https://chunkscan.com/ore-levels 、
  https://theseedmap.com/ore-finder/
- 村民交易/治癒折扣（1.20.2+ 單次上限）：https://minecraftnerds.com/mechanics/villager-trade-discounts-curing/ 、
  https://gamertagmythras.com/blog/minecraft/minecraft-villager-trading-guide
- 下界要塞/堡壘/遠古殘骸：https://playtested.guide/minecraft/guides/nether-guide/ 、
  https://blockpedia.net/guides/netherite-guide
- 打龍：https://playtested.guide/minecraft/guides/ender-dragon/ 、
  https://minecraftsa.co.za/guides/minecraft-ender-dragon-guide
- How Did We Get Here：https://Minecraft.wiki/w/Tutorial:Advancement_guide/How_Did_We_Get_Here%3F
- 2026-12-14 增補：https://Minecraft.wiki/w/Cook 、
  https://minecraft.wiki/w/Shield#Ominous 、
  https://gamertagmythras.com/blog/minecraft/minecraft-food-hunger-guide 、
  https://nixivt.com/blog/best-y-level-for-iron/ 、
  https://www.minepedia.app/farms/wheat-farm/

## 開局基礎課程 starterBase（2026-12-14 攻略落地）

研究全文與來源：`<workspace>/minecraft/starter-base/guide.md`（官方 minecraft.net/help + 社群 Minecraft Wiki，材料為配方核算）。

- 順序：原木→工作台→木鎬（只做這一件木工具）→石鎬/石斧/石劍→同色羊毛3+木板3床→封閉明亮小屋→睡覺；無羊毛先封門+火把過夜。
- 小屋：5×5、牆高3、平屋頂，殼體71塊（牆46含門洞+屋頂25），建材用圓石/泥土/木板混合；室內工作台/熔爐/箱子/床/火把，木門6木板=3門。
- 全套材料：工作台/木鎬/石鎬斧劍/熔爐/床/門/盾需木板26（7原木）、圓石16–17；含箱子木板35（9原木）；實務砍10–16原木、挖32圓石。
- 第一鐵：盾（1鐵+6木板）→鐵鎬+3→鐵胸甲+8→護腿+7→靴+4→頭盔+5，盾+鎬+全套鐵甲共28錠；鐵劍在甲之後。
- bot 實作：`starterBase` 技能分階段持久化（選址平坦近樹避水→備料71→牆→家具/床→屋頂→門→食物備份存箱），石工具齊後主迴圈優先，白天 hp>=12 才施工，夜晚庇護優先；ensureBasics 負責石劍斧/門/盾/鐵甲順序合成穿戴。

## 新手教學補強（2026-12-14，不重複既有75條）
報告：`<workspace>/minecraft/beginner-guide/report-2026-12-14.md`。
- 船：5同種木板，石工具齊且木板盈餘才做並放快捷欄；水上移動/逃溺屍優先上船，自動駕駛待驗證。
- 床邊恢復包：備用鎬劍斧盾、食物、火把16、封洞方塊32；死亡掉落約5分鐘消失，先拿恢復包且安全才撿屍，lastDeath記錄位置/期限。
- 照明審計：室內外、門口、屋頂、屋簷、洞口、樹下暗面；starterBase門外火把已程式化，外圍柵欄/蜘蛛lip為第二階段。
- 皮革不湊全套：24皮只7甲，有現成皮才做胸甲/帽子過渡，鐵器優先。
- 不採用keepInventory/bonus chest/改難度/墊柱過夜/全套皮甲。

## 木炭自舉/光照刷怪/釣魚備援（2026-12-14 01:58 攻略搜尋）
對照現況：白天 hp20 food19、火把僅4、無煤/木炭、原木9、熔爐1、無熟食、成就6/105。
已寫入 遊戲 VM knowledge.json humanTechniques 13類83條→14類90條（importedAt=2026-12-14-guide0158，備份 knowledge.json.bak-guide-20261214-0158；不為知識更新重啟，下次重啟同步 seed）。
- **木炭自舉**：熔爐上格原木（木板不可）、下格先燒木板/木棍，第一顆後燒木炭，1木炭燒8原木淨得7；1木炭+1木棍=4火把。火把<16且原木>=4+有熔爐先燒木炭，不等挖煤（bot 主迴圈已有 smeltGeneric 燒木炭邏輯，缺的是規劃知識）。真煤留村民交易/煤塊，日常用木炭。
- **光照0才刷怪**（1.18+，舊 <=7 過時）：火把光14，礦道/基地間距10–12格即防刷怪，省火把；照明審計只查光照0暗格。
- **刷怪距離圈**：24格內不生成、32–128隨機消失、>128立即消失；基地128格內洞穴暗面佔怪上限，優先照明封洞。
- **釣魚備援**（新類 fishingFood）：3木棍+2線、等5–30秒、浮標沉後1–2秒收竿、85/10/5 魚/垃圾/寶藏（修補書需開放水域5×4×5）、雨天快約20%、遮天等待加倍；線先留弓（3線），線>=5才做釣竿，只填等待不拖主線。
來源：https://minecraft.wiki/w/Charcoal 、https://guide.astroworldmc.com/how-mob-spawning-works-minecraft 、https://minecraft.wiki/w/Fishing

## 並行操作技巧（2026-12-14）

- 移動中進食/切物品：吃東西只減速不停止，趕路回血邊走邊吃；切工具在移動中完成，到達直接動作。
- 上浮進食：水面按住 jump 保持頭在水面上邊吃；氧氣低或頭沉水先上岸，不在水下吃。
- 冶煉等待不乾等：熔爐背景燒，期間整理背包、插火把、合成火把/木棍/木板、穿戴裝備、環顧警戒、撿掉落、進食。
- 挖掘警戒：挖礦同時掃敵對，接近就停挖逃跑/迎戰，不挖到被打才反應。
- 互斥：開合成/熔爐/箱子視窗、拉弓、舉盾、攻擊、進食、挖掘共用主手/視窗，依序做不疊加。

## 燃料批次/幻翼/武器與鐵甲效率（2026-12-14 02:58 攻略搜尋）
對照現況：白天 hp20 food20、成就6/105、僅木鎬、圓石6、目標挖石20（石器→鐵器門檻）。
已寫入 遊戲 VM knowledge.json humanTechniques 15類97條→16類106條（新增 smeltingFuel 類，importedAt=2026-12-14-guide0258，備份 knowledge.json.bak-guide-20261214-0258；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **燃料對齊批次**：煤/木炭=8份、原木/木板=1.5份（2木板=3份）、木棍=0.5份（2木棍=1份）、木製工具=1份不看耐久（快斷木鎬燒掉）；用煤湊滿8份輸入混批（生鐵+生肉+原木燒木炭），不足改木板小批，熔爐燒著時補輸入吃餘火；岩漿桶100份/煤塊80份只適合大批。
- **幻翼**：3遊戲日（72000tick）沒上床/沒死，夜晚露天海平面以上生成俯衝；上床即重置（不必睡完整夜），至少每3晚睡一次，屋頂/地下不生成。
- **清晨掃怪**：殭屍/骷髏日光燃燒（水/雨/頭盔/陰影不燒），苦力怕/女巫留到白天先掃；蜘蛛亮處中立，不打不惹。
- **石斧 vs 石劍**：斧9傷/1.25秒冷卻 DPS7.2、劍5傷/0.625秒 DPS8+橫掃；斧首擊破盾、持續用劍，只有斧等滿冷卻再揮（斧當武器耗2耐久/擊）。跳劈下落+50%、充能≥84.8%非疾跑，只在平坦安全處。
- **鐵甲效率**：胸甲6/8鐵>護腿5/7>靴2/4>頭盔2/5；鐵不足24先穿胸甲+護腿（15鐵=11甲），不等湊齊；每甲約4%減傷但大傷害穿甲，盾優先。
- **墜落**：3格內無傷、之後1HP/格、盔甲不減、23格滿血致死；落差預測傷害≥hp-4繞路/階梯/水/乾草捆（-80%）。
來源：https://minecraft.wiki/w/Smelting?mobileaction=toggle_view_mobile 、https://minecraft.wiki/w/Phantom 、https://minecraft.wiki/w/Light#Block_light 、https://minecraft.wiki/w/Stone_Axe 、https://minecraft.pl/en/wiki/armor 、https://minecraft.wiki/w/Haybale

## 動物食物/同色羊毛床/鐵礦跟挖（2026-12-14 03:58 攻略搜尋）
對照現況：白天 hp20 food14 飽和0、石工具齊、火把12、無食物/無鐵、佇列 starterBase→huntFood→getWoolBed、附近有鐵礦/煤礦、成就6/105。
已寫入 遊戲 VM knowledge.json humanTechniques 16類106條→17類117條（新增 animalHusbandry 類，importedAt=2026-12-14-guide0358，備份 knowledge.json.bak-guide-20261214-0358；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **獵物優先序**：牛/豬 1–3 生肉 > 羊 1–2 > 雞 1；幼體不掉肉/羊毛不殺。生雞肉 30% 中飢餓永遠煮熟；腐肉 80% 中飢餓只斷糧安全時一次吃多塊（效果不疊加）。
- **床羊毛須同色**（木板可混）：只追同一色、白羊約 82% 優先；4 線=1 羊毛備援。剪刀 2 鐵剪羊 1–3 羊毛且羊活著吃草再生，殺羊只 1 羊毛；羊少/無床時盾後可先剪刀湊床，鐵鎬延後。
- **留種畜**：被動上限 10、約 20 秒才嘗試生成（草地光照≥9），本地殺光補充慢；每種留 ≥2 成年、先繁殖再殺多餘，手持繁殖食物引誘（牛羊小麥、豬胡蘿蔔/馬鈴薯/甜菜根、雞種子），冷卻 5 分鐘、幼體 20 分鐘長大。雞 5–10 分鐘下蛋、丟蛋 1/8 孵雞。
- **鐵礦跟挖整團**：成團生成（高山團可達 13），挖到 1 顆掃相鄰含斜上斜下；木/金鎬挖鐵不掉落須石鎬以上。幸運 III 平均 2.2 生鐵/顆：首套約 28 鐵立刻挖，超額大礦脈記座標等幸運鎬。巨型鐵脈 Y-8 至 -60（最厚 -28 至 -40）凝灰岩+生鐵塊（=9 生鐵），深層見到記座標不專程追。
- **睡覺檢查**：怪物在床水平 8 格、垂直 5 格內（隔牆也算）不能睡，睡不了查牆外與床下洞穴；床不貼外牆/洞穴壁。晴天 tod12542–23459 可睡、雷雨白天可睡，黃昏到時段就試睡。
來源：https://minecraft.wiki/w/Tutorials/Quick_ways_to_get_food 、https://minecraft.wiki/w/Wool#Red 、https://gamerespawned.com/blog/what-do-sheep-eat/ 、https://minecraft.fandom.com/wiki/Bed 、https://nixivt.com/blog/best-y-level-for-iron/ 、https://minecraft.wiki/w/Tutorial:Mining/Ore_veins 、https://minecraft.wiki/w/Food#Hunger 、https://guide.astroworldmc.com/how-mob-spawning-works-minecraft 、https://minecraft.pl/en/wiki/animals

## 緊急覓食/水域保命/流浪商人（2026-12-14 04:58 攻略搜尋）
對照現況：白天 hp10.5 food8 飽和0、無食物/無甲、圓石106火把13、附近鱈魚群22格與流浪商人11格、成就6/105。
已寫入 遊戲 VM knowledge.json humanTechniques 17類117條→18類128條（新增 emergencyForaging 類，importedAt=2026-12-14-guide0458，備份 knowledge.json.bak-guide-20261214-0458；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **鱈魚緊急食物**：3HP 石劍一擊、必掉1生鱈魚（5%骨粉）、3–6隻成群，熟鱈魚5/6；只打淺水岸邊不追深水。food=8 吃2份熟鱈魚到18才慢回血、3份到20快回血，只吃1份不回血。
- **蘋果期望值**：橡木/黑橡木葉0.5%掉蘋果（期望200葉1顆，4/2.4），只順路撿不專程；甜莓2/0.4、乾海帶1/0.6墊底不繞路。
- **飢餓/溺水時限**：food=0 每4秒-1HP無視盔甲（簡單停10/普通停1/困難餓死，難度未知按困難）；回血1HP耗6疲勞=疾跑60格/游泳600格，避傷最省食物。水下空氣15秒、耗盡每秒-2HP，水下任務預算≤10秒上浮；船/搭橋渡水不耗飢餓。
- **流浪商人（1.21.4）**：6交易只賣不買（收購為1.21.5新版，勿套用）、綠寶石固定價、不補貨、載入40分鐘消失、夜晚隱身。早期價值只有兩條拴繩（商人/羊駝死亡或分離掉落），但打商人引羊駝吐口水，hp<15不動手；樹苗5/鸚鵡螺殼5/黏液球4/螢光石2只在綠寶石盈餘買異地物。
來源：https://minecraft.wiki/w/Apple 、https://minecraft.wiki/w/Food#Hunger 、https://minecraft.wiki/w/Tutorials/Hunger_Management 、https://minecraft.wiki/w/Raw_Cod 、https://minecraft.wiki/w/Water#Appearance 、https://minecraft.fandom.com/wiki/Wandering_Trader 、https://minespecs.com/blog/wandering-trader-guide/

## 雷雨/溺屍/工具合併/找羊換區（2026-12-14 05:58 攻略搜尋）
對照現況：白天雷雨、hp20 food19、石工具齊（石鎬耐久35+129）、熟牛排2、火把15、無床無鐵、附近溺屍20格、找羊/挖鐵/挖煤剛失敗。
已寫入 遊戲 VM knowledge.json humanTechniques 18類128條→19類139條（新增 stormDrownedRepair 類，importedAt=2026-12-14-guide0558，備份 knowledge.json.bak-guide-20261214-0558；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **雷雨白天刷怪**：天空光照壓低、方塊光照0處白天生成敵對怪，殭屍骷髏雨中不燒；雷雨約3–13分鐘回庇護做冶煉合成，有床任何時段可睡跳過。閃電5HP+點火，避雷針3銅吸引32格防起火（銅盈餘後裝）。
- **雷擊轉化3格**：苦力怕→閃電苦力怕遠離、村民→女巫先關室內。**骷髏陷阱馬**走近10格變4名附魔弓騎士，無盾無鐵甲繞開等15分鐘消失。
- **溺屍晝夜**：晴天白天只追水中目標，陸地安全不下水打；夜晚/雷雨上岸。三叉戟6.25%持有×8.5%掉落≈188隻1把，早期不刷；持戟者約2秒投一次，拉開10格/上陸/舉盾。
- **工具合併**：合成格兩件同型免費合併+5%上限獎勵、附魔全失；剩餘相加+獎勵超過上限就浪費不合併（石鎬35+129=170封頂131浪費39，留備用分開用，兩把都<60才合併）。砂輪/鐵砧早期不為石工具做。
- **找羊換區**：草方塊光照≥9上方2格、2–4隻成群，平原/草甸/森林最佳，沙漠惡地不生；附近無羊朝未探索草原走新區塊，不原地繞圈。動物欄地面留草方塊，剪毛羊吃草才再生。
來源：https://minecraft.wiki/w/Tutorial:Thunderstorm_survival 、https://Minecraft.wiki/w/Storm 、https://chunkscan.com/drowned 、https://gamertagmythras.com/blog/minecraft/minecraft-trident-guide 、https://gamerespawned.com/blog/how-to-repair-tools-bow-trident/ 、https://anvilcalc.com/guides/how-to-repair-items 、https://minecraft.wiki/w/Sheep

## 重生重建/白天預算/白樺/苦力怕引信（2026-12-14 06:58 攻略搜尋）
對照現況：剛重生、白天 tod約7400、hp16 food17、僅木鎬+白樺原木6/木板5/木棍6/泥土8、無食物無床無火把、佇列 gatherWood→mineStone→craftChain→huntFood、成就6/105、死亡21次。
已寫入 遊戲 VM knowledge.json humanTechniques 19類139條→20類150條（新增 respawnDayBudget 類，importedAt=2026-12-14-guide0658，備份 knowledge.json.bak-guide-20261214-0658；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **白天預算公式**：tod12000日落、12542可睡、13188地表刷怪、23460亡靈燃燒；剩餘分鐘=(12542-tod)/1200。tod≥9000不開新探索，≥10500回庇護/封洞。
- **先升級再批量**：木工具速度2/耐久59、石4/131；先挖3圓石做石鎬，不要木鎬挖滿20。原木徒手3秒/木斧1.5/石斧0.75，用鎬砍樹=徒手還耗耐久。
- **挖掘站穩**：腳不觸地慢5倍、頭在水下再5倍、水中漂浮慢25倍；先落地/上岸再挖。
- **白樺**：葉不掉蘋果（只有橡木/黑橡木0.5%）、樹苗5%/木棍2%、葉距原木>6格才枯萎漏砍樹幹整片不掉；自然蜂巢約0.2%不要徒手拆。
- **苦力怕**：3格內1.5秒引信需全程視線，拉開7格/斷視線/疾跑擊退取消；普通貼身43傷，舉盾面向全擋，不在床箱門口迎戰。
- **門與儲物**：困難殭屍破木門（未知按困難），柵欄門/門前1格溝/夜晚門內堵圓石、壓力板只放內側；木桶6板+2半磚27格上方有方塊也能開，小屋優於箱子（漁夫工作站/豬靈注意）。
- **經驗**：死亡只掉7×等級上限100點其餘消失，≥15級冒險前先花；熔爐經驗手動取成品才領。
- **重建時間盒**：第一白天只做木→石工具→熔爐→食物→庇護，現有材料先合成不要超額採集，床/鐵排第二天或順路。
來源：https://minecraft.pl/en/news/how-long-is-a-day-and-night-in-minecraft-the-day-cycle-in-minutes 、https://minecraft.wiki/w/Durability 、https://minecraft.wiki/w/Break 、https://Minecraft.wiki/w/Tree_farming 、https://theminecraftwiki.com/wiki/creeper/ 、https://minecraft.wiki/w/Tutorials/Safe_Home 、https://minecraft.wiki/w/Barrel 、https://Minecraft.wiki/w/XP

## 夜間封洞與階梯挖鐵準備（2026-12-14 07:58 攻略搜尋）
對照現況：夜晚封洞等待、hp20 food20、石工具齊、白樺原木10/圓石35/泥土33/熔爐1/木棍9、無火把無煤無食物、床距122格、佇列 nightShelter→staircaseMine（天亮挖鐵）。log 顯示「無火把且缺煤 coal=0」——缺的是木炭路徑套用，不是材料。
已寫入 遊戲 VM knowledge.json humanTechniques 20類150條→21類161條（新增 nightMinePrep 類，importedAt=2026-12-14-guide0758，備份 knowledge.json.bak-guide-20261214-0758；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **夜間不空等**：洞內燒2原木→2木炭=8火把（熔爐密封小洞無窒息機制），或從庇護所內直接開始1x2階梯礦道，夜間進度變天亮挖鐵進度；離開回收熔爐。
- **封洞刷怪條件**：光照0+實心地面+上方2格+距玩家>24格；自佔小洞在排除圈內安全，擴挖暗隧道>24格身後會刷怪，每10-12格插火把或封段。
- **階梯幾何**：1寬2高、1前進1下降，先挖頭高格看清再挖腳高；Y71→Y16共55階約110格，火把右牆去程/左牆回程，岔路獨特方塊標主道。
- **Y16分支**：支道間隔2-3格；洞穴露天礦更快但無盾只進洞口短段。生鐵分批回燒：第1鐵盾、2-4鐵鎬，不等湊滿。
- **黎明出洞**：苦力怕/蜘蛛/女巫不燒，不挖頭頂封口，側挖斜坡或開1格探頭，天亮後約1分鐘再出。
- **白樺樹苗**：基地旁間距2-3格、上方6格淨空、光照≥9自然長；骨粉催樹平均4.4份/棵，早期骨粉優先小麥。
來源：https://minecraft.wiki/w/Tutorial:Mining 、https://minecraft.wiki/w/Tutorials/Shelter_Types 、https://gamerespawned.com/blog/where-to-find-iron/ 、https://guideworlds.com/guides/minecraft-survival-first-base-to-iron 、https://cakehosting.net/en/blog/how-to-build-a-tree-farm

## 獵捕執行與圈養陷阱（2026-12-14 08:58 攻略搜尋）
對照現況：白天 tod6496、hp20 food20、石工具齊、圓石61/木板15/船1/熔爐1/門3/柵欄3、無食物無火把無鐵無床、佇列 starterBase→huntFood→getWoolBed、starterBase 因附近無 sheep 失敗、huntFood 成功率 10.7%。
已寫入 遊戲 VM knowledge.json humanTechniques 21類161條→22類172條（新增 huntExecutionTrap 類，importedAt=2026-12-14-guide0858，備份 knowledge.json.bak-guide-20261214-0858；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **擊殺下數**：牛/豬10HP、羊8HP、雞4HP；石劍5傷滿蓄力牛豬羊2下、雞1下，石斧9傷1下殺羊、跳劈13.5傷1下殺牛豬。等滿蓄力（石劍0.625秒/石斧1.25秒）+目標0.5秒無敵，連點打折多打下數讓動物跑更遠。
- **恐慌只限被打那隻**：原版同群其他動物保持冷靜，一次鎖定1隻打完再換；追不上停下等冷靜，不長距離疾跑追逐。
- **石劍橫掃誤傷獸群**：站地+蓄力≥84.8%劍擊對周圍1格生物1傷+擊退，被掃到也恐慌四散；獸群密集改石斧（無橫掃）或引離群體2格再用劍。
- **狩獵不疾跑攻擊**（額外擊退打飛動物/打下崖進水遺失掉落）；走路攻擊，站位在動物與懸崖/水之間，擊退朝牆壁/山坡/柵欄角，逼角落比追逐有效。
- **船陷阱**（已有 birch_boat）：空船放旁推擠/引誘碰船側即被吸入，不能自行離開、不受擊退、Java 不消失不佔上限；玩家乘坐中的船不能吸入生物，拆船用手打（>4傷工具一擊碎船誤傷）。困同色羊等剪刀/困種畜村民。
- **圈養柵欄/圓石牆**：碰撞高1.5格跳不過；柵欄4板+2棍=3、柵欄門4棍+2板=1、圓石牆6圓石=6（圓石盈餘時更便宜）；5×5圈=15牆/柵欄+1門，圈內留草方塊+照明。
- **引誘距離**：牛羊見手持小麥約6格跟隨、拉開≥10格（Java）停止，切物品/被攻擊也停；慢走倒退、回頭確認、先開門進圈立刻關門。
- **找動物換新區塊**：被動上限10、400tick才嘗試生成、已生成不消失上限常滿，舊區殺光幾乎不補；朝未探索草原直線走新區塊，記已搜座標不繞圈。
來源：https://minecraft.fandom.com/wiki/Boat 、https://minecraft.wiki/w/Stone_Sword 、https://minecraft.wiki/w/Knockback_(mechanic) 、https://minecraft.wiki/w/Combat 、https://minecraft.wiki/w/Cow 、https://minecraft.wiki/w/Fence_Gate 、https://Minecraft.wiki/w/Cobblestone_Wall 、https://mossbackstudio.com/tools/minecraft-mob-spawning-calculator/

## 新手基礎常識補強（2026-12-14 09:51，使用者要求再學新手基礎）
對照現有22類172條去重後新增 beginnerCommonSense 11條，humanTechniques 22類172條→23類183條（importedAt=2026-12-14-beginner0951，備份 knowledge.json.bak-beginner-20261214-0951）。已覆蓋不重複：第一天順序、工具順序、食物回血、床羊毛、庇護封洞、挖鐵Y16/死區、火把光照0、絕不直挖、死亡5分鐘、恢復包。
新增缺口：座標軸向與錨點（X東Z南、日出東）、攜帶工作站套件與回收、存箱節奏與保留量、背包至少留6空位、材料產量與保留2原木燒木炭、用對工具才掉落與耐久<=20備用、潛行對可互動方塊放置與重力方塊、仙人掌/甜莓/粉雪/岩漿塊/營火環境傷害、床白天點設重生與床旁站立空間、死亡掉落計時只在載入區塊走、回程資源觸發。
技能邏輯 BEGINNER_BASICS_V1：state.beginner 每輪暴露錨點/攜帶套件/空位/多餘物資/耐久/nextBasicAction；夜間無石鎬不排 staircaseMine 改天亮重建鏈；背包剩<=6先存箱/整理；ensureBasics 保留2原木不全轉木板。
來源：https://www.minecraft.net/en-us/article/how-survive-your-first-day 、https://minecraft.wiki/w/Tutorial:Beginner%27s_guide 、https://minecraft.wiki/w/Tutorial:Navigation 、https://minecraft.wiki/w/Tutorial:Tips_and_tricks 、https://minecraft.wiki/w/Pick_up

## 找村莊與農耕自給（2026-12-14 09:58 攻略搜尋）
對照現況：白天 tod6235、hp19.2 food15、石工具齊、無食物/火把/床/鐵、背包僅原木1/木板7/木棍10/門3、佇列 starterBase→huntFood→getWoolBed、starterBase 因附近無 sheep 失敗。
已寫入 遊戲 VM knowledge.json humanTechniques 23類183條→24類194條（新增 villageSearchFarm 類，importedAt=2026-12-14-guide0958，備份 knowledge.json.bak-guide-20261214-0958；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **村莊生態域**：Java 1.21.4 只生成平原/草甸/沙漠/熱帶草原/針葉林/雪原；森林/沼澤/山地無村莊，無羊無食物朝開闊平地直線換區，村莊同時解床/食物/作物。
- **網格**：34×34 chunk（544格）嘗試1座、間隔≥8 chunk、只在合格生態域成立；直線穿新區塊，不在舊區塊繞圈。
- **掃描**：高處/河岸看泥土路徑、平屋頂、鐘、農田、乾草捆等直線特徵；進村先睡床設重生→收作物/乾草捆（9小麥=3麵包）→留胡蘿蔔/馬鈴薯種源，不拆光村民床與工作站。
- **作物產量**：胡蘿蔔/馬鈴薯本體即種子、成熟約2–5個，留1補種；烤馬鈴薯5/6必烤；小麥種子打草1/8、成熟1小麥+1–4種子；甜菜根骨粉差優先序最後。
- **9×9田**：中央1水濕潤水平4格、蓋半磚防踩踏；光照≥9火把補夜長、區塊載入才長、田建基地旁；同種四鄰減半生長，成行輪作；跳踩耕地會踩壞，走田間路。
- **閉環**：1骨頭=3骨粉催進2–5階段（甜菜除外）；堆肥桶7木半磚多餘種子轉骨粉兼農夫工作站。食物自給（熟食≥10+田穩定補充）即回主線，農耕只填等待。
來源：https://theseedmap.com/find/village/ 、https://www.seeds.gg/village-finder 、https://minecraft.wiki/w/Crop_farm 、https://www.insightsweave.com/entertainment/035.html

## 人類玩家開局行為（2026-12-14）
對照差距：bot 蓋家排在床/食物/村莊前、starterBase 無羊連敗49次仍重試、無時間檢查點、順路機會不撿。修 HUMAN_OPENING_V1：state.humanOpening 決策樹、下午無床食不蓋家、羊48格內先床、連敗>=3放棄沉沒成本換區、上午才施工。
人類時間線：掃描機會→4原木木鎬→石工具熔爐→羊床食物火把→箱子存物小庇護→黃昏睡/封洞挖鐵→鐵盾。村莊=床+麵包+作物捷徑但不逐屋搜刮；速通只取最小套件與換區決斷，不取reset世界/直挖/殺鐵傀儡冒險。
來源：https://playtested.guide/minecraft/guides/first-day/ 、https://oggo.gg/guides/minecraft-survival-first-10-days-beginner-guide 、https://minecraft.fandom.com/wiki/Tutorials/Speedrun 、https://minecraft.how/blog/post/minecraft-speedrun-guide

## 常規通關導向（2026-12-14，取代速通開局）
常規玩家不競速：安全基地、食物農場、儲存備份、鐵甲附魔與死亡避免優先於趕進度。里程碑結算：基地→食物自給→鐵盾鐵甲→鑽石附魔→下界烈焰棒→終界之眼→打龍；每段遠征前檢查血量食物火把裝備備份回程，黃昏回基地。knowledge humanOpening 已改 13 條常規規則（25類207條）。

## 水中自救/沉船寶藏/燉湯回血（2026-12-14 11:58 攻略搜尋）
對照現況：白天 tod6481、hp8.7 food14 飽和0、無食物、火把2、圓石31、石工具齊、在水中自救上岸、附近鱈魚與水下箱子、基地約122格/床約240格、佇列 returnBase→eat（無食物必失敗）→organizeInventory、成就6/105。
已寫入 遊戲 VM knowledge.json humanTechniques 25類207條→26類218條（新增 waterEscapeShipwreck 類，importedAt=2026-12-14-guide1158，備份 knowledge.json.bak-guide-20261214-1158；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **疾泳**：水面2.2格/秒、疾泳3.92（飢餓>6），方向由視線決定，看上+跳最快上浮、看下+潛行最快下潛；逆流可慢到0.39，朝最近淺灘直線游，陡岸墊圓石台階上岸。
- **低血遠距回程**：food<18不回血，基地/床100格外先近處湊食物到18/20再走回（走路不耗飢餓）；佇列 eat 無食物必失敗，應先 huntFood/cookFood 或開補給箱。
- **氣泡柱**：靈魂沙上升柱可呼吸緊急上浮；岩漿塊下沉柱拉人沉船要避開，站岩漿塊潛行防燙傷。
- **沉船三箱**：補給（食物/煤炭/皮甲）、寶藏（鐵錠鐵粒幾乎必出+綠寶石/青金石/金）、地圖（必有藏寶圖）；缺段缺箱要查完整船。下潛門檻 hp≥15、food≥18、白天無溺屍，低血只記座標。
- **埋藏寶藏**：地圖標記與紅叉重疊即正下方數格，必有海洋之心+常有鐵金鑽；階梯側挖防沙礫塌方。海豚餵生魚帶路沉船/遺跡，食物緊缺不餵。
- **可疑燉湯**：碗+紅棕蘑菇+花；蒲公英/藍蘭版總回約13飽食拉滿快回血、雛菊版8秒再生約3HP；沉船燉湯效果隨機低血不賭，其他花多負面。
來源：https://minecraft.wiki/w/Swimming 、https://minecraft.fandom.com/wiki/Bubble_Column 、https://minecraft.1337wiki.com/shipwreck/ 、https://minecraft.bd/structures/shipwreck/ 、https://minecraft.wiki/w/Tutorials/Hunger_Management 、https://minecraft.fandom.com/wiki/Suspicious_Stew

## 瀕死保命分流（2026-12-14 12:58 攻略搜尋）
對照現況：白天 tod6037、hp0.67 food11 飽和0、無食物無鎬無甲、圓石32/石劍斧鋤/熔爐/箱子、位置(38,73,883)崖邊（水面Y57-59、鐵礦Y59煤Y64在崖下）、附近無敵對、佇列 returnBase→eat（無食物）→organizeInventory、成就6/105、死亡39。
已寫入 遊戲 VM knowledge.json humanTechniques 26類218條→27類229條（新增 criticalHpTriage 類，importedAt=2026-12-14-guide1258，備份 knowledge.json.bak-guide-20261214-1258；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **分流門檻**：hp<8 停 explore/挖礦/戰鬥/下崖，只封箱+平地覓食+回血；hp8–14 平坦近庇護；hp≥15 且 food≥18 才恢復主線。
- **一擊致死**：hp<2 無甲時殭屍（Normal 3HP）、骷髏箭（3–5HP）、仙人掌/甜莓/岩漿塊/營火（約1–2HP/秒）、窒息（2HP/秒）全都撐不過一下/一秒；不靠近敵對16格。
- **落差**：3格內無傷、第4格起1HP/格，hp<1 跌4格即死；每步落差≤1優先、絕不>3，圓石墊階梯逐格降，崖邊全程潛行（不走出≥5/8格邊緣、偵測縮80%）。
- **封箱>墊柱**：2格高封頂小空間擋蜘蛛爬/骷髏射/苦力怕柱底爆；封頂不用沙礫、頭部不放方塊。
- **先存物再移動**：hp<2 離床遠先放箱存貴重物輕裝覓食記座標，死亡只損輕裝。
- **回血數學**：food11 需+7到18（慢回1HP/4秒）、+9到20+飽和（快回1HP/0.5秒）；hp<1→15 約14HP，慢速約56秒且耗飢餓，多備1份補吃；睡覺不回血。food≤6 不能疾跑，保留>6 逃跑儲備，走路不疾跑跳躍。
- **覓食排序/無鎬**：只選平地被動動物/淺水鱈魚/順路蘋果，獵物逃向崖水就放棄；崖下鐵煤記座標，回血後再來。
來源：https://guide.astroworldmc.com/how-to-survive-a-long-fall 、https://minecraft.wiki/w/Food#Starvation 、https://minecraft.wiki/w/Zombie#Leader 、https://minecraft.wiki/w/Skeleton 、https://minecraft.fandom.com/wiki/Sneaking 、https://minecraft.wiki/w/Tutorial:Mob_grinder

## 死亡回收與溺屍脫戰（2026-12-14 13:58 攻略搜尋）
對照現況：剛被溺屍打死（死亡點 35,62,828）、空背包重生（-7,77,830）砍樹、hp20 food20、白天 tod約6000、成就6/105、佇列 gatherWood→craftChain→mineStone。
已寫入 遊戲 VM knowledge.json humanTechniques 27類229條→28類240條（新增 deathRecoveryDrowned 類，importedAt=2026-12-14-guide1358，備份 knowledge.json.bak-guide-20261214-1358；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **白天溺屍頭部規則（Java）**：無三叉戟溺屍白天只在玩家入水/頭沉水時攻擊，忽略陸地與船上玩家；脫戰先頭出水朝岸疾泳上岸/上船，不潛水逃、不水中回頭打。持戟者白天中立不先打。
- **傷害節奏**：近戰約2.5HP/擊（Normal 無甲實測），滿血撐8下；打溺屍只站岸邊高1格擊退回水，石劍4下，水中不迎戰、≥2隻撤退。
- **掉落回收**：6000 tick=5分鐘消失（載入區塊計時，經驗球同）；死亡點約200格內白天安全空背包立刻直奔不先做工具，優先工具盾甲>食物>火把床>礦物>大宗，水中掉落沿下游找。
- **重生點失效**：床被拆/床旁空間被堵→回世界出生點；床周圍留2格高淨空與站立格，遠征前點床確認。指南針指世界出生點非床，早期不做。
- **死亡循環打斷**：連死2次同因封鎖該路線水域換區；空背包滿格重生先回收（時限內）否則最小重建鏈；水邊活動先確認上岸點與船位。
來源：https://wiki.sasgaming.net/index.php?title=Minecraft:Drowned&diff=245023&oldid=189073 、https://www.fumora.net/lab/minecraft-paper-item-merge-and-despawn-tuning 、https://minebuildr.com/blog/how-to-make-a-bed-in-minecraft

## 食物核心常駐（2026-12-14）
- 目標不是「有幾塊生肉」，而是熟食身上8+箱子16。低於門檻先 collectFood：烹飪、開箱調節、狩獵、採集、釣魚、農耕、畜牧、存箱；農場/動物圈在食物未達標時也逐步建立，不等鐵裝完成。
- 狩獵只打成年、牛豬優先，每種至少留2隻種畜；身上熟食<2緊急才可獵到剩1隻，永遠不殺光。種子保留 wheat_seeds4/carrot2/potato2/beetroot_seeds2，小麥留4繁殖。
- 挖鐵前查 state.foodReserve：熟食>=4，或飽食>=16且熟食>=2 才短挖；深礦/遠征要8+16。食物未過不排 mineIron/staircaseMine，先補庫存。

- **夜晚風險定義 NIGHT_RISK_V1（2026-12-14 使用者：會生怪才有風險）**：不以黃昏時鐘一刀切。地表敵對首刷晴 tod13188、雨12969、雷雨12648，末刷晴22812/雨23031/雷雨23352；黃昏光照安全可續作，只依回床/庇護距離+封洞預留 lead（`state.nightRisk.level=dusk/return/spawn/hostile`、`secondsToSpawn`、`leadSeconds`）。地下/陰影方塊光=0 且內部光<=7 白天也算刷怪風險，火把方塊光>0 腳下不刷；附近敵對<=16、低血提前。真正刷怪黑暗才依 tier：有床先睡、tier2 照明基地工作、tier3 有限夜行、不足封洞。

## 初學者常規開局（2026-12-14 BEGINNER_VIDEO_OPENING_V1）
節奏：石工具→身上4熟食→順路羊床/小庇護→箱子→小基地牆門照明→完整8+16食物庫存→分批挖鐵存箱。床工作台熔爐箱子火把聚落先功能後擴建；無羊不夜間找羊，貧瘠出生地白天換生活圈，死亡先簡化重建不遠距撿屍重走失敗路線。來源：The Count、Trail & Error Dad、MrBini、Minecraft.net 首日/首夜與常規三日攻略，詳見 beginner-video-opening/report-2026-12-14.md；不抄逐字稿。

## 洞穴露天礦與塌方水流危害（2026-12-14 15:58 攻略搜尋）
對照現況：白天 tod6575 但地下暗處（localDark/spawnableHere）、hp18 food13、無熟食、石工具齊、附近露天煤（29,59-60,812）與鐵（2,62-63,802）、佇列 collectFood→farmStart→animalPen、成就7/105（smelt_iron 已解）。
已寫入 遊戲 VM knowledge.json humanTechniques 29類252條→30類263條（新增 caveOreHazards 類，importedAt=2026-12-14-guide1558，備份 knowledge.json.bak-guide-20261214-1558；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **白天地下光0照樣刷怪**：tod 白天不代表暗洞安全，先照明/封段再挖，身後未照明岔路封2格高勝過全照明。
- **露天礦短挖門檻**：無熟食/food<14 只挖出口照明區視線內露天礦、約2分鐘時間盒，挖完回地表補食物；食物未過門檻不開洞穴遠征。
- **煤團跟挖**：煤團可達37顆、露天生成減半往牆內跟挖1-2格；1煤=4火把/燒8份，早期約16煤即停。
- **沙礫火把法**：柱下放火把整柱碎成掉落物；被埋橫挖不向上挖，窒息1HP/0.5秒；洞穴套件加石鏟。
- **滴水預警**：天花板滴藍=上方水、滴紅=上方岩漿，不挖正上方改側挖備封堵。
- **含水層停水線**：淹水通道先確認退路再繞/橋/封源；水邊礦下方墊平台接掉落，防沖走/沖進岩漿。
- **鐘乳石雙向致命**：上方整串掉落約6HP/格上限40HP，不站正下方挖支撐；落石筍墜距加倍、約11格致命，鋪平路再走。
- **大洞室/撤退**：先照明周邊封岔路一次清一分支、崖邊護欄潛行；火把<8/熟食完/生鐵夠下一批/hp<15 即沿主道撤退冶煉存箱。
來源：https://Minecraft.wiki/w/Tutorials/Exploring_caverns 、https://minecraft.wiki/w/Coal_Ore 、https://Minecraft.wiki/w/Pointed_Dripstone?oldid=3787024 、https://minespecs.com/blog/common-beginner-mistakes/ 、https://www.cloudspress.com/minecraft-caves-guide-types-dangers-and-best-finds/

## 雨天作業與早期遠程/梯子交通（2026-12-14 16:58 攻略搜尋）
對照現況：白天雨天 tod6496、hp20 food19、石工具齊、背包燧石1/礫石1/圓石29、無熟食無床無火把、附近煤(33-35,64,875)與鐵(29-30,58-59,885-886)、成就7/105（state 成就讀取錯誤顯示0，以先前7為準）。
已寫入 遊戲 VM knowledge.json humanTechniques 30類263條→31類274條（新增 rainBowLadder 類，importedAt=2026-12-14-guide1658，備份 knowledge.json.bak-guide-20261214-1658；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **普通雨≠雷雨**：白天雨光照約12地表不新刷怪可近基地作業；殭屍骷髏雨中不燒、溺屍雨天可上岸追人、刷怪 tod12969 較早。耕地自動濕潤、釣魚較快、營火雨中不熄、終界使者淋雨扣血亂傳不追打。
- **燧石/線分配**：1燧石先保留（箭4支/製箭台需2顆且要有村民/打火石下界階段）；礫石10%掉燧石可重放重挖。線先留弓（3線+3木棍，蜘蛛0-2線平均1約打3隻），之後才釣竿/腳手架。
- **箭經濟與弓**：1燧石+1棍+1羽毛=4箭，骷髏掉箭0-2、自己空箭可撿回；滿拉1秒6-11傷平均約9、快放1傷浪費，拉弓移速變潛行。製箭師32木棍=1綠寶石、1綠寶石=16箭，村莊可達時買箭勝自製（交易白名單未擴充只記座標）。
- **梯子交通**：7木棍=3梯子貼實心側面、1x1井可爬、井口同向地板門可爬可擋怪；不直挖開井、先階梯確認下方，bot 爬梯未實測前保留階梯備用。階梯探索露礦、梯子固定通勤、腳手架臨時建築。
- **順序**：無熟食/床/火把時雨天先煤→火把、食物、床，弓是盾與食物達標後順路收益。
來源：https://minecraft.wiki/w/Rain 、https://minecraft.wiki/w/Bow 、https://minecraft.wiki/w/Flint 、https://minecraft.wiki/w/Ladder 、https://champbop.com/minecraft/fletcher-villager-trades-in-minecraft/

## 木斧例外/豬隻與橡樹苗（2026-12-14 17:58 攻略搜尋）
對照現況：白天雨天 tod6574、hp20 food20 飽和3、僅木鎬、背包白樺原木5/木板6/木棍11/泥土7/箱子1/橡樹苗1、無熟食無床無火把、附近豬5.2格（共3隻）雞22.9格羊40格、鐵礦(-22,66,919)煤礦(-33,80,906)、目標獵豬佇列 collectFood→mineStone→craftChain、成就7/105。
已寫入 遊戲 VM knowledge.json humanTechniques 31類274條→32類285條（新增 woodenWeaponPigOak 類，importedAt=2026-12-14-guide1758，備份 knowledge.json.bak-guide-20261214-1758；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **木斧例外**：只做木鎬原則的例外——無石武器、獵物≤16格、木板≥3+木棍≥2+工作台可達，先做木斧（7傷/1.25秒，豬10HP兩下，兼砍樹）；不做木劍（4傷三下+橫掃驚群）。徒手1傷/木鎬2傷狩獵必丟獵物又耗鎬耐久。
- **豬價值**：掉1–3生豬排，熟豬排8/12.8頂級；附近3隻最多獵1隻留2種畜。豬只認胡蘿蔔/馬鈴薯/甜菜根（約6格跟隨、>10格跟丟、毒馬鈴薯不可餵），無作物引不走只能船陷阱/記座標。
- **橡樹苗**：基地旁草/泥土種下，光照≥9、上方5格3x3淨空、間距4–5格；橡木葉5%樹苗0.5%蘋果，白樺無蘋果但好砍，砍一補一。骨粉催苗45%/階段，優先小麥。
- **順序**：木斧獵豬→3圓石石鎬→煤火把/鐵（木鎬挖鐵不掉落先記座標）；雨天下午 tod≥9000 不開新探索，營火雨中不熄煮豬排。
來源：https://minecraft.wiki/w/Wooden_Axe 、https://gamerespawned.com/blog/what-do-pigs-eat/ 、https://www.minerank.com/blog/pig-breeding 、https://champbop.com/minecraft/how-to-build-a-tree-farm-in-minecraft/ 、https://www.minepedia.app/farms/tree-farm/

## 蜘蛛線與牛麥（2026-12-14 18:58 攻略搜尋）
對照現況：白天 tod6710、hp20 food14、石工具齊、麥種4/石鋤/橡樹苗2、無熟食無床無火把無鐵、附近牛17格蜘蛛13格、崖下鐵煤、佇列 organizeInventory→explore（找羊）→collectFood→mineIron、成就7/105。
已寫入 遊戲 VM knowledge.json humanTechniques 32類285條→33類296條（新增 spiderStringCowWheat 類，importedAt=2026-12-14-guide1858，備份 knowledge.json.bak-guide-20261214-1858；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **蜘蛛看光照**：>=12中立、<=11敵對16格追擊，白天不燒、黃昏轉敵對，床邊白天蜘蛛入夜前處理；主動打會反擊，16HP石劍4下/石斧2下，hp>=15平坦才打。
- **線不是床捷徑**：掉0-2平均1，4線=1白羊毛、床需12線約12隻；線優先弓3>釣竿2>羊毛，蜘蛛眼留釀造不吃。蜘蛛爬牆鑽1格縫，牆頂加外凸lip、封洞封頂。
- **牛麥分辨**：牛掉牛肉1-3/皮革0-2，熟牛排頂級、皮革留書；只認小麥不認麥種（6格跟隨/10格跟丟），只有種子不能引牛繁殖。牛奶需3鐵桶、清狀態不回飽食，盾鐵鎬後。
- **就地小田**：麥種+鋤+水4格內濕潤+光照>=9，種基地/回程旁解plant_seed，遠處野田未載入不長；成熟1小麥+1-4種子、3小麥=麵包、補種留種、跳踩踩壞耕地、雨不濕潤。
- **下午順序**：tod6700 food14無熟食床火把時先獵牛+挖煤火把再換區找羊，explore排collectFood/mineCoal後，tod>=9000停探索，崖下礦階梯下降先煤後鐵第一鐵盾。
來源：https://minecraft.wiki/w/Spider 、https://minecraft.wiki/w/Cow 、https://Minecraft.wiki/w/Crop_growth

## 低飢餓與水坑脫困（2026-12-14 19:58 攻略搜尋）
對照現況：白天 tod6767→8307、hp18 food3 飽和0、無熟食、小麥1/麥種7、石工具齊、泥土13/木板11/船1/門1/熔爐1、剛困水坑 all-directions-fluid、佇列 starterBase→collectFood→farmCycle→animalPen、成就8/105（plant_seed 已解）。
已寫入 遊戲 VM knowledge.json humanTechniques 33類296條→34類307條（新增 lowHungerWaterPit 類，importedAt=2026-12-14-guide1958，備份 knowledge.json.bak-guide-20261214-1958；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **food=3 不是瀕死**：<=6 不能疾跑、<18 不回血、>0 不餓死；走路/潛行不增加疲勞，平地走回基地幾乎不掉飽食。疲勞換算每4.0扣1：游泳400格、跳躍80次、挖方塊800塊、攻擊/受傷40次、疾跑40格——低飽食避戰鬥受傷，游泳墊方塊脫困很便宜。
- **補給兩段**：先+4到7恢復疾跑，再+15到18回血；麵包5/6只到8、熟牛排8/12.8兩份到19。小麥/麥種不能吃，3小麥=1麵包；只有小麥1時 farmCycle 須田裡>=2株成熟才優先，否則 collectFood 在 starterBase/animalPen 前。
- **水坑脫困**：實心方塊取代水，泥土填腳下前方做台階逐格上岸、木板保留；船放水面渡河不耗飽食、坑太小先填土；門（Java）水下形成呼吸空間但不能爬。
- **橋接食物**：乾海帶1/0.6、0.8秒最快，吃4片到7；蘑菇湯6/7.2（碗+紅棕蘑菇）一碗到9；甜莓/螢光莓2/0.4，莓叢移動每0.5秒傷1HP站外採。
- **下午順序**：food3無熟食距庇護58格刷怪約5分鐘，collectFood→回庇護封洞，starterBase/animalPen/explore 延後；找不到食物進庇護等天亮，food停3不餓死，不夜間低飽食找羊找礦。
來源：https://minecraft.wiki/w/Tutorials/Hunger_Management 、https://minecraft.wiki/w/Dried_Kelp 、https://minecraft.wiki/w/Berry_bush 、https://minecraft.wiki/w/Tutorials/Underwater_Home

## 露天礦接近幾何與站位（2026-12-14 20:58 攻略搜尋）
對照現況：白天 tod6067、hp20 food17、石工具齊、無熟食無床無火把無鐵、背包木板9/木棍7/熔爐1、挖煤 (24,66,851) 被擋路石 (25,66,852) 卡視線反覆清障失敗、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 34類307條→35類318條（新增 oreApproachGeometry 類，importedAt=2026-12-14-guide2058，備份 knowledge.json.bak-guide-20261214-2058；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **挖掘距離4.5格從眼睛算**：最佳站位水平2-3格、礦在腳高到頭高；貼崖仰挖易被凸出方塊擋視線，先退1-2格或橫移斜角。
- **視線第一命中才是目標**：準星先打到擋路石，挖礦必失敗；挖掉擋路方塊當接近通道（1寬2高、先頭高後腳高）或橫移1格，同站位失敗2次強制換站位，禁止原地重試。
- **高礦墊柱不跳挖**：礦高出腳2格以上泥土/圓石墊1-2格，挖完挖腳下逐格下降；地板礦站相鄰格側挖、天花板礦站側邊斜挖，不站正上/正下方。
- **崖壁接物平台**：礦脈下方貼牆放1塊接掉落物、先挖最下層；掉崖下記座標不跳撿。
- **煤不等幸運**：木鎬可挖、1煤+0-2經驗，缺火把挖4煤=16火把先做先插；牆內跟挖早期只深2格。
- **失敗換目標**：同座標失敗2-3次冷卻90秒，改另一顆露天礦或砍原木燒木炭備援；腳手架（竹+線）後期才做，早期墊高用泥土圓石常備32。
來源：https://minecraft.wiki/w/Mined 、https://minecraft.fandom.com/wiki/Tutorials/Pillar_jumping 、https://minecraft.wiki/w/Coal_Ore 、https://blog.curseforge.com/how-to-make-scaffolding-in-minecraft/

## 小麥骨粉麵包與白天苦力怕/半磚路（2026-12-14 21:58 攻略搜尋）
對照現況：白天 tod6724、hp20 food10 飽和0.8、石工具齊、小麥2/麥種4/骨頭1/箭2、火把8、圓石135、無熟食無床可達、苦力怕19.4格、佇列 collectFood→farmCycle→animalPen→chestStore、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 35類318條→36類329條（新增 wheatBoneBreadCreeperPath 類，importedAt=2026-12-14-guide2158，備份 knowledge.json.bak-guide-20261214-2158；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **即時麵包**：小麥2差1株、骨頭1=3骨粉；骨粉每次推進2–5階段（共7），平均約2.4份催熟1株，3份通常夠但最低2+2+2=6不保證；逐份用在階段最高株、成熟立刻停，不平均灑幼苗。
- **收割/分配**：只收階段7金黃（未熟只掉種子），成熟1小麥+1–4種子立刻補種；3小麥麵包優先、留4繁殖、9小麥乾草捆只是壓縮儲存。
- **麵包時機**：5/6，food10吃1個到15不回血；hp滿留到food15吃剛好20，或2個連吃；hp<15且food<18立刻吃。
- **堆肥閉環**：麥種30%約21顆=1骨粉，保留4顆外盈餘才堆；小麥65%但能吃不堆；骨頭直接合3骨粉不堆肥。
- **白天苦力怕**：不怕日光、偵測16格、3格1.5秒引信；19格外不主動走進，先繞路；引離農田箱床到空地再打，石劍4下/石斧3下每下後退>3格；火藥0–2中後期才用，無甲不專程；貓6格嚇退，食物盈餘才馴服守門。
- **圓石半磚路**：3圓石=6半磚，基地–農場–箱子鋪1寬下半磚不用跳、下半磚不刷怪（上半/雙層會刷）；土徑只標記不加速、火把插路邊；goto失敗2次分段中繼16–24格。
來源：https://minecraft.wiki/w/Bone_meal 、https://minecraft.wiki/w/Crop_farm 、https://minecraft.wiki/w/Composter?oldid=3856382 、https://minecraft.pl/en/wiki/mobs/creeper 、https://minecraft.wiki/w/Tutorial:Spawn-proofing 、https://minecraft.wiki/w/Slab

## 白天地下脫困與骷髏視線/門封口（2026-12-14 22:58 攻略搜尋）
對照現況：白天 tod2439 但地下封閉 localDark、hp20 food17、石工具齊、橡木門3/泥土19/副手圓石11、無熟食無床無火把、骷髏14.3格在下方、下方露天煤(29,60,897)鐵(30,59,886)、佇列 collectFood→farmCycle→animalPen、成就8/105、死亡50。
已寫入 遊戲 VM knowledge.json humanTechniques 36類329條→37類340條（新增 enclosedEscapeSkeletonDoor 類，importedAt=2026-12-14-guide2258，備份 knowledge.json.bak-guide-20261214-2258；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **白天地下暗≠夜晚**：tod 白天 skyLight=0 不等天亮、不排 collectFood 空轉，脫困插隊佇列，食物任務到地表才做。
- **斜階梯上挖**：1寬2高前進1上升1、先挖頭高格，不直挖頭頂（沙礫窒息/水岩漿灌）；沙礫柱退後讓它落下、被埋橫挖；滴藍水/滴紅岩漿停挖橫移；朝基地/原木方向，不朝敵對水聲。
- **骷髏視線**：偵測16格、15格有視線射擊、牆斷視線即安全；拉弓1秒+等2秒（困難1秒）間隔約3/2秒、箭1–5傷；無盾不直線衝、斜向橫移或換掩體；4格內後退邊射、石劍4下。白天無頭盔骷髏躲陰影不追地表，脫困即脫戰，不為骨頭下洞。
- **下方煤鐵先記座標**：無火把無熟食不下去挖，先地表補食物火把再回來短挖，第一鐵盾優先。
- **橡木門**：放實心頂面佔2格、殭屍骷髏不能開、村民可開；困難殭屍破木門，夜間門內堵圓石；常進出礦道口裝門、長期封存實心封2格（門格仍可刷怪）、壓力板只放內側；出口探頭掃苦力怕/陰影怪、標記封口記座標。
來源：https://guide.astroworldmc.com/how-to-fight-skeletons 、https://minecraft.wiki/w/Tutorials/Exploring_caves 、https://minecraft.fandom.com/wiki/Door 、https://minespecs.com/blog/common-beginner-mistakes/

## 殭屍偵測增援與煤鐵批次（2026-12-14 23:58 攻略搜尋）
對照現況：白天 tod6319 地下暗處 Y58、hp20 food20 飽和5、煤2/木棍5/木板1/原木1、無火把無熟食無床、煤礦1-2格鐵礦約10格、殭屍22.3格在下方Y45、佇列 mineStone→collectFood、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 37類340條→38類351條（新增 zombieCaveIronBatch 類，importedAt=2026-12-14-guide2358，備份 knowledge.json.bak-guide-20261214-2358；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **殭屍偵測35格**（視線內，吼聲只16格）：22格外已可能鎖定，斷視線/封2格高才脫鎖。
- **增援兩層**：全難度受傷呼叫同類；困難額外0-10%生成新殭屍（7-40格外），洞裡先封岔路再打。
- **下數**：20HP+2甲，石劍約5下/石斧3下；嬰兒殭屍5%、1.5倍速、鑽1格縫，封洞封滿2格。
- **煤2分配**：1煤+1棍2x2合4火把立刻照明，另1煤留燃料燒8份；熔爐8圓石先做，生鐵湊4一批（盾1+鐵鎬3）。
- **盾缺口在木板**：盾需6木板，身上木板1+原木1=5差1，挖鐵前先砍1原木；木棍留2鐵鎬1火把。
- **撤退點**：生鐵4/火把<4/殭屍<15格即撤退冶煉，滿food地下只做短批次不深探。
來源：https://guide.astroworldmc.com/how-to-beat-a-zombie 、https://chunkscan.com/zombies 、https://minecraft.wiki/w/Tutorial:Mining 、https://minecraft.wiki/w/Coal 、https://minecraft.wiki/w/Torch

## 盈餘材料分配與停止採集（2026-12-15 00:58 攻略搜尋）
對照現況：白天 tod6160、hp17 food8、僅木鎬、橡木板13+白樺板4+木棍14+泥土43+白樺樹苗2、無熟食無火把、附近煤(5,65,849)鐵(15,62,853)工作台熔爐、佇列 mineStone→craftChain→collectFood、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 38類351條→39類362條（新增 surplusInventoryBudget 類，importedAt=2026-12-15-guide0058，備份 knowledge.json.bak-guide-20261215-0058；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **停採集門檻**：木板≥12+木棍≥10+僅木鎬時瓶頸是圓石，停砍樹/轉板/做棍，時間投圓石/煤/食物三缺口。
- **木板17分配**：鎖盾6（可混種）+床3=9不可動；剩8二選一船5同種或門6同種=3扇；已有箱子不做新箱。白樺4優先進盾混種，保留橡木同種整批給船/門。
- **木棍14分配**：石工具5+火把4+鐵鎬預留2+備用3；木棍燃料只燒0.5份最差，盈餘留梯子/柵欄不燒。
- **圓石目標8**：石鎬3+石斧3+石劍2；附近有熔爐不做第二台省8圓石；木鎬只挖前3顆換石鎬，退役木鎬備用/燃料燒1份。
- **工作站重用**：16格內有工作台/熔爐/箱子直接用不新做，散落工作站記座標當野外補給點不拆。
- **泥土43**：常備32墊高封洞搭橋、超額11存箱；泥土無重力最佳腳手架但不做長期牆（怕炸）。
- **白樺樹苗2**：不燒（0.5份）不堆肥（30%），種基地旁光照≥9間距4-5格，砍一補一。
- **順序/時間盒**：tod6160距刷怪約5.8分鐘，挖石2分→挖煤火把1分→狩獵煮食2分→回庇護預留1分；food8先石工具再狩獵，鐵礦記座標食物火把齊再挖。
來源：http://minespecs.com/blog/essential-crafting-recipes/ 、https://minecraft.wiki/w/Stick 、https://minecraft.wiki/w/Shield#Ominous 、https://minecraft.1337wiki.com/dirt/ 、https://www.minecraft.net/en-us/article/taking-inventory--sapling

## 砍樹幾何與同種批量（2026-12-15 01:58 攻略搜尋）
對照現況：白天 tod約6125、hp20 food20、空背包重生、gatherWood 反覆 goto 失敗（目標原木在 y76、bot 在 y70）、craftChain 因混種木板不足4同種卡住、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 39類362條→40類373條（新增 treeChopGeometry 類，importedAt=2026-12-15-guide0158，備份 knowledge.json.bak-guide-20261215-0158；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **goto 目標設樹幹旁地面**：不設 y+4 以上原木格（pathfinder 爬樹冠必失敗）；站距樹幹1格、砍腳高到頭高段。
- **最低格往上砍**：白樺高5–7格、底部2–3列無葉先砍，再站樹樁/墊泥土逐格上升；清障只挖擋視線1–2片葉。
- **同種批量**：工作台4/船5/門6木板須同種，空背包鎖單一樹種連砍4–6根再合成；1原木=4板，一棵白樺20–28板夠工作台+木鎬+盾預留，砍滿一棵即停進石器。
- **樹葉衰減不手清**：距原木>6格自動衰減，掉落率同手挖（樹苗5%、木棍2%、橡木蘋果0.5%）；漏砍一根原木周圍6格葉永不衰減，須砍完整棵。一棵白樺50–60片葉期望2–3樹苗。
- **墊高/倒木/安全**：頂段泥土墊柱邊墊邊砍、不跳砍不站葉上；橫躺倒木5–8格零清障優先；砍樹背對開闊地掃敵對、黃昏不砍。
- **工具節奏/換樹**：徒手3秒/木斧1.5/石斧0.75秒，先升級再批量、不用鎬砍樹；同棵 goto 失敗2次換平地樹不重試。
來源：https://minecraft.fandom.com/wiki/Birch_tree 、https://minecraft.fandom.com/wiki/Leaves 、https://minecraft.1337wiki.com/saplings/

## 手持火把不發光/銅用途/箱子錨點（2026-12-15 02:58 攻略搜尋）
對照現況：白天 tod8531 但地下 localDark blockLight=0、hp20 food11、石工具齊、副手火把35、煤2、圓石60、原銅18、無熟食無床、殭屍13.2格在下方、鐵礦附近、chestStore 連敗錨點失效、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 40類373條→41類384條（新增 copperTorchChestAnchor 類，importedAt=2026-12-15-guide0258，備份 knowledge.json.bak-guide-20261215-0258；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **原版手持火把不發光**：Java 原版無動態光照，主/副手或掉落火把都不產生方塊光，放置才光14；副手35支但 blockLight=0 即證據，價值只是隨手可插。暗處邊走邊插、每10–12格補1支，插完驗證 blockLight>0，牆面插不擋路。
- **銅非鐵替代**：1.21.4 銅不能做工具武器盔甲（銅工具是1.21.9+，勿套新版攻略），不能做盾/鐵鎬/水桶；原銅18只順燒存箱、9錠=1銅塊剛好2塊，不佔快捷欄不專程燒。早期實用只有避雷針3錠、銅門6錠=3扇、望遠鏡2錠+紫水晶（後期）。
- **箱子開啟**：上方實心不透明方塊擋開箱，下半磚/樓梯/玻璃/冰/另一箱子 Java 可；雙箱同Y同朝向合併54格，潛行放保持單箱。
- **錨點先驗證**：chestStore 到達後箱子不存在＝錨點失效，先查座標方塊、掃附近現存箱更新錨點，找不到做新箱放庇護旁；失敗2次換錨點，禁止反覆 goto 失效座標。存箱留石工具/火把16/食物/封洞32，盈餘圓石原銅建材存箱。
- **地下順序**：food11 hp20 先插火把確認殭屍退路，短挖視線內露天鐵湊4一批或回地表狩獵二選一，時間盒約2分鐘。
來源：https://stealthygaming.com/turn-on-dynamic-lighting-minecraft/ 、https://beebom.com/minecraft-copper/ 、https://minecraft.wiki/w/Chest#Large_Chest

## 2x2背包合成與工作台攜帶（2026-12-15 03:58 攻略搜尋）
對照現況：白天 tod約8400、hp20 food20、石斧石鎬、煤2/木棍6/火把8/圓石17、無熟食無床、附近煤鐵與散落工作台熔爐、craftChain 反覆 goto 工作台失敗、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 41類384條→42類395條（新增 inventoryCraftingTable 類，importedAt=2026-12-15-guide0358，備份 knowledge.json.bak-guide-20261215-0358；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **先分尺寸**：背包2x2隨地可做原木→木板、木棍、火把、工作台本身；石劍/石鎬/熔爐/箱子/床/船/門/盾/麵包寬或高=3才需工作台3x3。craftChain 失敗先查配方尺寸，不把所有合成都 goto 工作台。
- **立即收益**：煤2+棍6原地2批火把+8=16達門檻，剩棍4，不等工作台。
- **工作台可攜帶**：4木板（可混種）合成、斧拆回收必掉落；goto失敗2次原地新做（1原木=1台），舊台留補給點。熔爐回收須用鎬、先取爐內物。
- **其他2x2**：剪刀鐵2對角、打火石鐵+燧石、碗木板3得4、拉桿、按鈕、工具合併。混種可：工作台/木棍/床/盾；須同種：船/門/箱子/半磚。
來源：https://minecraft.wiki/w/Crafting 、https://minecraft.wiki/w/Tutorials/Your_first_10_minutes 、https://minecraft.fandom.com/wiki/2%C3%972_grid

## 回血成本精算與軟著陸（2026-12-15 04:58 攻略搜尋）
對照現況：白天 tod約7800、hp2.3（剛從20單次掉約17.7）food15 飽和0、無食物無床、石工具齊、火把14煤2、collectFood 連敗、chestStore 在低血跑377秒、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 42類395條→43類406條（新增 regenMathSoftLanding 類，importedAt=2026-12-15-guide0458，備份 knowledge.json.bak-guide-20261215-0458；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **回血成本**：每回1HP耗6疲勞=平均1.5點飽和+飽食；一份食物回血量≈(飽食-17+飽和)/1.5。food15吃熟牛排約回10HP、麵包/熟鱈魚約6HP、蘋果約2-3HP。
- **生食陷阱**：生雞/生鱈魚/生羊肉2點從food15只到17不觸發回血；生牛/生豬3點剛到18只回1-2HP。生肉先煮，腐肉淨回約1HP墊底，蜘蛛眼低血不吃，金蘋果/蜂蜜瓶滿飽食可吃作急救。
- **長任務中斷**：hp<8中斷整理/存箱/農耕，eat無食物是死佇列立刻換huntFood/cookFood；hp>=15或food>=18回血中才恢復主線。
- **無動物換區**：被動上限10、400tick一試、草方塊光照>=9、24-128格、永不消失佔滿上限；基地附近連敗2次朝新草原直線換區塊，不原地等。
- **軟著陸預鋪**：水/蛛網/細雪/黏液/甜莓叢/鷹架潛行免傷，乾草捆/蜂蜜塊x0.2，床墜距減半，梯子藤蔓重置；不靠MLG，農場基地落點預鋪、崖邊潛行圍欄。hp2.3硬地最多跌5格、乾草捆17格、床11格；鐘乳石墜距+2.5傷害加倍避開；甜莓叢落入靜止先清叢，移動每0.5秒傷1HP。
來源：https://minecraft.wiki/w/Tutorials/Hunger_Management 、https://minecraft.wiki/w/Food#Starvation 、https://minecraft.wiki/w/Water_Bucket_Clutch 、https://guide.astroworldmc.com/how-mob-spawning-works-minecraft

## 白天殭屍燃燒與低血脫戰（2026-12-15 05:58 攻略搜尋）
對照現況：白天 tod約6535、hp2.3 food10、殭屍約10.7格逼近、床約3格、無食物、石工具齊、火把14煤2、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 43類406條→44類417條（新增 zombieDaylightEscape 類，importedAt=2026-12-15-guide0558，備份 knowledge.json.bak-guide-20261215-0558；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **白天不燒三查**：頭盔（日光磨損破裂才燒）/陰影/水中，雨與細雪滅火，屍殼永不燒；白天殭屍不假設自燃，引到開闊陽光拉距8格以上，燃燒中仍會攻擊。
- **速度**：走路4.317/疾跑5.612/疾跑跳7.127格/秒，成年殭屍約走路速平地疾跑可甩，嬰兒殭屍更快須墊高封門；food>6才疾跑，拉開16格改走路保留儲備。
- **墊高2格**防成年殭屍近戰（防不了骷髏/苦力怕/蜘蛛），逐格挖下；**門抬高1格**殭屍搆不到打不破，柵欄門同理。
- **撿裝備永久化**：殭屍撿劍甲工具後不消失還可能拿武器打人，回收先看它手上裝備，逃跑不丟貴重物。
- **消失圈**：>128格立即消失、32–128格30秒後每tick 1/800、32格內不消失；基地旁殭屍跑遠回來多半已消失。
- **掉落精算**：稀有總2.5%三選一（鐵/胡蘿蔔/馬鈴薯各約0.83%，須玩家擊殺，燒死只掉腐肉0–2），不為種源刷殭屍；入水頭沉30+15秒轉溺屍，引水不是脫戰。
來源：https://www.minepedia.app/mobs/zombie/ 、https://minecraft.wiki/w/Zombie#Leader 、https://www.mc-mod.net/the-real-reason-certain-mobs-despawn-unexpectedly/ 、https://minecraft.wiki/w/Step

## 崖壁鐵煤批次與第一鐵精算（2026-12-15 06:58 攻略搜尋）
對照現況：白天 tod約6685、hp20 food20、石工具齊、熟豬排1、副手火把8、木板1木棍0、圓石21、附近鐵礦3與煤礦3同在Y64崖面、無床無鐵、佇列 collectFood→farmCycle→animalPen→gatherWood、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 44類417條→45類428條（新增 cliffIronCoalBatch 類，importedAt=2026-12-15-guide0658，備份 knowledge.json.bak-guide-20261215-0658；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **Y64鐵只是小礦團**：主批次Y-24–56峰值16、高山批次Y80+、小批次Y-64–72均勻（礦團0–5塊）；Y64見3塊多半是整團大半，牆內跟挖1–2格就停，不開隧道湊鐵鎬，量產鐵下Y16。
- **煤跟挖價值相反**：煤團可達37塊且露天煤50%被移除，牆後可能更多；同崖先挖煤到總煤約4（燃料+火把+備用）再挖鐵，兩者都用石鎬並驗證背包增量。
- **木板木棍缺口**：木板1木棍0，砍2原木=8木板共9：盾6、2板做4棍（鐵鎬2+備用2）、剩1；冶煉背景進行同時砍樹。
- **生鐵分配**：≥4盾+鐵鎬；=3先盾剩2保留等第4顆（有同色羊無床才改剪刀）；≤2只做盾。不湊批等待，1煤直接開燒3–4生鐵，盾早到手勝省燃料。
- **崖壁回收/副手/時間盒**：礦下墊接物台、離開掃崖底；盾做好副手火把換盾；批次上限2分鐘，tod≥10500或敵對<16格停跟挖回庇護。
來源：https://theseedmap.com/find/iron/ 、https://minecraft.fandom.com/wiki/Iron_ore 、https://theminecraftwiki.com/wiki/coal-ore/ 、https://www.howtocraft.net/minecraft/shield

## 柱頂下降與廢石建材/黃昏回程（2026-12-15 07:58 攻略搜尋）
對照現況：白天 tod約8440（距日落約178秒）、hp20 food20、y77柱頂、殭屍下方17格、無熟食無床、木板2、花崗岩9+安山岩12、樹苗6、explore 連敗、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 45類428條→46類439條（新增 pillarDescentJunkStone 類，importedAt=2026-12-15-guide0758，備份 knowledge.json.bak-guide-20261215-0758；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **柱頂先下降再探索**：遠處地面 goto 假成功，逐格挖腳下或落差≤3 跳下，落地才排地面任務；tod≥8000 停新探索回庇護。
- **背對殭屍側下降**：偵測35格、陰影不燒，落地直回庇護不回頭打；蝙蝠=暗洞指標無害。
- **廢石建材**：花崗岩/安山岩只裝飾，優先墊柱封洞消耗，圓石保留；切石機 Java 需1鐵+3石頭、變體不能替代配方，鐵甲後或村莊拿現成。
- **鷹架後期**：6竹+1線=6，跳升潛降、水平6格、打底整柱回收，頂上潛行會穿下；線先留弓，bot 未實測不採用。
- **樹苗種庇護旁**不全帶身上；滿飽食夜晚封洞靜止不耗飢餓，天亮先挖近庇護煤→補木板→狩獵→崖下鐵湊盾。
來源：https://guide.astroworldmc.com/how-to-make-scaffolding 、https://minecraft.fandom.com/wiki/Granite 、https://minecraft.fandom.com/wiki/Andesite 、https://guide.astroworldmc.com/how-to-defend-your-base-from-mobs

## 掠奪者巡邏隊迴避與不祥之瓶（2026-12-15 08:58 攻略搜尋）
對照現況：白天 tod6941 但地下封閉 localDark、hp11.7 food16、無熟食無盾無甲無火把、骨頭2箭2、骷髏5.6格、掠奪者3名13–15格在地表、佇列 collectFood→farmCycle→animalPen→gatherWood、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 46類439條→47類450條（新增 pillagerPatrolAvoid 類，importedAt=2026-12-15-guide0858，備份 knowledge.json.bak-guide-20261215-0858；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **白天威脅**：世界5.5遊戲日後每10–11分鐘20%機率在24–48格外生成1–5名（1名隊長戴不祥旗幟），方塊光≤8即可、不看天空光、不日光燃燒，等天亮不消失；庇護周邊方塊光≥9防生成點但擋不住走過來的巡邏隊。
- **10格挑釁線**：平時跟隨隊長遊蕩只盯人看，接近10格內或先攻擊才裝弩追擊（追擊可達64格）；13–15格外不朝它走，封門等遊蕩離開或選背對出口，斷視線脫戰。
- **火力精算**：24HP、每3秒1箭、射程約8格、偵測32格、箭傷普通3–5/困難5–7HP；3名一輪9–21HP，hp11.7無甲無盾一兩輪致死，石劍5下/石斧3下才殺1名。打1名警示全隊、誤傷同伴不內鬥；盾完全擋弩箭，盾+hp≥15才逐一引掩體後打。
- **隊長掉瓶不詛咒（1.21.4）**：必掉不祥旗幟+不祥之瓶（I–V隨機），不直接給不祥之兆；瓶存箱不喝，喝了100分鐘不祥之兆、進村30秒後襲擊，等鐵甲附魔齊全專程打襲擊拿村莊英雄折扣才喝。
- **掉落時機**：箭0–2、弩8.5%（免線遠程來源，期望約12名1把），無盾低血不為掉落打；Java巡邏者不掉綠寶石。巡邏隊也打村民/流浪商人，逃跑不引向村莊農場。
- **消失/等待**：>128格立即消失、32–128隨機、32格內不消失；被堵門封門等遊蕩或背對出口走遠再回。弩射465次損壞變被動但不切實際；水中仍射弩，跳水不躲弩。
- **當前順序**：不朝巡邏隊開門→等離開或背對出口→覓食補food18回血→挖煤火把照明周邊→湊鐵做盾後才打巡邏隊；collectFood goto 朝巡邏隊會踩10格挑釁線，排程先查掠奪者距離方位。
來源：https://minecraft.wiki/w/Patrol 、https://minecraft.fandom.com/wiki/Pillager 、https://minecraft.fandom.com/wiki/Patrol

## 圓石批次精算與苦力怕爆炸掩體（2026-12-15 09:58 攻略搜尋）
對照現況：白天 tod6948 但地下暗處、hp20 food20、僅木鎬、木板9（橡木4+白樺5）+橡木原木2+木棍7+泥土1、無熟食無火把無床、苦力怕2隻在下方20–23格、附近煤與鐵、佇列 mineStone 目標11→craftChain→collectFood、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 47類450條→48類461條（新增 cobbleBatchCreeperCover 類，importedAt=2026-12-15-guide0958，備份 knowledge.json.bak-guide-20261215-0958；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **先挖3顆升級**：木鎬耐久59速度2倍（石頭1.15秒/圓石1.5秒），石鎬耐久131速度4倍（石頭0.6/圓石0.75/煤鐵1.15秒）；mineStone 目標11 先挖3做石鎬，剩8用石鎬挖。
- **圓石11精算**：石鎬3+石斧3+石劍2=8，剩3常備；背包附近無熔爐時總目標16（+熔爐8），停挖前先確認熔爐。圓石/鵝卵深板岩/黑石做石工具與熔爐可混用。
- **木棍7/木板9**：棍子工具5+剩2（火把優先於鐵鎬預留）；木板鎖盾6+床3，橡木原木2保留燒木炭/補棍。
- **苦力怕20格外未鎖定**：偵測16格需視線，挖掘聲不吸引；不朝其下降，<16格停挖撤退，不等3格1.5秒引信。
- **爆炸精算/掩體**：威力3、傷害半徑約6格、普通貼身最高約43HP滿血必死；拉開7格或斷視線取消引信，逃跑不往崖邊（擊退墜落）。爆炸抗性圓石6>木板3>泥土0.5，封洞封樓梯用圓石，庇護牆下層圓石、床箱不貼外牆。
- **雙苦力怕/站位**：無盾無甲不打（石劍4下），第一隻爆炸擊退地形破壞會推向第二隻；崖面挖礦不站薄層懸空、地板礦側挖，先煤火把照明再挖鐵。
- **斧劍分工/經驗**：石斧9傷狩獵砍樹優先於石劍5傷橫掃；挖煤0–2經驗順路攢，死亡經驗掉落上限100點。
來源：https://zolth.com/minecraft/creeper/ 、https://www.minecraftmaps.com/tools/explosion-calculator 、https://minecraft.pl/en/wiki/items/pickaxe 、https://minecraft.wiki/w/Cobbled_Deepslate?mobileaction=toggle_view_mobile

## 無床先蓋殼與狼保鑣（2026-12-15 10:58 攻略搜尋）
對照現況：白天 tod約7238、hp12.3 food11、石工具齊、圓石40/泥土12/白樺木板5/木棍10/火把4、無熟食無床無鐵、剛脫離封閉水坑、starterBase 因無 sheep 卡住、collectFood 0/8、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 48類461條→49類472條（新增 shelterShellWolfGuard 類，importedAt=2026-12-15-guide1058，備份 knowledge.json.bak-guide-20261215-1058；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **殼與床解耦**：床解重生/跳夜、殼解夜晚安全，無羊先蓋殼，找羊不當蓋房前置。
- **最小殼精算**：5x5外圍/3x3室內/牆高2（30塊）+下半磚屋頂（15圓石=30片）≈45塊等值，取代牆高3的71塊；下半磚頂不刷怪，屋頂封死蜘蛛/終界使者。
- **材料分配**：下層圓石抗爆、上層泥土、屋頂半磚15圓石留7常備；木板5=柵欄門2+床預留3。
- **柵欄門入口**：4棍+2同種板，碰撞1.5格，殭屍不能開不能破（勝木門），村民能開；門內錯位擋牆防骷髏射入，壓力板只放內側。
- **分段施工**：下層牆+門→上層牆→屋頂→火把家具，段落可中斷記錄；未封頂夜晚殼內封洞，無床夜晚殼內冶煉/挖礦，幻翼不進屋頂下。
- **狼保鑣**：骨頭每根1/3馴服帶6-10根，不打野狼（整群敵對）；馴服40HP咬4傷、追骷髏不打苦力怕；腐肉餵狼回血不中毒，坐下守基地，下礦不帶；骨頭食物未穩先骨粉小麥。
來源：http://minecraftuz.mezes.uz/guides/mob-proof-base 、https://www.crazyarcade.online/guides/minecraft-first-safe-base 、http://guides.9minecraft.net/basics/how-to-build-gate/ 、https://minecraft.pl/en/guides/how-to-tame-animals 、https://gamertagmythras.com/blog/minecraft/minecraft-taming-breeding-guide

## 暗處先煤火把與圓石目標稽核（2026-12-15 11:58 攻略搜尋）
對照現況：白天 tod約8046 但地下 localDark blockLight=0、hp20 food20、石斧石鎬無劍、泥土17/木棍13/原木1/木板2/樹苗3/熔爐1、無火把無熟食無床、佇列 mineStone 目標14、煤礦(28,59-60,896)附近、鐵礦Y46深處、庇護33格、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 49類472條→50類483條（新增 darkCoalTorchFirst 類，importedAt=2026-12-15-guide1158，備份 knowledge.json.bak-guide-20261215-1158；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **暗處錯序**：光照0白天照樣刷怪，mineStone 批次排在挖煤做火把前是錯序；先光源再批量。
- **煤先挖**：煤團0-37塊、下層露天50%移除，露天3塊牆後跟挖；湊4煤=16火把，2x2背包可做，木棍13充足。
- **圓石目標稽核**：石劍2圓石、熔爐已有不重做（省8）、石鏟1可選，目標2-5不是14；craftChain 先查已有成品。
- **草擋視線**：先清 grass_block（鏟最快、鎬斧無加速）再挖石，不對同目標重試。
- **熔爐應急光源**：冶煉中發光13，放熔爐燒原木→木炭同時照明+產火把材料；離開鎬回收。
- **螢光莓備援**：繁茂洞穴藤蔓結莓發光14、右鍵採莓2飽食、採過變暗、骨粉催莓、杜鵑樹標記，不專程。
- **甘蔗紙鏈**：水邊順路採、緊鄰水源種、收上2留底、Java骨粉無效；3甘蔗=3紙→書/地圖/製圖台，排火把食物後。
來源：https://Minecraft.wiki/w/Coal_Ore?oldid=3778954 、https://minecraft.wiki/w/Smelter 、https://Minecraft.wiki/w/Glow_Berries?oldid=3776754 、https://minescoop.com/guides/crafting/how-to-make-paper/ 、http://minespecs.com/blog/essential-crafting-recipes/

## 樹冠坡地探索與種子期望值（2026-12-15 12:58 攻略搜尋）
對照現況：白天 tod約6546、hp20 food20、石劍石鎬、泥土5/木棍7/木板7/原木1、無熟食無火把無床、種子0、農場121格外、附近48格無羊、探索 goto 連敗困樹冠、落地後誤判封閉挖土、成就8/105。
已寫入 遊戲 VM knowledge.json humanTechniques 50類483條→51類494條（新增 canopySlopeSeedRoute 類，importedAt=2026-12-15-guide1258，備份 knowledge.json.bak-guide-20261215-1258；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **地表誤判封閉**：skyLight=15 已落地還觸發 escapeIfEnclosed 挖土是錯判；頭頂樹葉遮擋≠封閉，skyLight>0 直接走，脫困挖掘只用於 skyLight=0 四面實心。
- **跳高1.2522格**只爬1格高差，2格陡升/柵欄1.5格跳不過；路線每步≤1格，>1 繞斜坡或墊泥土。疾跑跳平地最遠約5格，bot 保守跨≤3格，無熟食儲備探索用走路。
- **樹冠不是路線**：樹葉實心可站但樹冠 goto 地面必假成功；沿樹幹逐格下降落差≤3，落地才排任務。坡地 waypoint 高差≤4、距離16–24格，全方向陡代表山脊沿等高線橫移。
- **種子期望值**：短草/高草/蕨各12.5%掉1麥種，期望8株1顆、湊4顆打32株；剪刀剪草不掉種子、放方塊壓草不掉、骨粉變高草仍只擲一次不增產。沿路順掃不專程，成熟小麥平均回2.57種子自給。
- **同路合併**：農場121格外熟食0不回程空跑；找羊/覓食/種子選同一未探索草原方向直線推進沿途全掃，不三任務各選方向輪流失敗。木板7+原木1=11板剛好盾6+床3+剩2，無鐵無羊毛不先合成保留彈性。
來源：https://minecraft.wiki/w/Wheat_Seeds 、https://Minecraft.wiki/w/Jump 、https://minecraft.wiki/w/Double_tallgrass

## 床機會型與環境評分 BED_OPPORTUNISTIC_V1+ENV_SCORE_V1（2026-12-15 使用者：找羊浪費時間，隨環境判斷）
- 床價值：重生點+睡覺跳夜；成本：找羊遠征常耗掉整個白天。封閉庇護+火把可安全過夜，所以床不是開局阻塞項，不擋食物/基地/箱子/鐵。
- 只在順手時做床：羊≤32格、同色羊毛≥3、已有床物品、村莊床≤32格；低血/敵對接近/水中/白天不足180秒不追羊。禁止遠征找羊、禁止熔斷備案換區找羊、佇列舊 getWoolBed 無機會即清除。
- 任務由環境評分決定（envTaskScores）：附近動物/羊距離、熟食存量、基地/箱子/鐵進度、hp/food、距刷怪秒數、敵對距離、是否在水中；無羊時 getWoolBed 墊底，食物/基地居首。planner 不要排長時間 getWoolBed，寫 collectFood/starterBase/mineIron。


## NIGHT_MINE_V1 環境判斷夜挖（2026-12-15）
- 夜間不乾等：已封閉地下/安全庇護、有鎬、無近敵時階梯/水平挖石煤鐵。full=hp>=8且food>=4/熟食>=1；cautious=低血無食（如hp6.7/food0）庇護內階梯/水平隧推進，限深錨點下8、限距14、8分鐘、hp明顯下降即停。推進優先，不保守乾等。
- 不挖：hp<=2、無鎬/鎬耐久<=2、未封閉地表、敵對<=6、水中低氧、距天亮<1分鐘。挖穿水/熔岩相鄰、洞穴敵對由既有miningGuard/fluidAdjacent擋。

## BOLD_PROGRESS_V1 大膽推進（2026-12-15 使用者：不要什麼都保守判斷）
- 原則：以推進主線（食物→鐵盾甲→鑽石附魔→地獄）為優先，保守只留保命底線：保命反射、氧氣/水岸、creeper<10拉距、hp<=8撤退進食、存箱備份。死亡不扣分但裝備先存箱。
- 食物/挖礦：本地挖礦熟食>=2（原4）、深礦6+8（原8+16）；ironReady hp>=8/火把>=2/飽食>=6；熟食>=4並行挖鐵不等8+16；挖鐵不被食物庫存門擋。
- 夜間：tier2=(盾或甲>=2)+武器+hp12/food12/熟食1/火把4/照明基地；tier3=盾+甲>=2+強甲>=1+hp14/food14/熟食2/火把8/方塊16可有限夜行挖鐵獵食；封閉內夜挖見 NIGHT_MINE_V1；夜間任務失敗換挖礦/獵食不退回整理乾等。
- 探索：熟食>=2/hp>=12/飽食>=10/白天>=180秒/錨點<=96/限距48，床基地鐵未完不擋（食物未完仍擋）；定向換區hp>=6/白天>=120/限距48。
- 狩獵：半徑48、遠獵接近48-64、記憶獸群128、熟食<4可獵到剩1隻（不殺光）。
- 戰鬥：盾+甲>=1或甲>=3、武器、hp>=12可迎戰單怪與2隻；3隻撤退；骷髏貼身<5且裝備到位近戰解決；creeper/末影人/女巫不近戰底線保留。
- 床/基地：羊/村莊床<=48順手做床（>48不遠征）；基地施工hp>=10、starterBase hp>=8；低血撤退hp<=6。

## SIMPLIFY_V1 + SITUATION_V1 + COMBAT_TRY_V1 (2026-12-15)
- 技能不設硬門檻:只提供能力/風險資訊,agent 依目標/環境/資源評分(envTaskScores+awareness目標評分正式啟用,非shadow)選擇,記錄[局勢判斷]理由到state.situationDecision。硬門檻只留物理不可能與保命底線:氧氣、熔岩、creeper爆炸距離、低血撤退hp<=6。
- 熟食目標8+16->4+8;基地建材71->40先建牆;動物圈柵欄16->8小圈(-2..2,placed>=8);樹屋木板30->16/placed16;存箱hp>=12->>=6。
- 戰鬥:有武器hp>=10可試打單隻殭屍/蜘蛛/骷髏(掩體接近<8格),不要求盾甲;2隻需盾甲裝備,3隻撤退;creeper拉距不變;勝負記錄memory.combatRecord/state.combatRecord學習。


## NO_THRESHOLD_V1（2026-12-15 使用者最終指示）

不設任何技能/策略硬門檻：策略自殺、戰鬥、食物、夜間、探索、床、基地、挖礦、存箱、打龍、失敗熔斷、冷卻、夜間延後全部刪除。技能只提供風險/勝算/資源資訊，agent 依目標、環境、資源、勝算、留言建議自行決定並記錄理由，失敗學習換策略。只保留遊戲物理不可能（沒材料不能合成、沒採集工具礦無掉落、基岩不可破、氧氣/熔岩/墜落傷害）與反射保命動作本身（上浮、逃跑、拉距、封洞、進食）。
