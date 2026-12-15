# LLM 規劃迴圈（Muse 當大腦）

不用外部 API。Muse 子代理定期當 bot 大腦，bot 本體只執行技能與反射。

## 採用現成架構（不重造輪子）

- Voyager（MIT）：automatic curriculum 依狀態排任務、skill library 成功技能入庫、self-verification 執行後驗證、失敗迭代修正。規劃輪就是 curriculum + self-verification 的執行者。
- Mindcraft（MIT）：modes 反射層（self_preservation、unstuck、cowardice、self_defense 等）已改寫進 bot，規劃輪不干預反射。
- Voyager trial3 55 技能與通用記憶已在 knowledge.json，規劃任務只呼叫已改寫驗證的技能函式。
- 成熟 mineflayer 插件（collectblock、tool、auto-eat、armor-manager、pvp）功能與現有實作重疊，未直接安裝；需要時逐一審查版本再加。

## 介面檔案（遊戲 VM <MC_HOME>/bot/，內部不對外）

- `state.json`：bot 每 10 秒寫狀態快照（位置、血量、飽食、時間、目標、佇列、背包、附近生物/方塊、最近失敗/完成、里程碑、技能次數）。
- `plan-queue.json`：規劃者寫入計畫 `{id, createdAt, reason, tasks:[{id, n}]}`，最多執行 6 個任務。
- `plan-result.json`：bot 執行完寫結果，規劃者下一輪讀取驗證。

## 安全閘門（bot 端強制）

- 任務白名單：gatherWood、craftChain、mineStone、huntFood、getWoolBed、cookFood、explore、staircaseMine、smeltIron、craftIronGear、farmStart、animalPen、treehouse、organizeInventory、eat、sleep、starterBase（開局基礎課程：選址/蓋家/門床工作台熔爐箱子火把/食物備份，石工具齊後優先於探索與下礦；第一鐵盾→鐵鎬→胸甲→護腿→靴→頭盔）。未知任務拒絕。
- 參數夾限、計畫 2 小時新鮮度、同任務連續失敗 2 次熔斷跳過、夜晚只允許 sleep/cookFood/eat/organizeInventory 其餘延後。
- 改 bot.js 前備份、`node --check` 語法檢查、批次部署、危險時刻不重啟。
- 規劃者不寫任意程式直接執行；新技能程式先審查、備份、語法檢查、小範圍驗證才部署。

## 規劃者流程（每輪，Voyager prompt 直接套用）

Prompt 全文在 `references/voyager-prompts.md`（MineDojo/Voyager MIT，
commit 55e45a8，curriculum/critic/action 三角色）。
公開最強 agent 方法整合在 `references/agent-methods.md`
（WALL-E 規則學習、JARVIS-1 成長記憶、GITM 子目標分解、
DEPS 失敗解釋重規劃、Optimus-1 經驗池、Plan4MC 新穎度）；
執行期檔案 遊戲 VM `<MC_HOME>/bot/rules.json` 與 `experience.json`。

觸發（高頻分級，2026-12-14 使用者要求積極推進）：hook
`mc-planner-wake` 每 5 秒 SSH 讀 planner-trigger+state 摘要。
urgent（death/low_hp/damage/kicked/watchdog/danmaku_urgent）15s 冷卻；
light（task_complete/task_failed/plan_done/黎明夜幕/狀態變化）60s；
佇列<=2 且任務停滯/空轉 90s、佇列<=3 且 180s 未思考做 periodic_light；
佇列健康不因時間喚醒。light 只讀 state/plan/result 快速寫下一批，
完整 critic/視覺/記憶只在死亡、連續失敗、里程碑、階段切換。
無省電層（80-89%照常）；critical(>=90%) 只生存 urgent，
不動永久 token。免費額度剩約41%至12/18，規劃預算每日約4-5%，
light 每日上限240次；90% critical 才限制並一次性通知，100%/額外token再通知一次。cron mc-planner-loop 10 分鐘備援，hook 近期已規劃
且佇列健康就短路結束。明確 trigger 先領取防重複；保命靠反射層。

1. Describe（DEPS）：SSH 讀 state.json、journalctl 最近 log、rules.json、
   視覺抽幀：先跑 `bash <MC_HOME>/bot/vision/frame-grab.sh planner`
   抽真實串流 HLS 最新幀，scp 拉回影格親眼看（危險/卡住/地形/視角朝向），
   與同名 .json meta（pos/hp/goal/heldItem/threat）及 state.json 交叉驗證；
   畫面與 state 矛盾時以畫面為準並記錄。mc-vision 服務自動抽幀：
   低血 hp≤10、高威脅、大掉血、死亡、卡住（3 分鐘不動）、每 5 分鐘定期，
   影格在 <MC_HOME>/bot/vision/frames/ 保留最新 200 幀輪替。
   審計輪同樣先看最新影格再判斷操作狀況。
   experience.json、planner-notes.md（私人筆記）、turn-history.json
   （近期回合），並讀 references/skill-reference.md 技能積木清單；
   確認 bot 存活、血量、背包、時間、最近失敗；
   依 tags 檢索相似情節（JARVIS-1）。
2. Explain（DEPS）+ 規則衝突檢查（WALL-E）：對最近失敗寫解釋，
   對照規則庫；違反規則的任務鏈不排。
3. Curriculum（Voyager）+ GITM 分解：產 2-3 條候選子目標鏈
   （requires/provides 對應白名單任務），每鏈寫預測結果；
   **主線=先通關打龍，全成就在殺龍後**（2026-12-14 定案）：評分主線推進 0-20 壓過解鎖數，專程支線 −10。保命 > 主線關鍵路徑（鐵→鑽附魔→下界要塞→終界之眼→殺龍）> 順路支線。advancements.next 只當候選，支線成就不得拖慢主線；農場到食物自給停、村民只為修補附魔加速、建築只做安全基地。
   課程優先序依 references/strategy-guide.md 攻略階段門檻：
   階段0開局（石工具/床/食物/火把）→ 階段1鐵器（盾>鐵鎬>水桶>鐵甲，
   農場動物欄並行）→ 階段2鑽石附魔（Y=-59、15書架）與階段3村民經濟
   （刷修補、單次治癒折扣）並行 → 階段4下界（金甲、抗火、要塞優先）
   → 階段5打龍（緩降藥水必備、不床炸）→ 階段6信標/自動化/挑戰清掃。
   未過階段門檻不跳級；攻略中 bot 不適用的速通技巧（lava casting、
   床炸龍、MLG）不排程。待套用技能缺口見 strategy-guide.md，
   缺技能時先走核准技能流程開發，不硬排不存在的任務。
   主線路線見 references/advancement-route.md：主線評分公式、
   B1鐵→B4鑽附魔→B5下界→B6殺龍為主線，B2/B3 支線只順路/填等待，
   B7/B8 殺龍後才排。
   攻略與人類技巧已匯入 bot 記憶：knowledge.json 的 strategy（7 階段）
   與 humanTechniques（51 類 494 條：走位戰鬥、墊高搭橋、挖掘安全、
   背包管理、夜晚節奏、村莊搜刮、附魔村民、紅石自動化、打龍走位、
   探索、建造、食物烹飪、新手恢復、釣魚食物、並行操作、燃料批次冶煉、
   動物食物與羊毛床、緊急覓食與水域保命、雷雨溺屍與工具修復、重生重建與白天預算、夜間封洞與階梯挖鐵準備、獵捕執行與圈養陷阱、新手基礎常識；無煤先燒木炭自舉補火把、光照0才刷怪火把間距10-12格、
   釣魚只作食物斷炊備援、冶煉批次湊8對齊燃料、至少每3晚睡一次防幻翼、
   鐵不足先穿胸甲+護腿、床羊毛須同色優先白羊/剪毛1-3、獵牛豬優先留2隻種畜、
   怪物在床8x5格內不能睡、鐵礦跟挖整團、鱈魚緊急食物湊2-3份才回血、溺水15秒預算、流浪商人1.21.4只賣不買只取拴繩、雷雨白天刷怪回庇護/骷髏陷阱馬繞開、溺屍晴天陸地安全不刷三叉戟、工具合併先算封頂浪費、找羊朝未探索草原換區、白天預算(12542-tod)/1200分鐘tod>=9000不開新探索、先挖3圓石做石鎬再批量/挖掘站穩慢5倍懲罰、白樺葉不掉蘋果、苦力怕1.5秒引信斷視線取消、困難殭屍破木門用柵欄門/門內堵石、木桶小屋儲物、經驗死亡上限100點、夜間封洞燒木炭不空等/擴挖暗隧道>24格身後刷怪、階梯礦道1寬2高先挖頭高格/Y71到Y16共55階火把右去左回、黎明不挖頭頂封口側挖出洞、石劍橫掃誤傷獸群改石斧/狩獵不疾跑攻擊逼角落、空船陷阱困羊不受擊退、柵欄圓石牆1.5格圈養、引誘6格跟隨10格跟丟、被動上限常滿找動物換新區塊、座標X東Z南錨點/攜帶工作站回收/存箱節奏保留量/背包留6空位/保留2原木燒木炭/用對工具才掉落/潛行放置/環境傷害/床白天點設重生/掉落計時只在載入區塊/回程資源觸發、疾泳3.92格/秒視線定向/逆流避開/陡岸墊石上岸、低血遠距回程先湊food18再走回、氣泡柱靈魂沙上浮岩漿下沉避開、沉船三箱補給食物寶藏鐵地圖藏寶圖下潛門檻hp15food18、埋藏寶藏紅叉正下方階梯側挖、可疑燉湯蒲公英拉滿飽食雛菊再生沉船燉湯不賭、瀕死hp<8停探索挖礦戰鬥只封箱平地覓食回血/hp<1跌4格即死每步落差<=1崖邊潛行/封箱勝墊柱防蜘蛛骷髏苦力怕/先放箱存貴重物輕裝覓食/food11需+7到18才回血睡覺不回血/保留food>6疾跑儲備、白天溺屍頭未入水被動脫戰先上岸上船不潛水逃/掉落5分鐘載入計時空背包立刻回收優先工具盾甲/床被堵被拆重生回世界出生點指南針指出生點非床/連死2次同因封鎖路線、白天地下光0照樣刷怪先照明封岔路/無熟食只短挖洞口露天礦2分鐘/煤團可達37跟挖16煤即停/沙礫柱下火把整柱碎被埋橫挖/天花板滴藍水滴紅岩漿不挖正上方/含水層停水線墊平台接掉落/鐘乳石掉落6HP每格落石筍墜距加倍/火把<8或生鐵夠下一批即撤退冶煉、普通雨白天不新刷怪但溺屍可上岸/亡靈不燒/耕地濕潤營火不熄/燧石1顆先保留礫石10%重放刷/線先留弓3線蜘蛛平均1線/箭1燧石1棍1羽毛=4骷髏掉箭/弓滿拉1秒6-11傷快放1傷/製箭師32棍1綠寶石買16箭/梯子7棍3個1x1井不直挖開井未實測保留階梯備用、無石武器獵物近先做木斧7傷豬10HP兩下不做木劍/徒手木鎬不狩獵/豬只認胡蘿蔔馬鈴薯甜菜根留2種畜/橡樹苗基地旁光照9間距4-5格砍一補一/木鎬挖鐵不掉落先記座標、蜘蛛光照>=12中立<=11敵對白天不燒黃昏轉敵對床邊先處理/線4=1羊毛床需12線非捷徑優先弓3釣竿2/蜘蛛爬牆鑽1格縫牆頂加lip/牛只認小麥不認麥種6格跟隨10格跟丟/牛奶3鐵桶清狀態不回飽食/麥種鋤水4格光照9就地小田種回程旁成熟1小麥+1-4種子跳踩踩壞雨不濕潤/下午無熟食床火把先獵牛挖煤再找羊explore排collectFood後、food=3不瀕死走路不耗飽食游泳400格跳80次挖800塊才扣1避戰鬥受傷/補給先+4到7疾跑再+15到18回血麵包只到8/小麥麥種不能吃3小麥麵包田裡不足2株成熟collectFood排farmCycle前/水坑泥土填台階出坑船渡河不耗飽食門水下呼吸不能爬/乾海帶1/0.6吃4片到7蘑菇湯6/7.2一碗到9甜莓站叢外採/下午food3collectFood回庇護starterBase延後找不到食物封洞等天亮不餓死、挖掘距離4.5格從眼睛算站位2-3格/視線第一命中才是目標擋路石挖通道或橫移同站位失敗2次換站位/高礦墊柱不跳挖地板礦側挖天花板斜挖/崖壁接物平台先挖最下層/煤不等幸運挖4煤16火把先做/同座標失敗冷卻90秒換礦或燒木炭、小麥2差1株骨頭1=3骨粉逐份催階段最高株湊麵包平均2.4份催熟不保證/只收階段7金黃未熟只掉種子/麵包food15吃剛好20 hp滿不早吃/麥種盈餘堆肥約21顆1骨粉骨頭直接合骨粉/白天苦力怕不燒偵測16格引離農田箱床空地打火藥不專程貓6格嚇退/圓石135轉下半磚路不用跳不刷怪土徑只標記不加速goto失敗分段中繼、白天地下暗不等天亮脫困插隊collectFood/斜階梯上挖不直挖頭頂沙礫退後落柱被埋橫挖/滴藍水滴紅岩漿停挖橫移/骷髏偵測16格15格視線射擊牆斷視線安全拉弓1秒等2秒無盾斜移換掩體白天躲陰影不追地表/下方煤鐵無火把食物先記座標不下去/橡木門實心頂面2格殭屍骷髏不能開困難破門內堵石礦道口裝門長期實心封壓力板只放內側、殭屍偵測35格視線鎖定吼聲只16格/增援全難度呼叫同類困難0-10%生成新殭屍/石劍5下石斧3下嬰兒殭屍鑽1格縫封滿2格/煤2顆1合4火把1留燃料燒8份/熔爐8圓石生鐵湊4一批盾加鐵鎬/盾需6木板先砍原木補齊木棍留2/生鐵4或殭屍15格內撤退冶煉、木板>=12木棍>=10僅木鎬停砍樹時間投圓石煤食物/木板17鎖盾6床3剩8船5或門6二選一白樺進盾混種保留橡木同種/木棍14石工具5火把4鐵鎬2備用3不燒/圓石目標8附近有熔爐不做第二台木鎬只挖3顆換石鎬/16格內工作站重用不新做/泥土常備32超額存箱不做長期牆/白樺樹苗不燒不堆肥種基地旁、砍樹goto目標設樹幹旁地面不設高處原木/最低格往上砍/同種連砍4-6根再合成/樹葉距原木>6格衰減不手清漏砍原木葉不衰減/一棵白樺砍滿即停/同棵goto失敗2次換樹、原版手持副手火把不發光須放置才光14邊走邊插驗證blockLight/銅1.21.4不能做工具盾鎬只順燒存箱避雷針銅門/箱子上方實心擋開箱雙箱同朝向合併/chestStore錨點先驗證失效換錨點不反覆goto、回血每HP耗1.5飽和飽食一份食物回血=(飽食-17+飽和)/1.5/生雞生鱈魚從food15只到17不回血生肉先煮/hp<8中斷長任務eat無食物換huntFood/被動上限10永不消失collectFood連敗換新區塊/軟著陸預鋪水蛛網細雪黏液免傷乾草蜂蜜x0.2床減半不靠MLG/hp2.3硬地最多跌5格乾草17格床11格鐘乳石加倍避開甜莓叢落入靜止、白天殭屍頭盔陰影水中不燒引到陽光拉距/疾跑5.612甩成年殭屍嬰兒殭屍更快墊高2格/food>6才疾跑拉開16格改走路/墊高2格防殭屍但防不了骷髏苦力怕蜘蛛/門抬高1格殭屍打不破/殭屍撿裝備變永久不消失逃跑不丟貴重物/>128格立即消失32-128隨機/稀有掉落總2.5%三選一須玩家擊殺不刷/入水30+15秒轉溺屍引水不是脫戰、Y64露天鐵只是小礦團0-5塊牆內跟挖1-2格就停量產下Y16/煤團可達37露天減半值得跟挖同崖先煤到4再鐵/木板1木棍0砍2原木共9板盾6加4棍/生鐵>=4盾加鐵鎬=3先盾剩2保留不湊批1煤直接開燒/崖礦墊接物台掃崖底盾好副手換盾、柱頂先下降再探索tod>=8000停新探索回庇護/背對殭屍側下降蝙蝠是暗洞指標/花崗岩安山岩廢石優先墊柱封洞圓石保留/切石機Java需1鐵3石頭變體不能替代鐵甲後再做/鷹架6竹1線跳升潛降頂上潛行穿下線先留弓/樹苗種庇護旁不全帶/滿飽食夜晚封洞不夜間找食物、掠奪者巡邏隊白天生成不日光燃燒/10格內才挑釁13格外不朝它走/3名弩箭一輪9-21HP無盾hp<15不迎戰/打1名警示全隊/隊長1.21.4掉不祥之瓶不直接詛咒存箱不喝等襲擊專程/弩掉率8.5%不為掉落冒險/不引向村莊商人/被堵門等遊蕩或背對出口、圓石先挖3顆升級石鎬不木鎬挖滿整批/圓石11是工具8加常備3無熔爐總目標16/木棍7工具5火把優先/木板9鎖盾6床3/苦力怕偵測16格20格外未鎖定挖掘聲不吸引/爆炸威力3半徑6格貼身43HP滿血必死拉開7格斷視線取消引信/爆炸抗性圓石6木板3泥土0.5封洞用圓石庇護下層圓石床箱不貼外牆/雙苦力怕無盾不打崖面不站薄層/石斧優先石劍挖煤經驗順路攢、庇護殼與床解耦無羊先蓋殼/牆高2加下半磚屋頂45塊取代71塊/下層圓石上層泥土/木板5柵欄門2加床3/柵欄門殭屍破不了村民能開/施工分段未封頂殼內封洞/無床夜晚殼內冶煉挖礦幻翼不進屋頂下/狼骨頭每根1/3帶6-10根不打野狼整群敵對/馴服狼40HP咬4傷追骷髏不打苦力怕/腐肉餵狼回血不中毒/下礦不帶狼、暗處光照0先挖煤做火把再批量挖圓石/煤團0-37露天減半跟挖湊4煤16火把/圓石目標稽核石劍2熔爐已有不重做目標2-5非14/草方塊擋視線先清草鏟最快/熔爐冶煉發光13應急光源燒原木產木炭/螢光莓繁茂洞穴發光14右鍵採莓骨粉催莓/甘蔗緊鄰水源種收上2留底3甘蔗3紙書地圖、skyLight>0地表不挖脫困樹葉遮擋非封閉/跳高1.25只爬1格2格陡升繞坡墊土/樹冠goto地面必失敗沿幹下降落差<=3/坡地waypoint高差<=4/種子12.5%期望8株1顆湊4打32株剪刀壓草骨粉不增產/農場121格熟食0不回程/找羊覓食種子同方向直線掃；規劃先看state.beginner.nextBasicAction），memory.strategySeed/humanTechniquesSeed 持久化，
   state.json 的 strategy/humanTechniques 供規劃輪查詢，
   bot 內 techniqueFor('combat'|'mine'|'night'...) 供反射層查詢。
4. Select（DEPS/Plan4MC）：依前置滿足、距離、風險、區域新穎度打分選一。
5. 寫 plan-queue.json（新 id、現在時間、reason 引用 rule/episode id 與預測）。
6. Critic（Voyager）：等待並讀 plan-result.json 與 log，以背包/狀態實際變化判定
   {"reasoning","success","critique"}；預測與實際衝突則新增/精煉 rules.json 規則、
   情節寫入 experience.json；成功軌跡存 GITM 範例；
   本輪 observation/decision/prediction/outcome 寫入 turn-history.json，
   私人判斷更新 planner-notes.md（KradleBench 跨輪保存）。
7. 回報決策、critic 判定、證據、下一里程碑。達不到就誠實說。

## 框架評估結論（2026-12-13）

- Mindcraft：支援自訂模型 url 與本地 Ollama，但 LLM 必須是 API/本地模型，
  Muse 子代理無法被它呼叫；整包替換會失去 viewer/HUD/反射整合，
  且 allow_insecure_coding 有注入風險。不採用，僅保留已改寫的 modes 反射。
- minecraft-agent-swarm：Ollama + 32GB GPU 模型、5 bot 多人架構，
  遊戲 VM ARM 無 GPU。不採用。
- mineflayer MCP server（awesome-mineflayer-mcp 等）：123 工具很完整，
  但需 MCP client 連 stdio 並自建一隻 bot，與 muse 同名衝突、失去
  反射層與直播整合，工具面過寬（83 個可修改/破壞）。不採用；
  其 get_observation 設計已由 state.json 覆蓋。
- Voyager：curriculum/critic/action prompt 與技能庫方法直接套用（本文件），
  LLM 角色由 Muse 子代理擔任，是唯一不需外部 API 又能完整吸收的框架。
- Mindcraft shim 原型（2026-12-13）：profile 自訂 url 指向本機
  OpenAI 相容 shim（127.0.0.1:18123，檔案佇列，子代理寫回應），
  唯一修改是 dummy OPENAI_API_KEY。原型在 遊戲 VM
  <MC_HOME>/shim-proto 跑通（請求→佇列→子代理回應→安全動作）。
  即時性只適合戰略層批次模式，不取代本規劃迴圈；
  報告在 <workspace>/minecraft/shim-proto/report-2026-12-13.md。

連線：使用環境變數 placeholder（見 docs/deployment-ssh.md），只碰 `<MC_HOME>` 與 mc-bot/mc-server，viewer 3007、1.21.4、bot 名 muse，不碰其他服務。

## 部署紀律（直播不斷線優先）

- 重啟 mc-bot 會讓直播中斷約 30 秒。靜態檔（viewer 前端）只換檔案不重啟。
- 修改累積批次上線：多個 agent 的 bot.js 修改先各自備份與語法檢查，協調成一次部署一次重啟，不要各改各的重啟。
- 避開危險時刻重啟：夜晚、戰鬥、低血量、地下礦道中不部署，等白天安全狀態。
- 部署前查 bot.js 是否被其他 agent 改過（mtime/hash），避免覆蓋他人修改。
- 規劃輪本身只寫 plan-queue.json，不重啟 bot。

## 新手恢復規則（2026-12-14）
死亡後先讀 memory.lastDeath 與 recoverBy；掉落約5分鐘消失，但夜晚、敵對、熔岩、空背包時不撿屍，先床邊恢復包（工具/食物/火把/方塊）與 stage0。starterBase 後檢查門外照明、恢復包、船；皮革只做過渡件，不拖慢盾與鐵甲。詳見 beginner-guide/report-2026-12-14.md。

## 採納建議快速通道（2026-12-14）
trigger type=danmaku_adopted/danmaku_urgent：先領取+讀 state/tasks 卡，依 suggestedTasks 與安全閘立即寫 plan-queue（priority urgent|normal、adoptedAt、commentTs、source=danmaku_adopted），寫完才補 critic/turn-history。urgent 計畫 bot 中斷低優先任務（explore/scan/organize/collectSeeds/farm/treehouse 等，hp>10、無近敵、非夜間暴露才中斷，政策取消不計失敗）；normal 進下一任務邊界。

## 大腦 log 與自動調頻（2026-12-14）
任務空間「大腦 log」顯示最近規劃輪次：時間/觸發/light或full/當時hp食物成就死亡/一句決策理由/任務佇列/執行結果/思考間隔/token模式，頂部統計 light/full 比例、間隔中位、成功失敗待驗證與目前調頻狀態。light=高頻校正佇列（邊界/低水位/狀態變化/週期），full=死亡/連敗/里程碑/階段切換/策略技能調整。hook 每5秒從 turn-history 近20輪算 brain 統計並自動調頻：連敗>=2 light冷卻45s週期120s並升級full；成功率>=70%（已判定>=5）light90s週期240s省額度；待驗證>=8 light75s；其餘60/180s。token guard 優先。每輪 turn-history 必須回填 outcome（success/fail 開頭）否則成效統計失真；light 輪 trigger 以「light 」開頭供分級。空間只顯示摘要，不顯示路徑/token值/推理全文。

## 並行/互斥動作（2026-12-14 PARALLEL_ACTIONS_V1）

state.json 的 `parallelActions` 是權威表，規劃排程依此不乾等：
- 可並行：移動+進食（減速不停）、移動+切主手、上浮（按住 jump）+進食、
  冶煉/烹飪背景+副任務（進食/整理/插火把/2x2 合成補給/穿戴/環顧/撿拾）、
  挖掘+警戒掃描（敵對 ≤8 格停挖交反射）、移動+預規劃。
- 互斥（共用主手使用狀態或視窗）：合成/熔爐/箱子視窗開啟、拉弓、舉盾、
  攻擊、進食、挖掘——不要同批要求邊合成邊吃/邊打，bot 端 handUseBusy 閘會延後後者。
- 等待型任務（smeltIron/cookFood/熔斷冷卻）一律 productiveWait 填副任務，
  禁止排 sleep/scan 乾等填充；eat 可排移動途中，氧氣 ≤16 或頭沉水先 escapeWater。

## 挖鐵/儲物優先級（2026-12-14 IRON_STORAGE_V1）
- 石鎬+hp>=12+火把>=4(或煤>=2)+(food>=12或食物>=2) 達標即挖鐵，優先於 starterBase 蓋家；食物庫存8不再是下礦硬門（hunt 成功率低湊不到=永遠不挖）。露天無鐵礦自動改階梯礦道（單次上限8分鐘），生鐵>=1 先冶煉、鐵錠>=1 先做盾。
- 多餘物資（cobble>32、dirt>16、原木>8、木板>16、煤/火把>16、碎石類）先 chestStore 存箱再推進；舊箱>64格在現庇護/基地放新箱（木板>=8先合），箱子庫存記 memory.chestContents。死亡只掉身上保留量。
- 夜間封閉庇護內可 staircaseMine/mineIron/chestStore/smeltIron；夜間地表延後任務記 memory.deferredTasks 天亮續跑，不丟棄。mineCoal 限時180秒、mineIron 240秒，不吃掉整天。

## 人類開局決策樹（2026-12-14 HUMAN_OPENING_V1）
state.humanOpening 每輪給 phase/near(羊牛豬雞村民距離)/bed/food/starterFails/buildOk/nextDecision，規劃照此不靠記憶：
- 0–2分出生掃描：村莊/羊/食物/樹石機會先看；有村莊先床+乾草捆麵包+作物，不逐屋搜刮。只砍4原木做木鎬，不做全套木工具。
- 2–5分石鎬/石斧或劍/熔爐；5–8分順路羊床、獵食烹飪、煤或木炭火把；8–10分箱子存多餘物資+小庇護；黃昏睡床或封洞階梯挖鐵，夜晚不空等。
- 時間檢查點：上午才蓋家；中午後無床/食物<5不蓋家，先床食；黃昏封洞。順路機會優先：羊在48格內先做床，動物順路獵，移動邊吃/邊切工具。
- 放棄沉沒成本：同一目標連敗>=3或無羊無動物，換區直線走新區塊/換目標，不繞圈不重試同座標；速通的reset在長期世界改為換區，世界不重置。
- 挖鐵門檻達標即挖不等完美基地；生鐵分批冶煉盾優先；箱子錨點在冒險前存多餘物資，身上只留保留量。

## 常規玩家通關導向修正（2026-12-14 REGULAR_PLAYTHROUGH_V2，取代速通式開局）
使用者澄清：學人類玩家以通關為目的、常規玩家、非 speedrun。移除分鐘時間線與趕時間決策；state.humanOpening 改 style=regular_playthrough_not_speedrun，給 stage/baseReady/foodSecure/armorPieces/backupReady/buildOk/exploreOk/deepMineOk/returnHome/nextDecision/routine。
節奏：先可持續生活圈（安全基地牆門照明、床設重生、箱子儲存備份、熔爐工作台、食物農場留種畜），再鐵盾鐵甲→鑽石附魔→下界→終界。白天採集建設農耕，黃昏回基地存箱烹飪冶煉，夜晚睡或基地地下工作。遠征門檻血量/食物/火把/裝備/備份/回程齊；無盾無甲不深洞。失敗先診斷補料續建，不放棄基地換區趕路。
來源：https://www.gamerguidebook.com/guide/minecraft-walkthrough 、https://www.craftmc.net/guides/minecraft-survival-guide

## 食物核心常駐（2026-12-14 FOOD_CORE_V1）
- 熟食庫存目標固定：身上 8 + 箱子 16；只算 cooked_*／bread／baked_potato，生肉、胡蘿蔔、莓果、腐肉不冒充熟食。state.foodReserve 顯示身上/箱子熟食、生食、缺口、種子保留、農場/動物圈、expedition 與 nextAction；規劃先看它。
- 石劍/熔爐基礎後，低於 8+16 時 collectFood 優先於 starterBase、挖礦與遠征；順序烹飪全部生食→開箱補身上8/超額存箱16→狩獵（成年、牛豬優先、每種留2種畜）→採集莓果/成熟作物/乾草/瓜→岸邊釣魚（線>=5才做竿，留弓）→collectSeeds/farmStart→animalPen/breedAnimals→無進展換新區塊再獵採。無進展冷卻3分鐘落到非遠征任務防死鎖。
- 留種：wheat_seeds 4、carrot 2、potato 2、beetroot_seeds 2；小麥留4繁殖、種子保留量不播光/不吃光。農場與動物圈白天地表逐步建立，farmCycle 收割必重種，breedAnimals 須餵2隻成年且幼體增加才成功。
- 挖礦食物檢查：本機挖鐵需身上熟食>=4，或飽食>=16且熟食>=2；熟食8才長挖8分鐘，否則4分鐘。深礦/遠征需身上8+箱子16。mineIron/staircaseMine/planQueue/主迴圈/nightWork 都查，未過先 collectFood；挖煤做火把是前置不擋。
- 成功驗證只看增量：hunt 食物進帳、cook 熟食增加且整批取回、farmCycle 收割/重種、collectSeeds 達保留+播種量、chestStore 熟食8/16調節或已檢查無需調節；禁止絕對值假成功。

- 夜間分級 NIGHT_CAPABILITY_V1（2026-12-14）：有床可達（床物品/6格內/32格內hp>=10且8格無怪）優先 sleep 跳夜；tier2=盾+甲>=2+武器+hp>=16+飽食>=16+熟食>=2+火把>=8+照明基地(基地24格內光>=8或封閉)+敵對<=1，可基地農耕/繁殖/烹飪/冶煉/整理/存箱/地下挖礦；tier3=盾+甲>=3(強甲>=2)+武器+hp>=18+飽食>=18+熟食>=4+火把>=16+方塊>=32+敵對<=1且無高危怪，可24格有限探索/收集/挖礦，單怪戰鬥仍依 combatDecision；tier1封閉內工作，tier0封洞。state.nightCapability 暴露 tier/missing，planner 夜間任務依 nightTaskAllowed 放行。

- **夜晚風險定義 NIGHT_RISK_V1（2026-12-14 使用者：會生怪才有風險）**：不以黃昏時鐘一刀切。地表敵對首刷晴 tod13188、雨12969、雷雨12648，末刷晴22812/雨23031/雷雨23352；黃昏光照安全可續作，只依回床/庇護距離+封洞預留 lead（`state.nightRisk.level=dusk/return/spawn/hostile`、`secondsToSpawn`、`leadSeconds`）。地下/陰影方塊光=0 且內部光<=7 白天也算刷怪風險，火把方塊光>0 腳下不刷；附近敵對<=16、低血提前。真正刷怪黑暗才依 tier：有床先睡、tier2 照明基地工作、tier3 有限夜行、不足封洞。

## 初學者影片/直播開局節奏（2026-12-14 BEGINNER_VIDEO_OPENING_V1）
- 來源篩選後採用：The Count 首夜小營地、Trail & Error Dad 初學者床食工具清單、MrBini 首次通關失敗修正、Minecraft.net 首日/首夜、常規三日攻略；不採 speedrun reset、伺服器離出生點1000格、keepInventory/bonus chest、第一天大房子。
- `state.humanOpening.openingGate`：石工具後身上熟食先達4；未有床+箱子+starterBase 前，planQueue/主迴圈先順路羊床→小基地/庇護→箱子，不被完整8+16庫存拖延。生活圈成立後才常駐8+16。
- `state.humanOpening.anchor`：最近床/基地/箱子/基地中心/庇護與距離；無床基地離錨點>64格不再外擴，collectFood 換區探索只在有床/基地或錨點32格內。刷怪預留由 NIGHT_RISK_V1 判斷，黃昏光照安全續作。
- armorPieces 只算已穿戴，不算背包。knowledge 新增 beginnerVideoOpening 12條，來源與規則見 beginner-video-opening/report-2026-12-14.md。

## 任務流程狀態機（2026-12-14 TASK_FLOW_V1，研究寫入）
完整研究：<workspace>/minecraft/task-flow-research/report-2026-12-14.md。
來源：Voyager https://arxiv.org/pdf/2305.16291v2.pdf ；Mindcraft https://github.com/tom-gorup/mindcraft/blob/HEAD/CLAUDE.md ；GITM https://storage.googleapis.com/arxiv-dataset/arxiv/arxiv/pdf/2305/2305.17144v2.pdf ；DEPS https://arxiv.org/abs/2302.01560 ；JARVIS-1 http://arxiv.org/abs/2311.05997 ；Plan4MC https://ar5iv.labs.arxiv.org/html/2303.16563 。
- 單一執行槽（Mindcraft）：同一時間一個 active task；periodic/light planner 與 normal 採納只能改 queued provisional tasks，不能覆蓋 running 小目標。active 只能因 succeeded、failed_terminal、deferred_policy、explicit cancel、反射緊急打斷離開 running。
- 子目標格式（GITM）：parentGoal、skill、args、requires、provides、targetCount、successPredicate、baseline、progress、attempts/maxAttempts、deadline、heartbeat、checkpoint、failureClass、resumePolicy。plan-queue 最多6個只是 provisional frontier，只有第一個 active 被承諾；每個任務邊界依最新 state 重驗下一個 requires/距離/風險（Plan4MC 執行第一技能後重新搜尋）。
- 完成驗證（Voyager critic + deterministic predicate）：優先背包增量、方塊/建築、位置、實體、箱子、成就事件；baseline/delta 必記，禁止絕對值假成功。LLM critic 只判模糊任務且看執行後 state/log/畫面，不能推翻 deterministic failure。部分進度保留，恢復只補剩餘量。
- 打斷恢復（Mindcraft modes/resume）：反射打斷存 checkpoint（位置、baseline、已完成量、目標座標/實體、剩餘量、工具耐久、interruptReason）；恢復前 preflight，predicate 已成立直接 succeeded，情境失效才 parent replan。政策取消=deferred_policy，不計失敗、不清進度。
- 失敗重試（Voyager 有限迭代 + DEPS explain）：failureClass 分 transient_path_or_target_moved、missing_precondition、unsafe_context、policy_deferred、capability_gap、no_progress_timeout、repeated_same_failure。最多3次實質嘗試，每次必須改變 target/route/tool/location/prerequisite/strategy；同簽名第2次換策略，第3次分解/延後/換區。缺前置插入前置任務，父任務 blocked 不計失敗；能力缺口分解或開技能缺口，不重跑同技能。
- 重規劃邊界（DEPS/Plan4MC）：只改 parent goal 未完成 frontier，已 succeeded 不重排不重做。Select 只排 requires 已滿足且 safety gate 通過者，依主線價值、距離、預估時間、風險、失敗歷史、新穎度排序。寫 plan 前 JARVIS-1 self-check 材料/工具/距離/夜晚/食物/回程；失敗後 descriptor+explanation 再 replan。
- 記憶（GITM/JARVIS-1）：成功軌跡以 task+context（biome/phase/inventory bucket）存 experience；失敗存 descriptor、failureClass、explanation、changedStrategy。規劃前檢索同 task/同失敗簽名。
- 指標：unfinishedSwitches 目標0、interruptResumeRate、resumeSuccessRate、falseSuccessRate、sameFailureRetryRate、partialProgressRetained。直播顯示小目標 progress/target 與狀態/延後原因。

- BED_OPPORTUNISTIC_V1（2026-12-15 使用者：床找羊浪費時間）：planner 不要排長時間 getWoolBed 找羊。床僅機會型（羊≤32格/同色羊毛≥3/村莊床≤32格順手做），無床封閉庇護+火把過夜，不阻塞食物/基地/鐵。依環境評分排任務：附近資源、時間、hp/food、敵對、地形。


## NIGHT_MINE_V1 環境判斷夜挖（2026-12-15）
- 夜間不乾等：已封閉地下/安全庇護、有鎬、無近敵時階梯/水平挖石煤鐵。full=hp>=8且food>=4/熟食>=1；cautious=低血無食（如hp6.7/food0）庇護內階梯/水平隧推進，限深錨點下8、限距14、8分鐘、hp明顯下降即停。推進優先，不保守乾等。
- 不挖：hp<=2、無鎬/鎬耐久<=2、未封閉地表、敵對<=6、水中低氧、距天亮<1分鐘。挖穿水/熔岩相鄰、洞穴敵對由既有miningGuard/fluidAdjacent擋。

## BOLD_PROGRESS_V1 planner 大膽排程（2026-12-15）
- 排程偏向主線進度而非安全填充：熟食>=4並行 mineIron、夜間 tier2/3 排 staircaseMine/mineIron/collectFood，不排 organize 乾等。
- 門檻以 boldProgress state 為準（stage/nextTask/gates）；只有 boldProgress.blockers 非空（hp<=8/低氧/creeper<10）才保守保命。
- 探索/狩獵/床門檻已放寬（見 strategy-guide BOLD_PROGRESS_V1），planner 不要用舊保守門檻自我設限。


## NO_THRESHOLD_V1（2026-12-15 使用者最終指示）

不設任何技能/策略硬門檻：策略自殺、戰鬥、食物、夜間、探索、床、基地、挖礦、存箱、打龍、失敗熔斷、冷卻、夜間延後全部刪除。技能只提供風險/勝算/資源資訊，agent 依目標、環境、資源、勝算、留言建議自行決定並記錄理由，失敗學習換策略。只保留遊戲物理不可能（沒材料不能合成、沒採集工具礦無掉落、基岩不可破、氧氣/熔岩/墜落傷害）與反射保命動作本身（上浮、逃跑、拉距、封洞、進食）。
