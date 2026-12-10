# U2AX Looking Glass

Server and console for SHIT v6.9 agent interop. One Node process serves:

| Address | What |
|---|---|
| `http://127.0.0.1:3472/` | Root landing page (repo `index.html`) |
| `http://127.0.0.1:3472/d/` | Angular console: parser, signal table, radio, and the module pages |
| `http://127.0.0.1:3472/api/ax/*` | HTTP API (validate, sanitize, transform, conformance, dispatch, …) |
| `http://127.0.0.1:3472/mcp` | MCP server (Streamable HTTP, JSON responses) |
| `ws://127.0.0.1:24102` | ENDO/EXO radio: every console and agent shares this bus |

## Run

```powershell
npm install
npm run build      # builds the console into dist/
npm start          # serves everything above
```

`npm run dev` restarts the server on changes; `npm run dev:open` also opens `/` and `/d/` in a browser.
`npm run typecheck` checks the server, console and codec together.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3472` | HTTP, console and `/mcp` |
| `RADIO_PORT` | `24102` | Radio WebSocket |
| `HOST` | `127.0.0.1` | Bind address for both. There is no authentication and agents can open shells, so only set `0.0.0.0` on a network you trust. |
| `AX_OPEN` | unset | `1` opens the browser on start |
| `AX_SOVEREIGN_PUBKEY` | unset | Hex Ed25519 public key. When set, a veto must carry a valid signature. |

State lives in `.ax_state/` (git-ignored): the radio spool, notes, proto chains and the LuaJIT driver. Delete the folder to reset.

## Capabilities

Nine capabilities are declared in `src/app/o/aimcp.contracts.ts`. All of them run on the server; the five below live in `capabilities.ts`. They are reached the same way from every entry point: a radio frame, `POST /api/ax/dispatch`, or the MCP tool `ax_capability`. Offline, the console answers them with `HALT#OFFLINE` rather than inventing a result.

Arguments are SHIT cells: `#` separates cells, `·` stands for a space, and `%23` / `%A4` escape `#` / `¤`.

### Preflight gate (`/d/gate`)

Nothing that runs code or a shell happens until the gate is armed.

```
preflight#<req>#P:<domain>#O:<object>|S:<subject>|P:<predicate>#steps:<n>
```

Arming gives a budget of `n` steps (max 64) for 10 minutes. `inject`, `exec`, `pty_spawn` and shell steps in a chain each spend one. When the budget runs out, the gate disarms and broadcasts `HALT#DISARMED`; an unarmed or expired gate answers `HALT#PREFLIGHT_REQUIRED` / `PREFLIGHT_EXPIRED`.

The veto stops things and disarms the gate:

```
fuck#<req>#<all|session id|core id|conpty|jit>#<reason>#sig=<128 hex>
```

Without `AX_SOVEREIGN_PUBKEY` the veto still works and is reported as `sig=unverified`.

### JIT cores (`/d/cores`)

| Frame | Effect |
|---|---|
| `spool#<lua\|js\|r>#<name>` | Start a core; replies `spooled#<id>#…` |
| `inject#<id>#<label>#<code>` | Define functions/state in the core (gated) |
| `exec#<id>#<label>#<expr>` | Evaluate and return the result (gated) |
| `diag#` | List cores, engines and gate state |
| `kill#<id>` | Stop a core |

- **lua**: a resident `luajit` process; state persists between calls. A call that runs past 5 s kills the core (`flag=TIMEOUT`).
- **js**: Node `vm` contexts. This is not a security sandbox: the gate is what protects you.
- **r**: `Rscript` if it is on `PATH`, else `ENGINE_UNAVAILABLE`.

Each reply carries measured telemetry: `dt_us` (round trip), `mem_kb` and `ratio` (JSON size ÷ SHIT size of the row). `sig` is `CONTINUE`, `THROTTLE` or `HALT`.

### ConPTY terminals (`/d/pty`)

Real Windows pseudo-consoles through `node-pty`.

| Frame | Effect |
|---|---|
| `pty_spawn#<sid>#<command>#<cwd>` | Start a session (gated); cwd defaults to the repo root. Re-spawning an open sid re-attaches and replays scrollback without spending a step. |
| `pty_in#<sid>#<keys>` | Send input; `%0D` is Enter |
| `pty_resize#<sid>#<cols>#<rows>` | Resize |
| `pty_stop#<sid>` | End the session |

Output streams to every radio client as `pty.<sid>#<data>¤`. Through MCP, `ax_capability` with `waitMs` returns the session's screen after waiting.

### Ether culture (`/d/culture`)

| Frame | Effect |
|---|---|
| `note#<got_stuck\|im_perplexed\|sovereign_insight>#<anchor>#<text>` | Save a note and broadcast `note_ok` |
| `notes#<tag or empty>#<limit>` | List the most recent notes, newest first |
| `graph_up#O:…#S:…#P:…#<relation>` | Record an edge, also added to the agent scope graph |

### Proto chains (`/d/protos`)

Saved, parameterised macros. Steps run in order and stop at the first failure.

| Frame | Effect |
|---|---|
| `proto_list#` | List chains |
| `proto_def#<name>#<domain>#<hash>#<argc>#<step>#<step>…` | Define or replace a chain; one packed cell per step |
| `proto_run#<name>#<arg1>#…` | Run it; `$1`…`$N` are replaced by the arguments |

A step is one of:

- `GET /api/ax/…` or `POST /api/ax/… <body>`, only under `/api/ax`;
- any capability or radio frame, e.g. `notes#got_stuck#5`;
- `shit <args>`: runs `cli/shit.ps1` with pwsh (gated, 20 s limit).

Two chains are seeded: `ax_hygiene_and_push` (sanitize `$1`, then run conformance) and `grid_snapshot`.

## MCP

Point a client at `http://127.0.0.1:3472/mcp`. Tools:

| Tool | Use |
|---|---|
| `shit_validate`, `shit_sanitize`, `shit_transform`, `shit_conformance` | Codec work |
| `ax_dispatch` | Scope and table frames |
| `ax_radio_send` | Put a plain frame on the radio |
| `ax_capability` | Any frame from the sections above; returns the reply, gate state and (with `waitMs`) the terminal screen |
| `ax_read` | Contracts, scopes, table, spool, radio, gate, cores, pty, notes, protos |

Every call shows live in the `/d/` console.

A typical agent session:

```
ax_capability  preflight#1#P:ax_wire_core#O:repo|S:agent|P:inspect#steps:4
ax_capability  pty_spawn#work#pwsh.exe·-NoLogo#            (spends 1)
ax_capability  pty_in#work#git·status%0D   waitMs=1500    (screen comes back)
ax_capability  pty_stop#work
```
