U2AX LOOKING GLASS
==================

Server and console for SHIT v6.9 agent interop.
Encoding: UTF-8, no BOM, plain text (no Markdown # headings or code fences)


ADDRESSES
---------

    http://127.0.0.1:3472/          root landing page (repo index.html)
    http://127.0.0.1:3472/d/        Angular console and module pages
    http://127.0.0.1:3472/api/ax/   HTTP API (validate, sanitize, transform, conformance, dispatch)
    http://127.0.0.1:3472/mcp       MCP server (Streamable HTTP, JSON responses)
    ws://127.0.0.1:24102            ENDO/EXO radio, shared by every console and agent


RUN
---

    npm install
    npm run build       build the console into dist/
    npm start           serve everything above
    npm run dev         restart the server on changes
    npm run dev:open    also open / and /d/ in a browser
    npm run typecheck   check server, console and codec together

Environment:

    PORT                 3472        HTTP, console and /mcp
    RADIO_PORT           24102       radio WebSocket
    HOST                 127.0.0.1   bind address for both
    AX_OPEN              unset       1 = open the browser on start
    AX_SOVEREIGN_PUBKEY  unset       hex Ed25519 key; vetoes must then be signed

    AX_AUTH_TOKEN        unset       shared secret, 16+ chars; required for any
                                     HOST other than loopback
    AX_ALLOWED_HOSTS     unset       extra Host names to accept, comma separated

Anyone who can reach the server can arm the gate and open shells, so the
server guards itself: it refuses requests whose Host is not loopback and
requests or WebSocket upgrades carrying a foreign Origin (a web page in your
browser cannot drive it), and it will not start on a non-loopback HOST without
AX_AUTH_TOKEN. With a token, send Authorization: Bearer <token> (or ?token=)
to /api/ax/*, /mcp and the radio; the browser console cannot send it, so use
the console over loopback or an SSH tunnel.

State lives in .ax_state/ (git-ignored): radio spool, notes, proto chains,
LuaJIT driver. Delete the folder to reset.


CAPABILITIES
------------

Nine capabilities are declared in src/app/o/aimcp.contracts.ts and all run
on the server; the five below live in capabilities.ts. Each is reachable as
a radio frame, through POST /api/ax/dispatch, or the MCP tool ax_capability.
Offline, the console answers them with HALT#OFFLINE instead of inventing a
result.

Arguments are SHIT cells: # separates cells, · is a space, %23 and %A4
escape # and ¤.


Preflight gate (/d/gate)

Nothing that runs code or a shell happens until the gate is armed.

    preflight#<req>#P:<domain>#O:<object>|S:<subject>|P:<predicate>#steps:<n>

Arming gives n steps (max 64) for 10 minutes. inject, exec, pty_spawn and
shell steps in a chain each spend one. When the budget runs out the gate
disarms and broadcasts HALT#DISARMED. An unarmed or expired gate answers
HALT#PREFLIGHT_REQUIRED or HALT#PREFLIGHT_EXPIRED.

Veto (stops things and disarms the gate):

    fuck#<req>#<all|session id|core id|conpty|jit>#<reason>#sig=<128 hex>

Without AX_SOVEREIGN_PUBKEY the veto still works, reported as sig=unverified.


JIT cores (/d/cores)

    spool#<lua|js|r>#<name>        start a core, replies spooled#<id>#...
    inject#<id>#<label>#<code>     define functions or state (gated)
    exec#<id>#<label>#<expr>       evaluate and return the result (gated)
    diag#                          list cores, engines and gate state
    kill#<id>                      stop a core

lua  resident luajit process, state persists; a call past 5 s kills the core
     (flag=TIMEOUT).
js   Node vm contexts. Not a security sandbox; the gate is the protection.
r    Rscript if on PATH, otherwise ENGINE_UNAVAILABLE.

Replies carry measured telemetry: dt_us (round trip), mem_kb, and ratio
(JSON size / SHIT size of the row). sig is CONTINUE, THROTTLE or HALT.


ConPTY terminals (/d/pty)

    pty_spawn#<sid>#<command>#<cwd>   start a session (gated); cwd defaults
                                      to the repo root; re-spawning an open
                                      sid re-attaches and replays scrollback
                                      without spending a step
    pty_in#<sid>#<keys>               send input; %0D is Enter
    pty_resize#<sid>#<cols>#<rows>    resize
    pty_stop#<sid>                    end the session

Output streams to every radio client as pty.<sid>#<data>¤. Through MCP,
ax_capability with waitMs returns the session screen after waiting.


Ether culture (/d/culture)

    note#<got_stuck|im_perplexed|sovereign_insight>#<anchor>#<text>
                                      save a note, broadcast note_ok
    notes#<tag or empty>#<limit>      most recent notes, newest first
    graph_up#O:..#S:..#P:..#<relation>
                                      record an edge (also added to the
                                      agent scope graph)


Proto chains (/d/protos)

Saved, parameterised macros. Steps run in order and stop at the first
failure.

    proto_list#                                   list chains
    proto_def#<name>#<domain>#<hash>#<argc>#<step>#<step>...
                                                  define or replace; one
                                                  packed cell per step
    proto_run#<name>#<arg1>#...                   run; $1..$N are replaced

A step is one of:
    GET /api/ax/...  or  POST /api/ax/... <body>   (only under /api/ax)
    any capability or radio frame, e.g. notes%23got_stuck%235
    shit <args>   runs cli/shit.ps1 with pwsh (gated, 20 s limit)

Seeded chains: ax_hygiene_and_push (sanitize $1, then conformance) and
grid_snapshot.


MCP
---

Point a client at http://127.0.0.1:3472/mcp.

    shit_validate, shit_sanitize, shit_transform, shit_conformance   codec work
    ax_dispatch     scope and table frames
    ax_radio_send   put a plain frame on the radio
    ax_capability   any frame above; returns reply, gate state and (with
                    waitMs) the terminal screen
    ax_read         contracts, scopes, table, spool, radio, gate, cores,
                    pty, notes, protos

Every call shows live in the /d/ console.

Example agent session:

    ax_capability  preflight#1#P:ax_wire_core#O:repo|S:agent|P:inspect#steps:4
    ax_capability  pty_spawn#work#pwsh.exe·-NoLogo#            (spends 1)
    ax_capability  pty_in#work#git·status%0D   waitMs=1500     (screen returns)
    ax_capability  pty_stop#work
