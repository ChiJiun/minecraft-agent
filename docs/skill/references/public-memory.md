# 公開高手記憶與技能庫

整理於 2026-12-13。結論：有，而且最有價值的是 Voyager 公開的已學習技能庫。

## Voyager（MineDojo）

- MIT 授權，repo 內附已學習的 skill library，技能是可執行的 Mineflayer JavaScript 程式加描述，存在 skills.json，可檢查、可載入到新世界重用。
- 技能經成功驗證才入庫，可組合，例如做鐵鎬重用冶煉與木棍技能。
- 注意：原版針對 1.19 與其 control primitives，導入 1.21.4 前要逐一審查、改寫介面、在我們世界驗證，不能整包盲裝。

## Mindcraft

- 開源 mineflayer agent，skills.js 有完整低階技能：移動、採集、合成、冶煉、箱子、戰鬥、進食；modes 是反射層，含自我保存、脫困、膽小逃跑、自衛、狩獵。
- 值得參考反射優先序與技能函式設計，改寫成我們的版本。

## minecraft-agent-swarm

- 宣稱 57 個 Voyager 風格技能加手寫技能，多 bot 分工。參考技能清單與分工，不搬多 bot 架構。

## JARVIS-1、GITM、DEPS、Steve-Eye

- 研究型 agent，記憶與規劃方法值得學，但多為論文與模型權重，不是可直接導入的 mineflayer 技能庫。JARVIS-1 多模態記憶、GITM wiki 知識加文字記憶、DEPS 錯誤解釋修正計畫。

## 導入原則

- 優先序：Voyager 技能庫逐項審查改寫，Mindcraft 反射與技能設計，agent-swarm 技能清單。
- 每個導入技能記錄來源、授權、改寫內容、驗證結果。
- 驗證通過才進我們的技能庫，失敗寫檢討。
