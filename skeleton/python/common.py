# Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
"""Shared hooks: row splitting, cell parsing, reply rows. All features use these."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "codecs", "python"))
import shit_codec as codec

RS = "\x1e"
CUR = "\u00a4"

def split_cells(row):
    """Split one row (no delimiter) into decoded cells; honours @N! opaque cells."""
    b = row.encode("utf-8"); cells = []; i = 0
    while i <= len(b):
        if b[i:i+1] == b"@":
            j = b.find(b"!", i)
            if j > i + 1 and b[i+1:j].isdigit():
                n = int(b[i+1:j]); cells.append(b[j+1:j+1+n].decode("utf-8")); i = j + 1 + n
                if i >= len(b): break
                if b[i:i+1] != b"#": raise ValueError("bad byte after opaque cell")
                i += 1; continue
        j = b.find(b"#", i); j = len(b) if j < 0 else j
        cells.append(codec.unescape_cell(b[i:j].decode("utf-8"), strict=False)); i = j + 1
        if j == len(b): break
    return cells

def make_row(cells, rs=False):
    out = "#".join(codec.escape_cell(c) for c in cells)
    return out + (RS if rs else CUR)

def ok_row(rid, val=None): return make_row(["ok", rid] + ([val] if val is not None else []))
def err_row(rid, code, msg): return make_row(["err", rid, code, msg])
