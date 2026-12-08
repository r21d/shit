# Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
import io, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "skeleton", "python"))
import stream_rows, sheet_chunker, sanitizer, mcp_bridge, table_roundtrip, run_exec, udp_transport
import threading, time
rows = list(stream_rows.iter_rows(io.BytesIO("a#b\u00a4x#@5!h\u00a4i#z\x1ec#d\r\n\u00a4!".encode()), bufsize=3))
assert rows == ["a#b", "x#@5!h\u00a4i#z", "c#d"], rows
sheet = "t#r\u00a4" * 2000
ds = sheet_chunker.split_sheet("s1", sheet, digest=True)
r = sheet_chunker.Reassembler()
for d in reversed(ds[1:]): r.feed(d)
assert r.missing() == [0] and r.nack().startswith("nack#s1#0")
r.feed(ds[0]); assert r.done() and r.sheet() == sheet
t, h = sanitizer.sanitize("hi ```x\n$shit#a#!b c\u00a4!```"); assert t == "$shit#a#!b\u00b7c\u00a4!", t
t2, _ = sanitizer.sanitize("$shit#a#@9!x\u00a4y\u00a4!"); assert "@6!" in t2, t2
m = {"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {"name": "echo", "arguments": {"k": 1}}}
w = mcp_bridge.mcp_to_rows(m); assert mcp_bridge.rows_to_mcp(w)["params"]["arguments"] == {"k": 1}, w
v = {"": 1, "@0!": 2, "a b!#\n": [1, {"": None}]}
assert table_roundtrip.from_shit(table_roundtrip.to_shit(v)) == v
assert run_exec.run_wire("call#1#add#2#3\u00a4call#2#nope\u00a4") == "ok#1#5\u00a4err#2#notfound#nope\u00a4"
got = []
th = threading.Thread(target=udp_transport.listen, args=(48911, got.append)); th.start(); time.sleep(0.2)
udp_transport.send_frame("127.0.0.1:48911", "ping#1\u00a4"); th.join(); assert got == ["ping#1\x1e"], got
sheet2 = "k#v\u00a4" * 800
res = []
th = threading.Thread(target=lambda: res.append(udp_transport.receive_sheet(48912))); th.start(); time.sleep(0.2)
udp_transport.send_sheet("127.0.0.1:48912", "s2", sheet2); th.join(); assert res == [sheet2]
assert list(sheet_chunker.split_sheet("e", "")) 
print("ok")
