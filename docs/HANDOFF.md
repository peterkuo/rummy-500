# 專案交接（`rummy-500`）

## 目標與使用情境
撲克牌類家族第 31 款作品「拉米 500（Rummy 500 Classic / 500 Rum）」，提供歐美家庭最受歡迎 2～4 人公開棄牌堆湊組拉米對戰（單人對電腦 Lv.1–6 / 同機傳玩防偷窺 / 線上零信任 P2P 加密對戰＋最多 8 人唯讀觀戰）。

## 當前進度與 Git 狀態
- **版本**：`v001`（本機獨立 Git 儲存庫，分支 `main`）
- **狀態**：完成全部核心實作、`icons/`、`offline.html`、6 道品質驗收、`stability-lint`、`AUDIT_REPORT.md` 與本機 Git 初始提交（工作區乾淨）。
- **暫緩事項（GitHub 建倉冷卻策略）**：依指示**暫未執行 `gh repo create`**、未推送遠端、未登錄 `webApps` 與 `catalog.local`。

## 一鍵補發布指令（待冷卻期結束由總控或專屬窗口執行）
確認已完成 GitHub 建倉授權後，於 `C:\projects\webApp\rummy-500` 依序執行：

```powershell
Set-Location C:\projects\webApp\rummy-500
git rev-parse --show-toplevel
git status --short --branch
gh repo create peterkuo/rummy-500 --public --source=. --remote=origin --description "Minimalist 2-4 player Rummy 500 with fan-spread deep discard pickup, layoff scoring attribution, optional 54-card jokers, Lv.1-6 AI, card tracker, 10 puzzles, and zero-trust Mental Poker P2P."
git push -u origin main
gh api -X POST repos/peterkuo/rummy-500/pages -f "source[branch]=main" -f "source[path]=/"
# 等待 Pages 部署完成後驗收並同步兩份清單：
node C:\projects\webApp\webapp-kit\tools\catalog.mjs --add rummy-500 "Rummy 500 Classic"
node C:\projects\webApp\webapp-kit\tools\publish-app.mjs rummy-500 --sync
```

> 註：首次新收錄 `webApps` 時，請依 `publishing.md` 與總控流程補齊公開目錄欄位並驗證 `https://peterkuo.github.io/rummy-500/`、GoatCounter、Sitemap 與正式站手機 QR Code。

## 檔案分工、資料保存、版本與快取機制
- **核心與 AI**：`rummy500-core.js`（2–4 人規則／扇形深抽與防自我死鎖守衛／貼牌 `entry.owner` 歸屬／A 高低雙用＋鬼牌頂替計分／`RUMMY500-RECORD v1`／10 題題庫）、`rummy500-ai.js`（嚴格視野隔離 Lv.1–6 AI＋`KeepHighSyn` 動態曲線＋零配置 CRN＋「◎ 評估」）。
- **家族共用四件套**：`poker-cards.js`（`0..51`＋選用 `52=JB`、`53=JR`）、`mental-poker.js`（257-bit SRA Mode A+B）、`p2p-net.js`（前綴 `taione-r50-`）、`qr.js`。
- **介面與離線**：`index.html`、`style.css`、`app.js`、`locales.js`（18 語系）、`site.js`、`download.js`、`versions.js`、`sw.js`、`manifest.webmanifest`、`version.js`、`offline.html`、`icons/app-{180,192,512}.png`。
- **資料保存**：偏好鍵 `rummy-500:v1:prefs`、單多人分離戰績鍵 `rummy-500:v1:scores`（全數 `try/catch`＋`schemaVersion: 1`，殘局練習不覆寫本機戰績）。
- **離線單檔**：`node tools/offline.mjs` 排除 `site.js`、`download.js`、`versions.js`、`p2p-net.js`，白名單保留 R042 `moreAppsLink` 與全站意見許願箱 `feedbackLink`。

## 本機預覽、測試與建置指令
```powershell
Set-Location C:\projects\webApp\rummy-500
node tools/preview.mjs
node tools/gen-icons.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/calibrate-levels.mjs --deals 150
node tools/test-e2e-edge.mjs
```

## 已測項目與結果（詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)）
- 第 1 道 `test-differential.mjs`：PASS（8000 checks, wraps/deepPickup/layoffOwner/antiStrand OK）
- 第 2 道 `test-properties.mjs`：PASS（100 games, 4858 moves, 10 puzzles, 25 records, sight-isolation OK）
- 第 3 道 `calibrate-levels.mjs --deals 150`：PASS（L1–L6 5 對全線單調正 EV，`L6 P95=0.22ms`，0 非法）
- 第 4 道 `test-mutation.mjs`：PASS（12/12 KILLED, 100%）
- 第 5 道 `test-crypto-p2p.mjs`：PASS（`4p-52=447ms, 2p-54=OK, tamper-reject=5/5, prefix=taione-r50-`）
- 第 6 道 `verify.mjs`：16/16 PASS；`test-e2e-edge.mjs`：PASS（雙視窗 0px、de/ar RTL 0px、4 分頁保選牌、QR `182×182`、雙分頁 P2P `2S8E`、`file:// offline.html`、0 error）；`stability-lint`：`0 error, 0 warn`

## 已知限制、待實機項目與下一步
1. 冷卻期結束後執行上方一鍵補發布指令，驗收正式站 HTTPS、兩份清單、Sitemap、GoatCounter 與手機 QR Code。
2. 實機確認 iPhone Safari 主畫面頂端安全區、Android Chrome 四色花色、跨網 WebRTC P2P 連線與 90 秒斷線重連視窗。
3. 尚未進行 Persona QA 黑盒假人驗貨（轉正式版移除 `Beta` 標記前執行）。

## 補推與公開上架紀錄（2026-12-26）
- **GitHub 儲存庫**：[peterkuo/rummy-500](https://github.com/peterkuo/rummy-500)（public，`main`）
- **正式網址 / Pages**：[https://peterkuo.github.io/rummy-500/](https://peterkuo.github.io/rummy-500/)（`main` / `/` 已啟用）
- **交付版本**：`v001`（程式提交 `88e01ede89791c4c18a0df58c28704130c77e7c6`，純交接紀錄不升版）
- **公開目錄佇列**：已投遞進 `webapp-kit` `directory-queue`，待全批補推完成後合批同步至 `webApps`。
