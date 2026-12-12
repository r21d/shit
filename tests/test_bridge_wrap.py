"""python tests/test_bridge_wrap.py : the MCP bridge in --wrap-mcp mode, over stdio and over HTTP.

Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
"""

from __future__ import annotations

import json
import subprocess
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "codecs" / "python"))

import shit_codec  # noqa: E402

BRIDGE = REPO_ROOT / "bridge" / "shit_mcp_bridge.py"
SCHEMA = {"n": {"type": "integer"}, "f": {"type": "boolean"}, "tags": {"type": "array", "items": {"type": "string"}}, "s": {"type": "string"}}


def fake_mcp(message: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """One tool that echoes the arguments it received, and reports failure when s is 'boom'."""
    if "id" not in message:
        return None
    method, params = message["method"], message.get("params") or {}
    if method == "initialize":
        result: Dict[str, Any] = {"protocolVersion": "2025-03-26", "serverInfo": {"name": "fake", "version": "1"}, "capabilities": {}}
    elif method == "tools/list":
        result = {"tools": [{"name": "echo", "inputSchema": {"type": "object", "properties": SCHEMA}}]}
    elif method == "tools/call":
        args = params.get("arguments") or {}
        result = {"content": [{"type": "text", "text": json.dumps(args, sort_keys=True)}], "isError": args.get("s") == "boom"}
    else:
        result = {}
    return {"jsonrpc": "2.0", "id": message["id"], "result": result}


class Handler(BaseHTTPRequestHandler):
    seen: List[Dict[str, str]] = []
    stream = False

    def do_POST(self) -> None:  # noqa: N802
        message = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Handler.seen.append({k.lower(): v for k, v in self.headers.items()})
        answer = fake_mcp(message)
        if answer is None:
            self.send_response(202)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        body = json.dumps(answer)
        if Handler.stream:
            body = f"event: message\ndata: {body}\n\n"
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream" if Handler.stream else "application/json")
        self.send_header("Mcp-Session-Id", "s1")
        self.send_header("Content-Length", str(len(body.encode("utf-8"))))
        self.end_headers()
        self.wfile.write(body.encode("utf-8"))

    def log_message(self, *args: Any) -> None:
        pass


def bridge(extra: List[str], rows: str) -> List[List[str]]:
    """Runs the bridge on the given rows and returns every reply row after the handshake."""
    done = subprocess.run([sys.executable, str(BRIDGE), "--wrap-mcp", *extra], input=(rows + "\n").encode("utf-8"), capture_output=True, timeout=30, check=True)
    lines = done.stdout.decode("utf-8").splitlines()[1:]
    return [[c.value for c in row.cells] for line in lines for row in shit_codec.parse_stream(line, strict=False, initial_codec="storm").rows]


ROWS = "call#a#echo#n=5#f=0#tags=x#tags=y#s=·ok¤call#b#echo#s=boom¤call#c#echo#n=five¤ping#p¤"


class WrapTests(unittest.TestCase):
    def check(self, rows: List[List[str]]) -> None:
        self.assertEqual([r[:2] for r in rows], [["chunk", "a"], ["ok", "a"], ["err", "b"], ["err", "c"], ["pong", "p"]])
        self.assertEqual(json.loads(rows[0][3]), {"n": 5, "f": False, "tags": ["x", "y"], "s": " ok"})
        self.assertEqual(rows[2][2], "TOOL")
        self.assertEqual(rows[3][2:], ["400", "argument n must be integer"])

    def test_stdio(self) -> None:
        self.check(bridge(["--cmd", f'"{sys.executable}" "{Path(__file__).resolve()}" --stdio-server'], ROWS))

    def test_http_json_and_event_stream(self) -> None:
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_address[1]}/mcp"
        try:
            for stream in (False, True):
                Handler.stream, Handler.seen = stream, []
                self.check(bridge(["--url", url, "--header", "X-Test: yes"], ROWS))
                self.assertEqual(Handler.seen[-1].get("mcp-session-id"), "s1")
                self.assertEqual(Handler.seen[-1].get("mcp-protocol-version"), "2025-03-26")
                self.assertEqual(Handler.seen[0].get("x-test"), "yes")
        finally:
            server.shutdown()
            server.server_close()

    def test_only_http_urls_are_accepted(self) -> None:
        done = subprocess.run([sys.executable, str(BRIDGE), "--wrap-mcp", "--url", "file:///etc/passwd"], input=b"", capture_output=True, timeout=30)
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual(done.stdout, b"")


def stdio_server() -> None:
    for line in sys.stdin:
        answer = fake_mcp(json.loads(line))
        if answer is not None:
            print(json.dumps(answer), flush=True)


if __name__ == "__main__":
    if "--stdio-server" in sys.argv:
        stdio_server()
    else:
        unittest.main()
