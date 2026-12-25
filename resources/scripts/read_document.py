"""Text (and pictures) of a document, for the read_document tool.

python read_document.py <file.pdf|docx|pptx|xlsx|html> <image-dir> <options>

<options> is JSON: {"first", "last", "images": "auto"|"all", "budget", "find", "section",
"outline"}. With "find" it prints the lines around each hit; with "section", the parts under the
headings it names; with "outline" and more text than "budget" (more than one call shows), its
headings (or page titles) with their lengths instead of its text. These print {"total", "unit",
"text"}. A "section" of a paged file is the pages whose title names it, read as pages are, with
"picked": {"section", "pages"}. Otherwise it prints {"total", "unit", "capped",
"pages": [{"n", "text", "images": [{"path", "why"}]}], "outline": [[n, heading]]}:
pages stop once their text passes "budget" UTF-8 bytes, as the caller shows no more than that.
Long running text (Word, HTML) comes in segments, with its headings (lines starting with #) in
"outline" (the first two levels, for choosing what to read next).
Pictures are saved in <image-dir>, at most MAX_IMAGES per call ("capped" says some were left
out): a PDF page with little text or a figure on it (with "all", every page), a slide's large
pictures (else its biggest, when it has little text or with "all"), and the pictures in a Word
file, marked in its text as 〔圖片 k〕. "why" is "sparse", "figure" or "asked". On a failure it
prints {"error": "..."}.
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


class NoPictures(Pictures):
    """For reading the text alone: saves nothing, and no picture counts as left out."""

    def __init__(self):
        super().__init__(None)

    def room(self):
        return False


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


def pdf(path, first, last, pictures, mode, budget, only=None):
    import pymupdf as fitz

    doc = fitz.open(path)
    total = doc.page_count
    pages = []
    for n in range(first, min(last, total) + 1):
        if only and n not in only:
            continue
        if budget.done():
            break
        page = doc[n - 1]
        text = page.get_text().strip()
        budget.spend(text)
        why = None if mode == "none" else "asked" if mode == "all" else "sparse" if len(text) < MIN_TEXT else "figure" if has_figure(fitz, page) else None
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


def pptx(path, first, last, pictures, mode, budget, only=None):
    from pptx import Presentation
    from pptx.enum.shapes import MSO_SHAPE_TYPE

    prs = Presentation(path)
    slide_area = (prs.slide_width or 1) * (prs.slide_height or 1)
    total = len(prs.slides)
    pages = []
    for n in range(first, min(last, total) + 1):
        if only and n not in only:
            continue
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
                try:
                    found.append((share, shape.image))
                except Exception:
                    # Linked, not embedded, or broken: the slide's text is still read.
                    pass
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame.text.strip():
            parts.append("備註：" + slide.notes_slide.notes_text_frame.text.strip())
        text = "\n".join(parts)
        budget.spend(text)
        images = []
        if found:
            large = [f for f in found if f[0] >= SLIDE_PICTURE_SHARE]
            why = "sparse" if len(text) < MIN_TEXT else "asked" if mode == "all" else "figure" if large else None
            # Every large picture, as slides often set two side by side; else only the biggest.
            for k, (_, picture) in enumerate((large or [max(found, key=lambda f: f[0])]) if why else []):
                file = pictures.save_bytes(picture.blob, picture.ext, f"slide-{n}-{k + 1}")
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
                # A file with no style sheet (from Google Docs, LibreOffice or pandoc) has no style.
                style = getattr(p.style, "name", None) or ""
                prefix = "#" * int(style[-1]) + " " if style.startswith("Heading ") and style[-1].isdigit() else ""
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
HTML_HEADING = re.compile(r"^h[1-6]$")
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
                # A heading as Word's are written: what the outline and section go by.
                self.out.append("\n" + "#" * int(tag[1]) + " " if HTML_HEADING.match(tag) else "\n")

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
    # A heading whose text starts on a line of its own in the page.
    text = re.sub(r"^(#{1,6}) *\n\s*", r"\1 ", text, flags=re.M)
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


def xlsx(path, first, last, budget, only=None):
    from openpyxl import load_workbook

    wb = load_workbook(path, read_only=True, data_only=True)
    total = len(wb.sheetnames)
    pages = []
    for n in range(first, min(last, total) + 1):
        if only and n not in only:
            continue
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


# The outline is kept under this many UTF-8 bytes, dropping its deepest headings first.
OUTLINE_MAX = 12000
# Lines shown before and after a line that has what "find" looks for.
AROUND = 2
# A longer line is cut to this many characters on each side of the hit.
CLIP = 300
ANY_HEADING = re.compile(r"^(#{1,6})\s+(.+)")
# Bytes of text gathered to search, cut out parts or outline: some thousand pages, so a huge
# file is read in seconds, not past the caller's timeout.
GATHER_MAX = 8_000_000


def read(path, ext, first, last, pictures, mode, budget, only=None):
    """Pages first to last (of a paged file, only those in `only` when given)."""
    if ext == ".pdf":
        return pdf(path, first, last, pictures, mode, budget, only)
    if ext == ".pptx":
        return pptx(path, first, last, pictures, mode, budget, only)
    if ext == ".docx":
        return docx(path, first, last, pictures, budget)
    if ext == ".xlsx":
        return xlsx(path, first, last, budget, only)
    if ext in (".html", ".htm"):
        return html(path, first, last, budget)
    return {"error": f"不支援 {ext} 檔；可以讀 PDF、docx、pptx、xlsx、html"}


class Whole:
    """All of a document's text, no pictures: its pages, or its running text as lines."""

    def __init__(self, result):
        self.unit = result["unit"]
        self.total = result["total"]
        self.running = self.unit == "段"
        self.pages = [(p["n"], p["text"]) for p in result["pages"]]
        # The last page gathered, when GATHER_MAX stopped before the end.
        self.cut = self.pages[-1][0] if self.pages and self.pages[-1][0] < self.total else None
        self.lines = "\n".join(t for _, t in self.pages).split("\n") if self.running else []

    def size(self):
        return sum(size(t) for _, t in self.pages)

    def headings(self):
        """(line, level, title) of each heading of running text, not the lines of code blocks."""
        found, fenced = [], False
        for i, line in enumerate(self.lines):
            if line.lstrip().startswith("```"):
                fenced = not fenced
            elif not fenced and (m := ANY_HEADING.match(line)):
                found.append((i, len(m.group(1)), m.group(2).strip()))
        return found

    def sections(self):
        """(title, level, first line, end line) of each heading's part, up to the next heading
        of its level or above."""
        heads = self.headings()
        out = []
        for k, (i, level, title) in enumerate(heads):
            end = next((j for j, lv, _ in heads[k + 1:] if lv <= level), len(self.lines))
            out.append((title, level, i, end))
        return out

    def titles(self):
        """Each page's first line, as its title."""
        return [(n, next((l.strip() for l in t.split("\n") if l.strip()), "")) for n, t in self.pages]


def names(title, query):
    """Whether a heading or page title names `query`: at its start or after a space or mark, and
    a number not run on into a longer one (1.1 is not 11.1 or 1.10)."""
    pattern = r"(?:^|[\s　|｜:：、,，(（\[【「])" + re.escape(query.strip())
    if query.strip()[-1:].isdigit():
        pattern += r"(?!\d)"
    return re.search(pattern, title, re.IGNORECASE) is not None


def length(text):
    n = len(text)
    return f"{n} 字" if n < 1000 else f"{n / 1000:.1f} 千字"


def outline_text(whole):
    """The headings (or page titles) with their lengths, deepest dropped first to fit."""
    if whole.running:
        sections = whole.sections()
        if sections:
            for deepest in (3, 2, 1):
                lines = [
                    "  " * (level - 1) + f"{title[:80]}（{length(chr(10).join(whole.lines[a:b]))}）"
                    for title, level, a, b in sections
                    if level <= deepest
                ]
                if size("\n".join(lines)) <= OUTLINE_MAX:
                    break
        else:
            lines = [f"第 {n} 段：{t.split(chr(10))[0][:60]}" for n, t in whole.pages]
    else:
        lines, run = [], None
        for n, title in whole.titles():
            title = title[:60] or "（沒有文字）"
            if run and run[2] == title:
                run[1] = n
            else:
                run = [n, n, title]
                lines.append(run)
        lines = [f"第 {a} {whole.unit}：{t}" if a == b else f"第 {a}–{b} {whole.unit}：{t}" for a, b, t in lines]
    text = "\n".join(lines)
    if size(text) > OUTLINE_MAX:
        text = text.encode("utf-8")[:OUTLINE_MAX].decode("utf-8", "ignore").rsplit("\n", 1)[0] + "\n（後面省略）"
    return text


def outline_of(whole):
    how = "section 寫標題只讀那幾節" if whole.running else "pages 指定頁"
    return (
        f"（共 {whole.total} {whole.unit}，約 {length(''.join(t for _, t in whole.pages))}，"
        f"太長不一次給全文。以下是{'標題' if whole.running else '各頁標題'}和長度。"
        f"讀法：{how}；find 搜尋關鍵字；要全文用 pages 從 \"1\" 讀起。）\n\n" + outline_text(whole)
    )


def clip(line, terms):
    """A long line cut to CLIP characters on each side of its first hit; one without a hit, to
    its start."""
    if len(line) <= 2 * CLIP:
        return line
    low = line.lower()
    if not any(t in low for t in terms):
        return line[:CLIP // 2] + "…"
    at = min(low.find(t) for t in terms if t in low)
    start = max(0, at - CLIP)
    return ("…" if start else "") + line[start:at + CLIP] + "…"


def find(whole, query, budget):
    terms = [t.strip().lower() for t in query.split("|") if t.strip()]
    if not terms:
        return "find 要寫要找的字"
    # Units to search: running text as one, under the heading each hit is in; or each page.
    units = [(None, whole.lines)] if whole.running else [(n, t.split("\n")) for n, t in whole.pages]
    heads = whole.headings() if whole.running else []
    blocks, hits, skipped = [], 0, 0
    for n, lines in units:
        windows = []
        for i, line in enumerate(lines):
            if any(t in line.lower() for t in terms):
                hits += 1
                a, b = max(0, i - AROUND), min(len(lines), i + AROUND + 1)
                if windows and a <= windows[-1][1]:
                    windows[-1][1] = b
                else:
                    windows.append([a, b, i])
        for a, b, hit in windows:
            if budget.done():
                skipped += 1
                continue
            if whole.running:
                under = next((t for i, _, t in reversed(heads) if i <= hit), "開頭")
                label = f"〔{under}〕"
            else:
                label = f"第 {n} {whole.unit}"
            block = f"--- {label} ---\n" + "\n".join(clip(l, terms) for l in lines[a:b])
            blocks.append(block)
            budget.spend(block)
    if hits == 0:
        return f"找不到「{query}」。換個說法再找，或不帶 find 讀標題。"
    more = f"，還有 {skipped} 處放不下；換更明確的字再找" if skipped else ""
    return f"「{query}」出現 {hits} 次{more}：\n\n" + "\n\n".join(blocks)


def section(whole, query, budget):
    """The parts of running text under the headings that name `query`, or the outline when none
    does. (A paged file's pages are picked in main, to be read with their pictures.)"""
    found = [s for s in whole.sections() if names(s[0], query)] if whole.running else []
    # A part inside one already taken is in its text.
    taken = []
    for s in found:
        if not any(t[2] <= s[2] and s[3] <= t[3] for t in taken):
            taken.append(s)
    parts = [(title, "\n".join(whole.lines[a:b])) for title, _, a, b in taken]
    if not parts:
        return f"找不到標題有「{query}」的部分。標題如下：\n\n" + outline_text(whole)
    blocks, left = [], []
    for title, text in parts:
        if budget.done():
            left.append(title)
            continue
        if size(text) > budget.left:
            text = text.encode("utf-8")[:max(budget.left, 0)].decode("utf-8", "ignore") + "\n（太長，後面省略；用 find 找需要的部分）"
        blocks.append(f"--- {title} ---\n{text}")
        budget.spend(text)
    rest = f"\n\n（還有 {len(left)} 部分放不下：{'／'.join(t[:40] for t in left[:20])}；再用 section 指定）" if left else ""
    return "\n\n".join(blocks) + rest


def main():
    path, out, options = sys.argv[1], sys.argv[2], json.loads(sys.argv[3])
    first, last = options.get("first", 1), options.get("last", 1 << 30)
    budget = Budget(options.get("budget", 1 << 30))
    ext = os.path.splitext(path)[1].lower()
    pictures = Pictures(out)
    try:
        query, part = options.get("find"), options.get("section")
        result, picked, only = None, [], None
        if query or part or options.get("outline"):
            # The whole text first, without pictures: to search, to cut out parts, or to see
            # whether the document is long.
            gathered = read(path, ext, 1, 1 << 30, NoPictures(), "none", Budget(GATHER_MAX))
            if "error" in gathered:
                result = gathered
            else:
                whole = Whole(gathered)
                # Pages whose title names the section are read as pages are, with their
                # pictures: on a slide the figure is often the content.
                picked = [] if query or not part or whole.running else [
                    n for n, title in whole.titles() if names(title, part)
                ]
                if picked:
                    first, last, only = picked[0], picked[-1], set(picked)
                text = (
                    None if picked
                    else find(whole, query, budget) if query
                    else section(whole, part, budget) if part
                    else outline_of(whole) if whole.size() > budget.left
                    else None
                )
                if text is not None:
                    if whole.cut:
                        text += f"\n\n（檔案太大，以上只涵蓋第 1–{whole.cut} {whole.unit}；後面的用 pages 讀）"
                    result = {"total": whole.total, "unit": whole.unit, "text": text}
        if result is None:
            result = read(path, ext, first, last, pictures, options.get("images", "auto"), budget, only)
            if picked and "error" not in result:
                result["picked"] = {"section": part, "pages": picked}
    except Exception as err:  # a damaged or protected file
        result = {"error": f"讀不了這個檔案：{err}"}
    result["capped"] = pictures.capped
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))


if __name__ == "__main__":
    main()
