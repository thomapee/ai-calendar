"""Markdown tables to Excel: python md_to_xlsx.py in.md out.xlsx

Each table becomes a sheet named after the heading above it. Text outside tables is ignored.
A cell that starts with = stays a formula; numeric text becomes a number.
"""

import os
import re
import sys
import unicodedata

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

import mdlib

_NUMBER = re.compile(r"^-?\d+(\.\d+)?$")


def width_of(text):
    return sum(2 if unicodedata.east_asian_width(ch) in "WF" else 1 for ch in text)


def sheet_name(title, used):
    name = re.sub(r"[\[\]:*?/\\]", " ", title).strip()[:31] or "Sheet"
    base, n = name, 1
    while name.lower() in used:
        n += 1
        suffix = f" {n}"
        name = base[: 31 - len(suffix)] + suffix
    used.add(name.lower())
    return name


def value_of(text):
    text = mdlib.plain(text)
    if text.startswith("="):
        return text
    if _NUMBER.match(text):
        return float(text) if "." in text else int(text)
    return text


def main():
    if len(sys.argv) != 3:
        mdlib.usage("md_to_xlsx.py", "xlsx")
    src, dest = sys.argv[1], sys.argv[2]
    blocks = mdlib.parse(mdlib.read_markdown(src))
    wb = Workbook()
    wb.remove(wb.active)
    used = set()
    title = ""
    for b in blocks:
        if b["type"] == "heading":
            title = mdlib.plain(b["text"])
        elif b["type"] == "table":
            ws = wb.create_sheet(sheet_name(title, used))
            for r, row in enumerate(b["rows"], start=1):
                for c, text in enumerate(row, start=1):
                    cell = ws.cell(row=r, column=c, value=value_of(text))
                    cell.font = Font(name=mdlib.FONT, bold=(r == 1))
                    cell.alignment = Alignment(vertical="center", wrap_text=True)
                    if r == 1:
                        cell.fill = PatternFill("solid", fgColor="DDEBF7")
            for c in range(1, len(b["rows"][0]) + 1):
                widest = max(width_of(mdlib.plain(row[c - 1])) for row in b["rows"])
                ws.column_dimensions[get_column_letter(c)].width = min(max(widest + 2, 8), 60)
            ws.freeze_panes = "A2"
            title = ""
    if not wb.sheetnames:
        print("Markdown 裡沒有表格，沒有東西可以轉成 Excel", file=sys.stderr)
        sys.exit(1)
    os.makedirs(os.path.dirname(os.path.abspath(dest)), exist_ok=True)
    wb.save(dest)
    print(f"已產生 {dest}（{len(wb.sheetnames)} 個工作表）")


if __name__ == "__main__":
    main()
