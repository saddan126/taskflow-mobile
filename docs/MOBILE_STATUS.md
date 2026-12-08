# Liana 手機版狀態文件
> 最後更新：2026-12-09（重複任務完成後，下一筆由 Supabase trigger liana_spawn_next_occurrence 建立〔SQL 正本在桌面 repo docs/specs/supabase-recurrence.sql〕；手機只在完成後重讀清單，仍不 INSERT tasks）
> 前次更新：2026-12-08（`calcNextDueAt` 改為純 UTC + 月底規則，與桌面 shared/date.ts 一致；換日時間改讀 Supabase `user_preferences`，以下舊段落中的「不做月底夾斷」「寫死 4」已過時）

## 技術架構
- **框架**：React 18 + TypeScript，建置工具 Vite 5，路由用 `react-router-dom` v6（`BrowserRouter`）。UI 全部為 inline style，無 CSS 框架。
- **部署**：PWA（`vite-plugin-pwa`，`registerType: 'autoUpdate'`，standalone / portrait）。Manifest 定義在 `vite.config.ts` 而非靜態 `public/manifest.json`；`public/` 只有 `icon-192.png`、`icon-512.png`。專案根目錄 `.vercel` 已被 gitignore，推測以 Vercel 部署。
- **API 連接方式**：前端直接呼叫 Supabase JS client（`@supabase/supabase-js` v2）。Supabase URL 與 anon（publishable）key 硬編碼在 `src/lib/supabase.ts`。資料存取主要透過 `src/hooks/useTasks.ts` 與 `src/hooks/useCategories.ts`，直接對 Supabase 資料表查詢/寫入，無後端 API 層。

## 目前已實作的功能
- **登入**（完整）：Email + 密碼登入（`supabase.auth.signInWithPassword`），有 session 持久化與 `onAuthStateChange` 監聽（`src/App.tsx`）。
- **快速記錄 / Capture**（完整）：輸入任務標題、選分類、選到期日，Enter 快速儲存，成功 toast、錯誤提示。樂觀新增（`useTasks.createTask`）。
- **今日焦點 / Focus**（完整）：依到期日分組顯示「逾期 / 今天到期 / 未來 7 天 / 等待中（被阻擋）」，含到期 badge 與空狀態。
- **全部任務 / Tasks**（大致完整）：依分類篩選（橫向 chip），分「進行中 / 已完成」兩區。
- **任務詳情 / TaskDetail**（可編輯）：標題、備註、分類、到期日皆可直接編輯並自動儲存（標題/備註防抖 ~900ms，分類/到期日選定即存，成功顯示低調「已儲存」）；另顯示狀態 badge、前置任務、子任務，可切換完成。重複規則僅顯示 🔁 標記、不可編輯。
- **完成切換**（完整）：三個頁面皆可勾選完成，樂觀更新（`completed` 0/1）。
- **任務依賴顯示**（僅顯示）：`useTasks` 計算 `blockedIds`，被前置任務阻擋者顯示 🔒，詳情頁顯示「等待前置任務」與前置清單。
- **分類顯示**（唯讀）：`useCategories` 讀取分類，用於篩選與色點顯示。
- **PWA 安裝**（完整）：可加到主畫面、autoUpdate。
- **今日狀態 / Today**（階段 5-A／5-B）：第 4 個分頁（記錄 / 焦點 / 今日 / 任務）。含「每日指標」今日輸入（防抖 ~900ms 自動儲存）與「每日節律」今日打點（圓點點擊、即時樂觀更新、達標顯示「✓ 今日完成」）；成功皆顯示低調「已儲存」、失敗沿用 0A 提示。
- **更替項目唯讀列表 / Maintenance（階段 1.5-B，B-1 已完成）**：第 5 個分頁（記錄 / 焦點 / 今日 / 任務 / 更替），路由 `/maintenance`。列出啟用中（`is_active = 1`）且未刪除的更替項目，依 `next_due_at` 由近到遠排序；逾期、以及在該項目自己的 `remind_days_before` 天數內到期者以顏色區隔。新增 `MaintenanceItem` 型別（`src/lib/supabase.ts`）與 `useMaintenanceItems` hook（`src/hooks/useMaintenanceItems.ts`）。
- **新增更替項目 / Maintenance（階段 1.5-B，B-2 已完成）**：更替頁加入「＋ 新增」表單（名稱、週期數字 + 單位下拉〔天/週/月〕、上次處理日〔預設 `getDailyDateKey()` 今天，可修改〕、備註選填），前端驗證名稱非空、週期數字 ≥ 1。`useMaintenanceItems.createMaintenanceItem` 沿用 `useTasks.createTask` 模式：先取 session、無 session 拋 `NOT_AUTHENTICATED`、樂觀插入（依 `next_due_at` 排序）、失敗 rollback 並依 `hasValidSession` 分類為 `WRITE_FAILED` / `SESSION_EXPIRED`。新增 `calcNextDueAt(lastHandledAt, cycleValue, cycleUnit)`（`src/hooks/useMaintenanceItems.ts`），逐字元鏡射桌面版 `electron/db/maintenance.ts` 的 `calcNextDueAt`（day/week/month + `toISOString().slice(0,10)`，刻意不做月底夾斷）。建立成功後畫面提示「對應的更替任務會在桌面開啟後產生」。**本階段僅對 `maintenance_items` 執行 insert，未觸碰 `tasks` 或 `maintenance_events` 任何資料列**（不寫 `generation_key`，該邏輯留給桌面端）；項目的編輯、刪除、完成登記仍待後續階段。
- **完成更替任務 / Maintenance（階段 1.5-B，B-4a 已完成）**：`useTasks.toggleComplete` 對 `task_type === 'maintenance' && maintenance_item_id` 的任務改走 `toggleMaintenanceComplete`（Focus / Tasks / TaskDetail 三頁沿用同一個勾選入口，無需各自改動）。流程：讀取對應 `maintenance_items`（查無則中止不寫入）→ 比對 `task.due_date` 是否等於 `item.next_due_at`（不相等只標記任務完成、不推進週期，提示「這筆不是目前這一輪，已標記完成但未推進週期」）→ 相等才把任務 `completed` 改 1 → 用 `getDailyDateKey()` 取今天、`calcNextDueAt()`（沿用 B-2 那份，未另寫）算下次到期日，兩者皆須通過 `/^\d{4}-\d{2}-\d{2}$/` 格式驗證才繼續，否則整段回捲、任務退回未完成 → 通過後 UPDATE `maintenance_items`（`last_handled_at` / `next_due_at` / `updated_at`），失敗則把任務 `completed` 退回 0 → 最後 INSERT 一筆 `maintenance_events`（`event_type: 'complete'`，記錄推進前的 `last_handled_at` / `next_due_at`），此步失敗不回捲前面已成功的步驟，只提示「已完成並推進，但紀錄寫入失敗」。**手機端完全不 INSERT `tasks`**（下一輪任務由桌面產生）；**更替任務的「取消完成」（1→0）一律拒絕、不寫入任何資料**，提示「更替任務完成後無法在手機取消，請到桌面復原」。更替頁的到期日更新採「重新讀取」：`useMaintenanceItems` 在元件掛載時就會 `load()`，使用者切回更替頁分頁時（React Router 換路由會重新掛載該頁面）即讀到推進後的 `next_due_at`，未額外加程式碼。新增 `MaintenanceEvent` 型別（`src/lib/supabase.ts`）。所有訊息此階段先沿用既有的 `actionError` 共用 toast 管道顯示；階段 B-4b 起，成功與「已完成但未推進」這類非失敗訊息改走新的中性提示管道（見下）。
- **更替任務標記、禁止手機刪除、提示樣式調整（階段 1.5-B，B-4b 已完成）**：純 UI + 唯讀查詢，本階段未新增任何寫入路徑。
  - **視覺標記**：Tasks / Focus 的任務列、TaskDetail 標題列，對 `task_type === 'maintenance'` 的任務加上綠色葉子符號 🌿（僅符號、無文字），沿用各頁既有的 🔒／badge 視覺慣例（`src/pages/Tasks.tsx`、`src/pages/Focus.tsx`、`src/pages/TaskDetail.tsx`）。Today 頁只顯示每日指標／節律，本來就不列出 `tasks`，故未加標記。
  - **禁止手機刪除更替任務**：guard 加在 `useTasks.softDelete` 這一個根源函式（`task.task_type === 'maintenance'` 直接擋下、不寫入，提示「更替任務由系統產生，請到桌面刪除對應的更替項目」），Tasks/Focus 的長按刪除與 TaskDetail 的「刪除任務」按鈕三個入口都共用同一個 `softDelete`，一次擋住全部，未逐頁加判斷。
  - **中性提示管道**：`useTasks` 新增 `actionNotice`（與 `actionError`並存、各自 3.5 秒自動清除）。B-4a 的「完成並推進成功」與「這筆不是目前這一輪，已標記完成但未推進週期」兩則非失敗訊息改走 `actionNotice`；事件記錄失敗（`已完成並推進，但紀錄寫入失敗`）與取消/刪除被拒等真正失敗訊息維持 `actionError`。成功訊息文字：「已完成並推進週期，下一輪任務會在桌面同步後產生」。Focus / Tasks / TaskDetail 三頁各自的 `Toast` 元件加上 `kind: 'error' | 'notice'` 樣式分支（notice 沿用專案既有的綠色成功配色），未抽成跨檔共用元件（沿用既有三份重複寫法，已於 `docs/BACKLOG.md` 第 4 條記錄重複度提高）。
  - **「等待桌面產生任務」標記**：`useMaintenanceItems` 新增唯讀查詢（`tasks` 表 `task_type='maintenance' AND completed=0 AND deleted_at IS NULL`，與 `maintenance_items` 查詢並行），比對每個項目的 `next_due_at` 是否有對應的未完成任務；沒有則在更替頁該項目下方顯示「⏳ 等待桌面產生任務」。全程只有 `select`，無任何寫入。（此查詢失敗時的行為見下方 B-4b-1 修正。）
  - **週期輸入改嚴格驗證正整數**：新增更替項目表單的週期數字欄位改用 `/^[1-9]\d*$/` 驗證，輸入小數或非數字時不通過驗證、不送出，並在欄位下方顯示提示文字「週期需為正整數（不可為小數或非數字）」，不再用 `parseInt` 靜默截斷（`src/pages/Maintenance.tsx`）。
- **修正「等待桌面產生任務」誤報（階段 1.5-B，B-4b-1 已完成）**：B-4b 原本在 `tasks` 補充查詢失敗時預設為空 Set，等同誤判「沒有任何開放任務」，導致每個項目都跳出假的等待提示。改為新增 `openTaskKeysKnown` 旗標（`src/hooks/useMaintenanceItems.ts`）：查詢成功才更新 keys 並標記為已知，查詢失敗則只標記為未知、保留舊資料不覆蓋；`isWaitingForTask` 在未知狀態下一律回傳 `false`（不顯示標記），而非誤判為「沒有任務」。成功時行為與 B-4b 完全相同。純邏輯修正，未新增任何查詢或寫入路徑。
- **更替項目備援記錄完成（階段 1.5-B，B-4c 已完成）**：更替頁對 `isWaitingForTask` 為 `true`（含查詢狀態未知時一律不算）的項目，在項目列下方加一個小型文字連結「記錄完成」（非顯眼主按鈕，沿用既有 inline style）；點擊後在同一列展開二次確認區塊（不用瀏覽器原生 `confirm()`、不加新套件），文案明確告知「記錄後手機無法取消，若要反悔需到桌面復原」，取消不做任何寫入。確認後 `useMaintenanceItems.recordFallbackCompletion`（`src/hooks/useMaintenanceItems.ts`）依序執行：(a) 用 `item.id` 重新對 `maintenance_items`（`deleted_at is null`）做一次全新 `select`，不信任畫面上的舊資料，查無則中止並提示；(b) `today = getDailyDateKey()`、`newNextDueAt = calcNextDueAt(today, item.cycle_value, item.cycle_unit)`（沿用 B-2 那份，未另寫），兩者皆須通過 `PLAIN_DATE_RE`（`/^\d{4}-\d{2}-\d{2}$/`，從 `useTasks.ts` 匯出重用、未重寫第二份）驗證才繼續；(c) UPDATE `maintenance_items` 的 `last_handled_at` / `next_due_at` / `updated_at`，這是整段流程的第一個寫入，失敗即中止、之前沒有任何東西需要回捲；(d) INSERT 一筆 `maintenance_events`（`task_id: null`，因為整段流程完全不讀寫 `tasks`；`generated_next_task_id: null`；不含任何 `generation_key` 欄位），此步失敗不回捲 (c)，只提示「已推進週期，但紀錄寫入失敗」。**全程對 `tasks` 零讀寫**。成功（或 (c) 成功但 (d) 失敗）後一律呼叫既有的 `reload()`（即 `load()`）重新整份讀取，讓新的 `next_due_at` 與「等待」標記立即反映，因此送出當下會短暫回到整頁 loading 畫面（沿用既有 `load()` 行為，未另寫局部更新）。完全成功時的提示文字為「已推進週期，下一輪任務會在桌面同步後產生」，走新增的 `useMaintenanceItems` 內 `actionNotice`（綠色、3.5 秒自動清除，命名與樣式沿用 `useTasks` 既有的 `actionError`/`actionNotice` 慣例，但這是獨立的一組 state，不是同一個 hook 實例）；真正失敗訊息維持紅色 `actionError`。（提示計時與並發寫入的修正見下方 B-4c-1。）
- **修正備援入口並發寫入與提示時序（階段 1.5-B，B-4c-1 已完成）**：純邏輯修正，未新增任何寫入路徑。
  - **防止並發重複寫入**：`confirmingId`／`recordingId` 原本是頁面層級各自獨立的單一值，在某一項目寫入中時點擊另一項目的「記錄完成」會把 `confirmingId` 換走，讓正在寫入中的項目重新顯示連結、可能被二次觸發並行寫入。改為新增 `requestConfirm`（`src/pages/Maintenance.tsx`）：只要 `recordingId` 非空就直接拒絕開新的確認框；同時把 `linkDisabled={recordingId !== null}` 傳給每一列 `ItemRow`，讓所有項目的「記錄完成」連結在任何一項寫入中時一律停用（灰字、`disabled`、不可點擊），寫入結束後才恢復，而非隱藏。
  - **成功提示不再被 reload 吃掉計時**：`useMaintenanceItems.load()` 改為回傳 `boolean`（`true`＝主要的 `maintenance_items` 讀取成功）。`recordFallbackCompletion` 改成先 `await load()` 完成、確定畫面已離開 loading 狀態，才呼叫 `setActionNotice`／`setActionError`，避免原本「先設訊息、reload 使 `loading` 變 true、`Maintenance()` 提早 `return <LoadingScreen />` 導致 toast 從未真正顯示、卻已開始倒數 3.5 秒」的問題（慢連線下可能整個看不到提示）。
  - **reload 失敗會被看到**：若寫入本身成功但緊接著的 `load()` 失敗（`reloadOk === false`），改用既有的紅色 `actionError` 顯示「已推進週期，但畫面重新整理失敗，可能未顯示最新狀態，請下拉重新整理」，取代原本會被綠色成功提示蓋掉的情況；沒有新增第三種 toast 樣式，仍只有 `error`（紅）/`notice`（綠）兩種。
- **修正備援入口鎖定可能卡死（Phase 1.5-B 收尾）**：`Maintenance.tsx` 的 `handleConfirmRecord` 原本沒有 `try/finally`，若 `recordFallbackCompletion` 拋出未捕捉例外（例如離線時底層 fetch 直接 reject，或某筆項目資料異常導致 `calcNextDueAt` 內 `Invalid Date.toISOString()` 拋出 `RangeError`），`recordingId` 永遠不會被清成 `null`，而 B-4c-1 的鎖定設計是全域的（`recordingId` 非空時所有項目的「記錄完成」連結都停用），後果會是整頁功能永久卡死、只能重新整理頁面解除。已改成 `try { await recordFallbackCompletion(itemId) } catch { ... } finally { setRecordingId(null); setConfirmingId(null) }`，確保無論成功、正常失敗或例外都一定會解鎖；`catch` 區塊另外設定本頁新增的 `fallbackError` 狀態（3.5 秒自動清除，走既有紅色 `error` 樣式，不新增第三種 toast），顯示「暫時無法完成，請稍後再試」，不再靜默吞掉例外。只動這一個函式與其對應的最小提示狀態，未調整 B-4c-1 的鎖定設計本身（`confirmingId`／`recordingId` 語意不變）。

## 尚未實作的功能（對比桌面版）
以下為桌面版已有、手機版尚未實作者：
- ⏳ **每日節律（Daily Rhythm，部分實作，階段 5-B）**：手機端在「今日狀態」頁可對「啟用中且未暫停」的節律項目做今日打點（圓點點擊：點空心亮到該位置、點最後實心退一格；達標顯示「✓ 今日完成」）。以 `(user_id, item_id, date)` upsert 寫入 `daily_rhythm_logs`，當天第一筆建立時快照 `target_count` / `unit_value`、之後只更新 `completed_count`。節律項目的新增/編輯/刪除/暫停留在桌面版（`daily_rhythm_items` 手機端唯讀）。
- ⏳ **每日指標（Daily Metrics，部分實作，階段 5-A）**：手機端新增「今日狀態」頁，可輸入/修改「今日數值」（依指標 `type` 分流寫入 `value_number` / `value_text`，以 `(metric_id, date)` 為衝突鍵 upsert、不重複桌面的當日紀錄；日期 key 用 `getDailyDateKey()`）。指標的新增/編輯/刪除管理仍留在桌面版（`daily_metrics` 手機端唯讀）。
- **每日軌跡（Daily Track）**：無。
- **收成紀錄（Harvest）**：無。
- **冷藏清單**：無。
- **行事曆**：無（僅有單一任務的 due_date 文字，沒有月曆/週曆視圖）。
- **關係圖**：無（依賴關係只用清單與 🔒 呈現，無圖形化）。
- **批次操作**：無（無多選、無批次完成/刪除/移動）。
- **任務依賴關係**：僅能「顯示」被阻擋狀態與前置清單；**無法新增、編輯或移除依賴**（`task_dependencies` 只讀不寫）。
- **重複任務**：僅在詳情頁顯示 🔁 標記（依 `recurrence_rule` 是否存在）；**無法設定重複規則，也沒有重複任務的自動生成邏輯**。
- **其他（依程式碼判斷）**：
  - ✅ **編輯任務（已實作，階段 2-A）**：標題、備註（detail）、分類、到期日可在 TaskDetail 直接編輯並自動儲存。重複規則、`parent_id`、`starred`、`manual_order`、`completed` 等欄位不在編輯範圍、儲存時原封不動。
  - ✅ **刪除任務（已實作，階段 2-B）**：軟刪除（寫入 `deleted_at`，不真的移除），詳情頁有「刪除任務」按鈕、列表長按該列觸發；刪除後底部出現「已刪除／復原」提示約 5 秒，點復原即把 `deleted_at` 清回 null。被軟刪除者於所有查詢隱藏。
  - **建立子任務**：詳情頁可看子任務，但無法新增（`createTask` 固定 `parent_id: null`）。
  - ✅ **星標 / starred（已實作，階段 2-B）**：詳情頁與列表（Tasks / Focus）的任務列皆有星星開關，點擊切換 `starred` 0/1（樂觀更新、失敗退回）。此階段僅做加星與顯示，未改動排序。
  - **手動排序**：依 `manual_order` 排序顯示，但無拖曳/重排 UI。
  - **分類管理（CRUD）**：分類只讀，無新增/改色/刪除。
  - ✅ **搜尋（已實作，階段 3）**：全部任務頁有標題即時搜尋（不分大小寫、部分符合、純前端篩選），與分類篩選疊加；空結果顯示「沒有符合的任務」。進階篩選（依日期/星標等）仍無。建立子任務已決定不做（見設計總則）。
  - **註冊新帳號 / 忘記密碼**：登入畫面只有登入，無註冊或重設密碼。

## 與桌面版的資料同步
- **共用的 Supabase 資料表**：`tasks`、`categories`、`task_dependencies`，另加 `maintenance_items`（讀 + 新增 + 完成流程 update，階段 1.5-B B-2／B-4a）與 `maintenance_events`（僅新增，B-4a）。手機與桌面連同一個 Supabase 專案（`svdtwblpjwdkjpvzsvpt`），以 `user_id` 區隔資料。
- **目前同步狀況（手機建立的任務電腦是否看得到）**：可以。寫入的是同一個資料庫的同一張 `tasks` 表、同一個 `user_id`，桌面端重新載入即可看到手機建立的任務，反之亦然。
- **已知同步問題**：
  - **無 realtime 訂閱**：手機端只在元件掛載或切換分類時 `load()`，不會即時收到其他裝置的變更。**階段 4 已加入下拉刷新**：在 Focus / Tasks 列表頂端下拉即可手動重新抓取最新資料（保留目前的分類篩選、搜尋字與排序）；realtime 即時訂閱仍待評估。
  - **樂觀更新不重載**：`toggleComplete` 改完不重新抓取，多裝置同時操作可能短暫不一致。
  - **時間戳由前端產生**：`created_at` / `updated_at` 由裝置本地時鐘以 ISO 字串寫入，跨裝置時鐘不同步時排序可能受影響。
  - **`manual_order` 寫入固定值**：`useTasks.createTask` 一律寫入 `9999`，與桌面版的排序基準是否一致尚未驗證。（先前 `lib/api.ts` 用 `Date.now()` 的分歧已隨該死碼於階段 1 刪除而消失。）

## 已知問題與限制
- ✅ **`src/lib/api.ts` 死碼（已修復，階段 1）**：確認全專案無任何 import 後已整檔刪除。App 走 `hooks/useTasks.ts` + `lib/supabase.ts`，不再有與 `useTasks` 行為不同的重複邏輯（`manual_order`、舊 UTC 日期算法）。
- ✅ **`Tasks.tsx` CSS bug（已修復，階段 1）**：第 29 行 `calc(20px + env(safe-area-inset-top)` 補上缺少的右括號，`calc()` 正確閉合，瀏海安全區 padding 恢復生效。
- ✅ **時區邊界（已修復，階段 0B）**：原本 `daysFromToday` 用 `new Date('YYYY-MM-DD')`（UTC 午夜）混本地 `setHours`、`todayStr` 用 `toISOString().slice(0,10)`（UTC 日期），跨日時段會差一天。現已統一為單一算法 `getDailyDateKey()`：一律用本地時間，並套用凌晨 4 點換日（`DAILY_RESET_HOUR = 4`），與桌面版一致；`todayStr` / `daysFromToday` 皆改為以此為基準（`daysFromToday` 用本地午夜相減 + 四捨五入避開 DST）。
- **寫入皆需連線、無離線佇列**：雖是 PWA，但建立/完成任務都直接打 Supabase。失敗時會依原因區分提示（未登入 / 登入失效 / 其他），**不再一律說成「離線」**，並把畫面狀態回正（階段 0A）。仍**刻意不做**離線佇列、自動重試、衝突解決或快取寫入。
- ✅ **未登入假成功（已修復，階段 0A）**：`useTasks.createTask` 寫入前先檢查 `supabase.auth.getSession()`，無 session 直接拋出 `NOT_AUTHENTICATED`，不做樂觀新增、不顯示成功；Capture 改顯示「尚未登入，無法儲存」。寫入後若失敗，會再依 session 是否有效分為 `SESSION_EXPIRED`（「登入狀態已失效，請重新登入後再試」）或 `WRITE_FAILED`（「暫時無法儲存，請稍後再試」）。
- ✅ **完成切換缺錯誤處理（已修復，階段 0A）**：`useTasks.toggleComplete` 改採 try/catch，寫入失敗會把該任務退回切換前狀態，並依失敗原因彈出提示——session 失效顯示「登入狀態已失效，請重新登入後再試」，其他（離線 / 伺服器拒絕）顯示中性的「暫時無法更新，請稍後再試」。Focus / Tasks / TaskDetail 共用同一份 rollback 邏輯（TaskDetail 改為寫入成功後才更新本地狀態）。
- **anon key 硬編碼於原始碼**：雖為 publishable key，仍應確認 Supabase RLS 已正確設定，避免越權讀寫。
- ✅ **無錯誤邊界（已修復，階段 1）**：`App.tsx` 加入 `ErrorBoundary` 包住最外層；頁面 render 例外時顯示「畫面好像出了點問題，請重新整理試試」與重新整理按鈕，不再整片白畫面。
- ✅ **每日指標今日輸入寫入失敗（已修復，階段 5-A 後）**：`useDailyMetrics.saveValue` 的 upsert `onConflict` 原寫成 `(metric_id, date)`，與 Supabase 實際唯一鍵 `(user_id, metric_id, date)` 不符，導致 Postgres `42P10`（找不到對應唯一約束）、寫入失敗但症狀只顯示「暫時無法儲存」。已修正 `onConflict` 為 `(user_id, metric_id, date)`。
  - **經驗教訓**：Supabase 上 `daily_*` logs 表的唯一鍵**包含 `user_id`**（與桌面本機 SQLite 的唯一鍵不同）。未來實作 `daily_rhythm_logs` 寫入時，`onConflict` 應預期為 `(user_id, item_id, date)`，動工前先用 `pg_indexes` 查詢確認實際欄位再寫。

## 待處理項目
- ✅ 下拉刷新已完成（階段 4，Focus / Tasks）；Supabase realtime 即時訂閱仍待評估（保留為後續項目）。
- 換日時間（`dailyResetHour`）已改從 Supabase `user_preferences` 讀取（2026-12-08），手機唯讀；讀不到用快取或 4。
- 規劃重複任務的實際生成邏輯，而非僅顯示標記。
- 登入畫面評估補上註冊 / 忘記密碼入口。

## Phase 1.5-B 階段還原點
> 若某階段上線後需要回退，可用下列 commit hash 對照回退目標；commit 內容
> 請用 `git show <hash> --stat` 或 `git log <hash> -1` 查閱，本清單只記錄
> 對照表，不重複描述每個 commit 做了什麼（詳見上方「目前已實作的功能」對應
> 段落）。

| 階段 | 內容 | commit hash |
|---|---|---|
| B-1 | 唯讀列表 | `b886214`（前一版：`ec823a3`） |
| B-2 | 新增項目 | `799e6a4` |
| B-4a | 完成更替任務 | `3ca67ee` |
| B-4b | 標記與刪除防護 | `3029f64` |
| B-4b-1 | 修正等待標記誤報 | `7b681c0` |
| B-4c | 備援記錄完成 | `5f413c3` |
| B-4c-1 | 修正並發與提示時序 | `df2d2fb` |

桌面對應版本：v1.4.20260806（含 post-pull 補產生）。

## 2026-12-08 整理（未 push）
- 本機路徑搬到 `D:\Billy\Claude\Liana\mobile`（桌面版在 `..\desktop`）。
- 刪除 `docs/specs/OVERVIEW.md`（停在 v1.1 的桌面規格舊副本）。產品總規格請看桌面 repo 的
  `docs/specs/OVERVIEW.md`，不在本 repo 另存。
- 刪除空的雜項資料夾 `src/{lib,hooks,pages,components}`、`src/{lib,pages,components}`、`src/components`。
- 還原點：tag `pre-phase1-20261208` = `6e85471`。

## 2026-12-08 第 4 階段：外部工作併入「工作」分類（2026-12-09 併入 main 上線，還原點 aff9f40）
- 全部任務選「工作」分類（cat-work）時，在自己的未完成任務後面接一段唯讀清單「來自 Digger」，
  資料是 Supabase `external_work_items`（桌面從 Digger 等外部工具上傳）。依期限排序，逾期只用中性文字，
  搜尋框也會篩到。下拉重新整理會一起更新。
- 比利 2026-12-08 決定：不另開分頁。原本的「工作」底部分頁已移除。
- 2026-12-09 改為任務列外觀＋寫回（比利：可以點完成、改日期、備註）：「全部」與「工作」分類都會顯示。
  每列有完成圈圈、棕色「Digger」小標籤、期限；點一下展開改期限、寫備註、「不用做」（會先確認）。
  寫入 `external_work_items` 的 mark_state / mark_due / mark_note，加 mark_at、mark_pending=true；
  桌面同步時把這些標記交給 Digger（`data/liana_marks.json`），Digger 收下後下次上傳就會關掉該筆。
  已標完成或不用做的列立刻隱藏。寫入失敗會回退並出紅色提示。需先在 Supabase 執行桌面 repo 的
  `docs/specs/supabase-external-work-marks.sql`（加欄位），否則讀取會失敗並保留舊畫面。
  程式：`src/hooks/useExternalWork.ts`、`src/pages/Tasks.tsx` 的 WorkSection / ExtRow。

## 更替功能驗收清單
> 供日後改版做回歸測試重跑；以手動操作描述「去哪一頁、做什麼、應該看到
> 什麼」，不寫變數名或函式名。

1. 打開「更替」分頁，確認畫面列出目前啟用中的項目，每筆都顯示下次到期日與剩餘天數；已逾期的項目要有紅色的視覺區隔（框線或文字顏色），與其他項目明顯不同。
2. 到「全部任務」或「今日焦點」頁，確認由更替項目產生的任務標題旁邊有一個綠色葉子小圖示；一般手動建立的任務標題旁邊沒有這個圖示。
3. 在「全部任務」或「今日焦點」頁長按一筆更替任務，確認畫面跳出「無法在手機刪除、請到桌面刪除」之類的提示，且該任務仍留在清單中、沒有消失；再長按一筆一般任務，確認可以正常刪除（出現「已刪除」提示，且該任務從清單消失）。
4. 到「更替」分頁按「＋ 新增」，在週期欄位輸入小數（例如 1.5）或非數字，確認畫面顯示錯誤提示且無法送出；改輸入正整數（例如 7）後可以正常送出成功。
5. 找一筆已經有對應任務的更替項目，把該任務標記完成，回到「更替」分頁確認這筆項目的下次到期日已經往後推進，且畫面出現的提示是綠色（不是紅色）。
6. 找一筆「尚未有對應任務」的更替項目（或等桌面同步跑一輪，讓某筆項目變成這個狀態），確認畫面上出現等待桌面產生任務的提示文字，並且下方多了一個「記錄完成」的入口。
7. 按下「記錄完成」，確認畫面先跳出二次確認的文字說明、不會立刻執行；按「取消」後確認該項目的到期日與狀態都沒有改變。
8. 對某一筆項目按「記錄完成」並確認送出後，趁畫面還在處理時查看清單，確認「所有」項目的「記錄完成」入口都變成無法點擊的停用狀態，不是只有正在處理的那一筆。
9. 在桌面版對同一使用者帳號同步一次，確認該更替項目底下只多出一筆未完成任務，而不是兩筆或以上（驗證手機端沒有重複產生、桌面端補產生邏輯正常）。
