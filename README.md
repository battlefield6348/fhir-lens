# FHIR Lens

[![CI](https://github.com/battlefield6348/fhir-lens/actions/workflows/ci.yml/badge.svg)](https://github.com/battlefield6348/fhir-lens/actions/workflows/ci.yml)

唯讀的 FHIR R4 檢視器：以清單查詢 Resource，並可沿著引用與被引用關係逐筆切換。

## 使用

需要 Node.js 22 以上。

```sh
npm install
cp .env.example .env   # 填入 FHIR_BASE_URL、FHIR_AUTH_URL、FHIR_CLIENT_ID 與 FHIR_CLIENT_SECRET
npm run dev
```

開啟 http://localhost:5173 。`npm run dev` 執行中修改 `.env` 會自動重新載入設定；瀏覽器頁面請重新整理。

### Docker

```sh
cp .env.example .env   # 填入 FHIR_BASE_URL、FHIR_AUTH_URL、FHIR_CLIENT_ID 與 FHIR_CLIENT_SECRET
docker compose up -d --build
```

- 更換 `.env` 的任何設定：存檔後立即生效，不需重啟；瀏覽器重新整理即可。
- 換站時請把網址與 secret 都改好再一起存檔，避免把 token 或 secret 送到另一台 server。
- 容器以 uid 1000 讀取 `.env`，檔案權限需允許該使用者讀取。
- 容器內的 `localhost` 是容器自己；FHIR server 跑在本機時，請填容器連得到的位址。

## 唯讀與 token

- 瀏覽器只呼叫本機的 `/fhir`，由本機 proxy（`fhir-proxy.ts`）轉發到 `FHIR_BASE_URL` 並附上 token，token 與 client secret 都不會進到瀏覽器或 build 產物。
- 設定 `FHIR_AUTH_URL` 時，proxy 以 client credentials 取得 token，到期前 30 秒換新，只存在記憶體；留空則使用 `FHIR_TOKEN`。
- 前端與 proxy 都只允許 `GET` 查詢，其他請求回傳 405。
- 能連到這個服務的人都等同持有該 token 的讀取權限，請勿直接用 `--host` 對外開放。
- `npm run build` 只產生靜態檔案。正式部署時需由反向代理提供 `/fhir`，並實作同樣的 GET 限制、token 附加與使用者登入。

## 測試

```sh
npm run lint
npm test
```
