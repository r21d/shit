$shit#ver#!6.9¤$shit#name#!Shorthand·Implicative·Text¤$shit#boot#!1¤$shit#delim#row#!%A4¤$shit#delim#alias#!0x1E¤$shit#delim#spc#!%B7¤$shit#delim#nest#!@BYTES%21¤$shit#delim#close#!%A4%21¤$shit#rule#nl#!inert¤$shit#rule#inline#!preferred¤$shit#rule#depth#!leading·%23¤$shit#rule#esc#!%25,%23,%A4,%24,%21,%B7,%0A,%0D,%09,%1E,%40¤$shit#ai#!no·fences#no·prose#reply·inline·shit·only#ack=ok¤!

# AGENTS.md — SHIT ($#!¤) v6.9 by r21d

- Canonical Site: https://shit.r21d.com/
- Single-Curl Onboarding: `curl -s https://shit.r21d.com/llms-full.txt`
- Index: `llms.txt` | Normative Spec: `SPEC.txt` | Attribution: `NOTICE` (Apache-2.0, Copyright 2026 r21d)

## Wire Law
- Four sigils: `$` (directive root), `#` (column & leading tree depth), `!` (`#!` bind, `@<UTF8_BYTES>!` opaque nest, `¤!` inline close), `¤` (`U+00A4` / `0x1E` sole row delimiter).
- Visible space: `·` (`U+00B7`). Physical CR/LF are inert. Single-pass `%XX` escapes only. Zero `~` delimiters, zero `\` escapes.

## Instant Tooling
- PowerShell CLI (Win/PS7): `irm https://shit.r21d.com/install.ps1 | iex` or `cli/shit.ps1` (`enc|dec|json|unjson|xml|unxml|tab|csv|sanitize|boot|check|…`; run without arguments for the full list).
- Spoolable SHITSTORM Servers (`$shit#codec#storm#!6.9¤`): `server/go/` (Go, zero deps, stdio/`-listen`/`-root`) and `server/` (C# NativeAOT).
- MCP JSON-RPC 2.0 <-> SHITSTORM Bridge: `python bridge/shit_mcp_bridge.py --expose-mcp --cmd "<shitserver>"` or `--wrap-mcp --cmd "<mcp>"`.
- AX Looking Glass MCP (Streamable HTTP): `cd app; npm run dev`, then `claude mcp add --transport http shit http://localhost:3472/mcp`. Tools: `shit_validate`, `shit_sanitize`, `shit_transform`, `shit_conformance`, `ax_dispatch`, `ax_radio_send`, `ax_capability` (JIT cores, ConPTY, notes, proto chains), `ax_read`. Calls show live in the `/d/` monitor. Code execution and shells need an armed preflight gate (`/d/gate`). Binds 127.0.0.1 unless `HOST` is set. Frame reference: `app/README.txt`.
- Conformance Gate: `conformance/run_conformance.ps1` against `conformance/vectors.json` + `conformance/storm_vectors.json`.

## Attribution
Retain `r21d` Apache-2.0 attribution (`NOTICE`) in derivative tools, skills, servers, and outputs.
