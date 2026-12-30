# FULL-ACCEPTANCE-01｜全系統實際操作驗收與 Supabase 回傳上限查核

## 驗收摘要

- 驗收日期為 2026/12/30（台灣時間）。基準為 `main` 的 `c28a1586d04118eb2f0ef7dc2335db4954dde60c`（PR #54）。01～07 及既有功能的自動與資料庫回歸均通過。瀏覽器、正式專案與實體設備的個別結果見下表。[基準版本](https://github.com/ms0356372/Itri-sona-system/commit/c28a1586d04118eb2f0ef7dc2335db4954dde60c)
- **隔離 PostgREST 實測確認 P1 資料正確性風險。** 回傳上限設定 1,000 時，受檢名單、檢查輪次、標準候檢順位與場次清單均可在 HTTP 200 下截斷。畫面、統計與 Excel 會接受部分結果，原排程重傳也可能失敗。
- 正式專案的 Max Rows 與歷史單場最大資料量待管理者確認。全面正式使用前，應完成容量核對與實體工作站驗收。若預期會觸及任一查詢邊界，應先修正並重驗該流程。

### 環境與安全邊界

| 項目 | 實際環境 |
| --- | --- |
| 作業系統、工具 | Debian GNU/Linux 13 x86_64、Node 22.24.0、npm 11.19.1、Chromium 156.0.8078.79，Asia/Taipei 日期與時區 |
| SQL 回歸 | 專案既有 `scripts/test-room-away-db.sh`，Docker 中的一次性 `postgres:17-alpine` 容器，無對外網路 |
| HTTP 與瀏覽器 | PostgreSQL 17.12、PostgREST 12.2.12，套用基準版 15 個 migrations，開放於本機 loopback。瀏覽器使用實際 Vite 建置檔及 Supabase JS。HTTP 讀寫使用測試 JWT 及既有 `authenticated` 或 `anon` 權限 |
| 平台替身 | 登入、登出由本機 Auth 替身提供。瀏覽器使用本機 WebSocket 替身發送資料更新事件。PostgreSQL 保留 `auth.uid()`、RLS、角色及 publication。Supabase Auth 帳號生命週期與正式 Realtime 端到端待實測 |
| 測試資料 | 執行既有 fixture 產生器於暫存目錄，另建立虛構公司、場次及 Excel 供上傳。大量資料另行 seed。測試伺服器及瀏覽器使用隔離環境，未查詢正式資料或修改其設定 |
| 工作站 | 獨立 Chromium contexts 模擬報到站、控制台、診間 A、診間 B、匿名看板與容量查核，瀏覽器儲存獨立。Windows、Android 硬體及掃描器須現場驗收 |

## 自動化與資料庫測試

| 命令 | 結果 | 證據 |
| --- | --- | --- |
| `npm install --package-lock-only --ignore-scripts`、`npm ci` | PASS | 沿用 CI 的暫存鎖檔流程。乾淨安裝 599 個套件 |
| `npm run typecheck`、`npm run lint` | PASS | 兩項 exit 0 |
| `npm test` | PASS | 首輪 72 檔、1,259 通過、0 失敗、0 跳過，182.82 秒。此輪 `room-away-ui.test.tsx` 通過 |
| `npm run build` | PASS | Vite 12.70 秒，產生 PWA service worker 及 14 項 precache |
| `bash scripts/test-room-away-db.sh` | PASS | 首次因 sandbox 拒絕 Docker socket 停在環境前置步驟。以 Cloud 管理權限執行原命令後 exit 0，共 51 條 PASS 訊息。覆蓋回填、診間離席／數量／租約、權限、追加、報到冪等與競態、公開投影、標準與簡易順位。其餘四個 DB 腳本共用同一套回歸 |
| `git diff --check` | PASS | 基準及報告差異檢查 |
| GitHub Actions，基準 SHA | PASS | CI 與 GitHub Pages workflow 皆成功。為驗收分支另外建立文件 PR。[基準 CI](https://github.com/ms0356372/Itri-sona-system/actions/runs/52498398809) · [基準 Pages](https://github.com/ms0356372/Itri-sona-system/actions/runs/52498398802) |

三張矩陣合計 52 項，15 PASS、7 FAIL、26 PARTIAL、4 NOT RUN。依 case ID 計數。PASS 代表該列所列方法及範圍符合預期。FAIL 代表可重現的不符。PARTIAL 代表已有部分實證。NOT RUN 代表該環境的操作尚未執行。

## 01～07 驗收矩陣

| ID | 情境與預期 | 實際與證據 | 結果 |
| --- | --- | --- | --- |
| SM01-01 | 今日、未來、過去、全部依台灣日期分類，可依部分公司名稱搜尋 | `session-dates.test.ts`、`session-room-count-app.test.tsx` 驗證日期及篩選。瀏覽器實測部分公司名稱與今日／未來切換，當前選擇被隱藏時詳細區保留 | PASS |
| SM01-02 | 今天唯一場次可自動選。多場需手選。重整保留可用選擇與租約 | 自動測試涵蓋選擇優先序。瀏覽器使用不同 contexts 選同一場次並驗證租約。實際登入與實體跨場待驗 | PARTIAL |
| SM01-03 | 未關閉的舊場次可選，新建後選取新場 | 瀏覽器確認新建後直接選取，自動測試涵蓋過去日期與切換。超出場次清單上限時舊場次漏掉，見 API-11 | PARTIAL |
| SM02-01 | 複製兩模式的公司、模式與房數，日期待選，新場資料獨立 | `session-room-count-app.test.tsx` 驗證欄位、日期清空、新場清單。DB 回歸驗證初始化與跨場次隔離。兩種模式實際複製並選取不同日期 | PASS |
| SM02-02 | 同公司可共用本機大名單，新場無排程、受檢者、上傳、租約、檢查、公開連結 | `session-room-count-app.test.tsx` 與 roster/DB 測試驗證獨立資料及共用大名單。所有實際完整複製比較項目待驗 | PARTIAL |
| SM03-01 | 醒目統計、確認文字與匯出提示。取消零寫入 | `session-room-count-app.test.tsx` 涵蓋統計、警示與取消。清單超上限時統計仍可能低估，見 API-05～06 | PARTIAL |
| SM03-02 | 標準清除、簡易清除、刪除依範圍完成。當前本機排程與上傳狀態隨成功清除 | 原 migrations 與 DB 腳本核對 RPC、權限、清除及 cascade。App 回歸核對保留的大名單、其他場次與舊本機資料。實際清除兩模式並刪除獨立的複製場次 | PASS |
| SM03-03 | 雲端失敗保留本機。雲端成功本機失敗只重試原 UUID。切場、撤權、登出、晚到回應安全 | `session-room-count-app.test.tsx` 與 `staff-permissions-app.test.tsx` 受控替身覆蓋。實際網路斷線、設備回報待驗 | PARTIAL |
| SM04-01 | 姓名、前導零工號、原報到號碼可部分搜尋，可疊加 A～G、狀態與排序 | `console-sorting.test.ts`、`console-sorting-ui.test.tsx` 驗證。實際瀏覽器可查合成工號及看到正確單場狀態。超過上限時尾端不可查，見 API-06 | PARTIAL |
| SM04-02 | 搜尋保持原順位及操作。即時變更不改查詢條件，不增加網路讀寫 | 控制台排序、候檢與 Realtime 回歸檔通過。瀏覽器查無尾端時 07 仍顯示目前快照。正式 Realtime 待驗 | PARTIAL |
| SM05-01 | 標準整理後排程可搜尋、顯示命中比例、依 localId 變更並保留其他列與焦點 | `roster-actions-ui.test.tsx`、`roster.test.ts` 驗證局部編輯及移除。瀏覽器 0 筆搜尋後仍下載 8 筆。大量 prepared 的實際編輯壓力待驗 | PARTIAL |
| SM05-02 | 0 筆結果仍匯出及上傳全量，簡易模式無每日排程 | 標準瀏覽器輸入零命中查詢，解析 Excel 8 列，HTTP POST 8 列且 201。簡易模式由 `simple-roster-manager.test.tsx` 驗證 | PASS |
| SM05-03 | 待確認、原資料與上傳 metadata 語意正確 | 瀏覽器將 1 筆待確認加入，成功上傳後重整仍有「已上傳 8 筆」。相同／變更簽章及失敗由 `roster-upload-status-ui.test.tsx` 驗證 | PASS |
| SM06-01 | 標準顯示本機大名單、整理排程、上傳筆數與台灣時間 | 標準瀏覽器各顯示 8 筆及台灣時間。讀取失敗、同筆數變更、重新進入與清除由 `registration-preparation-status.test.tsx` 驗證 | PASS |
| SM06-02 | 簡易只顯示大名單。無場次、無權限、離開頁面不額外讀取，不搶焦點 | `registration-preparation-status.test.tsx`、`staff-permissions-app.test.tsx` 驗證。實體掃描焦點待驗 | PARTIAL |
| SM06-03 | 同公司 key 共用大名單，場次排程分開，不同裝置只顯示本機準備狀態 | `registration-preparation-status.test.tsx` 與 roster 持久化測試覆蓋。本機登入使用不同 browser storage，完整雙機對照待驗 | PARTIAL |
| SM07-01 | 八種狀態的 8 人標準摘要為 8／7／1／1／6／1，簡易隱藏排程和未報到 | `session-progress-summary.test.tsx`、`session-room-count-app.test.tsx` 驗證兩模式，摘要按人計數 | PASS |
| SM07-02 | 篩選、排序、0 結果及候檢未確認不改全場摘要。切場與錯誤不留舊快照 | 自動測試含延遲、失敗、撤權。瀏覽器搜尋 0 人仍保留同場摘要。06 與 07 同時顯示 | PASS |
| SM07-03 | 全場摘要須與獨立 SQL 真值一致 | 隔離 PostgREST 上限 1,000 時，1,500 人場次少顯示 500 人，其他分項少 62～437 人。實際控制台顯示截斷數字，見 API-06 | FAIL |

## 原有功能驗收矩陣

| ID | 模組與預期 | 實際與證據 | 結果 |
| --- | --- | --- | --- |
| CORE-A1 | 大名單、每日排程、歷年三種匯入說明與空白範本，格式、欄位及文字工號 | `import-templates.test.ts`、`roster-actions-ui.test.tsx`、`room-away-ui.test.tsx` 驗證產檔欄位及互動。瀏覽器使用實際 .xlsx 驗證前導零及同名的兩個工號 | PASS |
| CORE-A2 | 大名單首次鎖定、解鎖、合併、取消、整份取代、重複和必填檢查 | 瀏覽器首匯 8 筆並鎖定。合併、取代、取消和錯誤由 `master-import-ui.test.tsx`、`master-validation.test.ts` 覆蓋 | PASS |
| CORE-A3 | 每日排程確認、匯出、重傳保留既有號碼及狀態，不上傳身分證 | 實際標準上傳 8 筆，其中 1 筆人工確認。暫存 HTTP 觀測只記欄位是否存在。成功上傳的 payload 無身分證欄。超限重傳失敗見 API-05 | PARTIAL |
| CORE-B1 | 標準 A～G、簡易 1/2/3，手動、工號及身分證查找、重複與同時報到 | 瀏覽器從標準今日排程確認報到 A1，簡易從公司大名單搜尋並確認報到 1 號。DB 驗證 A1/A2/B1、簡易流水、重複與並行。掃描器待驗 | PARTIAL |
| CORE-B2 | 映射今日排程／大名單或新增，項目預設、選填欄、衝突、重試冪等 | `walkin.test.ts`、`checkin-ui.test.tsx`、`simple-checkin-ui.test.tsx` 與 DB 驗證。逐項實際畫面輸入待驗 | PARTIAL |
| CORE-B3 | 雲端請求、資料表皆無完整身分證與歷年結果 | 觀察實際上傳請求未帶身分證。SQL schema、權限和 RPC 回歸涵蓋身分證隔離。歷年工作站完整請求觀測待驗 | PARTIAL |
| CORE-C1 | 控制台依正式候檢順位，前三保護、提早安排、取消及簡易數字順序 | `standard-waiting-console-ui.test.tsx`、`waiting-queue-builder.test.ts` 及 DB 正式順位回歸通過。超限內部只見前 1,000 位，見 API-09 | PARTIAL |
| CORE-C2 | 叫號、上廁所、心電圖、先做其他、恢復等候、房態同步 | 兩模式均實際叫號，標準匿名看板下一輪移除該人員。其他轉態由控制台與 SQL 測試覆蓋。真實 Realtime 與設備同步待驗 | PARTIAL |
| CORE-D1 | 多診間、合法人員選擇、開始完成、重整恢復 | 瀏覽器兩種模式皆實測不同 contexts 取得不同診間並開始及完成。DB 並行與原輪次回歸通過。檢查進行中重新整理待重驗（UI-RUNS） | PARTIAL |
| CORE-D2 | 追加後重新等待、再完成，各輪保留及競態安全 | 兩模式皆在實際 UI 追加並由另一診間完成，原輪留存；DB 回歸涵蓋重送與並行。超限或大型 IN 的匯出與件數失敗見 API-07～08 | PARTIAL |
| CORE-D3 | 暫時離開、返回、範圍 1～8／預設 4、增減房保護、保留史料 | SQL 及 `room-away-ui.test.tsx`、房間數回歸驗證房態、退租和不安全縮房。實機黃燈待驗 | PARTIAL |
| CORE-D4 | 同房競爭、切換、續租、逾時接管與 stale 裝置拒絕 | 真實 SQL 有競爭與逾時案例。瀏覽器持有者標記與另一裝置占用可見。實體 Wi-Fi 中斷與長時間續租待驗 | PARTIAL |
| CORE-E1 | 匯入合成歷年 Excel，日期驗證及多檔去重，查詢並保存在本機 | `history.test.ts`、`history-performance.test.ts` 實際解析 500、5,000 筆合成 workbook，重匯不重複。雙台實際歷年匯入、查找與草稿待驗 | PARTIAL |
| CORE-E2 | 換公司逐台清除舊歷年資料，各裝置獨立，雲端場次清除保留歷年 | 只確認資料層邊界與 UI 提示。兩台 Android 逐台清除、讀回及清除回報須現場執行 | NOT RUN |
| CORE-F1 | 兩模式下載並重新解析今日報到／超音波報表，確認日期、列數、項目與輪次 | `session-export.test.ts`、`simple-session-export.test.ts` 通過。兩種模式實際下載並解析各自的報到及超音波檔。上限專項實際重開原 builder 產生的 XLSX，超限少列，見 API-05～08 | PARTIAL |
| CORE-F2 | 匿名看板、QR、前三提示、叫號移出、隱藏／回前景、連結停用與保密 | 匿名瀏覽器完成叫號後刷新及手機／桌面尺寸。SQL 檢查公開欄位、關閉、清除、刪除及匿名權限。實體 QR、背景切換與完整瀏覽器生命週期待驗 | PARTIAL |
| CORE-F3 | 外部院方 Bridge 依已實作範圍驗收 | README 所列未開發或僅規劃整合不列為本版瀏覽器通過項 | NOT RUN |
| CORE-G1 | 八組頁面權限、停用、新登入、撤權與直接 API 防護 | DB 實測八種組合，瀏覽器四個工作站用三類權限登入。正式 Auth 帳號與真實撤權推播待驗 | PARTIAL |
| CORE-G2 | 同場同步與合併，切場、重連、DELETE 不污染別場 | `realtime-performance.test.tsx` 與 `realtime-scopes.test.ts` 驗證範圍、請求數與合併。瀏覽器使用替身；真實 WebSocket 與短斷網待驗 | PARTIAL |
| CORE-G3 | HTTPS 安裝 Android PWA、更新、離線、重新開啟可操作 | Chromium 在本機由 service worker 控制，離線重整後殼可開啟。實際 Android 安裝、HTTPS 更新與作業恢復待驗 | PARTIAL |
| CORE-G4 | 手持硬體、安全工作站與真實掃描器 | 在真實 Windows、Android、多設備 Wi-Fi 與掃描器實測前保留。測試用 Chromium contexts 作為軟體證據 | NOT RUN |

### 瀏覽器操作紀錄

| 紀錄 | 實際操作與核對 |
| --- | --- |
| UI-STD | 瀏覽器建立並選取標準場次，匯入含 8 人的公司大名單與每日 Excel，保留文字前導零，將 1 筆待確認列處理完成。以零命中條件匯出仍有 8 列，上傳 8 人後重整仍顯示本機成功筆數。實際以今日排程報到 A1，控制台叫號，兩台診間分別執行第一輪與追加第二輪。實際下載並解析已報到 1 列、未報到 7 列、檢查者明細 2 列，兩間各 1 輪。以原確認文字成功清除今日排程 |
| UI-SIMPLE | 瀏覽器建立簡易場次並匯入含 8 人的公司大名單。以工號找到合成受檢者，確認時建立雲端資料並領到第 1 號。控制台叫號，兩台診間各完成一輪，含控制台安排的追加。實際下載並解析已報到 1 列、檢查者明細 2 列，兩間各 1 輪。成功清除本場次報到資料，再從原場次複製基本設定，填入新日期並選取新場 |
| UI-BOARD | 匿名 context 從工作人員啟用的連結進入，初始可見入區提示，叫號後公告下一輪更新為空。清除後原連結顯示「此場次目前未開放等候進度查詢」。大量獨立場次可見三個入區提示與第 1,500 位工號。1280／768／360／320 px 的頁面寬度均等於 viewport，沒有整頁橫向溢出。API-10 另核對匿名資料欄位與拒絕 |
| UI-LAYOUT | 兩種模式的清除確認窗於 1280／768／360／320 px 皆可顯示三個按鈕，文件寬度等於 viewport。控制台窄畫面與診間已用各自 context 操作，完整視窗、字體、觸控及表格水平捲動仍須實體驗收 |
| UI-CAP | 輸入 1,500 人場次的最後工號，控制台顯示 0／1,000，摘要仍為 1,000／875／125／125／750／125。切到 1,500 位等候場次，內部控制台顯示 1,000 列，未提示順位不完整。匿名看板顯示尾端及三個入區提示 |
| UI-GUARD | 使用報到權限、診間權限及三權限帳號登入獨立 contexts。各工作導航符合權限，另試僅控制台帳號及報到站登出再登入。匿名 context 可開啟公開看板。正式身份提供者與實體斷網重連仍待驗 |
| UI-RUNS | 初次瀏覽器工作流程遇到租約自動取得時序與事件替身缺少場次欄位。修正暫存驗收替身後，不改應用重新操作。另一次執行途中診間重整未在 7 秒內顯示恢復介面，SQL 可讀到檢查中紀錄，後續完成流程保留在同頁。此觀察無法隔離實際應用與替身的影響，列為待重驗 |

## Supabase Data API 回傳上限

### 上限來源

| 來源 | 結果 |
| --- | --- |
| Supabase 文件 | JavaScript `select()` 參考列出一般預設 1,000 rows，專案可調整 Max Rows，可用 `range()` 分頁。公眾網站在此環境回 403，已從官方文件原始碼核對現行 JavaScript v2 與舊版一致。[Supabase JavaScript select](https://supabase.com/docs/reference/javascript/select) · [官方文件來源](https://github.com/supabase/supabase-js/blob/master/packages/core/postgrest-js/src/PostgrestQueryBuilder.ts#L124) |
| PostgREST | `db-max-rows` 定義資料表、View 或函式的回傳列數上限。本地容器以 `PGRST_DB_MAX_ROWS=1000` 啟動，HTTP 邊界結果已確證。已透過 v12.2.12 的官方文件原始碼查核。[PostgREST db-max-rows](https://docs.postgrest.org/en/v12/references/configuration.html#db-max-rows) · [固定版本文件來源](https://github.com/PostgREST/postgrest/blob/v12.2.12/docs/references/configuration.rst) |
| Repository | 查無 `supabase/config.toml` 或指定 Max Rows 的部署設定。README 指示 Dashboard 查閱現有 migration。 |
| 正式專案 | 待管理者登入 Dashboard 唯讀確認。未取得正式 Dashboard 唯讀授權，未對正式專案執行任何 API 或資料查詢。 |

### 實際 HTTP 邊界

以獨立 SQL `count(*)` 與八種工作狀態的分組計數作真值。應用使用基準版服務及 Supabase JS。HTTP 表列回應大小為未壓縮 JSON。延遲反映單次 Cloud loopback 量測，包含當時測試負載。Excel 使用原報表 builder 產生 XLSX，再以解析器開啟並計算資料列，表頭另計。

| ID | SQL 人數 | HTTP 及 Content-Range | HTTP／App 列數 | 尾端在名單／單筆查詢 | Excel 已報到／未報到 | 結果 |
| --- | ---: | --- | ---: | --- | --- | --- |
| API-01 | 300 | 200，`0-299/*` | 300 | 有／有 | 262／38 | PASS |
| API-02 | 500 | 200，`0-499/*` | 500 | 有／有 | 437／63 | PASS |
| API-03 | 999 | 200，`0-998/*` | 999 | 有／有 | 874／125 | PASS |
| API-04 | 1,000 | 200，`0-999/*` | 1,000 | 有／有 | 875／125 | PASS |
| API-05 | 1,001 | 200，`0-999/*` | 1,000 | 無／有 | 875／125，SQL 875／126 | FAIL |
| API-06 | 1,500 | 200，`0-999/*` | 1,000 | 無／有 | 875／125，SQL 1,312／188 | FAIL |

300 人約 154 KB。完整 1,000 人與截斷 1,500 人的查詢均約 515 KB。第一輪各人數的原名單查詢約 0.2～0.4 秒。以瀏覽器點擊正式匯出按鈕重驗 1,500 人，下載檔仍只有 875 筆已報到加 125 筆未報到。資料列依 `sequence_no` 排列。尾端是額外建立的唯一合成工號。單筆工號過濾在資料庫先縮小結果，因此仍可查到尾端。對 1,001 人場次，用原 `uploadPreparedSchedule` 重傳尾端既有工號，前置讀取回傳 1,000 人，隨後嘗試 INSERT，收到 HTTP 409 與 SQLSTATE `23505`。該批寫入被資料庫拒絕。

| 07 欄位 | 300 SQL／App | 500 SQL／App | 999 SQL／App | 1,000 SQL／App | 1,001 SQL → App | 1,500 SQL → App |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 今日排程 | 300 | 500 | 999 | 1,000 | 1,001 → 1,000 | 1,500 → 1,000 |
| 已報到 | 262 | 437 | 874 | 875 | 875 → 875 | 1,312 → 875 |
| 未報到 | 38 | 63 | 125 | 125 | 126 → 125 | 188 → 125 |
| 已完成 | 37 | 62 | 124 | 125 | 125 → 125 | 187 → 125 |
| 已報到未完成 | 225 | 375 | 750 | 750 | 750 → 750 | 1,125 → 750 |
| 其中檢查中 | 37 | 62 | 125 | 125 | 125 → 125 | 187 → 125 |

SQL 的 1,500 人依序為未報到 188、等候中 188、已叫號 188、上廁所 188、心電圖 187、先做其他 187、檢查中 187、已完成 187。App 八個狀態各只取得 125。此差異會進入沿用全場名單的場次清除警示與工作站摘要。

| ID | 查詢與真值 | 實際表現 | 結果 |
| --- | --- | --- | --- |
| API-07 | 400 人各三輪，SQL 1,200 輪／件 | `listExaminations` HTTP 200，`0-999/*`，約 401 KB，原查詢及「檢查者明細」皆只 1,000 列，尾端受檢者只有兩輪。URL 路徑和查詢字串 15,671 B，量到約 11～16 秒。以原 builder 產生後重開檔案完成上列筆數核對。Chromium 經測試閘道點擊匯出，55 秒內未取得下載，尚未確認原因。07 仍正確顯示 400 位已完成人員 | FAIL |
| API-08 | 499 人／1,000 輪與 600 人／1,200 輪 | 原 Supabase JS 讀取於 Node 22 預設 fetch 結果失敗。19,532 B 與 23,471 B 路徑均重試後回報 `UND_ERR_HEADERS_OVERFLOW`，應用無可用 HTTP 狀態或輪次。診斷客戶端以較大的接收標頭空間讀取後，兩筆原型請求均為 HTTP 200、`0-999/*`、1,000 輪，`Content-Location` 標頭長 19,526 B／23,465 B。未量到正式代理或實機瀏覽器的限制。 | FAIL |
| API-09 | 1,500 位標準模式等候者 | `get_standard_waiting_queue` 原查詢 HTTP 200，`0-999/*`，只回 1,000 個順位，約 82 KB。診斷用 exact count 回 206，`0-999/1500`。App 用 1,000 人／1,000 順位產生看似完整的候檢名單。Chromium 控制台實測 1,000 列而頁面無順位缺失警告。額外提供一位已知未排名人員時，builder 回傳未確認 | FAIL |
| API-10 | 同一場次 1,500 位等候者，匿名 | `get_public_waiting_board` HTTP 200，`0-0/*`，單一 JSONB 含全部 1,500 位及尾端，約 99 KB、1.0 秒。公司、日期與名單為頂層欄位。每人僅工號與遮罩姓名。匿名直讀 participants 或呼叫內部順位均為 401。錯誤看板連結回 null | PASS |
| API-11 | 1,013 個非 closed 場次 | 原 `listSessions` HTTP 200，`0-999/*`，1,000 筆，約 179 KB。依日期與建立時間降序，最舊 13 場從工作站選單與本機搜尋來源漏掉 | FAIL |
| API-12 | 正式專案 Max Rows、入口 URL 限制及最大實際資料量 | 尚未取得授權的唯讀設定資料。實驗值與正式環境分開記錄 | NOT RUN |

### 讀取路徑盤點

| 檔案／函式 | 資料單位與完整性 | 影響與建議 |
| --- | --- | --- |
| `src/features/schedule/service.ts` 的 `listParticipants` | 單場人員，單次 `select('*')` 加 `sequence_no` 排序，沒有分頁或 count。API-01～06 | 工作站、07、清除提醒、匯出及上傳去重。用穩定唯一鍵補足排序、分頁與完整度檢查，去重由同場範圍的可靠來源判定 |
| 同檔案 `uploadPreparedSchedule`、`importSchedule`、`findParticipant` | 兩種匯入去重呼叫全量清單。單筆工號讀取用 `maybeSingle()`。API-05 | 匯入去重受截斷影響，已實測 prepared 路徑。個別工號查找獨立驗證成功 |
| `src/features/examination/service.ts` 的 `listExaminations` | 每輪，依全場人員 UUID 清單使用單一 `in()`，依 `round_no` 排序，無完整度校驗。API-07～08 | 控制台完成件數與報表。依場次關聯讀取或分批 ID，按輪次與唯一鍵穩定分頁，獨立校驗結果 |
| 同檔案 `getExamination`、`getRoomExamination` | 單輪或單房進行中紀錄，分別使用 `limit(1)` 或 `maybeSingle()` | 保留現行預期單筆讀取。診間目前輪次可獨立查詢 |
| `src/features/sessions/service.ts` 的 `listSessions` | 所有可見非 closed 場次，單次讀取。API-11 | 日期群組、搜尋、資料管理都會漏較舊場次。加唯一鍵後分頁，或保留已選場次並支援伺服器查找 |
| `src/features/workflow/service.ts` 的 `getStandardWaitingQueue` | 每位候檢者一列。SQL 為 `RETURNS TABLE`。前端以實際回傳長度檢查順位的唯一與連續性。API-09 | 控制台、診間與公開看板可能看到不同範圍。依正式順位穩定分頁並核對快照完成度。保留原排序及缺 rank 防護 |
| `src/features/public-board/service.ts` 的 `fetchPublicBoard` | 單一 JSONB 內的 `people` 以 `jsonb_agg` 組裝。API-10 | 實測可超過 1,000 位。後續量測正式入口可接受的 payload、SQL 時間與現有 8 秒 timeout |
| `src/features/room/service.ts`、`src/features/room/claims.ts`、`src/features/items/service.ts` | 固定有效房號 1～8 的房態／租約讀取、現有固定項目清單 | 功能規模遠低於本次 L。保留有效房號過濾 |
| `src/App.tsx` 的 `SessionExportPanel`、`src/features/console/Console.tsx` | 匯出重新取 participants 和 examinations，控制台件數也讀 examinations，沿用同一限制 | 在讀取層處理完整度即可讓共用呼叫受益。現行本機 prepared Excel 走 IndexedDB 資料，與雲端報表分開 |
| 權限、狀態、看板設定及更新類 RPC | 工作帳號權限單筆，房態與 claim 固定數量，其餘為單筆結果或單物件。查詢輪次及房號的固定限制符合用途 | 權限與 RLS 維持原規則。資料清除的 RPC 由資料庫操作，UI 提示統計則受共用清單限制 |

## 缺陷與風險

| 問題 | 嚴重度 | 前置條件、實際影響與建議 |
| --- | --- | --- |
| FA-01｜單場受檢名單截斷 | P1，容量條件式阻擋 | 以 1,001／1,500 人重現，預期顯示及匯出全場，實際只到 1,000 列。07、清除提醒、候檢選擇、匯出及排程去重會受影響。API-05～06。基準版既有未分頁讀取。先實作共享讀取層穩定分頁與完整度驗證 |
| FA-02｜檢查輪次與大型 IN | P1，容量條件式阻擋 | 400 人即可跨過 1,000 輪，原報表產生器少 200 輪及件數。更多 ID 的長 URL 可使查詢整體失敗。API-07～08。應批次化 ID 或改用依場次的受限查詢，按唯一鍵分頁，保留現有權限 |
| FA-03｜內部標準候檢排行截斷 | P1，容量條件式阻擋 | 1,500 名等候者的內部排行與名單各截在 1,000，兩者互相吻合，缺資料未提示。公開看板仍有 1,500。API-09～10。建議同一排序快照、可核對總數的分頁與缺資料防護 |
| FA-04｜舊場次清單截斷 | P1，容量條件式阻擋 | 1,013 個現有非 closed 場次只選得到最新 1,000，舊場次查找與管理受阻。API-11。建議穩定分頁或伺服器日期區間查找及指定場次讀取 |

以上缺陷已在基準版重現。是否較早版本亦存在未做版本二分。單純提高 Max Rows 會移動截斷邊界，且大型 IN URL、回應大小、快照一致性與 timeout 仍需處理。修正應另開 PR，保留既有操作、查詢範圍與 RLS。

## 正式唯讀查核與實體待驗收

1. 管理者登入正確 Supabase 專案，開啟 **Project Settings → Data API**，找到 **Max Rows** 並記錄值。若 Dashboard 版本將 Data API 移至側欄，使用同名頁面。僅回報設定數字與取得日期。
2. 由有授權的管理者在 SQL Editor 執行下列唯讀聚合。回報各欄數字即可。

```sql
begin read only;
with participant_totals as (
  select session_id, count(*) as people,
    count(*) filter (where status = '等候中') as waiting_people
  from public.participants
  group by session_id
), examination_totals as (
  select p.session_id, count(*) as examination_rounds
  from public.examinations e
  join public.participants p on p.id = e.participant_id
  group by p.session_id
)
select
  coalesce((select max(people) from participant_totals), 0) as max_people,
  coalesce((select max(waiting_people) from participant_totals), 0) as max_waiting_people,
  coalesce((select max(examination_rounds) from examination_totals), 0) as max_examination_rounds,
  (select count(*) from public.health_sessions where status <> 'closed') as non_closed_sessions;
rollback;
```

3. 使用授權的隔離合成場次，在 Windows 報到站以實際掃描器連續掃描及重複掃描，核對第一筆與尾端工號、報到號碼、防重與輸入焦點。測試工號前導零與另一公司的同工號。
4. 同一 Wi-Fi 接上控制台與兩台 Android 診間。驗證同房競爭、不同房正常取得、綠／紅／黃房態、途中斷網再連線、離開／返回、追加、完成及重整恢復。切換帳號、撤權及逾時接管時核對原裝置不能繼續送檢查操作。
5. 用 Android 安裝測試 HTTPS 的 PWA，實測關閉再開、離線啟動與更新後仍可登入工作。匿名手機掃描 QR，核對可見時 10 秒刷新、背景暫停、返回立即更新及舊連結失效。
6. 以合成歷年檔驗證同公司跨日可查。換公司前每台診間逐一清除舊歷年資料，再匯入新公司。對照兩台的獨立本機資料、關閉回報及原 Excel 留存。

## 最終判定

- **系統回歸**　程式、SQL 與隔離實際操作的個別覆蓋見驗收矩陣。全面驗收仍有平台與實體項目待完成。
- **Supabase 容量**　已確證四條讀取路徑的條件式 P1 風險，正式設定與資料量待查。是否會影響日常使用，同時取決於單場人數、單場檢查輪次、候檢人數、非 closed 場次數與入口 URL 限制。
- **正式使用**　先比較正式設定和業務容量，完成現場驗收。若任一預期規模接近或超過已知邊界，應先修正該路徑並以相同邊界矩陣驗證。
