# physiodoc

本機工具，用來從當日 Google 日曆診症以及治療師自己的運動範本，起草兩份 Word：個案紀錄（Progress）和訓練計劃（檔名沿用 Exercsie）。

每日在瀏覽器打開本機工作台，從當日日曆或貼上的診症說明起草 Progress 和 Exercsie，再下載兩份 Word。沒有 API 金鑰也可以手動完成。

公司電腦可以安裝 Cursor。真實病歷、範本和 `.env` 不會進入 git。

## 兩部電腦怎樣開

個人電腦和公司電腦都是同一套做法。公司電腦可以安裝 Cursor。兩部電腦都需要 Node.js LTS。

1. 克隆這個私人倉庫，進入目錄後執行 `npm install`。
2. 在目錄裡自建 `.env.local`，不要提交。可以留空 API 金鑰。
3. 執行 `npm run dev`，只開 `http://127.0.0.1:3847`。不要把這個位址公開到互聯網。Windows 日常開工可以改為雙擊 `start-physiodoc.bat`，它會在未建置時先 `npm run build`，再以生產模式綁定同一個位址並打開瀏覽器。
4. 在 Cursor 開啟 Privacy Mode，避免編輯器把開啟過的內容用於訓練。真實 `.docx`、`.pdf`、`.ics`、未覆核草稿和敏感詞報告已在 `.cursorignore`，仍然不要把它們放進會提交的資料夾。

## 舊病歷和運動母版

寫作風格只在你自己的電腦抽一次，不要把真實病歷上傳到對話。

1. 舊 Progress 放進 `raw-corpus/progress/`，舊 Exercsie 放進 `raw-corpus/exercsie/`，待清洗的運動 Word 放進 `raw-templates/`。
2. 執行 `npm run onboard:data`。空資料夾會跳過。終端機只顯示檔數和群組數，不會印出病歷內文。
3. 在本機打開 `skills/physio-writing/SKILL.md.draft` 和同資料夾的 `flagged-terms.txt`。確認沒有姓名、編號、地址、電話之後，把草稿改名為 `SKILL.md`。未改名之前，工作台用預設 15 欄。這兩個未覆核檔案不會進入 git。
4. 乾淨母版在 `local-data/templates/`。可以在工作台直接改每份母版的患側、負重、姿勢和禁忌。
5. 覆核完成後執行 `npm run pack:office`。它只打包已改名的 `SKILL.md`、`local-data/templates/` 和 `local-data/config.json`，產出 `office-bundle.zip`。把這個壓縮檔拷去公司電腦解壓到專案目錄即可，不必再複製原文。

## 開發指令

```bash
npm install
npm test
npm run build
npm run check:env
npm run dev
```

## 環境變數

在專案目錄自建 `.env.local`，不要提交。Next.js 會把它讀進伺服器。

| 變數 | 必須 | 說明 |
| --- | --- | --- |
| `PORT` | 否 | 預設 `3847` |
| `XAI_API_KEY` | 否 | 只放在伺服器。使用前記得在 xAI 控制台開啟 Zero Data Retention |
| `XAI_BASE_URL` | 否 | 預設 `https://api.x.ai/v1` |
| `XAI_MODEL` | 否 | 預設 `grok-4.7` |
| `XAI_REASONING_EFFORT` | 否 | `low` 或 `medium`。模型拒絕這個欄位時會略過，不會當成錯誤 |
| `GOOGLE_CALENDAR_ICS_URL` | 否 | 秘密 iCal 網址，只在伺服器讀取，日誌會遮掉 |

沒有金鑰也可以跑一致性檢查、日曆解析和去識別化。`npm run check:env` 在金鑰或日曆網址留空時只會提示並以成功結束。

## 每日怎樣用

打開工作台後，選當日日曆一筆，或貼上標題和會診說明。填共用個案事實，按「由診症文字整理」。Progress 各欄可以改。運動紙會跨母版列出建議動作，可以刪列、調次序、改左右側和次數，然後下載兩份 Word。只做評估、不派運動紙時，用「僅下載 Progress」。

本機索引不進 git。在有真實檔的電腦上：

1. `npm run build:exercise-catalog`。讀 23 份母版和 `raw-corpus/exercsie/`，寫入 `data/local/exercise-catalog.json`。不要打開 `exercise-catalog.html`。開工作台後去 `http://127.0.0.1:3847/catalog`，補齊圖片裡讀不到的動作名，再按儲存。
2. 把完整日曆匯出放進 `raw-corpus/calendar/*.ics`。`npm run pair:history` 只印配對數字。確認後再 `npm run pair:history -- --write`，寫入已遮罩的 `data/local/paired-cases.json`。若 `.env.local` 有日曆網址，會一併讀取，網址和內文都不會印出。

## 已完成的部分

- `src/lib/pii`：送出模型前遮住姓名、帶編號的稱謂和照顧者、編號、電話、地址和證件樣式。臨床數值，以及「坐立平衡」「家居安全」這類含有名字用字的詞，保持原樣。還原時每個代號對回自己的原文。
- `src/lib/calendar`：用 `Asia/Hong_Kong` 展開重複事件，處理 `RRULE`、`EXDATE` 和 `RECURRENCE-ID`，並由左至右拆日曆標題。拆不準的欄位會標成不確定。
- `src/lib/consistency`：比對病人負重、患側、姿勢和禁忌。新文件不再比對療程總次數或每星期次數。範本裡的「左右各」不會被當成患側。
- `npm run extract:skill`：讀 `raw-corpus/progress/` 和 `raw-corpus/exercsie/`。日期以檔名、頁首、Word 內部時間為先，檔案修改時間最後。愈近的文件權重愈高。產出 `skills/physio-writing/SKILL.md.draft`，要你覆核後才改名為 `SKILL.md`。
- `npm run sanitize:templates`：清洗運動範本，換成沒有大標題、也沒有「共幾次」的頁首，保留三欄動作表和圖片，寫入 `local-data/templates/`。
- `src/lib/docx`：產生 Progress 和套用 Exercsie 母版。匯出前會擋住未替換標籤、未還原代號、`待治療師填寫`、別人的編號或電話。

新 Progress 預設 15 欄，不含跟進節數。動作表裡的「10次」「10秒」是動作劑量，會保留。

測試用的病人全部是虛構的，放在 `test-fixtures/`。真實病歷請放到 `raw-corpus/`，不要提交。
