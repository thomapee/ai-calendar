"""Text (and pictures) of a document, for the read_document tool.

python read_document.py <file.pdf|docx|pptx|xlsx|html> <first> <last> <image-dir> [auto|all] [budget]

Prints one JSON object: {"total", "unit", "capped",
"pages": [{"n", "text", "images": [{"path", "why"}]}], "outline": [[n, heading]]}.
Pages stop once their text passes <budget> UTF-8 bytes: the caller shows no more than that.
Long running text (Word, HTML) comes in segments, with its headings (lines starting with #) in
"outline" (the first two levels, for choosing what to read next).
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
# Bytes in a segment of running text: one fits in a call, beside the outline of the rest.
SEGMENT = 36000
# A PDF page has a figure when pictures cover this share of it, or it draws this many shapes.
FIGURE_SHARE = 0.1
FIGURE_DRAWINGS = 40
# A slide's picture this large a share of the slide is content, not decoration.
SLIDE_PICTURE_SHARE = 0.15
# Smaller pictures in a Word file are icons and bullets.
MIN_PICTURE_BYTES = 2048
SHOWN = {"png", "jpg", "jpeg", "webp"}


class Budget:
    """How many more bytes of text the caller can show; pages stop once it runs out."""

    def __init__(self, limit):
        self.left = limit

    def done(self):
        return self.left <= 0

    def spend(self, text):
        self.left -= len(text.encode("utf-8"))


class Pictures:
    """Saves pictures into the image folder, up to MAX_IMAGES; notes when one was left out."""

    def __init__(self, out):
        self.out = out
        self.count = 0
        self.capped = False

    def room(self):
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


def size(text):
    return len(text.encode("utf-8"))


def segments(text, first, last, budget):
    """Long running text as segments of at most SEGMENT UTF-8 bytes (cut at line ends)."""
    chunks, current, used = [], "", 0
    for line in text.split("\n"):
        while size(line) > SEGMENT:
            if current:
                chunks.append(current)
                current, used = "", 0
            cut = len(line.encode("utf-8")[:SEGMENT].decode("utf-8", "ignore"))
            chunks.append(line[:cut])
            line = line[cut:]
        if current and used + size(line) + 1 > SEGMENT:
            chunks.append(current)
            current, used = "", 0
        current = current + "\n" + line if current else line
        used += size(line) + 1
    chunks.append(current)
    total = len(chunks)
    pages = []
    for n in range(first, min(last, total) + 1):
        if budget.done():
            break
        pages.append({"n": n, "text": chunks[n - 1], "images": []})
        budget.spend(chunks[n - 1])
    return {"total": total, "unit": "段", "pages": pages, "outline": outline(chunks)}


HEADING = re.compile(r"^#{1,2}\s+(.+)")


def outline(chunks):
    """The first two levels of headings, each with its segment; not the lines of code blocks."""
    found, fenced = [], False
    for n, chunk in enumerate(chunks, 1):
        for line in chunk.split("\n"):
            if line.lstrip().startswith("```"):
                fenced = not fenced
            elif not fenced and (m := HEADING.match(line)):
                found.append([n, m.group(1).strip()[:60]])
    return found


def has_figure(fitz, page):
    """Whether a PDF page shows a picture or a drawing (a chart, a diagram) worth seeing."""
    area = page.rect.get_area()
    covered = sum(fitz.Rect(i["bbox"]).get_area() for i in page.get_image_info())
    if area and covered / area >= FIGURE_SHARE:
        return True
    return len(page.get_drawings()) >= FIGURE_DRAWINGS


def pdf(path, first, last, pictures, mode, budget):
    import pymupdf as fitz

    doc = fitz.open(path)
    total = doc.page_count
    pages = []
    for n in range(first, min(last, total) + 1):
        if budget.done():
            break
        page = doc[n - 1]
        text = page.get_text().strip()
        budget.spend(text)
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
    from pptx.enum.shapes import MSO_SHAPE_TYPE

    for shape in shapes:
        if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
            yield from slide_shapes(shape.shapes)
        else:
            yield shape


def pptx(path, first, last, pictures, mode, budget):
    from pptx import Presentation
    from pptx.enum.shapes import MSO_SHAPE_TYPE

    prs = Presentation(path)
    slide_area = (prs.slide_width or 1) * (prs.slide_height or 1)
    total = len(prs.slides)
    pages = []
    for n in range(first, min(last, total) + 1):
        if budget.done():
            break
        slide = prs.slides[n - 1]
        parts, found = [], []
        for shape in slide_shapes(slide.shapes):
            if shape.has_text_frame and shape.text_frame.text.strip():
                parts.append(shape.text_frame.text.strip())
            if shape.has_table:
                for row in shape.table.rows:
                    parts.append(" | ".join(c.text.strip() for c in row.cells))
            if shape.has_chart:
                try:
                    parts.append(chart_text(shape.chart))
                except Exception:
                    parts.append("圖表：讀不了資料")
            if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
                share = (shape.width or 0) * (shape.height or 0) / slide_area
                found.append((share, shape.image))
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame.text.strip():
            parts.append("備註：" + slide.notes_slide.notes_text_frame.text.strip())
        text = "\n".join(parts)
        budget.spend(text)
        images = []
        if found:
            share, picture = max(found, key=lambda f: f[0])
            why = "sparse" if len(text) < MIN_TEXT else "asked" if mode == "all" else "figure" if share >= SLIDE_PICTURE_SHARE else None
            file = why and pictures.save_bytes(picture.blob, picture.ext, f"slide-{n}")
            if file:
                images.append({"path": file, "why": why})
        pages.append({"n": n, "text": text, "images": images})
    return {"total": total, "unit": "張投影片", "pages": pages}


# Marks a picture in the running text with private-use characters no document text uses, so
# the student's own 〔圖片 k〕 is never taken for one; each becomes 〔圖片 k〕 once paged.
MARK = re.compile(r"\ue000(\d+)\ue001")


def docx(path, first, last, pictures, budget):
    from docx import Document
    from docx.oxml.ns import qn
    from docx.text.paragraph import Paragraph

    doc = Document(path)
    lines, figures = [], []
    for block in doc.iter_inner_content():
        if isinstance(block, Paragraph):
            p = block
            text = p.text
            for blip in p._p.iter(qn("a:blip")):
                part = doc.part.related_parts.get(blip.get(qn("r:embed")))
                if part is not None and len(part.blob) >= MIN_PICTURE_BYTES:
                    figures.append(part)
                    text = f"{text} \ue000{len(figures)}\ue001".strip()
            if text.strip():
                prefix = "#" * int(p.style.name[-1]) + " " if p.style.name.startswith("Heading ") and p.style.name[-1].isdigit() else ""
                lines.append(prefix + text)
        else:
            for row in block.rows:
                lines.append(" | ".join(c.text.strip().replace("\n", " ") for c in row.cells))
    result = segments("\n".join(lines), first, last, budget)
    for page in result["pages"]:
        for k in MARK.findall(page["text"]):
            part = figures[int(k) - 1]
            ext = os.path.splitext(str(part.partname))[1]
            file = pictures.save_bytes(part.blob, ext, f"picture-{k}")
            if file:
                page["images"].append({"path": file, "why": "figure"})
        page["text"] = MARK.sub(r"〔圖片 \1〕", page["text"])
    return result


HTML_BLOCKS = {
    "p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article",
    "header", "footer", "table", "ul", "ol", "pre", "blockquote", "dt", "dd", "hr",
}
HTML_HIDDEN = {"style", "noscript", "template", "svg", "head"}
CJK = re.compile(r"[㐀-鿿]")
# A double-quoted string in a script, long enough to be prose rather than a name.
LITERAL = re.compile(r'"((?:[^"\\\n]|\\.){20,})"')
TAGS = re.compile(r"<[^>]+>")


def is_prose(s):
    """Whether a script's string is text for a reader (a page app's content), not code."""
    if any(k in s for k in ("${", "=>", "function", "this.")):
        return False
    if sum(s.count(c) for c in ";{}=") > len(s) / 100:
        return False
    if len(CJK.findall(s)) >= 4:
        return True
    return len(s.split()) >= 6 and sum(c.isalpha() for c in s) > len(s) * 0.6


def html(path, first, last, budget):
    """The page's visible text, then the prose in its scripts: a page app keeps its content there."""
    from html.parser import HTMLParser

    class Text(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.out, self.scripts, self.hidden, self.script = [], [], 0, False

        def handle_starttag(self, tag, attrs):
            if tag in HTML_HIDDEN:
                self.hidden += 1
            elif tag == "script":
                self.script = True
            elif tag in HTML_BLOCKS:
                self.out.append("\n")

        def handle_endtag(self, tag):
            if tag in HTML_HIDDEN:
                self.hidden = max(0, self.hidden - 1)
            elif tag == "script":
                self.script = False
            elif tag in HTML_BLOCKS:
                self.out.append("\n")

        def handle_data(self, data):
            if self.script:
                self.scripts.append(data)
            elif not self.hidden:
                self.out.append(data)

    with open(path, encoding="utf-8", errors="replace") as f:
        parser = Text()
        parser.feed(f.read())
    text = re.sub(r"[ \t]+", " ", "".join(parser.out))
    parts = [re.sub(r"\n\s*\n+", "\n\n", text).strip()]
    seen = set()
    for code in parser.scripts:
        for m in LITERAL.finditer(code):
            try:
                s = TAGS.sub("", json.loads('"' + m.group(1) + '"')).strip()
            except ValueError:
                continue
            if s not in seen and is_prose(s):
                seen.add(s)
                parts.append(s)
    return segments("\n\n".join(p for p in parts if p), first, last, budget)


def xlsx(path, first, last, budget):
    from openpyxl import load_workbook

    wb = load_workbook(path, read_only=True, data_only=True)
    total = len(wb.sheetnames)
    pages = []
    for n in range(first, min(last, total) + 1):
        if budget.done():
            break
        ws = wb[wb.sheetnames[n - 1]]
        rows = []
        for i, row in enumerate(ws.iter_rows(values_only=True)):
            if i >= MAX_ROWS:
                rows.append(f"（只列出前 {MAX_ROWS} 列）")
                break
            if any(v is not None for v in row):
                rows.append("\t".join("" if v is None else str(v) for v in row))
        text = f"工作表「{ws.title}」\n" + "\n".join(rows)
        budget.spend(text)
        pages.append({"n": n, "text": text, "images": []})
    return {"total": total, "unit": "個工作表", "pages": pages}


def main():
    path, first, last, out = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
    mode = sys.argv[5] if len(sys.argv) > 5 else "auto"
    budget = Budget(int(sys.argv[6]) if len(sys.argv) > 6 else 1 << 30)
    ext = os.path.splitext(path)[1].lower()
    pictures = Pictures(out)
    try:
        if ext == ".pdf":
            result = pdf(path, first, last, pictures, mode, budget)
        elif ext == ".pptx":
            result = pptx(path, first, last, pictures, mode, budget)
        elif ext == ".docx":
            result = docx(path, first, last, pictures, budget)
        elif ext == ".xlsx":
            result = xlsx(path, first, last, budget)
        elif ext in (".html", ".htm"):
            result = html(path, first, last, budget)
        else:
            result = {"error": f"不支援 {ext} 檔；可以讀 PDF、docx、pptx、xlsx、html"}
    except Exception as err:  # a damaged or protected file
        result = {"error": f"讀不了這個檔案：{err}"}
    result["capped"] = pictures.capped
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))


if __name__ == "__main__":
    main()
