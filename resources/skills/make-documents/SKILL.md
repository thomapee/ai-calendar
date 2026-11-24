---
name: make-documents
description: 做 Word（docx）、簡報（pptx）、Excel（xlsx）或 PDF 的報告、講義、投影片、表格或圖表時使用。
---

# 做文件

先把內容寫成 Markdown（.md），再用 powershell 轉成檔案。下面的腳本都在這個 SKILL.md 所在的資料夾，要用絕對路徑執行。

- Word：`python <資料夾>\md_to_docx.py in.md out.docx`
- 簡報：`python <資料夾>\md_to_pptx.py in.md out.pptx`。`#` 是封面，每個 `##` 開一張投影片，一張放 3 到 6 個重點；超過 8 行會自動接到下一張。
- Excel：`python <資料夾>\md_to_xlsx.py in.md out.xlsx`。每個 Markdown 表格成為一個工作表，名稱取表格上方最近的標題；以 `=` 開頭的格子是公式。
- PDF：先寫成 HTML（`font-family: "Microsoft JhengHei"`，圖用 `<img>` 指到 PNG），再用 export_pdf 匯出。

Markdown 支援標題、段落、`**粗體**`、`*斜體*`、項目與編號清單（縮排兩格是下一層）、表格，以及圖片 `![說明](路徑)`（路徑相對於 .md 所在的資料夾）。中文字型已設為微軟正黑體。

## 圖表和特殊版面

- 圖表用 matplotlib 畫成 PNG（中文字型已設定好），再放進 Markdown 或 HTML。
- 只有 Markdown 做不到的版面，才用 python-docx、python-pptx 直接寫；先寫成 .py 檔再執行。

## 收尾

- 文件存進該作業的「產出」資料夾。
- 要引用教材或附件的內容，用 read_document 讀，不要自己寫程式去解析。
- 轉完確認檔案真的存在，再簡短告訴學生檔名和位置。
- 這台電腦沒有 Python 時，只能走 HTML 轉 PDF。
