"""A small Markdown reader shared by md_to_docx.py, md_to_pptx.py and md_to_xlsx.py.

Supports headings, paragraphs, **bold**, *italic*, `code`, bullet and numbered lists (nested by
indent), tables, fenced code and images (![alt](path)). Standard library only.
"""

import os
import re
import sys

FONT = "Microsoft JhengHei"

_INLINE = re.compile(
    r"(!\[[^\]]*\]\([^)]*\))"  # image (dropped from running text)
    r"|(\*\*\*.+?\*\*\*)"
    r"|(\*\*.+?\*\*|__.+?__)"
    r"|(\*[^*\s][^*]*?\*)"
    r"|(`[^`]+`)"
    r"|(\[[^\]]+\]\([^)]*\))"
)


def inline_runs(text):
    """Splits a line into (text, bold, italic, code) runs."""
    runs = []
    pos = 0
    for m in _INLINE.finditer(text):
        if m.start() > pos:
            runs.append((text[pos : m.start()], False, False, False))
        tok = m.group(0)
        if m.group(1):
            pass
        elif m.group(2):
            runs.append((tok[3:-3], True, True, False))
        elif m.group(3):
            runs.append((tok[2:-2], True, False, False))
        elif m.group(4):
            runs.append((tok[1:-1], False, True, False))
        elif m.group(5):
            runs.append((tok[1:-1], False, False, True))
        else:
            runs.append((re.match(r"\[([^\]]+)\]", tok).group(1), False, False, False))
        pos = m.end()
    if pos < len(text):
        runs.append((text[pos:], False, False, False))
    return runs


def plain(text):
    """The text without Markdown markers."""
    return "".join(r[0] for r in inline_runs(text))


_HEADING = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
_BULLET = re.compile(r"^(\s*)[-*+]\s+(.*)$")
_NUMBER = re.compile(r"^(\s*)\d+[.)]\s+(.*)$")
_IMAGE = re.compile(r"^!\[([^\]]*)\]\(([^)]+)\)\s*$")
_TABLE_SEP = re.compile(r"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$")


def _cells(line):
    line = line.strip()
    if line.startswith("|"):
        line = line[1:]
    if line.endswith("|"):
        line = line[:-1]
    return [c.strip() for c in line.split("|")]


def parse(markdown):
    """Returns blocks: dicts with a "type" of heading, paragraph, list_item, table, image, code."""
    lines = markdown.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    blocks = []
    para = []

    def flush():
        if para:
            blocks.append({"type": "paragraph", "text": " ".join(para)})
            para.clear()

    i = 0
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        if stripped.startswith("```"):
            flush()
            code = []
            i += 1
            while i < len(lines) and not lines[i].strip().startswith("```"):
                code.append(lines[i])
                i += 1
            blocks.append({"type": "code", "text": "\n".join(code)})
            i += 1
            continue
        if not stripped:
            flush()
            i += 1
            continue
        if re.match(r"^(-{3,}|\*{3,}|_{3,})$", stripped):
            flush()
            i += 1
            continue
        m = _HEADING.match(stripped)
        if m:
            flush()
            blocks.append({"type": "heading", "level": len(m.group(1)), "text": m.group(2)})
            i += 1
            continue
        if "|" in stripped and i + 1 < len(lines) and _TABLE_SEP.match(lines[i + 1]):
            flush()
            rows = [_cells(line)]
            i += 2
            while i < len(lines) and "|" in lines[i] and lines[i].strip():
                rows.append(_cells(lines[i]))
                i += 1
            width = len(rows[0])
            rows = [(r + [""] * width)[:width] for r in rows]
            blocks.append({"type": "table", "rows": rows})
            continue
        m = _IMAGE.match(stripped)
        if m:
            flush()
            blocks.append({"type": "image", "alt": m.group(1), "path": m.group(2).strip()})
            i += 1
            continue
        bullet = _BULLET.match(line)
        m = bullet or _NUMBER.match(line)
        if m:
            flush()
            indent = len(m.group(1).replace("\t", "    "))
            blocks.append(
                {
                    "type": "list_item",
                    "ordered": not bullet,
                    "level": min(indent // 2, 3),
                    "text": m.group(2),
                }
            )
            i += 1
            continue
        para.append(stripped)
        i += 1
    flush()
    return blocks


def resolve_image(base_dir, path):
    """The absolute path of an image, or None (with a note on stderr) when it is not there."""
    full = path if os.path.isabs(path) else os.path.join(base_dir, path)
    if os.path.isfile(full):
        return full
    print(f"找不到圖片：{path}", file=sys.stderr)
    return None


def read_markdown(path):
    with open(path, "r", encoding="utf-8-sig") as f:
        return f.read()


def usage(script, ext):
    print(f"用法：python {script} in.md out.{ext}", file=sys.stderr)
    sys.exit(2)
