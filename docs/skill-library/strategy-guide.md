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

已寫入 game VM `knowledge.json` humanTechniques（12 類 75 條，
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

研究全文與來源：`<workspace>/minecraft/...`（官方 minecraft.net/help + 社群 Minecraft Wiki，材料為配方核算）。

- 順序：原木→工作台→木鎬（只做這一件木工具）→石鎬/石斧/石劍→同色羊毛3+木板3床→封閉明亮小屋→睡覺；無羊毛先封門+火把過夜。
- 小屋：5×5、牆高3、平屋頂，殼體71塊（牆46含門洞+屋頂25），建材用圓石/泥土/木板混合；室內工作台/熔爐/箱子/床/火把，木門6木板=3門。
- 全套材料：工作台/木鎬/石鎬斧劍/熔爐/床/門/盾需木板26（7原木）、圓石16–17；含箱子木板35（9原木）；實務砍10–16原木、挖32圓石。
- 第一鐵：盾（1鐵+6木板）→鐵鎬+3→鐵胸甲+8→護腿+7→靴+4→頭盔+5，盾+鎬+全套鐵甲共28錠；鐵劍在甲之後。
- bot 實作：`starterBase` 技能分階段持久化（選址平坦近樹避水→備料71→牆→家具/床→屋頂→門→食物備份存箱），石工具齊後主迴圈優先，白天 hp>=12 才施工，夜晚庇護優先；ensureBasics 負責石劍斧/門/盾/鐵甲順序合成穿戴。

## 新手教學補強（2026-12-14，不重複既有75條）
報告：`<workspace>/minecraft/...`。
- 船：5同種木板，石工具齊且木板盈餘才做並放快捷欄；水上移動/逃溺屍優先上船，自動駕駛待驗證。
- 床邊恢復包：備用鎬劍斧盾、食物、火把16、封洞方塊32；死亡掉落約5分鐘消失，先拿恢復包且安全才撿屍，lastDeath記錄位置/期限。
- 照明審計：室內外、門口、屋頂、屋簷、洞口、樹下暗面；starterBase門外火把已程式化，外圍柵欄/蜘蛛lip為第二階段。
- 皮革不湊全套：24皮只7甲，有現成皮才做胸甲/帽子過渡，鐵器優先。
- 不採用keepInventory/bonus chest/改難度/墊柱過夜/全套皮甲。

## 木炭自舉/光照刷怪/釣魚備援（2026-12-14 01:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 13類83條→14類90條（importedAt=2026-12-14-guide0158，備份 knowledge.json.bak-guide-20261214-0158；不為知識更新重啟，下次重啟同步 seed）。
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
已寫入 game VM knowledge.json humanTechniques 15類97條→16類106條（新增 smeltingFuel 類，importedAt=2026-12-14-guide0258，備份 knowledge.json.bak-guide-20261214-0258；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **燃料對齊批次**：煤/木炭=8份、原木/木板=1.5份（2木板=3份）、木棍=0.5份（2木棍=1份）、木製工具=1份不看耐久（快斷木鎬燒掉）；用煤湊滿8份輸入混批（生鐵+生肉+原木燒木炭），不足改木板小批，熔爐燒著時補輸入吃餘火；岩漿桶100份/煤塊80份只適合大批。
- **幻翼**：3遊戲日（72000tick）沒上床/沒死，夜晚露天海平面以上生成俯衝；上床即重置（不必睡完整夜），至少每3晚睡一次，屋頂/地下不生成。
- **清晨掃怪**：殭屍/骷髏日光燃燒（水/雨/頭盔/陰影不燒），苦力怕/女巫留到白天先掃；蜘蛛亮處中立，不打不惹。
- **石斧 vs 石劍**：斧9傷/1.25秒冷卻 DPS7.2、劍5傷/0.625秒 DPS8+橫掃；斧首擊破盾、持續用劍，只有斧等滿冷卻再揮（斧當武器耗2耐久/擊）。跳劈下落+50%、充能≥84.8%非疾跑，只在平坦安全處。
- **鐵甲效率**：胸甲6/8鐵>護腿5/7>靴2/4>頭盔2/5；鐵不足24先穿胸甲+護腿（15鐵=11甲），不等湊齊；每甲約4%減傷但大傷害穿甲，盾優先。
- **墜落**：3格內無傷、之後1HP/格、盔甲不減、23格滿血致死；落差預測傷害≥hp-4繞路/階梯/水/乾草捆（-80%）。
來源：https://minecraft.wiki/w/Smelting?mobileaction=toggle_view_mobile 、https://minecraft.wiki/w/Phantom 、https://minecraft.wiki/w/Light#Block_light 、https://minecraft.wiki/w/Stone_Axe 、https://minecraft.pl/en/wiki/armor 、https://minecraft.wiki/w/Haybale

## 動物食物/同色羊毛床/鐵礦跟挖（2026-12-14 03:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 16類106條→17類117條（新增 animalHusbandry 類，importedAt=2026-12-14-guide0358，備份 knowledge.json.bak-guide-20261214-0358；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **獵物優先序**：牛/豬 1–3 生肉 > 羊 1–2 > 雞 1；幼體不掉肉/羊毛不殺。生雞肉 30% 中飢餓永遠煮熟；腐肉 80% 中飢餓只斷糧安全時一次吃多塊（效果不疊加）。
- **床羊毛須同色**（木板可混）：只追同一色、白羊約 82% 優先；4 線=1 羊毛備援。剪刀 2 鐵剪羊 1–3 羊毛且羊活著吃草再生，殺羊只 1 羊毛；羊少/無床時盾後可先剪刀湊床，鐵鎬延後。
- **留種畜**：被動上限 10、約 20 秒才嘗試生成（草地光照≥9），本地殺光補充慢；每種留 ≥2 成年、先繁殖再殺多餘，手持繁殖食物引誘（牛羊小麥、豬胡蘿蔔/馬鈴薯/甜菜根、雞種子），冷卻 5 分鐘、幼體 20 分鐘長大。雞 5–10 分鐘下蛋、丟蛋 1/8 孵雞。
- **鐵礦跟挖整團**：成團生成（高山團可達 13），挖到 1 顆掃相鄰含斜上斜下；木/金鎬挖鐵不掉落須石鎬以上。幸運 III 平均 2.2 生鐵/顆：首套約 28 鐵立刻挖，超額大礦脈記座標等幸運鎬。巨型鐵脈 Y-8 至 -60（最厚 -28 至 -40）凝灰岩+生鐵塊（=9 生鐵），深層見到記座標不專程追。
- **睡覺檢查**：怪物在床水平 8 格、垂直 5 格內（隔牆也算）不能睡，睡不了查牆外與床下洞穴；床不貼外牆/洞穴壁。晴天 tod12542–23459 可睡、雷雨白天可睡，黃昏到時段就試睡。
來源：https://minecraft.wiki/w/Tutorials/Quick_ways_to_get_food 、https://minecraft.wiki/w/Wool#Red 、https://gamerespawned.com/blog/what-do-sheep-eat/ 、https://minecraft.fandom.com/wiki/Bed 、https://nixivt.com/blog/best-y-level-for-iron/ 、https://minecraft.wiki/w/Tutorial:Mining/Ore_veins 、https://minecraft.wiki/w/Food#Hunger 、https://guide.astroworldmc.com/how-mob-spawning-works-minecraft 、https://minecraft.pl/en/wiki/animals

## 緊急覓食/水域保命/流浪商人（2026-12-14 04:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 17類117條→18類128條（新增 emergencyForaging 類，importedAt=2026-12-14-guide0458，備份 knowledge.json.bak-guide-20261214-0458；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **鱈魚緊急食物**：3HP 石劍一擊、必掉1生鱈魚（5%骨粉）、3–6隻成群，熟鱈魚5/6；只打淺水岸邊不追深水。food=8 吃2份熟鱈魚到18才慢回血、3份到20快回血，只吃1份不回血。
- **蘋果期望值**：橡木/黑橡木葉0.5%掉蘋果（期望200葉1顆，4/2.4），只順路撿不專程；甜莓2/0.4、乾海帶1/0.6墊底不繞路。
- **飢餓/溺水時限**：food=0 每4秒-1HP無視盔甲（簡單停10/普通停1/困難餓死，難度未知按困難）；回血1HP耗6疲勞=疾跑60格/游泳600格，避傷最省食物。水下空氣15秒、耗盡每秒-2HP，水下任務預算≤10秒上浮；船/搭橋渡水不耗飢餓。
- **流浪商人（1.21.4）**：6交易只賣不買（收購為1.21.5新版，勿套用）、綠寶石固定價、不補貨、載入40分鐘消失、夜晚隱身。早期價值只有兩條拴繩（商人/羊駝死亡或分離掉落），但打商人引羊駝吐口水，hp<15不動手；樹苗5/鸚鵡螺殼5/黏液球4/螢光石2只在綠寶石盈餘買異地物。
來源：https://minecraft.wiki/w/Apple 、https://minecraft.wiki/w/Food#Hunger 、https://minecraft.wiki/w/Tutorials/Hunger_Management 、https://minecraft.wiki/w/Raw_Cod 、https://minecraft.wiki/w/Water#Appearance 、https://minecraft.fandom.com/wiki/Wandering_Trader 、https://minespecs.com/blog/wandering-trader-guide/

## 雷雨/溺屍/工具合併/找羊換區（2026-12-14 05:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 18類128條→19類139條（新增 stormDrownedRepair 類，importedAt=2026-12-14-guide0558，備份 knowledge.json.bak-guide-20261214-0558；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **雷雨白天刷怪**：天空光照壓低、方塊光照0處白天生成敵對怪，殭屍骷髏雨中不燒；雷雨約3–13分鐘回庇護做冶煉合成，有床任何時段可睡跳過。閃電5HP+點火，避雷針3銅吸引32格防起火（銅盈餘後裝）。
- **雷擊轉化3格**：苦力怕→閃電苦力怕遠離、村民→女巫先關室內。**骷髏陷阱馬**走近10格變4名附魔弓騎士，無盾無鐵甲繞開等15分鐘消失。
- **溺屍晝夜**：晴天白天只追水中目標，陸地安全不下水打；夜晚/雷雨上岸。三叉戟6.25%持有×8.5%掉落≈188隻1把，早期不刷；持戟者約2秒投一次，拉開10格/上陸/舉盾。
- **工具合併**：合成格兩件同型免費合併+5%上限獎勵、附魔全失；剩餘相加+獎勵超過上限就浪費不合併（石鎬35+129=170封頂131浪費39，留備用分開用，兩把都<60才合併）。砂輪/鐵砧早期不為石工具做。
- **找羊換區**：草方塊光照≥9上方2格、2–4隻成群，平原/草甸/森林最佳，沙漠惡地不生；附近無羊朝未探索草原走新區塊，不原地繞圈。動物欄地面留草方塊，剪毛羊吃草才再生。
來源：https://minecraft.wiki/w/Tutorial:Thunderstorm_survival 、https://Minecraft.wiki/w/Storm 、https://chunkscan.com/drowned 、https://gamertagmythras.com/blog/minecraft/minecraft-trident-guide 、https://gamerespawned.com/blog/how-to-repair-tools-bow-trident/ 、https://anvilcalc.com/guides/how-to-repair-items 、https://minecraft.wiki/w/Sheep

## 重生重建/白天預算/白樺/苦力怕引信（2026-12-14 06:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 19類139條→20類150條（新增 respawnDayBudget 類，importedAt=2026-12-14-guide0658，備份 knowledge.json.bak-guide-20261214-0658；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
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
已寫入 game VM knowledge.json humanTechniques 20類150條→21類161條（新增 nightMinePrep 類，importedAt=2026-12-14-guide0758，備份 knowledge.json.bak-guide-20261214-0758；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **夜間不空等**：洞內燒2原木→2木炭=8火把（熔爐密封小洞無窒息機制），或從庇護所內直接開始1x2階梯礦道，夜間進度變天亮挖鐵進度；離開回收熔爐。
- **封洞刷怪條件**：光照0+實心地面+上方2格+距玩家>24格；自佔小洞在排除圈內安全，擴挖暗隧道>24格身後會刷怪，每10-12格插火把或封段。
- **階梯幾何**：1寬2高、1前進1下降，先挖頭高格看清再挖腳高；Y71→Y16共55階約110格，火把右牆去程/左牆回程，岔路獨特方塊標主道。
- **Y16分支**：支道間隔2-3格；洞穴露天礦更快但無盾只進洞口短段。生鐵分批回燒：第1鐵盾、2-4鐵鎬，不等湊滿。
- **黎明出洞**：苦力怕/蜘蛛/女巫不燒，不挖頭頂封口，側挖斜坡或開1格探頭，天亮後約1分鐘再出。
- **白樺樹苗**：基地旁間距2-3格、上方6格淨空、光照≥9自然長；骨粉催樹平均4.4份/棵，早期骨粉優先小麥。
來源：https://minecraft.wiki/w/Tutorial:Mining 、https://minecraft.wiki/w/Tutorials/Shelter_Types 、https://gamerespawned.com/blog/where-to-find-iron/ 、https://guideworlds.com/guides/minecraft-survival-first-base-to-iron 、https://cakehosting.net/en/blog/how-to-build-a-tree-farm

## 獵捕執行與圈養陷阱（2026-12-14 08:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 21類161條→22類172條（新增 huntExecutionTrap 類，importedAt=2026-12-14-guide0858，備份 knowledge.json.bak-guide-20261214-0858；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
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
已寫入 game VM knowledge.json humanTechniques 23類183條→24類194條（新增 villageSearchFarm 類，importedAt=2026-12-14-guide0958，備份 knowledge.json.bak-guide-20261214-0958；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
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
已寫入 game VM knowledge.json humanTechniques 25類207條→26類218條（新增 waterEscapeShipwreck 類，importedAt=2026-12-14-guide1158，備份 knowledge.json.bak-guide-20261214-1158；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **疾泳**：水面2.2格/秒、疾泳3.92（飢餓>6），方向由視線決定，看上+跳最快上浮、看下+潛行最快下潛；逆流可慢到0.39，朝最近淺灘直線游，陡岸墊圓石台階上岸。
- **低血遠距回程**：food<18不回血，基地/床100格外先近處湊食物到18/20再走回（走路不耗飢餓）；佇列 eat 無食物必失敗，應先 huntFood/cookFood 或開補給箱。
- **氣泡柱**：靈魂沙上升柱可呼吸緊急上浮；岩漿塊下沉柱拉人沉船要避開，站岩漿塊潛行防燙傷。
- **沉船三箱**：補給（食物/煤炭/皮甲）、寶藏（鐵錠鐵粒幾乎必出+綠寶石/青金石/金）、地圖（必有藏寶圖）；缺段缺箱要查完整船。下潛門檻 hp≥15、food≥18、白天無溺屍，低血只記座標。
- **埋藏寶藏**：地圖標記與紅叉重疊即正下方數格，必有海洋之心+常有鐵金鑽；階梯側挖防沙礫塌方。海豚餵生魚帶路沉船/遺跡，食物緊缺不餵。
- **可疑燉湯**：碗+紅棕蘑菇+花；蒲公英/藍蘭版總回約13飽食拉滿快回血、雛菊版8秒再生約3HP；沉船燉湯效果隨機低血不賭，其他花多負面。
來源：https://minecraft.wiki/w/Swimming 、https://minecraft.fandom.com/wiki/Bubble_Column 、https://minecraft.1337wiki.com/shipwreck/ 、https://minecraft.bd/structures/shipwreck/ 、https://minecraft.wiki/w/Tutorials/Hunger_Management 、https://minecraft.fandom.com/wiki/Suspicious_Stew

## 瀕死保命分流（2026-12-14 12:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 26類218條→27類229條（新增 criticalHpTriage 類，importedAt=2026-12-14-guide1258，備份 knowledge.json.bak-guide-20261214-1258；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **分流門檻**：hp<8 停 explore/挖礦/戰鬥/下崖，只封箱+平地覓食+回血；hp8–14 平坦近庇護；hp≥15 且 food≥18 才恢復主線。
- **一擊致死**：hp<2 無甲時殭屍（Normal 3HP）、骷髏箭（3–5HP）、仙人掌/甜莓/岩漿塊/營火（約1–2HP/秒）、窒息（2HP/秒）全都撐不過一下/一秒；不靠近敵對16格。
- **落差**：3格內無傷、第4格起1HP/格，hp<1 跌4格即死；每步落差≤1優先、絕不>3，圓石墊階梯逐格降，崖邊全程潛行（不走出≥5/8格邊緣、偵測縮80%）。
- **封箱>墊柱**：2格高封頂小空間擋蜘蛛爬/骷髏射/苦力怕柱底爆；封頂不用沙礫、頭部不放方塊。
- **先存物再移動**：hp<2 離床遠先放箱存貴重物輕裝覓食記座標，死亡只損輕裝。
- **回血數學**：food11 需+7到18（慢回1HP/4秒）、+9到20+飽和（快回1HP/0.5秒）；hp<1→15 約14HP，慢速約56秒且耗飢餓，多備1份補吃；睡覺不回血。food≤6 不能疾跑，保留>6 逃跑儲備，走路不疾跑跳躍。
- **覓食排序/無鎬**：只選平地被動動物/淺水鱈魚/順路蘋果，獵物逃向崖水就放棄；崖下鐵煤記座標，回血後再來。
來源：https://guide.astroworldmc.com/how-to-survive-a-long-fall 、https://minecraft.wiki/w/Food#Starvation 、https://minecraft.wiki/w/Zombie#Leader 、https://minecraft.wiki/w/Skeleton 、https://minecraft.fandom.com/wiki/Sneaking 、https://minecraft.wiki/w/Tutorial:Mob_grinder

## 死亡回收與溺屍脫戰（2026-12-14 13:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 27類229條→28類240條（新增 deathRecoveryDrowned 類，importedAt=2026-12-14-guide1358，備份 knowledge.json.bak-guide-20261214-1358；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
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
已寫入 game VM knowledge.json humanTechniques 29類252條→30類263條（新增 caveOreHazards 類，importedAt=2026-12-14-guide1558，備份 knowledge.json.bak-guide-20261214-1558；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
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
已寫入 game VM knowledge.json humanTechniques 30類263條→31類274條（新增 rainBowLadder 類，importedAt=2026-12-14-guide1658，備份 knowledge.json.bak-guide-20261214-1658；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **普通雨≠雷雨**：白天雨光照約12地表不新刷怪可近基地作業；殭屍骷髏雨中不燒、溺屍雨天可上岸追人、刷怪 tod12969 較早。耕地自動濕潤、釣魚較快、營火雨中不熄、終界使者淋雨扣血亂傳不追打。
- **燧石/線分配**：1燧石先保留（箭4支/製箭台需2顆且要有村民/打火石下界階段）；礫石10%掉燧石可重放重挖。線先留弓（3線+3木棍，蜘蛛0-2線平均1約打3隻），之後才釣竿/腳手架。
- **箭經濟與弓**：1燧石+1棍+1羽毛=4箭，骷髏掉箭0-2、自己空箭可撿回；滿拉1秒6-11傷平均約9、快放1傷浪費，拉弓移速變潛行。製箭師32木棍=1綠寶石、1綠寶石=16箭，村莊可達時買箭勝自製（交易白名單未擴充只記座標）。
- **梯子交通**：7木棍=3梯子貼實心側面、1x1井可爬、井口同向地板門可爬可擋怪；不直挖開井、先階梯確認下方，bot 爬梯未實測前保留階梯備用。階梯探索露礦、梯子固定通勤、腳手架臨時建築。
- **順序**：無熟食/床/火把時雨天先煤→火把、食物、床，弓是盾與食物達標後順路收益。
來源：https://minecraft.wiki/w/Rain 、https://minecraft.wiki/w/Bow 、https://minecraft.wiki/w/Flint 、https://minecraft.wiki/w/Ladder 、https://champbop.com/minecraft/fletcher-villager-trades-in-minecraft/

## 木斧例外/豬隻與橡樹苗（2026-12-14 17:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 31類274條→32類285條（新增 woodenWeaponPigOak 類，importedAt=2026-12-14-guide1758，備份 knowledge.json.bak-guide-20261214-1758；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **木斧例外**：只做木鎬原則的例外——無石武器、獵物≤16格、木板≥3+木棍≥2+工作台可達，先做木斧（7傷/1.25秒，豬10HP兩下，兼砍樹）；不做木劍（4傷三下+橫掃驚群）。徒手1傷/木鎬2傷狩獵必丟獵物又耗鎬耐久。
- **豬價值**：掉1–3生豬排，熟豬排8/12.8頂級；附近3隻最多獵1隻留2種畜。豬只認胡蘿蔔/馬鈴薯/甜菜根（約6格跟隨、>10格跟丟、毒馬鈴薯不可餵），無作物引不走只能船陷阱/記座標。
- **橡樹苗**：基地旁草/泥土種下，光照≥9、上方5格3x3淨空、間距4–5格；橡木葉5%樹苗0.5%蘋果，白樺無蘋果但好砍，砍一補一。骨粉催苗45%/階段，優先小麥。
- **順序**：木斧獵豬→3圓石石鎬→煤火把/鐵（木鎬挖鐵不掉落先記座標）；雨天下午 tod≥9000 不開新探索，營火雨中不熄煮豬排。
來源：https://minecraft.wiki/w/Wooden_Axe 、https://gamerespawned.com/blog/what-do-pigs-eat/ 、https://www.minerank.com/blog/pig-breeding 、https://champbop.com/minecraft/how-to-build-a-tree-farm-in-minecraft/ 、https://www.minepedia.app/farms/tree-farm/

## 蜘蛛線與牛麥（2026-12-14 18:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 32類285條→33類296條（新增 spiderStringCowWheat 類，importedAt=2026-12-14-guide1858，備份 knowledge.json.bak-guide-20261214-1858；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **蜘蛛看光照**：>=12中立、<=11敵對16格追擊，白天不燒、黃昏轉敵對，床邊白天蜘蛛入夜前處理；主動打會反擊，16HP石劍4下/石斧2下，hp>=15平坦才打。
- **線不是床捷徑**：掉0-2平均1，4線=1白羊毛、床需12線約12隻；線優先弓3>釣竿2>羊毛，蜘蛛眼留釀造不吃。蜘蛛爬牆鑽1格縫，牆頂加外凸lip、封洞封頂。
- **牛麥分辨**：牛掉牛肉1-3/皮革0-2，熟牛排頂級、皮革留書；只認小麥不認麥種（6格跟隨/10格跟丟），只有種子不能引牛繁殖。牛奶需3鐵桶、清狀態不回飽食，盾鐵鎬後。
- **就地小田**：麥種+鋤+水4格內濕潤+光照>=9，種基地/回程旁解plant_seed，遠處野田未載入不長；成熟1小麥+1-4種子、3小麥=麵包、補種留種、跳踩踩壞耕地、雨不濕潤。
- **下午順序**：tod6700 food14無熟食床火把時先獵牛+挖煤火把再換區找羊，explore排collectFood/mineCoal後，tod>=9000停探索，崖下礦階梯下降先煤後鐵第一鐵盾。
來源：https://minecraft.wiki/w/Spider 、https://minecraft.wiki/w/Cow 、https://Minecraft.wiki/w/Crop_growth

## 低飢餓與水坑脫困（2026-12-14 19:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 33類296條→34類307條（新增 lowHungerWaterPit 類，importedAt=2026-12-14-guide1958，備份 knowledge.json.bak-guide-20261214-1958；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **food=3 不是瀕死**：<=6 不能疾跑、<18 不回血、>0 不餓死；走路/潛行不增加疲勞，平地走回基地幾乎不掉飽食。疲勞換算每4.0扣1：游泳400格、跳躍80次、挖方塊800塊、攻擊/受傷40次、疾跑40格——低飽食避戰鬥受傷，游泳墊方塊脫困很便宜。
- **補給兩段**：先+4到7恢復疾跑，再+15到18回血；麵包5/6只到8、熟牛排8/12.8兩份到19。小麥/麥種不能吃，3小麥=1麵包；只有小麥1時 farmCycle 須田裡>=2株成熟才優先，否則 collectFood 在 starterBase/animalPen 前。
- **水坑脫困**：實心方塊取代水，泥土填腳下前方做台階逐格上岸、木板保留；船放水面渡河不耗飽食、坑太小先填土；門（Java）水下形成呼吸空間但不能爬。
- **橋接食物**：乾海帶1/0.6、0.8秒最快，吃4片到7；蘑菇湯6/7.2（碗+紅棕蘑菇）一碗到9；甜莓/螢光莓2/0.4，莓叢移動每0.5秒傷1HP站外採。
- **下午順序**：food3無熟食距庇護58格刷怪約5分鐘，collectFood→回庇護封洞，starterBase/animalPen/explore 延後；找不到食物進庇護等天亮，food停3不餓死，不夜間低飽食找羊找礦。
來源：https://minecraft.wiki/w/Tutorials/Hunger_Management 、https://minecraft.wiki/w/Dried_Kelp 、https://minecraft.wiki/w/Berry_bush 、https://minecraft.wiki/w/Tutorials/Underwater_Home

## 露天礦接近幾何與站位（2026-12-14 20:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 34類307條→35類318條（新增 oreApproachGeometry 類，importedAt=2026-12-14-guide2058，備份 knowledge.json.bak-guide-20261214-2058；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **挖掘距離4.5格從眼睛算**：最佳站位水平2-3格、礦在腳高到頭高；貼崖仰挖易被凸出方塊擋視線，先退1-2格或橫移斜角。
- **視線第一命中才是目標**：準星先打到擋路石，挖礦必失敗；挖掉擋路方塊當接近通道（1寬2高、先頭高後腳高）或橫移1格，同站位失敗2次強制換站位，禁止原地重試。
- **高礦墊柱不跳挖**：礦高出腳2格以上泥土/圓石墊1-2格，挖完挖腳下逐格下降；地板礦站相鄰格側挖、天花板礦站側邊斜挖，不站正上/正下方。
- **崖壁接物平台**：礦脈下方貼牆放1塊接掉落物、先挖最下層；掉崖下記座標不跳撿。
- **煤不等幸運**：木鎬可挖、1煤+0-2經驗，缺火把挖4煤=16火把先做先插；牆內跟挖早期只深2格。
- **失敗換目標**：同座標失敗2-3次冷卻90秒，改另一顆露天礦或砍原木燒木炭備援；腳手架（竹+線）後期才做，早期墊高用泥土圓石常備32。
來源：https://minecraft.wiki/w/Mined 、https://minecraft.fandom.com/wiki/Tutorials/Pillar_jumping 、https://minecraft.wiki/w/Coal_Ore 、https://blog.curseforge.com/how-to-make-scaffolding-in-minecraft/

## 小麥骨粉麵包與白天苦力怕/半磚路（2026-12-14 21:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 35類318條→36類329條（新增 wheatBoneBreadCreeperPath 類，importedAt=2026-12-14-guide2158，備份 knowledge.json.bak-guide-20261214-2158；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **即時麵包**：小麥2差1株、骨頭1=3骨粉；骨粉每次推進2–5階段（共7），平均約2.4份催熟1株，3份通常夠但最低2+2+2=6不保證；逐份用在階段最高株、成熟立刻停，不平均灑幼苗。
- **收割/分配**：只收階段7金黃（未熟只掉種子），成熟1小麥+1–4種子立刻補種；3小麥麵包優先、留4繁殖、9小麥乾草捆只是壓縮儲存。
- **麵包時機**：5/6，food10吃1個到15不回血；hp滿留到food15吃剛好20，或2個連吃；hp<15且food<18立刻吃。
- **堆肥閉環**：麥種30%約21顆=1骨粉，保留4顆外盈餘才堆；小麥65%但能吃不堆；骨頭直接合3骨粉不堆肥。
- **白天苦力怕**：不怕日光、偵測16格、3格1.5秒引信；19格外不主動走進，先繞路；引離農田箱床到空地再打，石劍4下/石斧3下每下後退>3格；火藥0–2中後期才用，無甲不專程；貓6格嚇退，食物盈餘才馴服守門。
- **圓石半磚路**：3圓石=6半磚，基地–農場–箱子鋪1寬下半磚不用跳、下半磚不刷怪（上半/雙層會刷）；土徑只標記不加速、火把插路邊；goto失敗2次分段中繼16–24格。
來源：https://minecraft.wiki/w/Bone_meal 、https://minecraft.wiki/w/Crop_farm 、https://minecraft.wiki/w/Composter?oldid=3856382 、https://minecraft.pl/en/wiki/mobs/creeper 、https://minecraft.wiki/w/Tutorial:Spawn-proofing 、https://minecraft.wiki/w/Slab

## 白天地下脫困與骷髏視線/門封口（2026-12-14 22:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 36類329條→37類340條（新增 enclosedEscapeSkeletonDoor 類，importedAt=2026-12-14-guide2258，備份 knowledge.json.bak-guide-20261214-2258；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **白天地下暗≠夜晚**：tod 白天 skyLight=0 不等天亮、不排 collectFood 空轉，脫困插隊佇列，食物任務到地表才做。
- **斜階梯上挖**：1寬2高前進1上升1、先挖頭高格，不直挖頭頂（沙礫窒息/水岩漿灌）；沙礫柱退後讓它落下、被埋橫挖；滴藍水/滴紅岩漿停挖橫移；朝基地/原木方向，不朝敵對水聲。
- **骷髏視線**：偵測16格、15格有視線射擊、牆斷視線即安全；拉弓1秒+等2秒（困難1秒）間隔約3/2秒、箭1–5傷；無盾不直線衝、斜向橫移或換掩體；4格內後退邊射、石劍4下。白天無頭盔骷髏躲陰影不追地表，脫困即脫戰，不為骨頭下洞。
- **下方煤鐵先記座標**：無火把無熟食不下去挖，先地表補食物火把再回來短挖，第一鐵盾優先。
- **橡木門**：放實心頂面佔2格、殭屍骷髏不能開、村民可開；困難殭屍破木門，夜間門內堵圓石；常進出礦道口裝門、長期封存實心封2格（門格仍可刷怪）、壓力板只放內側；出口探頭掃苦力怕/陰影怪、標記封口記座標。
來源：https://guide.astroworldmc.com/how-to-fight-skeletons 、https://minecraft.wiki/w/Tutorials/Exploring_caves 、https://minecraft.fandom.com/wiki/Door 、https://minespecs.com/blog/common-beginner-mistakes/

## 殭屍偵測增援與煤鐵批次（2026-12-14 23:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 37類340條→38類351條（新增 zombieCaveIronBatch 類，importedAt=2026-12-14-guide2358，備份 knowledge.json.bak-guide-20261214-2358；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **殭屍偵測35格**（視線內，吼聲只16格）：22格外已可能鎖定，斷視線/封2格高才脫鎖。
- **增援兩層**：全難度受傷呼叫同類；困難額外0-10%生成新殭屍（7-40格外），洞裡先封岔路再打。
- **下數**：20HP+2甲，石劍約5下/石斧3下；嬰兒殭屍5%、1.5倍速、鑽1格縫，封洞封滿2格。
- **煤2分配**：1煤+1棍2x2合4火把立刻照明，另1煤留燃料燒8份；熔爐8圓石先做，生鐵湊4一批（盾1+鐵鎬3）。
- **盾缺口在木板**：盾需6木板，身上木板1+原木1=5差1，挖鐵前先砍1原木；木棍留2鐵鎬1火把。
- **撤退點**：生鐵4/火把<4/殭屍<15格即撤退冶煉，滿food地下只做短批次不深探。
來源：https://guide.astroworldmc.com/how-to-beat-a-zombie 、https://chunkscan.com/zombies 、https://minecraft.wiki/w/Tutorial:Mining 、https://minecraft.wiki/w/Coal 、https://minecraft.wiki/w/Torch

## 盈餘材料分配與停止採集（2026-12-15 00:58 攻略搜尋）
已寫入 game VM knowledge.json humanTechniques 38類351條→39類362條（新增 surplusInventoryBudget 類，importedAt=2026-12-15-guide0058，備份 knowledge.json.bak-guide-20261215-0058；不為知識更新重啟，下次重啟同步 seed）＋ planner-loop.md 計數同步。
- **停採集門檻**：木板≥12+木棍≥10+僅木鎬時瓶頸是圓石，停砍樹/轉板/做棍，時間投圓石/煤/食物三缺口。
- **木板17分配**：鎖盾6（可混種）+床3=9不可動；剩8二選一船5同種或門6同種=3扇；已有箱子不做新箱。白樺4優先進盾混種，保留橡木同種整批給船/門。
- **木棍14分配**：石工具5+火把4+鐵鎬預留2+備用3；木棍燃料只燒0.5份最差，盈餘留梯子/柵欄不燒。
- **圓石目標8**：石鎬3+石斧3+石劍2；附近有熔爐不做第二台省8圓石；木鎬只挖前3顆換石鎬，退役木鎬備用/燃料燒1份。
- **工作站重用**：16格內有工作台/熔爐/箱子直接用不新做，散落工作站記座標當野外補給點不拆。
- **泥土43**：常備32墊高封洞搭橋、超額11存箱；泥土無重力最佳腳手架但不做長期牆（怕炸）。
- **白樺樹苗2**：不燒（0.5份）不堆肥（30%），種基地旁光照≥9間距4-5格，砍一補一。
- **順序/時間盒**：tod6160距刷怪約5.8分鐘，挖石2分→挖煤火把1分→狩獵煮食2分→回庇護預留1分；food8先石工具再狩獵，鐵礦記座標食物火把齊再挖。
來源：http://minespecs.com/blog/essential-crafting-recipes/ 、https://minecraft.wiki/w/Stick 、https://minecraft.wiki/w/Shield#Ominous 、https://minecraft.1337wiki.com/dirt/ 、https://www.minecraft.net/en-us/article/taking-inventory--sapling
