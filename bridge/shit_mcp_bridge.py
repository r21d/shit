#!/usr/bin/env python3
"""SHITSTORM v6.9 <-> MCP JSON-RPC 2.0 Bidirectional Stdio Bridge.

Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
Zero external runtime dependencies; imports codecs/python/shit_codec.py.
"""

from __future__ import annotations

import argparse
import json
import shlex
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "codecs" / "python"))

import shit_codec  # noqa: E402


def _split_cmd(cmd: str) -> List[str]:
    parts = shlex.split(cmd, posix=(sys.platform != "win32"))
    return [p[1:-1] if len(p) >= 2 and p[0] == '"' and p[-1] == '"' else p for p in parts]


def _read_shit_line(proc: subprocess.Popen[bytes]) -> str:
    assert proc.stdout is not None
    raw = proc.stdout.readline()
    if not raw:
        raise EOFError("shitserver closed stdout unexpectedly")
    return raw.decode("utf-8").rstrip("\r\n")


def _write_shit_line(proc: subprocess.Popen[bytes], wire: str) -> None:
    assert proc.stdin is not None
    proc.stdin.write((wire + "\n").encode("utf-8"))
    proc.stdin.flush()


def _send_jsonrpc(obj: Dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n")
    sys.stdout.flush()


class ShitToMcpBridge:
    """Mode A: Exposes a SHITSTORM v6.9 stdio server as a standard MCP JSON-RPC 2.0 server."""

    def __init__(self, cmd: str) -> None:
        self.proc = subprocess.Popen(
            _split_cmd(cmd),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=sys.stderr,
        )
        self.server_id = "shitserver"
        self.server_ver = shit_codec.VERSION
        self.tools: List[Dict[str, Any]] = []
        self.resources: List[Dict[str, Any]] = []
        self.prompts: List[Dict[str, Any]] = []
        self.sym_by_name: Dict[str, int] = {}
        self._parse_handshake(_read_shit_line(self.proc))

    def _parse_handshake(self, line: str) -> None:
        res = shit_codec.parse_stream(line, strict=False, initial_codec="storm")
        for sym_id, sym_name in res.symbols.items():
            self.sym_by_name[sym_name] = sym_id
        for row in res.rows:
            if not row.cells:
                continue
            verb = row.cells[0].value
            if verb == "hello" and len(row.cells) >= 3:
                self.server_id = row.cells[1].value
                self.server_ver = row.cells[2].value
            elif verb == "cap" and len(row.cells) >= 4:
                kind = row.cells[1].value
                name = row.cells[3].value
                sig = [c.value for c in row.cells[4:]]
                if kind == "tool":
                    props = {arg: {"type": "string"} for arg in sig}
                    self.tools.append({
                        "name": name,
                        "description": f"SHITSTORM tool {name}",
                        "inputSchema": {"type": "object", "properties": props},
                    })
                elif kind == "res":
                    self.resources.append({"uri": name, "name": name})
                elif kind == "prompt":
                    self.prompts.append({"name": name})

    def handle_request(self, req: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        req_id = req.get("id")
        method = req.get("method", "")
        params = req.get("params") or {}

        if method == "initialize":
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {
                        "tools": {},
                        "resources": {"subscribe": True},
                        "prompts": {},
                    },
                    "serverInfo": {"name": self.server_id, "version": self.server_ver},
                },
            }
        if method == "notifications/initialized":
            return None
        if method == "tools/list":
            return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": self.tools}}
        if method == "resources/list":
            return {"jsonrpc": "2.0", "id": req_id, "result": {"resources": self.resources}}
        if method == "prompts/list":
            return {"jsonrpc": "2.0", "id": req_id, "result": {"prompts": self.prompts}}
        if method == "ping":
            nonce = str(req_id if req_id is not None else "0")
            _write_shit_line(self.proc, shit_codec.encode_row(0, ["ping", nonce]))
            reply = shit_codec.parse_stream(_read_shit_line(self.proc), strict=False, initial_codec="storm")
            for row in reply.rows:
                if row.cells and row.cells[0].value == "pong":
                    return {"jsonrpc": "2.0", "id": req_id, "result": {}}
            return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32603, "message": "missing pong"}}
        if method == "notifications/cancelled":
            target_id = str(params.get("requestId", ""))
            _write_shit_line(self.proc, shit_codec.encode_row(0, ["cancel", target_id]))
            return None
        if method in ("resources/subscribe", "resources/unsubscribe"):
            verb = "sub" if method == "resources/subscribe" else "unsub"
            uri = str(params.get("uri", ""))
            sid = str(req_id if req_id is not None else "s0")
            cells = [verb, sid, uri] if verb == "sub" else [verb, sid]
            _write_shit_line(self.proc, shit_codec.encode_row(0, cells))
            _ = _read_shit_line(self.proc)
            return {"jsonrpc": "2.0", "id": req_id, "result": {}}
        if method == "tools/call":
            name = str(params.get("name", ""))
            args = params.get("arguments") or {}
            cid = str(req_id if req_id is not None else "r0")
            target = str(self.sym_by_name[name]) if name in self.sym_by_name else name
            shit_json = shit_codec.encode_json(args, include_header=False).encode("utf-8")
            wire = shit_codec.encode_row(0, [
                "call",
                cid,
                target,
                shit_codec.CellToken(value="", is_opaque=True, raw_bytes=shit_json),
            ])
            _write_shit_line(self.proc, wire)

            chunks: List[str] = []
            while True:
                line = _read_shit_line(self.proc)
                parsed = shit_codec.parse_stream(line, strict=False, initial_codec="storm")
                done = False
                for row in parsed.rows:
                    if not row.cells:
                        continue
                    v = row.cells[0].value
                    if v == "chunk" and len(row.cells) >= 4:
                        chunks.append(row.cells[3].value)
                    elif v == "prog" and len(row.cells) >= 4:
                        _send_jsonrpc({
                            "jsonrpc": "2.0",
                            "method": "notifications/progress",
                            "params": {
                                "progressToken": cid,
                                "progress": int(row.cells[2].value),
                                "total": int(row.cells[3].value),
                            },
                        })
                    elif v == "ok":
                        final_val = row.cells[2].value if len(row.cells) >= 3 else ""
                        text = "\n".join(chunks) if chunks else final_val
                        return {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "result": {"content": [{"type": "text", "text": text}], "isError": False},
                        }
                    elif v == "err":
                        msg = row.cells[3].value if len(row.cells) >= 4 else "error"
                        return {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "result": {"content": [{"type": "text", "text": msg}], "isError": True},
                        }
                if done:
                    break

        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Method not found: {method}"}}

    def run_stdio(self) -> None:
        try:
            for line in sys.stdin:
                line = line.strip()
                if not line:
                    continue
                req = json.loads(line)
                resp = self.handle_request(req)
                if resp is not None:
                    _send_jsonrpc(resp)
        finally:
            self.close()

    def close(self) -> None:
        if self.proc.poll() is None:
            self.proc.terminate()
            self.proc.wait(timeout=3)


class McpToShitBridge:
    """Mode B: Wraps an existing MCP JSON-RPC 2.0 server and exposes it as SHITSTORM v6.9."""

    def __init__(self, cmd: str) -> None:
        self.proc = subprocess.Popen(
            _split_cmd(cmd),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=sys.stderr,
        )
        self._rpc_id = 0
        self.sym_by_id: Dict[int, str] = {}
        self.sym_by_name: Dict[str, int] = {}

    def _call_mcp(self, method: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        assert self.proc.stdin is not None and self.proc.stdout is not None
        self._rpc_id += 1
        rid = self._rpc_id
        payload = {"jsonrpc": "2.0", "id": rid, "method": method, "params": params or {}}
        self.proc.stdin.write((json.dumps(payload, separators=(",", ":")) + "\n").encode("utf-8"))
        self.proc.stdin.flush()
        while True:
            raw = self.proc.stdout.readline()
            if not raw:
                raise EOFError("wrapped MCP server closed stdout")
            msg = json.loads(raw.decode("utf-8"))
            if msg.get("id") == rid:
                return msg

    def send_handshake(self) -> str:
        init_res = self._call_mcp("initialize", {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "shit-mcp-bridge", "version": shit_codec.VERSION},
        })
        assert self.proc.stdin is not None
        self.proc.stdin.write(b'{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
        self.proc.stdin.flush()

        tools_res = self._call_mcp("tools/list").get("result", {}).get("tools", [])
        server_info = init_res.get("result", {}).get("serverInfo", {})
        sname = str(server_info.get("name", "mcp-wrapped"))
        sver = str(server_info.get("version", shit_codec.VERSION))

        parts = [
            shit_codec.encode_directive("shit", ["ver"], [shit_codec.VERSION]),
            shit_codec.encode_directive("shit", ["codec", "storm"], [shit_codec.VERSION]),
        ]
        for idx, t in enumerate(tools_res):
            tname = str(t.get("name", f"tool_{idx}"))
            self.sym_by_id[idx] = tname
            self.sym_by_name[tname] = idx
            parts.append(shit_codec.encode_directive("sym", [str(idx)], [tname]))
        parts.append(shit_codec.encode_row(0, ["hello", sname, sver, "stream", "sub", "cancel"]))
        for idx, t in enumerate(tools_res):
            tname = str(t.get("name", f"tool_{idx}"))
            props = list((t.get("inputSchema") or {}).get("properties", {}).keys())
            parts.append(shit_codec.encode_row(0, ["cap", "tool", str(idx), tname, *props]))
        return "".join(parts)

    def run_stdio(self) -> None:
        try:
            sys.stdout.write(self.send_handshake() + "\n")
            sys.stdout.flush()
            for line in sys.stdin:
                line = line.strip()
                if not line:
                    continue
                parsed = shit_codec.parse_stream(line, strict=False, initial_codec="storm")
                out_parts: List[str] = []
                for row in parsed.rows:
                    if not row.cells:
                        continue
                    verb = row.cells[0].value
                    if verb == "ping" and len(row.cells) >= 2:
                        _ = self._call_mcp("ping")
                        out_parts.append(shit_codec.encode_row(0, ["pong", row.cells[1].value]))
                    elif verb == "call" and len(row.cells) >= 3:
                        cid = row.cells[1].value
                        target = row.cells[2].value
                        if target.isdigit() and int(target) in self.sym_by_id:
                            target = self.sym_by_id[int(target)]
                        args: Dict[str, Any] = {}
                        if len(row.cells) >= 4:
                            if row.cells[3].is_opaque and row.cells[3].raw_bytes is not None:
                                args = shit_codec.decode_json(row.cells[3].raw_bytes, strict=False)
                            else:
                                for c in row.cells[3:]:
                                    if "=" in c.value:
                                        k, v = c.value.split("=", 1)
                                        args[k] = v
                        mcp_res = self._call_mcp("tools/call", {"name": target, "arguments": args})
                        if "error" in mcp_res:
                            err = mcp_res["error"]
                            out_parts.append(shit_codec.encode_row(0, ["err", cid, str(err.get("code", "ERR")), str(err.get("message", "error"))]))
                        else:
                            content = mcp_res.get("result", {}).get("content", [])
                            txt = "\n".join(str(b.get("text", "")) for b in content if isinstance(b, dict))
                            out_parts.append(shit_codec.encode_row(0, ["chunk", cid, "0", txt]))
                            out_parts.append(shit_codec.encode_row(0, ["ok", cid, "done"]))
                if out_parts:
                    sys.stdout.write("".join(out_parts) + "\n")
                    sys.stdout.flush()
        finally:
            if self.proc.poll() is None:
                self.proc.terminate()
                self.proc.wait(timeout=3)


def run_self_test() -> int:
    server_dll = REPO_ROOT / "server" / "bin" / "Debug" / "net8.0" / "shitserver.dll"
    if server_dll.exists():
        cmd = f'dotnet "{server_dll}" --root "{REPO_ROOT}"'
    else:
        cmd = f'dotnet run --project "{REPO_ROOT / "server" / "ShitServer.csproj"}" --no-build -- --root "{REPO_ROOT}"'

    bridge = ShitToMcpBridge(cmd)
    try:
        init_r = bridge.handle_request({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
        assert init_r and init_r["result"]["serverInfo"]["name"] == "shitserver-cs"

        tools_r = bridge.handle_request({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
        assert tools_r
        names = [t["name"] for t in tools_r["result"]["tools"]]
        for expected in ("fs.read", "fs.list", "tab.query", "echo"):
            assert expected in names, f"missing tool {expected}"

        echo_r = bridge.handle_request({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "echo", "arguments": {"msg": "hello world"}},
        })
        assert echo_r and not echo_r["result"]["isError"]
        assert "msg=hello world" in echo_r["result"]["content"][0]["text"]

        list_r = bridge.handle_request({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {"name": "fs.list", "arguments": {"dir": "."}},
        })
        assert list_r and not list_r["result"]["isError"]
        assert "SPEC.txt" in list_r["result"]["content"][0]["text"]

        ping_r = bridge.handle_request({"jsonrpc": "2.0", "id": 5, "method": "ping", "params": {}})
        assert ping_r == {"jsonrpc": "2.0", "id": 5, "result": {}}

        print("$shit#ver#!6.9\u00a4$shit#codec#storm#!6.9\u00a4ok#self_test#status=200\u00a4!")
        return 0
    finally:
        bridge.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="SHITSTORM v6.9 <-> MCP JSON-RPC 2.0 Stdio Bridge")
    parser.add_argument("--expose-mcp", action="store_true", help="Expose SHITSTORM server as MCP JSON-RPC 2.0")
    parser.add_argument("--wrap-mcp", action="store_true", help="Wrap MCP JSON-RPC 2.0 server as SHITSTORM v6.9")
    parser.add_argument("--cmd", type=str, default="", help="Subprocess command to spawn")
    parser.add_argument("--self-test", action="store_true", help="Run built-in MCP <-> shitserver round-trip test")
    args = parser.parse_args()

    if args.self_test:
        return run_self_test()
    if args.expose_mcp:
        if not args.cmd:
            parser.error("--expose-mcp requires --cmd")
        ShitToMcpBridge(args.cmd).run_stdio()
        return 0
    if args.wrap_mcp:
        if not args.cmd:
            parser.error("--wrap-mcp requires --cmd")
        McpToShitBridge(args.cmd).run_stdio()
        return 0
    parser.print_help()
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
