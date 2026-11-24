"""Markdown to PowerPoint: python md_to_pptx.py in.md out.pptx

`#` makes a title slide (the paragraphs after it are its subtitle), `##` makes a content slide.
`###` and deeper become bold lines in the slide. Bullets, paragraphs, one table and one image
per slide are placed on it; a slide with more than 8 lines continues on the next.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from pptx import Presentation
from pptx.oxml.ns import qn
from pptx.util import Inches, Pt

import mdlib

MAX_LINES = 8


def set_font(run, size=None, bold=None, italic=None, name=mdlib.FONT):
    run.font.name = name
    rpr = run._r.get_or_add_rPr()
    for tag in ("a:ea", "a:cs"):
        el = rpr.find(qn(tag))
        if el is None:
            el = rpr.makeelement(qn(tag), {})
            rpr.append(el)
        el.set("typeface", mdlib.FONT)
    if size:
        run.font.size = Pt(size)
    if bold:
        run.font.bold = True
    if italic:
        run.font.italic = True


def fill(paragraph, text, size, bold_all=False):
    for t, bold, italic, code in mdlib.inline_runs(text):
        run = paragraph.add_run()
        run.text = t
        set_font(run, size, bold or bold_all, italic, "Consolas" if code else mdlib.FONT)


def new_slide(prs, kind, title):
    slide = prs.slides.add_slide(prs.slide_layouts[0 if kind == "title" else 1])
    frame = slide.shapes.title.text_frame
    frame.clear()
    fill(frame.paragraphs[0], title, 40 if kind == "title" else 32, True)
    return slide


def body_of(slide):
    for ph in slide.placeholders:
        if ph.placeholder_format.idx == 1:
            return ph
    return None


def place_content(slide, lines, table, image, base_dir):
    body = body_of(slide)
    if body is not None:
        if not lines:
            body._element.getparent().remove(body._element)
        else:
            body.left, body.top = Inches(0.8), Inches(1.7)
            body.width = Inches(6.0) if image and not table else Inches(11.7)
            body.height = Inches(2.2) if table else Inches(5.2)
            tf = body.text_frame
            tf.word_wrap = True
            size = 26 if len(lines) <= 4 else 22 if len(lines) <= 6 else 20
            if (table or image) and len(lines) > 4:
                size = 18
            tf.clear()
            for i, (kind, level, text) in enumerate(lines):
                p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
                p.level = min(level, 3)
                fill(p, text, size - 2 * level, kind == "bold")
    if table is not None:
        top = Inches(4.0) if lines else Inches(1.7)
        shape = slide.shapes.add_table(
            len(table), len(table[0]), Inches(0.8), top, Inches(11.7), Inches(0.4) * len(table)
        )
        for r, row in enumerate(table):
            for c, text in enumerate(row):
                cell = shape.table.cell(r, c)
                cell.text_frame.clear()
                fill(cell.text_frame.paragraphs[0], text, 16, bold_all=(r == 0))
    if image is not None:
        full = mdlib.resolve_image(base_dir, image)
        if full:
            if lines and not table:
                slide.shapes.add_picture(full, Inches(7.2), Inches(1.8), width=Inches(5.3))
            else:
                slide.shapes.add_picture(full, Inches(3.5), Inches(1.8), height=Inches(5.0))


def group(blocks):
    """Slides as dicts: kind, title, lines [(kind, level, text)], table, image."""
    slides = []
    current = None
    for b in blocks:
        t = b["type"]
        if t == "heading" and b["level"] <= 2:
            current = {"kind": "title" if b["level"] == 1 else "content", "title": b["text"],
                       "lines": [], "table": None, "image": None}
            slides.append(current)
            continue
        if current is None:
            current = {"kind": "content", "title": "", "lines": [], "table": None, "image": None}
            slides.append(current)
        if t == "heading":
            current["lines"].append(("bold", 0, b["text"]))
        elif t == "paragraph":
            current["lines"].append(("text", 0, b["text"]))
        elif t == "list_item":
            current["lines"].append(("bullet", b["level"], b["text"]))
        elif t == "code":
            current["lines"].extend(("text", 0, ln) for ln in b["text"].split("\n"))
        elif t == "table":
            current["table"] = b["rows"]
        elif t == "image":
            current["image"] = b["path"]
    return slides


def main():
    if len(sys.argv) != 3:
        mdlib.usage("md_to_pptx.py", "pptx")
    src, dest = sys.argv[1], sys.argv[2]
    base_dir = os.path.dirname(os.path.abspath(src))
    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)

    for s in group(mdlib.parse(mdlib.read_markdown(src))):
        if s["kind"] == "title":
            slide = new_slide(prs, "title", mdlib.plain(s["title"]))
            sub = slide.placeholders[1]
            lines = s["lines"][:3]
            if not lines:
                sub._element.getparent().remove(sub._element)
            else:
                sub.text_frame.clear()
                for i, (_, _, text) in enumerate(lines):
                    p = sub.text_frame.paragraphs[0] if i == 0 else sub.text_frame.add_paragraph()
                    fill(p, text, 24)
            continue
        chunks = [s["lines"][i : i + MAX_LINES] for i in range(0, len(s["lines"]), MAX_LINES)] or [[]]
        for n, chunk in enumerate(chunks):
            title = mdlib.plain(s["title"]) + ("（續）" if n else "")
            slide = new_slide(prs, "content", title)
            last = n == len(chunks) - 1
            place_content(slide, chunk, s["table"] if last else None,
                          s["image"] if last else None, base_dir)

    os.makedirs(os.path.dirname(os.path.abspath(dest)), exist_ok=True)
    prs.save(dest)
    print(f"已產生 {dest}（{len(prs.slides)} 張投影片）")


if __name__ == "__main__":
    main()
