# physiodoc 規格（Phase 4 為止）

本機工具，給一位香港物理治療師使用。每次個案產出兩份 Word：`Progress` 和 `Exercsie`（檔名沿用這個拼法）。伺服器只綁 `127.0.0.1:3847`。不做模型微調，不連公司 OneDrive，不發布到公網。

公司電腦可以安裝 Cursor。`.gitignore` 和 `.cursorignore` 排除 `.env*`、`local-data/`、`raw-corpus/`，以及真實的 `.docx`、`.pdf`、`.ics`。`test-fixtures/` 裡的虛構樣本可以入 git。

## 文書演進

新文件不再寫療程總次數或每星期幾多次。共用個案事實和一致性檢查都沒有「跟進節數」。Progress 預設 15 欄，最後沒有跟進節數。Exercsie 頁首沒有 `{{SESSIONS}}`。

動作表第三欄的組數、下數和秒數是動作劑量，必須保留。例如「左右各10次」「維持10秒」。

寫作風格以較新的文件為準。日期先看檔名（`DD.MM.YYYY`、`YYYY-MM-DD`、`YYYYMMDD`），再看頁首，再看 Word 內部時間，最後才用檔案修改時間。完全沒有日期的文件權重是 `0.4`。其餘以語料庫最新日期做基準，半衰期 180 日：`w = max(0.15, 0.5^(天數 / 180))`。同一病人群組對同一句式只投最新那一份的權重，上限一次。最近 90 日或最新 20% 群組裡出現率低於 5% 的舊標題，不進入預設骨架。

## 去識別化

送出模型前在本機遮罩，組裝 Word 前在本機還原。

- 全名是 `[病人]`，其他名字寫法依序是 `[病人_2]`。
- 稱謂是 `[稱謂_1]`、`[稱謂_2]`。照顧者是 `[照顧者_1]`。還原時不會把陳太變回陳伯。
- 單字名不單獨遮罩。雙字名如果落在「坐立平衡」「家居安全」「復康運動」「獨立行走」裡面，不遮那一個詞。
- 編號、證件樣式、八位電話、地址分別換成 `[編號]`、`[證件]`、`[電話]`、`[地址]`。
- 血壓、血氧、關節角度、肌力、負重百分比、磅、公斤、秒、節數和日期保持原樣。獨居、唐樓無𨋢、與太太同住保留。

## 日曆

診症筆記在 Google 日曆事件的說明欄。用秘密 iCal 網址讀取，不登入 Google。網址只在伺服器，日誌要遮掉。以香港時間展開 `RRULE`、`EXDATE` 和 `RECURRENCE-ID`。標題由左至右拆成機構、類別字母、編號、姓名、地址。拆不準就標成不確定。

Google Tasks 沒有同樣的秘密網址。這一版不讀 Tasks。

## 一致性

比對患側、負重、姿勢和禁忌。左對右、右對左才算患側衝突。`未指定`、`Any`、`Bilateral` 不衝突。病人負重低於範本最低要求才衝突。沒有衝突就不發警示。範本句子「左右各」不會被當成患側。

## Phase 3

`npm run extract:skill -- ./raw-corpus` 掃描 `progress/` 和 `exercsie/` 的 `.docx`、有文字層 `.pdf`、`.txt`、`.zip`。壞檔跳過並寫進報告。病人分群先用編號，再用姓名加地區，再用去數字後的 5-gram Jaccard 大於 0.75。兩類病歷不互相借用。少於 5 個群組標為樣本不足。門檻是 `max(5, 群組數 × 1%)`。輸出 `skills/physio-writing/SKILL.md.draft` 和 `flagged-terms.txt`。跟進節數、共幾次、每星期幾次，以及「Vitals stable」「正常」「無跌倒」這類結論句不入草稿。

`npm run sanitize:templates -- <資料夾>` 把三欄動作表以上的舊正文換成兩行：`姓名 {{NAME}}　ICM {{ICM}}　更新日期 {{DATE}}`，以及 `{{STRUCTURED_REMARKS}}` 加一句通用防跌句。不加大標題，不寫總次數。表頂合併儲存格裡的舊姓名或舊次數會移走並寫進預檢。動作表、圖片 `rId`、頁面設定、頁首頁尾版面保留。刪除 `comments.xml`、清空作者，移除 `w:del`。圖片裁切 `a:srcRect` 只做提醒。母版和 `.meta.json` 寫入 `local-data/templates/`。`side` 預設 `Any`，要治療師確認後才當正式屬性。

## Phase 4

Progress 頂部標題來自 `local-data/config.json` 的 `progressTitle`。未設定時用「物理治療紀錄」，不把真實機構名稱寫進程式。職員簽名和 `Premobid`／`Premorbid` 也在這個設定。欄位順序優先用已覆核的 `SKILL.md`，否則用 15 欄預設。空欄在 Word 裡留白。

Exercsie 用 docxtemplater 填 `{{NAME}}`、`{{ICM}}`、`{{DATE}}`、`{{STRUCTURED_REMARKS}}`。備註只組裝診斷、患側、負重和協助程度。

檔名有編號和姓名時是 `編號 姓名 Progress DD.MM.YYYY.docx` 或 `編號 姓名 Exercsie DD.MM.YYYY.docx`。缺一項就退回 `Progress DD.MM.YYYY.docx` 或 `Exercsie DD.MM.YYYY.docx`。

匯出前掃描正文、頁首、頁尾和文字方塊。發現未替換的 `{{...}}`、未還原代號、`待治療師填寫`、與今次不符的編號，或不是今次病人的八位電話，就阻擋並標出 XML 檔案。

## Phase 5

工作台在 `http://127.0.0.1:3847`。API 只接受這個本機位址。日曆、草稿、母版推薦、設定、母版標籤和匯出都走本機 Route Handler。沒有 API 金鑰時可以手動填完並下載。切換病人或日曆事件前，如果這份尚未匯出，要先確認，然後清空全部個案狀態。

Google Tasks 登入仍未做。
