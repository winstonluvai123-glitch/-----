# -*- coding: utf-8 -*-
"""Dump an .xlsx workbook's cell contents (stdlib only)."""
import sys, zipfile, re
import xml.etree.ElementTree as ET

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
RELNS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
PKGREL = "{http://schemas.openxmlformats.org/package/2006/relationships}"


def col_to_num(col):
    n = 0
    for ch in col:
        n = n * 26 + (ord(ch) - 64)
    return n


def main(path):
    z = zipfile.ZipFile(path)
    names = z.namelist()

    shared = []
    if "xl/sharedStrings.xml" in names:
        root = ET.fromstring(z.read("xl/sharedStrings.xml"))
        for si in root.findall(NS + "si"):
            parts = []
            for t in si.iter(NS + "t"):
                parts.append(t.text or "")
            shared.append("".join(parts))

    # workbook sheet names -> rId
    wb = ET.fromstring(z.read("xl/workbook.xml"))
    sheets = []
    for sh in wb.find(NS + "sheets"):
        sheets.append((sh.get("name"), sh.get(RELNS + "id")))

    rels = {}
    root = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
    for r in root:
        rels[r.get("Id")] = r.get("Target")

    print("FILE:", path)
    print("SHEETS:", len(sheets))
    for name, rid in sheets:
        target = rels[rid]
        if not target.startswith("xl/"):
            target = "xl/" + target.lstrip("/")
        root = ET.fromstring(z.read(target))
        dim = root.find(NS + "dimension")
        print("\n" + "=" * 100)
        print("SHEET: %s   dimension=%s" % (name, dim.get("ref") if dim is not None else "?"))
        print("=" * 100)

        # merged cells
        mc = root.find(NS + "mergeCells")
        if mc is not None:
            merges = [m.get("ref") for m in mc]
            print("[merged %d] %s" % (len(merges), ", ".join(merges)))

        sd = root.find(NS + "sheetData")
        for row in sd:
            cells = []
            for c in row:
                ref = c.get("r")
                t = c.get("t")
                v = c.find(NS + "v")
                is_el = c.find(NS + "is")
                val = None
                if t == "s" and v is not None:
                    val = shared[int(v.text)]
                elif t == "inlineStr" and is_el is not None:
                    val = "".join(x.text or "" for x in is_el.iter(NS + "t"))
                elif v is not None:
                    val = v.text
                if val is not None and str(val).strip() != "":
                    cells.append("%s=%r" % (ref, val))
            if cells:
                print(" | ".join(cells))


if __name__ == "__main__":
    main(sys.argv[1])
