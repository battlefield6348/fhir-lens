# FHIR Lens 設計

## 目標

純前端的 FHIR R4 唯讀檢視器，提供兩種查看方式：

1. **清單**：依 Resource 類型以表格呈現，可搜尋、排序、分頁。
2. **關聯**：查看單一 Resource，帶出它引用的以及引用它的所有 Resource，點擊即可切換並繼續展開。

## 硬性規定：唯讀

本系統只查詢資料，嚴禁異動 FHIR server 上的任何資料。

- 所有 FHIR 請求都經過唯一的函式 `fhirGet`。HTTP method 在函式內固定為 `GET`，呼叫端無法傳入 method 或 body。
- 只使用查詢請求：`GET /metadata`、`GET /{type}?...`、`GET /{type}/{id}`，以及 HAPI 分頁連結 `GET /?_getpages=...`。`$` 開頭的 operation、batch 與 transaction 都在範圍外。
- Proxy 只放行上述路徑的 `GET`，`id` 必須符合 `[A-Za-z0-9\-.]{1,64}`；其餘請求回傳 405，不轉發。
- 畫面只提供查詢與導覽操作。
- 自動化測試驗證：`fhirGet` 送出的 method 為 `GET` 且沒有 body；`src/` 內只有 `fhirGet` 所在檔案呼叫 `fetch`。

前端規定只約束本 viewer。部署時應搭配只有讀取權限的 token（例如 scope `user/*.read`），由 server 端再擋一層。

## 技術與設定

Vue 3、TypeScript、Vite、vue-router，以原生 `fetch` 呼叫 API，以 Vitest 測試。

| 環境變數（`.env`） | 說明 |
|---|---|
| `FHIR_BASE_URL` | FHIR server 網址（必填，結尾斜線可有可無） |
| `FHIR_AUTH_URL` | Keycloak realm 網址，例如 `https://auth.example.org/realms/my-realm`；填寫後自動取得並更新 token |
| `FHIR_CLIENT_SECRET` | Client secret |
| `FHIR_CLIENT_ID` | Client ID |
| `FHIR_TOKEN` | `FHIR_AUTH_URL` 留空時使用的 access token；server 不需驗證時留空 |

- 瀏覽器呼叫同源的 `/fhir`，由本機 proxy（`fhir-proxy.ts`，掛在 Vite 的 `dev` 與 `preview`）轉發到 `FHIR_BASE_URL` 並附上 token。
- Proxy 以 client credentials 取得 token，到期前 30 秒換新；同時多個請求只取得一次，設定變更時重新取得。
- Token 與 client secret 只存在於 proxy 端，不進入瀏覽器與 build 產物。
- Proxy 每次請求都從 `.env` 一起讀取所有設定，更換後立即生效，且 token 只送往同一份設定的 server。上游轉址一律視為錯誤，不跟隨。
- 正式部署時由反向代理提供 `/fhir`，不在本版範圍內。
- `/metadata` 每次開啟頁面只載入一次，後續共用同一份結果。

## 清單頁 `/:type`

- **類型選單**：列出 `/metadata` 中支援搜尋的 Resource 類型。可打字篩選，不分大小寫。首頁 `/` 導向 `/Patient`；server 沒有 Patient 時導向第一個類型。
- **欄位**：固定顯示 ID 與更新時間，中間為該類型的 FHIR R4 必填欄位，R4 沒有必填欄位的類型顯示摘要。勾選頁首的「標示 TW Core 必填欄位」後，原有欄位保留，屬於 TW Core 1.0.0 必填的在欄名旁以圓點標示，尚未顯示的接在後面；選擇會記在瀏覽器。Observation 只有細分 profile，取任一 profile 的必填欄位。清單頁的類型沒有 TW Core profile 時不顯示勾選框；詳細頁一律顯示，因為關聯資料可能是其他類型。對照表 `src/required.json` 由 `scripts/required.mjs` 從官方套件產生。
- **搜尋**：先選 server 宣告的搜尋參數，再輸入值。可同時套用多個條件，條件之間為 AND。也可選「自行輸入」直接打查詢字串，例如 `_sort=-_lastUpdated&_count=5`。已套用的條件可直接改值，按 Enter 或離開欄位後重新搜尋，清空則移除。
- **表頭凍結**：清單與關聯表格在表格內捲動，欄名固定在上方；換頁後回到第一列。
- **排序**：點擊表頭切換升冪與降冪，使用 `_sort`。只有對應到 server 搜尋參數的欄位可以排序。目前的排序與搜尋條件列在一起，可移除。
- **分頁**：每頁可選 20（預設）、50、100 筆，或自行輸入 `_count`；變更後回到第一頁；沿用 server 回傳的 `next` / `previous` 連結。只取連結的類型與查詢字串接到 `/fhir`，確保請求固定送往設定的 server。
- **網址狀態**：搜尋、排序、每頁筆數與分頁位置保存在網址，瀏覽器上一頁可回到相同查詢。
- 點擊資料列進入關聯頁。

## 關聯頁 `/:type/:id`

以目前 Resource 為中心的關聯圖，下方為所選關聯的表格。寬度 900px 以下改為上下排列。

- 每個圓形節點代表一種 Resource 類型，標示筆數，面積隨筆數增加；顏色與圖示依類型固定。
- 左側為它引用的，右側為引用它的；虛線沿引用方向流動。
- 每側最多 6 個節點，優先顯示筆數最多的，其餘收進「更多」。查詢期間節點依出現順序排列，完成後只替換被擠掉的節點。
- 點擊節點，下方表格列出該類型的資料，每頁 20 筆；點擊資料列，該筆成為新的中心。
- 查詢完成且使用者尚未點選時，預設選取筆數最多的關聯。
- 上方麵包屑記錄走過的路徑，可返回任一站；進入清單頁時清空。最前面的返回按鈕回到清單，並保留原本的搜尋、排序與分頁；重新整理後則回到未搜尋的清單。

### 中：目前的 Resource

卡片顯示類型、ID、摘要與有值的必填欄位，關聯表格也顯示必填欄位；欄位規則與 TW Core 標示沿用清單的設定。卡片可切換至完整 JSON。

### 左：它引用的

遞迴掃描 JSON 內所有 `reference` 欄位，依目標類型分組。表格顯示欄位路徑與目標內容，內容以 `GET /{type}?_id=...` 取得；讀不到的目標仍會列出。

| 引用形式 | 行為 |
|---|---|
| `Patient/123`、`Patient/123/_history/1` | 可點擊，切換到該 Resource 的目前版本 |
| 以 `/metadata` 宣告的 server 網址開頭的絕對網址 | 可點擊，同上 |
| 其他絕對網址、`urn:`、`#contained`、只有 `identifier` 的引用 | 列為純文字 |

### 右：引用它的

1. 從 `/metadata` 中目前類型的 `searchRevInclude` 取得所有「來源類型:搜尋參數」組合。同一來源類型同時有 `subject` 與 `patient` 時只查 `subject`，因為 R4 的 `patient` 是 `subject` 限定為 Patient 的別名。
2. 對每個組合查詢 `GET /{來源類型}?{參數}={type}/{id}&_summary=count` 取得筆數，同時最多 6 個請求；結果陸續顯示，並標示查詢進度。
3. 筆數大於 0 的組合成為節點；同一類型有多個組合時，標示搜尋參數以區分。
4. 選取節點時才載入內容。

同一筆資料可能同時符合多個參數，例如 Observation 的 `subject` 與 `performer`，因此會出現在多個節點下；筆數以組合為單位，不跨組合加總。

結果涵蓋範圍為 server 已建立搜尋參數的引用欄位。

切換 Resource 時，取消前一筆尚未完成的請求。

## 驗證

收到 401 或 403 時，畫面提示檢查 `.env` 的 `FHIR_CLIENT_SECRET` 或 `FHIR_TOKEN`。取得 token 失敗時顯示 Keycloak 回傳的原因。

## 錯誤處理

- 連線失敗、找不到資料、查詢條件錯誤各自顯示訊息；server 回傳 `OperationOutcome` 時顯示其內容。
- 部分反向關聯查詢失敗時，保留成功的結果，列出失敗的組合並提供重試，避免誤認為沒有關聯。
- FHIR 內容一律以純文字呈現；`text.div` 的 HTML 只出現在 JSON 原文中。

## 測試

- 單元測試：唯讀規定、引用解析、反向查詢組合、分頁連結轉換。
- 整合驗證：對本機 HAPI 容器（假資料）走過搜尋、排序、分頁，以及 Patient → Observation → Encounter 的切換流程，測試伺服器的真實資料由使用者填入 token 後驗證。

## 範圍外

新增、修改、刪除、IAM 登入頁、匯出、多 server 切換。
