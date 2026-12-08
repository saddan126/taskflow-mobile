# Liana 手機版 開發指引

> 本檔每個 session 自動載入,只放「路由 + 不可違反的規則」。
> 細節在引用檔,需要時才讀,不要每次全讀。
> 本檔是手機版(taskflow-mobile)專用;桌面版有自己的 CLAUDE.md,兩者規則不通用。

## 專案背景

React + Vite + TypeScript 的 PWA,是 Liana 桌面版(Electron)的手機端 companion。
前端直接連 Supabase,**沒有自建後端、沒有本機資料庫、沒有同步層**,靠 RLS 隔離資料。
與桌面版共用同一個 Supabase 專案,以 user_id 區分。

**手機版定位:快速記錄 + 看目前狀況。**
結構性設定(任務階層、依賴關聯、重複規則、分類管理等)一律留在桌面版建立,
手機版可唯讀顯示,不提供新增/編輯入口。

## 文件路由(需要時才讀對應檔案)

| 情境 | 讀 |
|---|---|
| 目前已實作到哪、各階段還原點、驗收清單 | docs/MOBILE_STATUS.md |
| 已發現但暫緩的事項、已知限制 | docs/BACKLOG.md |
| 手機版定位與設計總則 | docs/BACKLOG.md 的「設計總則」段 |
| 枝葉更替的跨端脈絡與增生 bug 歷史 | 桌面 repo 的 docs/specs/maintenance-phase15-handoff.md |
| 協作角色與流程(Chat/Code/Billy) | 桌面 repo 的 docs/specs/COLLABORATION.md |

## 語言要求

- 所有 UI 文字使用繁體中文;程式碼註解可用英文
- 命名慣例:UI 顯示「枝葉更替/更替」,技術命名一律 maintenance
- 語氣支持型、不責備型,不製造壓力感

## 路徑對照

| 用途 | 路徑 |
|---|---|
| Supabase client 與共用型別(Task、MaintenanceItem) | src/lib/supabase.ts |
| 任務讀寫、完成流程、日期工具 getDailyDateKey | src/hooks/useTasks.ts |
| 更替項目讀寫、calcNextDueAt、備援記錄完成 | src/hooks/useMaintenanceItems.ts |
| 路由與底部導覽 | src/App.tsx |
| 頁面 | src/pages/(Capture / Focus / Today / Tasks / TaskDetail / Maintenance) |
| 進度文件 | docs/MOBILE_STATUS.md |
| 待辦與已知限制 | docs/BACKLOG.md |

**注意:`src/lib/types.ts` 是零 import 的孤兒檔(BACKLOG 第 6 條),
權威型別在 `src/lib/supabase.ts`,不要改錯檔。**

## 每次修改後必做

1. 更新 docs/MOBILE_STATUS.md(進度、還原點 commit hash)
2. 必要時更新 docs/BACKLOG.md(新發現的暫緩事項、已知限制)
3. 執行 `npx tsc --noEmit` 與 `npm run build`,兩者零錯誤才算完成
   (型別檢查通過不等於建置通過,兩個都要跑)
4. critic 模式審查本次修改。**每個 ✓ 必須附證據(檔案:行號 / 實跑輸出);
   無證據的 ✓ 視為未驗、直接退回。**

## 給 Claude Code 的硬性限制

1. 禁止自行截圖、禁止用 PowerShell 操作視窗或模擬按鍵;
   改完程式碼只回報改了哪些檔案,截圖與實機驗收由 Billy 自己做。
2. 指令與命令分步驟、每行簡短(PowerShell 解析上限約 965 bytes)。
3. `git add` 一律用明確路徑逐一指定,**禁止 `git add -A`**
   (曾誤把不相關檔案掃進 commit)。
4. 治理文件(本檔)由 Chat 產出、Billy 手動貼上,Claude Code 不自行產生,
   以免 markdown 跳脫字元被破壞。
5. 回報格式:結論 / 檔案:行號 / 異常。長證據落檔後傳路徑,不要整段貼進回報。

## 已知陷阱(安全關鍵,常駐本檔)

### 鐵則①:手機端絕不產生 tasks

更替任務一律由**桌面**產生。手機對 tasks 只做兩種寫入:
標記完成(completed 0→1)、以及既有的一般任務 CRUD。

**手機端嚴禁 INSERT 任何 task_type = 'maintenance' 的任務。**
原因:防重複產生的唯一索引只存在桌面本機,雲端**沒有**這道防線。
手機若自行產生更替任務,同步往返會重演增生 bug(歷史上曾清掉 38 筆分身)。

### 鐵則②:雲端沒有 generation_key,也沒有唯一約束

雲端 tasks 表**不存在** generation_key 與 generated_by 兩欄,
桌面 pull 時會用「任務的 maintenance_item_id + due_date」在本機自行重算鑰匙。

因此:
- **手機端嚴禁撰寫任何 generation_key 相關程式碼**(寫了也寫不進去)
- 手機唯一的義務是:寫入的 `next_due_at` 必須是**純 YYYY-MM-DD 文字**,
  且**絕不可為空或畸形**。寫入前一律用嚴格正則驗證(PLAIN_DATE_RE,
  定義並 export 於 src/hooks/useTasks.ts)。
- 空字串或畸形值不會造成增生,但會讓桌面產生一筆日期畸形的任務。
  在寫入端擋,比在下游擋有效。

### 鐵則③:日期有兩種情境,做法不同,不要混用

**情境一「取得今天是幾號」** → 一律用既有的 `getDailyDateKey()`
(src/hooks/useTasks.ts,本地時間 + 換日時間,預設凌晨 4 點)。
**嚴禁用 `toISOString()` 取今天**,會變成 UTC 日期,台北凌晨會差一天。

**情境二「由純日期字串推算下次到期日」** → 一律用既有的 `calcNextDueAt()`
(src/hooks/useMaintenanceItems.ts)。它是純 UTC 運算,輸入輸出都是純日期字串,
必須與桌面 shared/date.ts 的同名函式產生**逐字元相同的結果**
(桌面 shared/date.test.ts 有測試釘住)。

**只能兩端一起改。** 單邊修改會讓兩端算出不同的 next_due_at,鑰匙就對不上。
月週期遇短月移到月底(1/31 加一個月 → 2/28,閏年 2/29),2026-12-08 Billy 拍板;
改之前是溢位到 3/3。
週期單位只有 day / week / month 三種,**不得新增 year**
(桌面的日期計算沒有 year 分支,寫入 year 會讓該項目永遠推不動)。

### 鐵則④:更替任務不可在手機刪除

手機軟刪一筆更替任務,會讓桌面的防重複索引條件失效
(該索引只管未刪除的任務),桌面下次補產生時會用同一個日期再建一筆
—— 使用者會看到「刪掉的東西自己跑回來」。

防護加在 `softDelete` 函式本身(單一集中點),不要在各頁面各擋一次;
新增刪除入口時會自動被涵蓋。

### 鐵則⑤:upsert 的 onConflict 必須與資料庫實際唯一鍵一致

daily_* 這類 logs 表的唯一鍵含 user_id(例如 user_id, metric_id, date)。
動工前先用 pg_indexes 查該表**真實**唯一鍵,**不要用 id、不要猜**。

### 換日時間從雲端讀,手機只讀不寫(2026-12-08 起)

換日時間存在 Supabase `user_preferences.daily_reset_hour`(兩端共用,預設 4)。
桌面設定頁可改並推上雲;手機登入後由 `loadDailyResetHour()`(useTasks.ts)讀取,
快取在 localStorage,讀不到(離線、無資料列、值不合法)就維持快取或 4。
不要在手機加修改入口,也不要在別處另寫一個寫死的換日時間。

### 時間戳一律用 ISO 8601

`created_at` / `updated_at` 一律用 `new Date().toISOString()`,
不要用空格格式,否則同步比較會出錯(此專案曾因此讓資料同步不上去)。

### 寫入失敗要老實提示,不假成功

沿用既有的樂觀更新 + rollback + `hasValidSession()` 失敗分類:
連線問題與登入失效要給不同文案,畫面要回退到寫入前的狀態。
提示管道:失敗走 actionError(紅),成功與中性訊息走 actionNotice(綠)。

## 枝葉更替:跨端分工(Phase 1.5-B 定案)

| | 手機 | 桌面 |
|---|---|---|
| 看項目與到期 | ✓ | ✓ |
| 新增更替項目 | ✓ | ✓ |
| 完成一筆更替任務 | ✓ | ✓ |
| 推進項目週期(上次處理日、下次到期日) | ✓ | ✓ |
| 寫完成事件 | ✓ | ✓ |
| **產生下一輪任務** | **✗** | **✓** |
| 取消完成 / 復原 | ✗ | ✓ |
| 刪除更替任務 | ✗ | ✓ |

手機完成或推進後,桌面**同步一次**即會產生下一輪任務並讓舊任務退場
(需桌面 v1.4.20260806 以上,含 post-pull 補產生)。
手機端因此**看不到**剛推進出來的下一輪任務,這是設計如此,不是 bug;
尚無對應任務的項目會顯示「等待桌面產生任務」。

使用者只建立「項目」,不手動建立「任務」——兩端一致,手機不提供建立更替任務的入口。

## Supabase

- URL:https://svdtwblpjwdkjpvzsvpt.supabase.co
- anon key 硬編碼於 src/lib/supabase.ts(非環境變數),資料隔離**完全依賴 RLS**
- 只有 createTask / createMaintenanceItem 會顯式帶 user_id;
  其餘寫入僅用 `.eq('id', ...)` 篩選,沒有應用層的第二道防線
- 雲端欄位型別必須以 information_schema 實查對齊,**不可推斷**
  (tasks.user_id 是 uuid 不是 text;maintenance_items.next_due_at 是 text)
- 驗證資料是否真的寫入:到 Supabase SQL Editor 直接查表確認

## 部署與驗證流程

1. 改完 → commit → `git push origin main`(**只有 main 一個分支**)
2. Vercel 自動重新部署(1~3 分鐘)
3. Vercel 後台 → Deployments 確認最新一筆:時間對、綠色 Ready、Production
4. 用手機開正式網址驗證

**正式網址:https://taskflow-mobile-eight.vercel.app**(有 `-eight` 字尾)
舊網址 taskflowmobile.vercel.app **不是本專案**,不要用。

**push 即上線,沒有 staging 分支。** 每個階段的還原點 commit hash
記在 docs/MOBILE_STATUS.md,出事時據此回退。

## PWA 快取(一定會遇到)

線上更新後畫面常還是舊版。逼它拿新版:徹底關閉 App 再重開 /
移除主畫面圖示重加 / 清該站快取與 Service Worker。
排查可用無痕,但無痕不一定繞得過 Service Worker。

**「改動沒生效」的第一個假設應該是快取,不是程式壞掉。**

## 多裝置同步特性

非即時同步。手機改的東西,桌面需同步一次才會抓到;
手機端可下拉重新整理抓最新。這是架構特性,不是缺陷。
