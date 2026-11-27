---
name: make-documents
description: 做 Word（docx）、簡報（pptx）或 Excel（xlsx）的作業成果、報告、投影片或表格時使用。
---

# 做文件

用 python-docx、python-pptx、openpyxl 直接產生檔案：先把程式寫成 .py 檔，再用 PowerShell 執行。「產出」只放要交給學生的檔案；程式檔和圖表圖片放在作業資料夾。

## 中文字型

中文一律用微軟正黑體。Word 和簡報只設 `font.name` 不夠，中文還是會用預設字型，要像下面這樣連東亞字型一起設。

Word：存檔前對所有段落和字元樣式設定（標題樣式原本指向佈景主題字型，要先清掉）。

```python
from docx.oxml.ns import qn

for style in doc.styles:
    if style.type in (1, 2):  # 段落、字元樣式
        fonts = style.element.get_or_add_rPr().get_or_add_rFonts()
        fonts.attrib.clear()
        for key in ("ascii", "hAnsi", "eastAsia"):
            fonts.set(qn(f"w:{key}"), "Microsoft JhengHei")
```

簡報：內容寫完、存檔前對每段文字設定。

```python
from pptx.oxml.ns import qn

for slide in prs.slides:
    for shape in slide.shapes:
        if not shape.has_text_frame:
            continue
        for paragraph in shape.text_frame.paragraphs:
            for run in paragraph.runs:
                run.font.name = "Microsoft JhengHei"
                rPr = run._r.get_or_add_rPr()
                ea = rPr.find(qn("a:ea"))
                if ea is None:
                    ea = rPr.makeelement(qn("a:ea"), {})
                    rPr.find(qn("a:latin")).addnext(ea)
                ea.set("typeface", "Microsoft JhengHei")
```

Excel：`Font(name="Microsoft JhengHei")` 就夠了。

## 圖表

用 matplotlib 畫成 PNG（中文字型已經設定好），再插進文件。

## 收尾

存進該作業的「產出」資料夾，用 read_document 讀回檔案，確認內容完整、圖片都在，再告訴學生檔名。
