"""Text (and page images) of a document, for the read_document tool.

python read_document.py <file> <first> <last> <image-dir or - for text only>

Prints one JSON object: {"total", "unit", "first", "last", "pages": [{"n", "text", "image"}]}.
A PDF page or slide with very little text is saved as an image in <image-dir> (at most MAX_IMAGES
per call) and named in "image". On a failure it prints {"error": "..."}.
"""

import json
import os
import sys

MIN_TEXT = 40
MAX_IMAGES = 8
MAX_ROWS = 200
SEGMENT = 6000

TEXT_TYPES = {".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".html", ".htm", ".xml", ".py", ".js", ".ts", ".log"}


def read_text_file(path):
    data = open(path, "rb").read()
    for enc in ("utf-8-sig", "cp950", "latin-1"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return ""


def segments(text, first, last):
    """Long running text as segments of about SEGMENT characters (cut at line ends)."""
    chunks, current = [], ""
    for line in text.split("\n"):
        while len(line) > SEGMENT:
            if current:
                chunks.append(current)
                current = ""
            chunks.append(line[:SEGMENT])
            line = line[SEGMENT:]
        if current and len(current) + len(line) + 1 > SEGMENT:
            chunks.append(current)
            current = ""
        current = current + "\n" + line if current else line
    chunks.append(current)
    total = len(chunks)
    pages = [
        {"n": n, "text": chunks[n - 1], "image": None}
        for n in range(first, min(last, total) + 1)
    ]
    return {"total": total, "unit": "段", "pages": pages}


def pdf(path, first, last, out):
    import pymupdf as fitz

    doc = fitz.open(path)
    total = doc.page_count
    pages, images = [], 0
    for n in range(first, min(last, total) + 1):
        page = doc[n - 1]
        text = page.get_text().strip()
        image = None
        if len(text) < MIN_TEXT and images < MAX_IMAGES and out != "-":
            file = os.path.join(out, f"page-{n}.png")
            page.get_pixmap(dpi=110).save(file)
            image, images = file, images + 1
        pages.append({"n": n, "text": text, "image": image})
    return {"total": total, "unit": "頁", "pages": pages}


def pptx(path, first, last, out):
    from pptx import Presentation

    prs = Presentation(path)
    total = len(prs.slides)
    pages, images = [], 0
    for n in range(first, min(last, total) + 1):
        slide = prs.slides[n - 1]
        parts, pictures = [], []
        for shape in slide.shapes:
            if shape.has_text_frame and shape.text_frame.text.strip():
                parts.append(shape.text_frame.text.strip())
            if getattr(shape, "has_table", False) and shape.has_table:
                for row in shape.table.rows:
                    parts.append(" | ".join(c.text.strip() for c in row.cells))
            if shape.shape_type == 13:  # picture
                pictures.append(shape.image)
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame.text.strip():
            parts.append("備註：" + slide.notes_slide.notes_text_frame.text.strip())
        text = "\n".join(parts)
        image = None
        if len(text) < MIN_TEXT and pictures and images < MAX_IMAGES and out != "-":
            biggest = max(pictures, key=lambda p: len(p.blob))
            file = os.path.join(out, f"slide-{n}.{biggest.ext}")
            with open(file, "wb") as f:
                f.write(biggest.blob)
            image, images = file, images + 1
        pages.append({"n": n, "text": text, "image": image})
    return {"total": total, "unit": "張投影片", "pages": pages}


def docx(path, first, last):
    from docx import Document
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    doc = Document(path)
    lines = []
    for child in doc.element.body.iterchildren():
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            p = Paragraph(child, doc)
            if p.text.strip():
                prefix = "#" * int(p.style.name[-1]) + " " if p.style.name.startswith("Heading ") and p.style.name[-1].isdigit() else ""
                lines.append(prefix + p.text)
        elif tag == "tbl":
            for row in Table(child, doc).rows:
                lines.append(" | ".join(c.text.strip().replace("\n", " ") for c in row.cells))
    return segments("\n".join(lines), first, last)


def xlsx(path, first, last):
    from openpyxl import load_workbook

    wb = load_workbook(path, read_only=True, data_only=True)
    total = len(wb.sheetnames)
    pages = []
    for n in range(first, min(last, total) + 1):
        ws = wb[wb.sheetnames[n - 1]]
        rows = []
        for i, row in enumerate(ws.iter_rows(values_only=True)):
            if i >= MAX_ROWS:
                rows.append(f"（只列出前 {MAX_ROWS} 列）")
                break
            if any(v is not None for v in row):
                rows.append("\t".join("" if v is None else str(v) for v in row))
        pages.append({"n": n, "text": f"工作表「{ws.title}」\n" + "\n".join(rows), "image": None})
    return {"total": total, "unit": "個工作表", "pages": pages}


def main():
    path, first, last, out = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
    ext = os.path.splitext(path)[1].lower()
    try:
        if ext == ".pdf":
            result = pdf(path, first, last, out)
        elif ext == ".pptx":
            result = pptx(path, first, last, out)
        elif ext == ".docx":
            result = docx(path, first, last)
        elif ext in (".xlsx", ".xlsm"):
            result = xlsx(path, first, last)
        elif ext in TEXT_TYPES or ext == "":
            result = segments(read_text_file(path), first, last)
        else:
            result = {"error": f"不支援 {ext} 檔；可以讀 PDF、docx、pptx、xlsx、txt、md"}
    except Exception as err:  # a damaged or protected file
        result = {"error": f"讀不了這個檔案：{err}"}
    result["first"], result["last"] = first, last
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))


if __name__ == "__main__":
    main()
