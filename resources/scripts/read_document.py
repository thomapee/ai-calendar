"""Text (and pictures) of a document, for the read_document tool.

python read_document.py <file> <first> <last> <image-dir or - for text only> [auto|all]

Prints one JSON object: {"total", "unit", "first", "last", "capped",
"pages": [{"n", "text", "images": [{"path", "why"}]}]}.
Pictures are saved in <image-dir>, at most MAX_IMAGES per call ("capped" says some were left
out): a PDF page with little text or a figure on it (with "all", every page), a slide's biggest
picture when the slide has little text or a large picture, and the pictures in a Word file, marked
in its text as 〔圖片 k〕. "why" is "sparse", "figure" or "asked". On a failure it prints
{"error": "..."}.
"""

import io
import json
import os
import re
import sys

MIN_TEXT = 40
MAX_IMAGES = 8
MAX_ROWS = 200
SEGMENT = 15000
# A PDF page has a figure when pictures cover this share of it, or it draws this many shapes.
FIGURE_SHARE = 0.1
FIGURE_DRAWINGS = 40
# A slide's picture this large a share of the slide is content, not decoration.
SLIDE_PICTURE_SHARE = 0.15
# Smaller pictures in a Word file are icons and bullets.
MIN_PICTURE_BYTES = 2048
SHOWN = {"png", "jpg", "jpeg", "webp"}

TEXT_TYPES = {".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".html", ".htm", ".xml", ".py", ".js", ".ts", ".log"}


class Pictures:
    """Saves pictures into the image folder, up to MAX_IMAGES; notes when one was left out."""

    def __init__(self, out):
        self.out = out
        self.count = 0
        self.capped = False

    def room(self):
        if self.out == "-":
            return False
        if self.count >= MAX_IMAGES:
            self.capped = True
            return False
        return True

    def save_bytes(self, blob, ext, name):
        """A picture's bytes as a file the model can see (others turned into PNG); None if not."""
        if not self.room():
            return None
        ext = ext.lower().lstrip(".")
        file = os.path.join(self.out, f"{name}.{ext if ext in SHOWN else 'png'}")
        try:
            if ext in SHOWN:
                with open(file, "wb") as f:
                    f.write(blob)
            else:
                from PIL import Image

                Image.open(io.BytesIO(blob)).save(file, "PNG")
        except Exception:
            return None
        self.count += 1
        return file

    def save_page(self, page, name, dpi):
        if not self.room():
            return None
        file = os.path.join(self.out, f"{name}.png")
        page.get_pixmap(dpi=dpi).save(file)
        self.count += 1
        return file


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
        {"n": n, "text": chunks[n - 1], "images": []}
        for n in range(first, min(last, total) + 1)
    ]
    return {"total": total, "unit": "段", "pages": pages}


def has_figure(fitz, page):
    """Whether a PDF page shows a picture or a drawing (a chart, a diagram) worth seeing."""
    area = page.rect.get_area()
    try:
        covered = sum(fitz.Rect(i["bbox"]).get_area() for i in page.get_image_info())
    except Exception:
        covered = 0
    if area and covered / area >= FIGURE_SHARE:
        return True
    try:
        return len(page.get_drawings()) >= FIGURE_DRAWINGS
    except Exception:
        return False


def pdf(path, first, last, pictures, mode):
    import pymupdf as fitz

    doc = fitz.open(path)
    total = doc.page_count
    pages = []
    for n in range(first, min(last, total) + 1):
        page = doc[n - 1]
        text = page.get_text().strip()
        why = "asked" if mode == "all" else "sparse" if len(text) < MIN_TEXT else "figure" if has_figure(fitz, page) else None
        images = []
        if why:
            file = pictures.save_page(page, f"page-{n}", 150 if why == "asked" else 110)
            if file:
                images.append({"path": file, "why": why})
        pages.append({"n": n, "text": text, "images": images})
    return {"total": total, "unit": "頁", "pages": pages}


def chart_text(chart):
    """A chart's title and data as rows of text."""
    lines = ["圖表：" + (chart.chart_title.text_frame.text.strip() if chart.has_title else "")]
    for plot in chart.plots:
        categories = [str(c) for c in plot.categories]
        series = list(plot.series)
        lines.append(" | ".join(["類別"] + [s.name or "" for s in series]))
        for i, category in enumerate(categories[:MAX_ROWS]):
            values = [s.values[i] if i < len(s.values) else "" for s in series]
            lines.append(" | ".join([category] + ["" if v is None else str(v) for v in values]))
    return "\n".join(lines)


def slide_shapes(shapes):
    """Every shape on a slide, those inside groups too."""
    for shape in shapes:
        if shape.shape_type == 6:  # group
            yield from slide_shapes(shape.shapes)
        else:
            yield shape


def pptx(path, first, last, pictures, mode):
    from pptx import Presentation

    prs = Presentation(path)
    slide_area = (prs.slide_width or 1) * (prs.slide_height or 1)
    total = len(prs.slides)
    pages = []
    for n in range(first, min(last, total) + 1):
        slide = prs.slides[n - 1]
        parts, found = [], []
        for shape in slide_shapes(slide.shapes):
            if shape.has_text_frame and shape.text_frame.text.strip():
                parts.append(shape.text_frame.text.strip())
            if getattr(shape, "has_table", False) and shape.has_table:
                for row in shape.table.rows:
                    parts.append(" | ".join(c.text.strip() for c in row.cells))
            if getattr(shape, "has_chart", False) and shape.has_chart:
                try:
                    parts.append(chart_text(shape.chart))
                except Exception:
                    parts.append("圖表：讀不了資料")
            if shape.shape_type == 13:  # picture
                share = (shape.width or 0) * (shape.height or 0) / slide_area
                found.append((share, shape.image))
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame.text.strip():
            parts.append("備註：" + slide.notes_slide.notes_text_frame.text.strip())
        text = "\n".join(parts)
        images = []
        if found:
            share, picture = max(found, key=lambda f: f[0])
            why = "sparse" if len(text) < MIN_TEXT else "asked" if mode == "all" else "figure" if share >= SLIDE_PICTURE_SHARE else None
            file = why and pictures.save_bytes(picture.blob, picture.ext, f"slide-{n}")
            if file:
                images.append({"path": file, "why": why})
        pages.append({"n": n, "text": text, "images": images})
    return {"total": total, "unit": "張投影片", "pages": pages}


MARK = re.compile(r"〔圖片 (\d+)〕")


def docx(path, first, last, pictures):
    from docx import Document
    from docx.oxml.ns import qn
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    doc = Document(path)
    lines, figures = [], []
    for child in doc.element.body.iterchildren():
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            p = Paragraph(child, doc)
            text = p.text
            for blip in child.iter(qn("a:blip")):
                part = doc.part.related_parts.get(blip.get(qn("r:embed")))
                if part is not None and len(part.blob) >= MIN_PICTURE_BYTES:
                    figures.append(part)
                    text = f"{text} 〔圖片 {len(figures)}〕".strip()
            if text.strip():
                prefix = "#" * int(p.style.name[-1]) + " " if p.style.name.startswith("Heading ") and p.style.name[-1].isdigit() else ""
                lines.append(prefix + text)
        elif tag == "tbl":
            for row in Table(child, doc).rows:
                lines.append(" | ".join(c.text.strip().replace("\n", " ") for c in row.cells))
    result = segments("\n".join(lines), first, last)
    for page in result["pages"]:
        for k in MARK.findall(page["text"]):
            part = figures[int(k) - 1]
            ext = os.path.splitext(str(part.partname))[1]
            file = pictures.save_bytes(part.blob, ext, f"picture-{k}")
            if file:
                page["images"].append({"path": file, "why": "figure"})
    return result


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
        pages.append({"n": n, "text": f"工作表「{ws.title}」\n" + "\n".join(rows), "images": []})
    return {"total": total, "unit": "個工作表", "pages": pages}


def main():
    path, first, last, out = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
    mode = sys.argv[5] if len(sys.argv) > 5 else "auto"
    ext = os.path.splitext(path)[1].lower()
    pictures = Pictures(out)
    try:
        if ext == ".pdf":
            result = pdf(path, first, last, pictures, mode)
        elif ext == ".pptx":
            result = pptx(path, first, last, pictures, mode)
        elif ext == ".docx":
            result = docx(path, first, last, pictures)
        elif ext in (".xlsx", ".xlsm"):
            result = xlsx(path, first, last)
        elif ext in TEXT_TYPES or ext == "":
            result = segments(read_text_file(path), first, last)
        else:
            result = {"error": f"不支援 {ext} 檔；可以讀 PDF、docx、pptx、xlsx、txt、md"}
    except Exception as err:  # a damaged or protected file
        result = {"error": f"讀不了這個檔案：{err}"}
    result["first"], result["last"], result["capped"] = first, last, pictures.capped
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))


if __name__ == "__main__":
    main()
