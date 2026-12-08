# Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
"""UDP send/listen; 0x1E alias; MTU check; hooks sheet chunker."""
import socket
from common import RS
from sheet_chunker import MTU, split_sheet, Reassembler

def send_frame(hostport, wire):
    host, port = hostport.rsplit(":", 1)
    data = wire.replace("\u00a4", RS).encode("utf-8") if not wire.endswith(RS) else wire.encode()
    if len(data) > MTU: raise ValueError("frame exceeds MTU; use send_sheet")
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s: s.sendto(data, (host, int(port)))

def send_sheet(hostport, sid, sheet, digest=True):
    host, port = hostport.rsplit(":", 1)
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        for d in split_sheet(sid, sheet, digest=digest): s.sendto(d.encode(), (host, int(port)))

def listen(port, handler, count=1, timeout=5.0, bind="127.0.0.1"):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.bind((bind, port)); s.settimeout(timeout)
        for _ in range(count): handler(s.recvfrom(65535)[0].decode("utf-8"))

def receive_sheet(port, timeout=5.0, bind="127.0.0.1", sock=None):
    """Collect datagrams until all chunks and the fin digest row (if sent) arrive; sends nack on gaps via reply addr."""
    r = Reassembler()
    own = sock is None
    s = sock or socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        if own: s.bind((bind, port))
        s.settimeout(timeout)
        while True:
            data, addr = s.recvfrom(65535)
            r.feed(data.decode("utf-8"))
            if r.done() and r.sha: return r.sheet()
    finally:
        if own: s.close()
