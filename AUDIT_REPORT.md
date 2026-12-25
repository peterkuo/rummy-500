# 品質驗收報告（`rummy-500` v001）

- **專案**：拉米 500（Rummy 500 Classic / `rummy-500`）
- **版本**：`v001`（本機獨立 Git 初始提交，依冷卻策略暫緩 `gh repo create`）
- **驗收日期**：2026-12-25
- **參考規範**：`POKER-GAME-SPEC.md` 10 項憲法核對清單、`KNOWLEDGE-POKER.md`（前 30 款全部避坑）、`webapp-kit` 共用規範

---

## 一、6 道強制品質驗收結果

| 道次 | 測試腳本 | 結果 | 關鍵量化數據 |
| --- | --- | --- | --- |
| 1 | `node tools/test-differential.mjs` | **PASS** | `checks=8000, validMelds=31, wraps=OK, deepPickup=OK, layoffOwner=OK, antiStrand=OK`（獨立參考模型零共用程式；驗證 K-A-2 禁環繞、A-2-3 低順 1/15 分、鬼牌頂替計分、深抽防死鎖、貼牌歸屬 `entry.owner`） |
| 2 | `node tools/test-properties.mjs` | **PASS** | `games=100, moves=4858, puzzles=10, records=25, sight-isolation=OK, conservation=OK`（含 2/3/4 人、面額計分、鬼牌 54 張、重洗棄牌堆、`mustDiscardLast`；零 `-0`；10 題題庫全數無重複牌且 `bestMoveHint` 合法） |
| 3 | `node tools/calibrate-levels.mjs --deals 150` | **PASS** | 4 人同桌 2 Hi + 2 Lo Duplicate（交換座位 300 場／對）：<br>• `L2 vs L1`: **+11.13 pts** (62.5%) · `illegal=0`<br>• `L3 vs L2`: **+9.47 pts** (59.2%) · `illegal=0`<br>• `L4 vs L3`: **+4.08 pts** (52.7%) · `illegal=0`<br>• `L5 vs L4`: **+6.03 pts** (59.0%) · `illegal=0`<br>• `L6 vs L5`: **+0.36 pts** (51.0%) · `illegal=0`<br>思考延遲 P95：L1 `0.05ms` / L2 `0.06ms` / L3 `0.05ms` / L4 `0.05ms` / L5 `0.06ms` / L6 **`0.22ms`**（遠低於 400ms / 1000ms 上限） |
| 4 | `node tools/test-mutation.mjs` | **PASS** | **12/12 KILLED (100%)**（涵蓋 `aceHighLow`、強制使用深抽牌、未用前禁棄牌、防死鎖守衛、貼牌得分歸屬、Set 上限、低 A 計分、鬼牌上限、偽造牌譜標頭、淨分符號、棄牌清除 `knownCards`） |
| 5 | `node tools/test-crypto-p2p.mjs` | **PASS** | `4p-52(7x4+24)=447ms, 2p-54(13x2+28)=OK, tamper-reject=5/5, spectator-filter=OK, prefix=taione-r50-`（驗證 257-bit SRA Mode A+B、5/5 竄改拒絕、觀戰封包零暗牌外洩、主動離開交出金鑰束） |
| 6 | `node --test tools/verify.mjs`<br>`node tools/test-e2e-edge.mjs`<br>`stability-lint.mjs rummy-500` | **PASS** | • `verify.mjs`：**16/16 pass**（0 fail）<br>• `e2e-edge.mjs`（實機無頭 Edge CDP）：`desk=0px, mob=0px, de/ar-rtl=0px, deep-pickup=OK, layoff-owner=OK, tracker-opp=1, puzzle-no-overwrite=OK, pass-curtain=OK, qr=182x182, corrupt-store=OK, p2p-dual-tab=2S8E, offline-file=OK, errors=0`<br>• `stability-lint`：**`0 error(s), 0 warn(s)`** |

---

## 二、`POKER-GAME-SPEC.md` 10 項憲法核對清單

1. **靈活混搭補位（真人不夠 AI 補）**：✅ 動態 2–4 人座位（2 人 13 張 / 3–4 人 7 張），Solo／Pass & Play／P2P 皆可混搭 AI Lv.1–6。
2. **悔棋鐵律與統一用語**：✅ 打電腦隨時無條件悔棋（含取消剛深抽之棄牌）；真人之間採請求 → 接受／拒絕；按鈕統一為 `↶ 悔棋 │ ↷ 前進`（零「重做」）。
3. **Mental Poker SRA 可交換加密**：✅ 沿用共用 257-bit `mental-poker.js`，涵蓋 Mode A 發手牌＋Mode B `flipNextPublicCard` 逐張翻牌庫＋局後驗牌。
4. **人類天花板 AI ＋ 嚴禁偷窺 ＋ L1–L6 校準**：✅ `buildVisibleState` 物理隔離暗牌與牌庫，已通過 150×2 Duplicate 單調校準與 10/10 題庫 Eval 對齊。
5. **即時輔助評估（「◎ 評估」）**：✅ 比較抽牌庫 vs 各合法深抽切點淨期望分、最佳攤牌／貼牌與安全棄牌；多人可選關閉／全員／僅座位 1（禁用「讓子」）。
6. **變體規則選項化＋全鏈路同步**：✅ 5/10/15 vs 面額計分、低 A 計 1 vs 15、目標 200/300/500、A 高低雙用 vs 僅 A 高、2 張鬼牌 54 張變體、牌庫抽完結束 vs 重洗、是否必棄最後一張；全數編入牌譜、分享連結與 P2P 開房。
7. **完整牌譜、復盤與 10 題題庫**：✅ `RUMMY500-RECORD v1`（含初始累計分）支援複製、下載 `.txt`、手動貼上直接還原；內建 10 題經典題庫。
8. **桌機雙欄 ＋ 手機 4 輕分頁 ＋ 同機防偷窺遮罩**：✅ 1280×800 單頁雙欄；390×844 滿版牌桌搭底部 `牌桌 / 記牌 / 紀錄 / 評估` 4 分頁，切換保留選牌且 0px 溢出；換手強制全螢幕防偷窺並隱藏記牌矩陣。
9. **純 SVG 大角標 ＋ 四色花色 ＋ 護眼桌布 ＋ 多局計分板**：✅ 零外部圖片／CDN，擴充 `52=JB`／`53=JR` 鬼牌 SVG，4 種桌布、單多人分離戰績且殘局練習不覆寫戰績。
10. **純休閒免費定性（零賭博邊界）**：✅ 虛擬計分娛樂，無真錢、儲值、廣告或賭博導流。

---

## 三、全站規範補核

- R042 純文字 `v001 by TaiOne` ＋ 問號底部 `moreAppsLink`（`https://peterkuo.github.io/webApps/`）：✅
- 全站統一意見與許願箱連結（`https://peterkuo.github.io/webApps/feedback/?app=rummy-500&v=v001&lang=...`，離線單檔保留並列入精確白名單）：✅
- 18 語系完整翻譯、中文先判 `hant`/`hans` 再判地區、`directory-names.json` 不與專案代號同名：✅
- `offline.html` 排除 `site.js`、`download.js`、`versions.js`、`p2p-net.js`：✅

---

## 四、已知限制與待實機項目

- 跨網路真實 WebRTC NAT 穿透、iPhone Safari 主畫面安全區／長按觸控、Android Chrome 四色花色與實體多裝置斷線重連視窗仍待正式發布後實機複驗。
- 本機 E2E 驗證了單台 Edge 雙分頁 `BroadcastChannel` P2P（房號 `2S8E`），跨網環境需待正式 HTTPS 上線後實測。
- `L6 vs L5` 在 150×2 Duplicate 樣本下為 `+0.36 pts`（51.0%），方向單調為正且延遲僅 `0.22ms`，後續可視玩家實戰回饋進一步拉開 L6 深度。
