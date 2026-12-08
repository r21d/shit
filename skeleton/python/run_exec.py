# Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
"""Safe call dispatcher: registered handlers only, no arbitrary code execution."""
from common import split_cells, ok_row, err_row
HANDLERS = {"echo": lambda *a: "#".join(a), "add": lambda *a: str(sum(int(x) for x in a))}
def register(name, fn): HANDLERS[name] = fn
def run_wire(wire):
    out = []
    for row in wire.replace("\x1e", "\u00a4").split("\u00a4"):
        row = row.strip()
        if not row or row == "!": continue
        c = split_cells(row)
        if c[0] != "call": out.append(err_row(c[1] if len(c) > 1 else "", "verb", "expected call")); continue
        h = HANDLERS.get(c[2])
        if h is None: out.append(err_row(c[1], "notfound", c[2])); continue
        try: out.append(ok_row(c[1], h(*c[3:])))
        except Exception as e: out.append(err_row(c[1], "fail", str(e)))
    return "".join(out)
