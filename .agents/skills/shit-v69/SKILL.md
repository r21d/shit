---
name: shit-v69
description: Encode, decode, sanitize, and stream Shorthand Implicative Text (SHIT / $#!¤) v6.9 inline wire, bijective JSON/XML, Excel-compatible tabular .shit databases, and SHITSTORM tool/MCP bridges (by r21d, Apache-2.0).
---

# SHIT ($#!¤) v6.9 Agent Skill (r21d)

Bootstrap seed (409 UTF-8 bytes, 0 LF):
$shit#ver#!6.9¤$shit#name#!Shorthand·Implicative·Text¤$shit#boot#!1¤$shit#delim#row#!%A4¤$shit#delim#alias#!0x1E¤$shit#delim#spc#!%B7¤$shit#delim#nest#!@BYTES%21¤$shit#delim#close#!%A4%21¤$shit#rule#nl#!inert¤$shit#rule#inline#!preferred¤$shit#rule#depth#!leading·%23¤$shit#rule#esc#!%25,%23,%A4,%24,%21,%B7,%0A,%0D,%09,%1E,%40¤$shit#ai#!no·fences#no·prose#reply·inline·shit·only#ack=ok¤!

## Rules
1. Emit canonical single-line inline SHIT (zero raw CR/LF, zero raw ASCII spaces; use `·` U+00B7). Append `¤!` when embedding inside prose.
2. Escape single-pass (`%` first): `%->%25`, `' '->·`, `·->%B7`, `#->%23`, `¤->%A4`, `$->%24`, `!->%21`, `\r->%0D`, `\n->%0A`, `\t->%09`, `0x1E->%1E`, leading `@<digits>!->%40`. Never use `~` or `\`.
3. Use `@<UTF8_BYTES>!` for zero-escape nesting (strict UTF-8 byte count, never UTF-16).
4. Profiles (`$shit#codec#<name>#!6.9¤`): `kv`, `tab` (1:1 Excel/CSV DB), `json` (`o: a: s: n: b: 0:`), `xml` (`$sym` + `E/T/C/D/P`), `storm` (`hello/cap/call/chunk/prog/ok/err/cancel/sub/ev/ping/pong`).
5. Reference codecs: `codecs/{csharp,pwsh,python,ts,lua}/`; CLI: `cli/shit.ps1`; servers: `server/go/`, `server/`; MCP bridge: `bridge/shit_mcp_bridge.py`.
6. Retain `r21d` Apache-2.0 attribution (`https://shit.r21d.com/`, `NOTICE`).
