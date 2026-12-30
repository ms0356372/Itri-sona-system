# DATA-INTEGRITY-01｜Supabase 讀取完整性與效能驗收

## 版本與環境

從 `main` 的 `7df15c693769da92ff503d07e84f9cbbf3983fab` 開出 `codex/data-integrity-01`，包含 PR #55。這份文件與修正的提交 SHA 可於 PR 核對。[原驗收報告](full-acceptance-01.md)

隔離測試使用 Debian 13、Node 22.24.0、PostgreSQL 17.12、PostgREST 12.2.12、Chromium 156 和專案原 Supabase JS。兩個本機 API 使用相同 migrations 與合成資料，分別設定 Max Rows 為 1,000 與 250。HTTP 以有工作頁面權限的 `authenticated` 角色執行，公開看板另外以匿名角色查核。Chromium 使用實際建置產物及本機 Auth／WebSocket 替身。管理者於 2026/12/30 確認正式 Supabase 的 Max Rows 為 1,000。本次測量沒有連到正式專案。

## 修正方式與資料界線

| 項目 | 修正 |
| --- | --- |
| FA-01 受檢者與排程重傳 | `listParticipants` 依場次讀取，以 `sequence_no, id` 穩定排序。原排程上傳及匯入在完整讀取後才判定工號。上傳寫入前再次確認畫面與權限仍有效。匯出讀取失敗或觀察到名單變動時回到原錯誤處理。 |
| FA-02 檢查輪次 | `listExaminations` 將去重後的 UUID 以每批最多 200 個依序讀取。空清單不發請求，批內保留 `round_no, id` 和完整度校驗，合併後按同一順序回傳。控制台及匯出沿用完整的同場名單，診間維持原單人／單房介面。實測直接關聯查詢在原 RLS 下即使是 200 人也有 7 秒逾時，採用短 UUID 批次。 |
| FA-03 標準候檢 | 原 RPC 依 `queue_position, participant_id` 分頁。驗證 ID、順位及 1～N 連續性，控制台及診間再比對目前完整名單中所有等候者的 ID。缺人或多出人員時顯示原「順位尚未確認」提示。原保護前三、實際排序與公開 JSONB 介面沿用既有邏輯。 |
| FA-04 場次 | 保留 `session_date DESC, created_at DESC` 及排除 closed，增加 `id` 作同順位最後排序。在送出完整資料前驗證範圍與唯一性。 |

共用讀取工具目標批次為 1,000 列。首批同時請求 exact count，取得完整單頁即可交付。短頁按實際返回列數前進。跨頁時第一輪確認各頁的 count 一致，第二輪再次比對總數與完整、有序列內容。缺列、重複、不同範圍、資料變動或 HTTP 錯誤會拒絕整次讀取。既有 Realtime 事件合併及權限守門阻止已失效的回應發布。多次 HTTP 查詢各自使用交易快照。兩次比對能偵測可觀察差異，仍無法保證捕捉所有變動後又還原的資料，檢查不同 ID 批次之間也適用此限制。需要原子快照時，須另行評估經核准的唯讀 RPC。

## 容量與正確性

<!-- RESULTS -->

## 前後效能

以相同隔離 API 合成資料和角色量測應用的原服務，暖機一次後記錄各請求，匯出 builder 將工作簿寫成 XLSX 並重新解析。表中列數為服務最終交付，HTTP 請求數不包含測量前置的場次查找。10 次樣本不列 p95。壓測失敗與不完整首批的數值保留以便重現。以不同工作負載測得的延遲分開標記，正式院方 Wi-Fi 的速度須現場驗證。

<!-- PERFORMANCE -->

## 回歸與本機重跑

```bash
npm install --package-lock-only --ignore-scripts
npm ci
npm run typecheck
npm run lint
npm test
npm run build
bash scripts/test-room-away-db.sh
git diff --check
DI_WORK=/path/to/private-temporary-directory DI_BASE_REPO=/path/to/base-worktree bash scripts/data-integrity/run.sh
```

基準工作樹同樣使用 Node 22 並先安裝依賴。效能腳本建立本機 PostgreSQL／PostgREST、載入合成資料、由獨立 SQL 取得真值，並寫出逐案例 JSON Lines。指定 `DI_REPEATS=20` 可以增加 p95 樣本。資料庫與本機 API 會在腳本離開時移除。瀏覽器使用 Vite 的同一套建置，另以獨立工作站瀏覽器情境驗證。

<!-- REGRESSION -->

## 正式與實體待驗收

- 正式 Supabase Auth、Realtime、斷網重連、真實 Windows 掃描器、兩台 Android 診間及控制台、HTTPS PWA 安裝與更新，依原 README 做現場驗收。本機替身與環境只能確認相應軟體行為。
- 正式 Max Rows 維持管理者已確認的 1,000。正式閘道標頭上限、最大單場輪次與所有院方網路延遲仍需現場資料。多頁 RPC 每頁重新執行原順位演算法，超量成本見量測。
- 需要逐台切換公司歷年資料時，先依原流程清除各診間儲存的上一公司資料，再匯入新公司檔案。
