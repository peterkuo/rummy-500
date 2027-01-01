# 專案交接（`rummy-500`）

## 目標與使用情境
撲克牌類家族第 31 款作品「拉米 500（Rummy 500 Classic / 500 Rum）」，提供歐美家庭最受歡迎 2～4 人公開棄牌堆湊組拉米對戰（單人對電腦 Lv.1–6 / 同機傳玩防偷窺 / 線上零信任 P2P 加密對戰＋最多 8 人唯讀觀戰）。

## 當前進度與 Git 狀態
- **版本**：`v002`（本機獨立 Git 儲存庫，分支 `main`）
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

## 七點式靜態 QA 審查與千局無頭壓測紀錄（2026-12-26）
- **新增壓測工具**：`tools/state-test.mjs`（介接 `webapp-kit/tools/shared-invariants.mjs`，覆蓋 4 組變體配置、10% 重複 `reqId`、10% 舊 `seq` 丟棄、5% 斷線重連 `controllerEpoch` 切換、每 5 步純 JSON 序列化往返與嚴格資訊隔離／觀戰遮罩、牌張守恆、無 `-0`、每 100 局 Heap 穩定）。
- **修復 Bug（7 大類最小局部 Diff，涵蓋 `rummy500-core.js` / `rummy500-ai.js` / `app.js`）**：
  1. `rummy500-core.js`：於 `phase === 'over'` 前補上 `appliedReqIds`（上限 128）冪等、`seq`/`controllerEpoch` 舊包丟棄與 `bumpControllerEpoch()`。
  2. `rummy500-core.js`：新增零全域依賴 `sanitizeStateForPlayer(state, playerId)`（清空他家手牌、`stock`、`seed`、`initialHands`/`initialStock`/`initialDiscard`、`appliedReqIds`，他家 `drawStock` 以 `-1` 遮罩，保留 `stockCount`/`handCounts`）；`buildVisibleState` 改優先讀 `stockCount`/`handCounts`。
  3. `rummy500-core.js`：`drawStock` 的 `forcedCard` 缺牌改回傳 `forced_card_not_in_stock`；`layoff`/`discard` 補 `Number.isInteger(card)`；`importRecord` 補 `!Number.isInteger(id)` 防 `NaN` 穿透並正規化負數 `dealer`。
  4. `rummy500-ai.js`（千局壓測第 726 局 `SEED 767` 實抓）：`mustDiscardLast: true` 且持有 `mustUseCard` 時，AI 僅以最小 3 張預檢 `hand.length - 3 >= minRem`，未複檢實際選出 4 張順子 `hitM.cards.length`，導致 0 餘牌違法動作死鎖；已補齊 `hitM.cards.length` 與 `mm.cards.length` 檢查。
  5. `app.js`：P2P 客端 `applyAndAdvance` 禁止對清空牌庫快照本地執行規則引擎，改僅附帶 `reqId` 轉發房主；`applyRemoteStateSync` 改存 `stock: []` + `stockCount` 並核對 `(roundNumber, seq)` 單調性；`renderDrawArena` 改優先讀 `stockCount`。
  6. `app.js`：`broadcastP2PState` 移除 `|| 1` 預設回退並改以 `Number.isInteger(seat)` 防未入座外洩 1 號位手牌；房主收包嚴格驗證座位權限且僅客端接收 `state_sync`。
  7. `app.js`：新增集中式 `cleanup()` 與 `resetRemoteSeatsToAi()` 清除 `p2pReconnectTimers`／`aiTimer` 與重置觀戰及座位狀態；Undo/Redo 還原必遞增 `seq`/`controllerEpoch` 且將 P2P 分支置於本地之前；`maybeScheduleAI` 綁定 `(epoch, seq, roundNumber)`；`startP2PRound` 局中重開遞增 `roundNumber`；`openIODialog` 僅於 `phase === 'over'` 附加 `cryptoProof`；全域 `keydown` 先判 `document.querySelector('dialog[open]')`。
- **驗收結果（全部 0 error）**：
  - `node tools/state-test.mjs`：`PASS: [rummy-500] 1000 games, 0 errors`
  - `node tools/offline.mjs`：已重建 `offline.html`
  - `node --test tools/verify.mjs`：16/16 PASS
  - `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs C:\projects\webApp\rummy-500`：`0 error(s), 0 warn(s)`
  - 回歸測試：`test-differential.mjs`（8000 checks PASS）、`test-properties.mjs`（100 games PASS）、`test-mutation.mjs`（12/12 KILLED）、`test-crypto-p2p.mjs`（PASS）、`test-e2e-edge.mjs`（`p2p-dual-tab=H99B`, `offline-file=OK`, `errors=0`）。
- `[KNOWN_BUGS_CANDIDATE] [變體規則與 AI 預檢寬度錯位] 啟用「最後必棄牌」類變體（mustDiscardLast）時，AI 僅以最小組合張數（如 3）預檢 hand.length - 3 >= 1，卻未對實際選出的更長組合（如 4 張順子）複檢 hand.length - meld.length >= minRem，導致 AI 送出違法 0 餘牌動作而死鎖 -> AI 候選組合入列前必依實際移除張數檢查餘牌下限，並以千局壓測覆蓋該變體旗標。`

## 評審團意見修繕紀錄（2026-12-26，`v002`）
- **修繕依據**：[docs/REVIEW.md](REVIEW.md)（原評分 76）關鍵 Bug 與 Top 3 高槓桿升級。
- **核心變更**：
  1. **P2P `?room=` 邀請連結落地修復與防呆**：`applyUrlParamsOnBoot()` 偵測到 `?room=ABCD` 時自動開啟 `#modeDialog` 並切換至線上 P2P、帶入房號與聚焦加入鍵；非房主於局中禁用 `#newRoundBtn`／`#mNewBtn`，結算點擊「下一局」改送 `request_new_round` 給房主而非退回單機。
  2. **誠實對齊 P2P SRA 洗牌文案**：移除過度宣稱的「零信任 Mental Poker」與「交出金鑰」字眼，於 `index.html`、`locales.js`（18 語系）改標示為「房主可驗算 SRA 洗牌證明／由 AI 接手」。
  3. **破壞性操作防誤觸（R099）**：新增 `#confirmDialog`，當對局進行中或已有累計戰績時，點擊「↺ 新一局」或「歸零」跳出確認框防誤清。
  4. **手機 44px 觸控熱區與介面減肥（R100）**：將 `--tap-min: 44px` 全面套用至按鈕／下拉／分頁／行動快捷列；移除冗餘 `#mEvalBtn` 使 `.mobile-quick-bar` 成為 4 格寬敞 44px 列；放寬手機 `.fan-card-btn` 露邊至 34px；`.hand-actions` 收斂為動態單一主強調色（`--accent`）並明確動詞文案（`抽牌庫`、`理牌：花色`）；非 Solo 模式隱藏頂列 `#levelSelect`，移除 `#modeDialog` 重複外觀區（統一收於 `?` 說明）。
  5. **10 題殘局即時判讀、復盤步進與快捷鍵**：接通 `PUZZLES[i].bestMoveHint` 第一步即時正誤回饋與結算「下一題」按鈕、補齊 `Play` 多語系；`Record` 分頁新增 `◀ 上一步 / 下一步 ▶` 盤面復盤條；桌機新增 `Space` 抽牌、`Enter` 出牌／貼牌／棄牌、`Z` 悔棋、`S` 理牌快捷鍵。
- **建置與驗收（`v002`，全過 0 error）**：
  - `node tools/offline.mjs`：已重建 `offline.html`（`v002`）
  - `node --test tools/verify.mjs`：16/16 PASS
  - `node tools/test-differential.mjs` / `test-properties.mjs` / `test-crypto-p2p.mjs`：ALL PASS
  - `node tools/test-e2e-edge.mjs`：`PASS (desk=0px, mob=0px, de/ar-rtl=0px, p2p-dual-tab=RHNC, offline-file=OK, errors=0)`
  - `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs rummy-500`：`0 error(s), 0 warn(s)`
  - `node C:\projects\webApp\webapp-kit\tools\stability-smoke.mjs rummy-500`：`5/5 gates PASS`

## 版面與互動規範對齊紀錄（2026-12-27）
- **對齊依據**：最新修訂 [POKER-GAME-SPEC.md](../../webapp-kit/docs/POKER-GAME-SPEC.md) 與黃金範本 `tripeaks-solitaire/style.css`。
- **核心變更（`index.html` / `style.css` / `locales.js` / `app.js` / `tools/test-e2e-edge.mjs` / `offline.html`）**：
  1. **桌機 >= 960px 左側 100% 全滿屏大牌桌**：以 CSS Grid ＋ `.workspace { display: contents }`（零重複 DOM id）將 `.topbar` 收進右側欄（`308px–344px`）最上方；`#handActions` 與 `.side-toolbar`（`.undo-group` 全寬列＋三顆等寬按鈕）零截字、左側牌桌依可用寬高自適應放大牌面（棄牌扇 `68–88px`、手牌 `68–94px`、桌面組合 `46–60px`），並將手機對手列緊湊化為 3 欄並排。
  2. **18 語系一致座位標示**：新增 `seatYouTag` 與 `aiSeatShort`（18 語系在地化），統一 `seatName(seat)` 與 `#turnBanner`，讓牌桌座位、回合提示、計分板、出牌紀錄與結算明細一致標示玩家座位（如 `玩家 1（你）` / `P1 (You)` 與 `玩家 2 電腦 Lv.4` / `P2 · AI Lv.4`；P2P 非觀戰標示 `p2pMySeat`）。
  3. **疊牌零遮擋與座標 Hit-Test**：為 `.fan-empty`、`.melds-empty`、`.pcard-svg`、`.fan-cut-badge`、`.owner-pip`、`.card-tag-top`、`.stock-card-wrap`/`.stock-back`/`.stock-count` 補上 `pointer-events: none`，確保 `.fan-card-btn` 與 `.hand-card-btn` 精準吃點擊；將 `.fan-cut-badge`（`×4`、`×3`）移至左下露邊區避免被右側牌遮蔽；`test-e2e-edge.mjs` 新增 `document.elementFromPoint(x, y)` 驗證疊牌底層露邊與頂層牌命中。
  4. **消滅偽按鈕＋結算彈窗 × 關閉鍵**：`#evalStatusTag` 由 `<span>` 改為真正可點擊切換的 `<button>`（同步 `aria-pressed`、`#evalToggleBtn` 與文字）；`#roundResult .result-card` 新增右上角（支援 RTL `inset-inline-end`）`#resultCloseBtn`（`×`）關閉鍵，方便關閉結算彈窗檢視殘餘牌面。
- **驗收結果（全過 0 error）**：`node tools/offline.mjs`、`node --test tools/verify.mjs`（16/16 PASS）、`stability-lint`（0 error / 0 warn）、`node tools/test-e2e-edge.mjs`（含桌機頂對齊滿高、右欄 `.topbar` 零溢出、疊牌 hit-test、座位標示、評估膠囊切換、結算 `×` 關閉鍵、雙分頁 P2P、`offline.html` 與 0 console error）。

## Wave 2 規範對齊紀錄（2026-12-27，`v004`）
- **`R163` 綠絨桌校準護眼主題**：於「？」外觀偏好新增 6 組校準色票（暖米白／柔暖羊皮紙／森霧淺綠／霧石淺灰／松林深墨／胡桃暗木）＋自訂 `<input type="color">`（自動依亮度保底 ≥ 7:1），深色模式下右側記牌器／戰績／彈窗全面 token 化，牌桌白卡面維持高對比。
- **P2P 連線大廳與桌機側欄自適應**：`#p2pLobbyBox` 補「連線大廳」標題維持於 `☰ 模式` 內；桌機 `>= 960px` 新增可拖拉分隔線 `#paneResizer`（`300px`～`50%` 上限 `640px`、雙擊還原、鍵盤微調、記憶 `prefs.sideWidth`）＋右欄 `container-type: inline-size` 元件同步放大。
- **共通規範修復**：`@media screen { [hidden] { display: none !important; } }`（R105）、`#language` 移入 `#helpDialog`（R100）、`#helpDialog` 移至首個 `<dialog>`（R111/R168）、`t()` 去除原始 key fallback（R095）、`#appToast` 預設隱藏（R154）、`.room-input` `flex-shrink: 0`（R115），升版 `v004` 並重建 `offline.html`。
- **驗收全過**：`verify.mjs`（16/16）、`stability-lint`（0 error / 0 warn）、`stability-smoke`（8/8）、`state-test`（1000 games）、`differential`、`properties`、`crypto-p2p`、`mutation`（12/12）、`test-e2e-edge`（0 error）。

## 2026-12-29 · wave3 RUMMY-500-P2-001

按原題修正操作區與顯示，保留原規則，逐項核對網頁與離線版。 Chrome 本機網頁與離線檔、專案測試 16 項通過，靜態檢查無新增錯誤或警告。v005 僅本機預覽，未提交、未發布。

## T5 靜態回測 · v005

已處理 clipboard-missing-execcommand、moreapps-id-nonstandard。Chrome 網頁與離線版、專案測試 16 項及 strict 通過。沿用本機候選，未提交、未發布。
