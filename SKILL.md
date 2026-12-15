---
name: shit-v69
description: Encode, decode, sanitize, and stream Shorthand Implicative Text (SHIT v6.9) inline wire, bijective JSON/XML, tabular .shit databases, SHITSTORM servers, MCP bridges, and the shithead console (by r21d, Apache-2.0).
---

SHORTHAND IMPLICATIVE TEXT (SHIT) v6.9 ROOT SKILL
================================================

Canonical Site: https://shit.r21d.com/
Normative Spec: SPEC.txt | Full AI Bundle: llms-full.txt | Index: llms.txt | Seed: BOOTSTRAP.shit
License: Apache-2.0 (LICENSE, NOTICE, TRADEMARKS.txt), Copyright 2026 r21d.
Formatting Law: Plain text only. This file contains zero U+0023 characters; in wire examples below, <COL> represents the U+0023 (0x23) column/depth delimiter and %23 represents its escaped literal form.
Precedence: where this file and SPEC.txt differ, SPEC.txt wins.


THE IMPLICATION LAW: DEFINED UPFRONT, THEN IMPLIED
--------------------------------------------------

A <COL> may only imply what has already been declared. Nothing is implied that was not first defined explicitly, and an undefined meaning is never guessed. Two layers do the declaring, in this order:

1. Meta-predicates (the 409-byte boot seed in BOOTSTRAP.shit) define what the sigils themselves mean:
   - $shit<COL>ver<COL>!6.9¤              which rules every row below is read by
   - $shit<COL>boot<COL>!1¤               this frame is a self-defining seed
   - $shit<COL>delim<COL>row<COL>!%A4¤     ¤ ends a row
   - $shit<COL>delim<COL>alias<COL>!0x1E¤  0x1E is an equal row end
   - $shit<COL>delim<COL>spc<COL>!%B7¤     · is a space inside a cell
   - $shit<COL>delim<COL>nest<COL>!@BYTES%21¤  @N! opens an opaque N-byte cell
   - $shit<COL>delim<COL>close<COL>!%A4%21¤    ¤! hard-closes the frame
   - $shit<COL>rule<COL>depth<COL>!leading·%23¤ leading <COL> counts tree depth
   - $shit<COL>rule<COL>esc<COL>!...¤      these bytes are escaped in data, so a raw <COL> is always structure
   - $shit<COL>rule<COL>nl<COL>!inert¤     CR/LF carry no meaning
   - $shit<COL>rule<COL>inline<COL>!preferred¤ one line is the canonical wire
   - $shit<COL>codec<COL><name><COL>!6.9¤  what <COL> means: depth (json, xml) or column (kv, tab)
   - $shit<COL>wire<COL>bytes<COL>!<N>¤    exact length framing
   - $shit<COL>req<COL>!<ext>@<ver>¤       fail-closed extension gate
   - $shit<COL>ai<COL>!...¤                how an AI emitter replies

2. Predicates, declared once, then carried by a <COL> in a fixed slot:
   - session context: $shit<COL>ver<COL>!6.9¤ once; warm bare rows need no header
   - directive bind: the first <COL>! ends the context path; later <COL> cells are extra values
   - parent/child: count of leading <COL> = depth d; the parent sits at d-1
   - column slot: each <COL> after column 0 opens the next positional slot
   - key/value (kv): key<COL>value¤
   - table (tab): header row 0 names the slots; rows 1..M fill them
   - JSON type: s: n: b: 0: o: a: in the value slot
   - XML node: E T C D P in column 0; tag and attribute names by $sym id
   - storm verb: column 0 verb, then that verb's fixed field order
   - symbol: $sym<COL><id><COL>!<name>¤ once, then <id> in place of <name>
   - address: $!seg<COL>seg<COL>! ; trailing <COL><COL>! = directory, <COL>! = file

3. Unknown directives (e.g. $app<COL>x<COL>!v¤) imply nothing: ignore them unless an active $shit<COL>req makes them mandatory, in which case reject the frame. They become predicates only once what they do is defined.


WIRE CONTRACT AND ENCODING LAWS (SPEC.txt SECTIONS 3-11)
--------------------------------------------------------

1. Four Core Sigils:
   - $ (U+0024): Directive root at column 0 (e.g., $shit<COL>ver<COL>!6.9¤).
   - <COL> (U+0023 / 0x23): Column separator; contiguous leading <COL> count encodes 0-indexed tree depth (0 = root, d = depth d). Zero closing tags.
   - ! (U+0021): Value binder (<COL>!), opaque byte-length nest (@<UTF8_BYTES>!), and inline close marker (¤!).
   - ¤ (U+00A4, binary transport alias 0x1E): Sole row delimiter / logical newline.

2. Whitespace and Inert Newlines:
   - Visible space is · (U+00B7, UTF-8 0xC2 0xB7). Zero raw ASCII spaces (0x20) are permitted on the canonical wire.
   - Single-line inline SHIT is canonical. Physical CR (0x0D) and LF (0x0A) are inert and stripped before tokenization. Real newlines inside data values MUST be escaped as %0A and %0D.

3. Single-Pass Percent Escapes (% first on encode, % last on decode, uppercase hex):
   - % -> %25
   - ASCII space (0x20) -> · (U+00B7)
   - Literal · (U+00B7) -> %B7
   - U+0023 -> %23
   - ¤ (U+00A4) -> %A4
   - $ (U+0024) -> %24 (always for a column-0 data cell that starts with $, so it is never read as a directive)
   - ! (U+0021) -> %21
   - \r -> %0D, \n -> %0A, \t -> %09, 0x1E -> %1E
   - Literal @ stays unescaped unless a cell begins with @<digits>!, in which case its leading @ is escaped as %40.
   - Never use ~ delimiters or backslash (\) escapes.

4. Framing Modes and Opaque Nesting:
   - Mode A (Open Stream): Continuous rows delimited by single ¤ (never trailing ¤¤).
   - Mode B (Inline Breadcrumb): Terminated inside prose or logs with ¤! so parsers stop cleanly.
   - Mode C (Strict Length-Framed): Prefixed with $shit<COL>wire<COL>bytes<COL>!<UTF8_BYTES>¤ followed by exact byte payload.
   - Opaque Nesting (@<UTF8_BYTES>!): Embeds arbitrary raw inner SHIT frames without escaping; <UTF8_BYTES> strictly counts UTF-8 bytes (never UTF-16 code units).

5. Tree Depth:
   - Depth rises by at most +1 per row (a larger jump is a DepthJumpError); it may fall by any amount.
   - Tree profiles (json, xml) read leading <COL> as depth; flat profiles (kv, tab) read every <COL> as a column separator.

6. Cold, Warm and Default Context:
   - Cold start: begin with $shit<COL>ver<COL>!6.9¤ plus any active codec or framing directive.
   - Warm: once context is established, bare rows need no header and inherit it.
   - No prior context at all: ver = 6.9, codec = raw, row_sep = ¤ (accepting 0x1E), framing = open.

7. Address Spans and Sanitizer Contract (Sections 12.6 and 13):
   - Inline pointer/address spans use $!<address><COL>! syntax.
   - Edge adapters ingesting untrusted or LLM-generated text MUST strip Markdown fences, normalize raw spaces/newlines via single-pass escapes, and verify byte counts before forwarding.


LOCKSTEP v6.9 INTERCHANGE PROFILES (SPEC.txt SECTION 12)
--------------------------------------------------------

Activate or declare profiles via $shit<COL>codec<COL><profile><COL>!6.9¤:

- kv: Flat key<COL>value rows for config, state, and metadata.
- tab: 1:1 relational spreadsheet / Excel / CSV tables (header row + data rows).
- json: Lossless bijective JSON round-trip using typed prefixes (o: object, a: array, s: string, n: number, b: boolean, 0: null) and leading <COL> depth.
- xml: Lossless bijective XML round-trip using $sym symbol interning + E (element), T (text), C (comment), D (CDATA), P (processing instruction) rows.
- storm: SHITSTORM stateful tool, streaming, pub/sub, and RPC protocol. Row formats:
   hello<COL><peer_id><COL><ver>[<COL><cap>...]¤
   cap<COL><kind><COL><id><COL><name>[<COL><sig>...]¤
   call<COL><req_id><COL><target>[<COL><arg>...]¤
   chunk<COL><req_id><COL><seq><COL><data_or_@BYTES!>¤
   prog<COL><req_id><COL><done><COL><total>[<COL><note>]¤
   ok<COL><req_id>[<COL><result_or_@BYTES!>...]¤
   err<COL><req_id><COL><code><COL><message>¤
   cancel<COL><req_id>¤
   sub<COL><sub_id><COL><topic>[<COL><filter>...]¤
   unsub<COL><sub_id>¤
   ev<COL><sub_id><COL><seq><COL><payload_or_@BYTES!>¤
   ping<COL><nonce>¤ / pong<COL><nonce>¤


REFERENCE CODECS, CLI AND CONFORMANCE GATE
------------------------------------------

1. Zero-Dependency Reference Codecs:
   - PowerShell 5.1+ / 7+: codecs/pwsh/ShitCodec.psm1
   - Python 3: codecs/python/shit_codec.py
   - TypeScript / Node 24+: codecs/ts/shitCodec.ts
   - Lua 5.1-5.4 / LuaJIT: codecs/lua/shit_codec.lua
   - C-Sharp (.NET 8 / NativeAOT): codecs/csharp/ShitFrameCodec.cs (R21D.Shit.csproj)
   - C++: codecs/cpp/
   - Minimal skeletons (7-file layout per language): skeleton/{cpp,csharp,lua,pwsh,python,ts}/

2. CLI Installation and Usage:
   - Windows / PowerShell 7 install:
     irm https://shit.r21d.com/install.ps1 | iex
   - POSIX install:
     bash install.sh
   - Run CLI directly from repo:
     pwsh -NoProfile -File cli/shit.ps1 <verb> [args]
     bash cli/shit.sh <verb> [args]
   - Supported CLI verbs: enc, dec, json, unjson, xml, unxml, tab, csv, sanitize, boot, ver (supports @repo and @home path anchors).

3. Cross-Language Conformance and Tests:
   - Full 6-language conformance gate (PowerShell, Python, TS, C-Sharp, C++, Lua):
     pwsh -NoProfile -File conformance/run_conformance.ps1
   - Vectors: conformance/vectors.json and conformance/storm_vectors.json
   - Additional test suites:
     python tests/test_bridge_wrap.py
     python tests/test_skeleton_python.py
     pwsh -NoProfile -File tests/test_win_interop.ps1
     bash tests/test_linux_cli.sh
     lua tests/test_lua_roundtrip.lua


DEV QUICKSTART: MCP, SHITSTORM, SHITHEAD AND LOOKING GLASS
----------------------------------------------------------

1. Start the SHITSTORM Work-Order Ledger Server (Node 24+, zero dependencies):
   - Launch server (default port 8748, SQLite DB ledger.db beside server):
     node examples/shitstorm/server.ts
   - Run automated tests:
     node --test examples/shitstorm/test.ts
   - Optional environment variables:
     SHIT_PORT=8748
     SHIT_DB=ledger.db
     SHIT_ORIGINS=http://127.0.0.1:8748
   - Available endpoints on http://127.0.0.1:8748:
     GET /         Serves shithead/index.html same-origin
     POST /shit    Accepts raw SHITSTORM v6.9 rows (text/plain; charset=utf-8)
     WS /shit      WebSocket transport (one SHITSTORM request per message)
     POST /mcp     Streamable HTTP MCP JSON-RPC 2.0 door backed by the same SHITSTORM tools
   - Register in Claude Code:
     claude mcp add --transport http shit-ledger http://127.0.0.1:8748/mcp
   - Send a raw SHITSTORM call from PowerShell 7 without literal U+0023 in source:
     $c = [char]0x23; $r = [char]0xA4
     Invoke-RestMethod -Uri http://127.0.0.1:8748/shit -Method Post -ContentType 'text/plain; charset=utf-8' -Body "call${c}r1${c}wo_list${r}"

2. Start Spoolable Reference SHITSTORM Servers (Go and C-Sharp):
   - Go server (stdio mode):
     go run ./server/go -root .
   - Go server (TCP mode):
     go run ./server/go -listen 127.0.0.1:24101 -root .
   - Built-in sandboxed tools: fs.read, fs.list, tab.query, echo.
   - C-Sharp NativeAOT-ready server (server/ShitServer.cs + server/ShitUdp.cs):
     dotnet run --project server/ShitServer.csproj

3. Start the Bidirectional MCP <-> SHITSTORM Bridge (bridge/shit_mcp_bridge.py):
   - Mode A (expose any SHITSTORM stdio server to MCP JSON-RPC 2.0 clients):
     python bridge/shit_mcp_bridge.py --expose-mcp --cmd "go run ./server/go -root ."
   - Mode B1 (wrap a stdio MCP server behind SHITSTORM):
     python bridge/shit_mcp_bridge.py --wrap-mcp --cmd "<mcp-server-command>"
   - Mode B2 (wrap an HTTP MCP endpoint such as Looking Glass behind SHITSTORM):
     python bridge/shit_mcp_bridge.py --wrap-mcp --url http://127.0.0.1:3472/mcp

4. Stage and Run the shithead Browser Console (shithead/):
   - Print a URL fragment to append to any hosted shithead/index.html:
     node shithead/stage.mjs mcp=/mcp route=/shit
   - Generate a standalone HTML file with endpoint presets baked in:
     node shithead/stage.mjs out=head.html mcp=/mcp route=/shit
   - Windows Git Bash note: prefix with MSYS_NO_PATHCONV=1 so leading / paths are not rewritten to Windows paths.
   - Console routes supported in shithead/index.html: /mcp (initialize, tools/list, tools/call), /shit (raw SHIT wire), /api/ax/validate, /api/ax/sanitize, /api/ax/dispatch. Automatically detects /shit-only servers and disables MCP buttons when /mcp is absent.

5. Private Looking Glass Runtime Integration (Local Fleet and Ledger):
   - Start Looking Glass backend:
     cd looking-glass/app && npm start
   - Endpoints:
     http://127.0.0.1:3472/mcp   MCP Streamable HTTP (25+ tools)
     http://127.0.0.1:3472/shit  Native SHITSTORM HTTP endpoint
     ws://127.0.0.1:24102        Live SHIT radio WebSocket (one frame per message)
   - Ledger tools: wo_list, wo_graph, wo_create (supports project=), wo_claim, wo_update, registry_list, project_set, pin_set.


OPERATIONAL AND SECURITY GUARDRAILS
-------------------------------------

1. Work-Order Discipline:
   - Always claim a work order (wo_claim) before modifying files or running tasks.
   - Never request DONE without concrete verification evidence (commands run, test results, or commit hash); submitting DONE without evidence moves the order to REVIEW, which continues blocking dependent work orders.
   - Release unclaimed/blocked work back to OPEN with a note instead of leaving orders orphaned in CLAIMED.

2. Loopback, Secrets and Repo Boundaries:
   - Development servers bind loopback only (127.0.0.1 / localhost / [::1]) and enforce Host and Origin allowlists.
   - Never put API keys, Bearer tokens, or passwords in work orders, context pins, staged shithead URLs, or public commits.
   - Retain r21d Apache-2.0 attribution (NOTICE) in all derivative tools, skills, and servers, and keep private runtime repos (Looking Glass, shitshow, theJacket) strictly separate from public r21d/shit commits.
