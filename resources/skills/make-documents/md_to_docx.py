"""Markdown to Word: python md_to_docx.py in.md out.docx"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from docx import Document
from docx.oxml.ns import qn
from docx.shared import Inches, Pt

import mdlib

_FONT_ATTRS = ("w:ascii", "w:hAnsi", "w:eastAsia", "w:cs")
_THEME_ATTRS = ("w:asciiTheme", "w:hAnsiTheme", "w:eastAsiaTheme", "w:cstheme")


def set_fonts(rpr, latin, east=mdlib.FONT):
    """Sets the font on a w:rPr element: `latin` for letters, `east` for Chinese."""
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = rpr.makeelement(qn("w:rFonts"), {})
        rpr.insert(0, rfonts)
    for attr in _FONT_ATTRS:
        rfonts.set(qn(attr), latin)
    rfonts.set(qn("w:eastAsia"), east)
    for attr in _THEME_ATTRS:
        if rfonts.get(qn(attr)) is not None:
            del rfonts.attrib[qn(attr)]


def style_fonts(doc):
    for style in doc.styles:
        if style.type == 1:  # paragraph styles
            set_fonts(style.element.get_or_add_rPr(), mdlib.FONT)


def add_runs(paragraph, text, bold_all=False):
    for t, bold, italic, code in mdlib.inline_runs(text):
        run = paragraph.add_run(t)
        run.bold = (bold or bold_all) or None
        run.italic = italic or None
        if code:
            run.font.size = Pt(10)
        set_fonts(run._element.get_or_add_rPr(), "Consolas" if code else mdlib.FONT)


def build(blocks, base_dir, doc):
    numbers = {}
    for b in blocks:
        kind = b["type"]
        if kind != "list_item":
            numbers.clear()
        if kind == "heading":
            add_runs(doc.add_heading(level=min(b["level"], 4)), b["text"])
        elif kind == "paragraph":
            add_runs(doc.add_paragraph(), b["text"])
        elif kind == "list_item":
            level = b["level"]
            if b["ordered"]:
                numbers[level] = numbers.get(level, 0) + 1
                for deeper in [k for k in numbers if k > level]:
                    del numbers[deeper]
                p = doc.add_paragraph()
                p.paragraph_format.left_indent = Inches(0.3 + 0.3 * level)
                p.paragraph_format.first_line_indent = Inches(-0.25)
                add_runs(p, f"{numbers[level]}. " + b["text"])
            else:
                style = "List Bullet" if level == 0 else f"List Bullet {min(level + 1, 3)}"
                add_runs(doc.add_paragraph(style=style), b["text"])
        elif kind == "table":
            rows = b["rows"]
            table = doc.add_table(rows=len(rows), cols=len(rows[0]))
            table.style = "Table Grid"
            for r, row in enumerate(rows):
                for c, cell_text in enumerate(row):
                    add_runs(table.cell(r, c).paragraphs[0], cell_text, bold_all=(r == 0))
            doc.add_paragraph()
        elif kind == "image":
            full = mdlib.resolve_image(base_dir, b["path"])
            if full:
                doc.add_picture(full, width=Inches(5.5))
        elif kind == "code":
            run = doc.add_paragraph().add_run(b["text"])
            run.font.size = Pt(10)
            set_fonts(run._element.get_or_add_rPr(), "Consolas")


def main():
    if len(sys.argv) != 3:
        mdlib.usage("md_to_docx.py", "docx")
    src, dest = sys.argv[1], sys.argv[2]
    doc = Document()
    style_fonts(doc)
    build(mdlib.parse(mdlib.read_markdown(src)), os.path.dirname(os.path.abspath(src)), doc)
    os.makedirs(os.path.dirname(os.path.abspath(dest)), exist_ok=True)
    doc.save(dest)
    print(f"已產生 {dest}")


if __name__ == "__main__":
    main()
