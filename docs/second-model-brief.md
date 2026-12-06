# 給第二個模型的背景

我是香港物理治療師。本機工作台只綁 `127.0.0.1:3847`，用來由今日診症文字產生兩份 Word：英文 Progress，以及一份按該病人調整過的運動紙。真實病歷、日曆、`.env` 只留在我這部 Windows 電腦，不可以進 git，也不可以貼進對話。

## 已寫好的程式

本機 Next.js 應用。送模型前，`src/lib/pii` 會遮住姓名、稱謂、照顧者、編號、電話、地址和證件樣式。臨床數值，以及「坐立平衡」「家居安全」這類詞，保持原樣。日曆用 `src/lib/calendar`，時區是 `Asia/Hong_Kong`，會展開重複事件。標題由左至右拆成機構、類別、檔案編號、姓名、地址。`src/lib/consistency` 比對患側、負重、姿勢和禁忌。新文件不再寫療程總次數或每星期次數。匯出前會擋住未替換的 `{{ }}`、未還原代號、`待治療師填寫`、別人的編號或電話。

`npm run onboard:data` 讀 `raw-corpus/progress` 和 `raw-corpus/exercsie`，並清洗 `raw-templates`。Word 若內含圖片用了不支援的壓縮，一般 zip 庫會整份失敗。已改為只抽出 `word/document.xml`。空段落寫成 `<w:p .../>` 時，也不再整份放棄。結果是 2443 份成功、0 份失敗。Progress 1316 個病人群組，Exercsie 1055 個。運動母版成功 23 份、失敗 1 份，另有 2 份圖片裁切警告。

`skills/physio-writing/SKILL.md` 只由這些成品 Word 統計出來。門檻是 `max(5, 群組數 × 1%)`。它收錄的是常見短行和例句，不是診症 note 到成品的對照。我已在本機覆核並改名。`flagged-terms.txt` 只列屋苑名和長數字，不進打包。起初有幾組 8 位數字，因為偵測不到姓名時沒有遮電話。其後已改為無論有沒有姓名都遮電話。

`npm run pack:office` 把已改名的 `SKILL.md` 和 23 份母版打成 `office-bundle.zip`。當時還沒有 `config.json`。

Windows 用 `start-physiodoc.bat` 啟動。它若見 3847 已有程式在聽，就只開瀏覽器，不會重讀 `.env.local`。API 金鑰要放在專案目錄的 `.env.local`，變數名 `XAI_API_KEY`，然後關掉舊進程再啟動。金鑰已能被讀到，畫面顯示「AI 連線就緒」。模型呼叫在 `src/lib/workspace/draft.ts`、`recommend.ts`、`exercise-plan.ts`，走 xAI chat completions。

## 實測時程式做過的事

第一次整理時，Progress 欄位直接用了 `SKILL.md` 的「主標題骨架」。舊病歷裡的答案，例如 `ROM: full`、`Live alone`、`MFAC: VI`，連職員簽名和「日期」，都變成了欄位名稱，所以有四十多格。其後改為只保留冒號左邊的欄名，並去掉日期、簽名、個案記錄表和居住狀況句子。欄位變成 `Walking`、`ROM`、`Transfer`、`C/O`、`Mx`、`Power` 這類。

我貼了一句中文會診說明。模型把中文原句填進格子，例如 Walking 寫「室內扶拐行走」。其後指示改為英文短句，並把 `SKILL.md` 的代表句型傳進 prompt。Power 曾把「左膝無力」寫進 Power。其後規定 Power 只可寫 MMT，格式像 `UL: 4+ ; LL: 4+`。沒有 0 到 5 的分數就留空，不可估分。無力放到 `C/O`。程式還會把 Power 裡沒有分數的句子清掉。

運動紙方面，整理完 Progress 後會再叫模型從母版檔名裡選最多 3 個，並選中第一個。我說這不夠：我要它用母版裡已有的動作和圖，按這位病人增刪、改次數，出一份運動紙，而不是原封不動選一份。於是加了 `adjustExerciseDocx`：只保留模型點名的列，改「次數/時間」那一格，圖片和 `rId` 留在原列，不可新增動作名稱。畫面上會列出「動作：次數」。很多母版仍顯示「未抽出動作名稱」，因為名稱可能不在「運動項目」那一欄的文字裡，而在圖裡。讀不到名稱就不能調整。

## 資料在哪裡

- 成品 Progress 和運動紙：`raw-corpus/progress`、`raw-corpus/exercsie`。起草時不會按編號再打開它們。
- 診症 note：在 Google Calendar 事件說明，不在那些 Word 裡。`.env.local` 可放 `GOOGLE_CALENDAR_ICS_URL`。`listCalendarEvents` 只抽出選定那一日的事件，把說明放進「貼上會診說明」。沒有把過去的說明存下來，也沒有和 Word 配對。
- 配對鍵應該是檔案編號加日期。日曆標題和 Progress 檔名都有編號。不要用姓名配對。
- Google 的秘密 iCal 可能沒有全部舊診症。沒有的話，就要在本機用匯出的整本 `.ics`。

## 我的要求

學習單位是同一次診症的三樣：日曆說明、同一個編號和同一天的 Progress、同一天派出的運動紙。使用時抽出這位病人最近兩到三次，加上今日的日曆說明，再起草。Progress 用我的英文短句延續。上次有 MMT、今日沒有新分數，就沿用並標明是上次的。運動紙以上一次那張做底，只用母版已有的動作和圖，改留邊幾項、哪一側、次數。不要寫總節數或每星期次數。送出前遮姓名、電話、地址。2443 份不要一次全送。

請判斷學習該做成配對範例、檢索，還是一個會打開日曆、舊 Progress 和運動母版的 agent，並說明第一個資料配對步驟。不要假設可以從「無力」估一個 MMT 分數。
