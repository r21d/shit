# Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
"""MCP JSON-RPC 2.0 <-> SHITSTORM rows (SPEC 12.5 Table 12.3 subset)."""
import json
from common import make_row, split_cells, codec
_M2V = {"tools/call": "call", "resources/read": "call", "prompts/get": "call", "ping": "ping", "notifications/cancelled": "cancel"}

def mcp_to_rows(msg):
    rid = str(msg.get("id", ""))
    if "method" in msg:
        m = msg["method"]
        if m == "initialize": return make_row(["hello", rid, "6.9"])
        if m in ("tools/call", "resources/read", "prompts/get"):
            p = msg.get("params", {}); tgt = p.get("name") or p.get("uri", "")
            return "call#%s#%s#%s\u00a4" % (rid, codec.escape_cell(tgt), codec.encode_opaque_cell(json.dumps(p.get("arguments", {}))))
        if m == "ping": return make_row(["ping", rid])
        if m == "notifications/cancelled": return make_row(["cancel", str(msg.get("params", {}).get("requestId", ""))])
        raise ValueError("unmapped method " + m)
    if "result" in msg: return "ok#%s#%s\u00a4" % (rid, codec.encode_opaque_cell(json.dumps(msg["result"])))
    if "error" in msg: return make_row(["err", rid, str(msg["error"].get("code", "")), msg["error"].get("message", "")])
    raise ValueError("not json-rpc")

def rows_to_mcp(row):
    c = split_cells(row.rstrip("\u00a4\x1e")); v = c[0]
    if v == "ok": return {"jsonrpc": "2.0", "id": c[1], "result": json.loads(c[2]) if len(c) > 2 else {}}
    if v == "err": return {"jsonrpc": "2.0", "id": c[1], "error": {"code": int(c[2]), "message": c[3]}}
    if v == "call": return {"jsonrpc": "2.0", "id": c[1], "method": "tools/call", "params": {"name": c[2], "arguments": json.loads(c[3]) if len(c) > 3 else {}}}
    if v == "ping": return {"jsonrpc": "2.0", "id": c[1], "method": "ping"}
    if v == "pong": return {"jsonrpc": "2.0", "id": c[1], "result": {}}
    raise ValueError("unmapped verb " + v)
