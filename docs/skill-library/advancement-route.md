# 主線通關打龍 → 全成就路線（105，規劃課程）

**2026-12-14 使用者定案：全成就前先通關打龍為重要主線。**
主線關鍵路徑：生存底座→鐵盾鐵甲→鑽石附魔→下界要塞烈焰桿→終界之眼→要塞→殺龍。
支線成就（農業/村民/建築/紅石/清單/挑戰）只順路或填等待時間解，
不得專程排程拖慢鐵、鑽、下界、終界；村民只在能加速附魔/裝備時做，
農場只做到食物自給，建築只做到安全基地。殺龍後才切全成就清掃模式。

基準 Java 1.21.4、bot 目前計數 105（story15/nether24/end9/adventure30/husbandry27）。
成就可跳序，樹只是引導；最佳化目標不是照樹走，而是
**死亡風險最低下，單位時間解鎖最多，且每步產出下一批前置**。
排序公式：score = 主線推進(0-20，越接近殺龍越高) + 解鎖數×3 + 前置價值(0-5)
+ 並行收益(0-3) − 風險(0-10) − 成本(0-5) − 支線拖延(專程支線 −10)。
主線任務永遠壓過支線；支線只有零繞路順手解、或主線等待（熔煉/夜晚/生長）時才排。
保命硬閘門永遠插隊：hp<15、熟食<8、無床重生點、無盾（鐵器後）、
天黑前無庇護，任一成立先補，不排成就任務。

## 依賴圖（五層，箭頭=硬前置）

```
L0 生存底座: 石工具+床+熟食10+火把16+庇護
  └→ L1 鐵器: 生鐵→鐵錠(smelt_iron)→盾/鐵鎬(iron_tools)→鐵甲(obtain_armor)
       ├→ L2a 農業並行: 種子(plant_seed)→農場→繁殖(breed_an_animal)→馴服/釣魚/蜂蜜
       ├→ L2b 戰鬥並行: 殺怪(kill_a_mob)→射箭/弩→盾反彈(deflect_arrow)
       ├→ L2c 村民並行: 交易(trade)→刷修補→治癒(zombie_doctor)→英雄
       └→ L3 鑽石附魔: 鑽石鎬→黑曜石(form_obsidian/lava_bucket)
            →附魔台(enchant_item)→鑽石甲(shiny_gear)→附魔全套
            ├→ L4 下界: 門(enter_the_nether)→要塞(find_fortress)
            │    →烈焰桿→釀造(brew_potion)→堡壘/豬靈→獄髓(netherite_armor)
            │    →凋零骷髏頭→凋零→信標(create/full_beacon)
            └→ L5 終界: 終界之眼→要塞(follow_ender_eye)→入終界
                 →殺龍(kill_dragon)→龍蛋/龍息→終界城鞘翅(elytra)
L6 清掃: 全生態域/全怪物/全繁殖/全食物/全效果(How Did We Get Here)
         試煉密室/重錘、Arbalistic、Sniper Duel 等技巧挑戰
```

關鍵路徑（最長鏈）：L0→L1→L3→L4要塞→烈焰桿→終界之眼→L5殺龍。
農業/村民/戰鬥/探索是支線，只填等待時間，不占關鍵路徑、不專程。清單型成就（生態域/怪物/繁殖/食物）從第一天就記錄，
路過順手勾，絕不後期專程全圖重跑。

## 批次順序（風險/成本由低到高）

| 批 | 成就 | 前置 | 風險 | 並行 |
|---|---|---|---|---|
| B1 | smelt_iron, iron_tools, obtain_armor | 石鎬+鐵礦Y16 | 低（露天/淺層） | 農場種子 |
| B2支 | plant_seed, breed_an_animal, kill_a_mob | 順路/等待 | 低 | 只填熔煉等待，食物自給即停 |
| B3支 | trade, deflect_arrow | 路過村莊/有盾順手 | 中 | 只為修補/附魔加速主線才做 |
| B4 | lava_bucket, form_obsidian, mine_diamond, shiny_gear, enchant_item | 鐵鎬→鑽石Y-59 | 中高（深層洞穴） | 村民刷修補 |
| B5 | enter_the_nether, find_fortress, obtain_blaze_rod, brew_potion, hot_tourist | 鑽石裝+金甲+抗火 | 高 | 豬靈換珍珠 |
| B6 | follow_ender_eye, enter_the_end, kill_dragon, dragon_egg/breath, elytra | 烈焰粉+珍珠+弓箭緩降 | 最高 | — |
| B7 | netherite_armor, create/full_beacon, hero_of_the_village, zombie_doctor | 堡壘/凋零/襲擊 | 高 | 鐵農場 |
| B8 | 清單型+技巧挑戰+How Did We Get Here | 全套基礎設施 | 專門場地 | 探索紀錄 |

## 下一批（目前 6/105，hp 低、只有木鎬，2026-12-13 夜）

先過 L0 門檻再碰 B1，具體任務鏈（白名單 43，每鏈 ≤6）：
1. 保命鏈：eat（有食物時）→ huntFood → cookFood → getWoolBed → sleep
   預測 hp≥15、熟食≥8、床重生點；失敗不進下一鏈。
2. 石器鏈：gatherWood(8) → craftChain → mineStone(20) → craftChain
   → mineCoal → craftTorches。預測石鎬/石劍/熔爐/火把≥16。
3. 鐵器鏈（B1）：mineIron 或 staircaseMine(淺層Y16) → smeltIron
   → craftIronGear（盾優先）→ equipArmor → organizeInventory。
   解鎖 smelt_iron/iron_tools/obtain_armor。
4. 支線只填等待：熔煉/夜晚才 collectSeeds/farmStart，食物自給即停回主線。
5. 戰鬥鏈（B2，白天 hp≥15 有盾）：huntFood 順路 kill_a_mob；
   骷髏出現且有盾才試 deflect_arrow，不追怪。

## 規劃規則

- 每輪先查 advancements.next，但只當候選；用上表 score 重排，
  next 裡的 lava_bucket/form_obsidian/enter_the_nether 在鐵器齊全前不排。
- 一次只推主線關鍵鏈，支線只順路/填等待，專程支線禁止；殺龍前不排 B7/B8；任務鏈寫預測（hp/背包/成就變化），
  critic 以實際解鎖與背包判定，失敗寫規則不重排同一鏈。
- 清單型成就維護缺口紀錄（生態域/怪物/動物/食物），探索任務回報新勾選。
- 挑戰型（星框）裝備門檻未達不排；How Did We Get Here 最後，
  需信標+導管+海豚+潛影貝+監守者等全套場地（1.21 效果清單執行前查版）。
- 技能缺口依批次開發：B4 深層分支挖鑽/附魔台書架、B5 要塞/釀造/豬靈、
  B6 要塞定位/打龍、B7 凋零信標/鐵農場、B8 試煉密室。

來源：strategy-guide.md 攻略整理；成就可跳序與清單型/最難成就
https://gamertagmythras.com/blog/minecraft/minecraft-advancements-list 、
https://gurugamer.com/pc-console/top-12-hardest-to-get-advancements-in-minecraft-1-21-20708
（搜尋片段，版本數字以 bot 1.21.4 計數 105 為準）。
