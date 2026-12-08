# Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
"""chunk#id#seq#total#@N!payload<0x1E> datagrams <=1200B, reassembly, nack, sha256."""
import hashlib
from common import RS, split_cells
MTU = 1200

def _utf8_pieces(text, room):
    b = text.encode("utf-8"); i = 0
    while i < len(b):
        j = min(i + room, len(b))
        while j < len(b) and (b[j] & 0xC0) == 0x80: j -= 1
        yield b[i:j].decode("utf-8"); i = j

def split_sheet(sid, sheet, mtu=MTU, digest=False):
    room = mtu - len("chunk#%s#999999#999999#@9999!" % sid) - 1
    parts = list(_utf8_pieces(sheet, room)) or [""]
    n = len(parts)
    out = ["chunk#%s#%d#%d#@%d!%s%s" % (sid, k, n, len(p.encode()), p, RS) for k, p in enumerate(parts)]
    if digest: out.append("fin#%s#%s%s" % (sid, hashlib.sha256(sheet.encode()).hexdigest(), RS))
    assert all(len(d.encode()) <= mtu for d in out)
    return out

class Reassembler:
    def __init__(self): self.parts = {}; self.total = None; self.sid = None; self.sha = None
    def feed(self, dgram):
        row = dgram.rstrip(RS); c = split_cells(row)
        if c[0] == "chunk": self.sid = c[1]; self.total = int(c[3]); self.parts[int(c[2])] = c[4]
        elif c[0] == "fin": self.sha = c[2]
    def missing(self): return [k for k in range(self.total or 0) if k not in self.parts]
    def nack(self): return "nack#%s#%s%s" % (self.sid, ",".join(map(str, self.missing())), RS)
    def done(self): return self.total is not None and not self.missing()
    def sheet(self):
        s = "".join(self.parts[k] for k in range(self.total))
        if self.sha and hashlib.sha256(s.encode()).hexdigest() != self.sha: raise ValueError("sha256 mismatch")
        return s
