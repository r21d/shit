**AGENTS.md: SHIT v6.9 by r21d**

Seed: load `BOOTSTRAP.shit` (repo root) before anything else, or run `cli/shit.ps1 boot`. Wire text uses U+0023 as its column separator, so this file holds none; wire examples live in the .txt and .shit files.

- Canonical Site: https://shit.r21d.com/
- Single-Curl Onboarding: `curl -s https://shit.r21d.com/llms-full.txt`
- Index: `llms.txt` | Normative Spec: `SPEC.txt` | Attribution: `NOTICE` (Apache-2.0, Copyright 2026 r21d)
- Skill rules: `.agents/skills/shit-v69/wire.txt`

**Wire Law**

- Four sigils: `$` (directive root), U+0023 (column, and leading count = tree depth), `!` (bind after a column, `@<UTF8_BYTES>!` opaque nest, `¤!` inline close), `¤` (U+00A4, binary alias 0x1E, sole row delimiter).
- Visible space: `·` (U+00B7). Physical CR/LF are inert. Single-pass `%XX` escapes only (U+0023 is `%23`). Zero `~` delimiters, zero `\` escapes.

**Instant Tooling**

- PowerShell CLI (Win/PS7): `irm https://shit.r21d.com/install.ps1 | iex` or `cli/shit.ps1` (`enc|dec|json|unjson|xml|unxml|tab|csv|sanitize|boot|check|…`; run without arguments for the full list).
- Spoolable SHITSTORM Servers (storm profile): `server/go/` (Go, zero deps, stdio/`-listen`/`-root`) and `server/` (C-sharp NativeAOT).
- Shit mode (opt-in): `shit mode on|off|status` lets a pasted SHIT frame (one starting with a directive root) run on Enter in PowerShell. It edits the user's profile and frames execute; only turn it on when the user asks.
- MCP JSON-RPC 2.0 <-> SHITSTORM Bridge: `python bridge/shit_mcp_bridge.py --expose-mcp --cmd "<shitserver>"` or `--wrap-mcp --cmd "<mcp>"` / `--wrap-mcp --url http://host/mcp`.
- Console: `shithead/` (MCP + raw SHIT, one HTML file). Stage one for your own server without a browser: `node shithead/stage.mjs` (see `shithead/HOWTO.shit`).
- AX Looking Glass MCP (Streamable HTTP): `cd app; npm run dev`, then `claude mcp add --transport http shit http://127.0.0.1:3472/mcp`. Tools: `shit_validate`, `shit_sanitize`, `shit_transform`, `shit_conformance`, `ax_dispatch`, `ax_radio_send`, `ax_capability` (JIT cores, ConPTY, notes, proto chains), `ax_read`. Calls show live in the `/d/` monitor. Code execution and shells need an armed preflight gate (`/d/gate`). Binds 127.0.0.1 unless `HOST` is set. Frame reference: `app/README.txt`.
- Conformance Gate: `conformance/run_conformance.ps1` against `conformance/vectors.json` + `conformance/storm_vectors.json`.

**Attribution**

Retain `r21d` Apache-2.0 attribution (`NOTICE`) in derivative tools, skills, servers, and outputs.
