// Server-side capability host: the five modules that used to be canned replies in the browser.
//
//   preflight_gate  preflight / fuck        real arm/disarm gate with a step budget and TTL;
//                                           Ed25519-verified sovereign veto when a key is configured
//   jit_cores       spool/inject/exec/diag/kill  resident LuaJIT workers and node:vm JS cores,
//                                           measured round-trip latency and heap delta
//   conpty_host     pty_spawn/in/resize/stop real ConPTY sessions via node-pty, streamed to the radio
//   ether_culture   note / notes / graph_up  append-only notes and O-S-P-R edges in .ax_state/
//   proto_chains    proto_def/run/list       persisted zero-token macro chains with $1..$N binding
//
// Anything that runs code or opens a shell (inject, exec, pty_spawn, shell steps in proto_run)
// spends one step from an armed preflight gate. No armed gate, no execution.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import * as pty from 'node-pty';
import { AIMCP_CONTRACTS, validateCapabilityFrame, type CapabilityId } from './src/app/o/aimcp.contracts';
import { packShitCell, unpackShitCell } from './src/app/o/shit-pack.util';

const SEP = '¤';
const LAT_CEILING_US = 25_000;
const HEAP_CEILING_KB = 2_048;
const EXEC_TIMEOUT_MS = 5_000;
const GATE_TTL_MS = 10 * 60_000;
const PTY_SCROLLBACK = 65_536;
const PTY_CHUNK = 4_096;

export const CAPABILITY_VERBS: ReadonlyMap<string, CapabilityId> = new Map(
  (['jit_cores', 'conpty_host', 'preflight_gate', 'ether_culture', 'proto_chains'] as const).flatMap((cap) =>
    AIMCP_CONTRACTS[cap].inboundVerbs.map((v) => [v, cap] as const)
  )
);
export const SERVER_BACKED_CAPABILITIES: readonly CapabilityId[] = [
  'agent_orchestrator', 'table_router', 'av_beacon', 'endo_exo_radio',
  'jit_cores', 'conpty_host', 'preflight_gate', 'ether_culture', 'proto_chains',
];

export interface CapabilityHostDeps {
  readonly stateDir: string;
  readonly repoRoot: string;
  /** Broadcast a frame to every radio client (pty output, notes, halts). */
  readonly emit: (wire: string) => void;
  /** Route any frame through the full server router (scope/table/radio/capabilities). */
  readonly route: (frame: string, origin: string) => Promise<string>;
  /** Base URL of this server, for proto steps like "GET /api/ax/conformance". */
  readonly baseUrl: () => string;
  /** Record an O-S-P-R edge in the agent scope graph. */
  readonly recordEdge: (o: string, s: string, p: string, author: string, rel: string) => void;
  /** Hex Ed25519 public key (32 bytes) for the sovereign veto; unset = unverified local veto. */
  readonly sovereignPubKeyHex?: string;
}

const ctl = (...cells: Array<string | number>) => `ctl#${cells.join('#')}${SEP}`;
const block = (root: string, rows: string) => `$#!${root}#6.9${SEP}${rows}`;
const stripAnsi = (s: string) => s.replace(/\x1b\][^\x07]*(\x07|\x1b\\)|\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[@-_]/g, '');
const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…(${s.length - n} more)` : s);

// ---------------------------------------------------------------------------------------------
// Preflight gate
// ---------------------------------------------------------------------------------------------
interface GateState { reqId: string; pDomain: string; triad: string; steps: number; spent: number; armedAt: number; by: string; }

class PreflightGate {
  private state: GateState | null = null;
  private log: string[] = [];

  arm(cells: string[], by: string): string {
    // preflight#r1#P:ax_wire_core#O:x|S:y|P:z#steps:2
    const [reqId = 'r0', pCell = 'P:ax_wire_core', triad = '', stepsCell = 'steps:1'] = cells;
    if (!pCell.startsWith('P:')) return ctl(0, 'REJECT', 'missing_P_domain');
    if (!/^O:[^|]+\|S:[^|]+\|P:[^|]+$/.test(triad)) return ctl(0, 'REJECT', 'triad_must_be_O|S|P');
    const steps = Math.min(64, Math.max(1, Number(stepsCell.replace(/^steps:/, '')) || 1));
    this.state = { reqId, pDomain: pCell.slice(2), triad, steps, spent: 0, armedAt: Date.now(), by };
    this.note(`armed ${reqId} steps=${steps} by ${by}`);
    return block('ctl', `PREFLIGHT_ARMED#${reqId}#${pCell}#steps=${steps}#ttl_s=${GATE_TTL_MS / 1000}${SEP}`);
  }

  /** Spend one step for a gated verb. Returns null when allowed, or the HALT frame. */
  spend(verb: string, by: string): string | null {
    const s = this.state;
    if (!s) return ctl(0, 'HALT', 'PREFLIGHT_REQUIRED', verb);
    if (Date.now() - s.armedAt > GATE_TTL_MS) {
      this.state = null;
      this.note(`expired ${s.reqId}`);
      return ctl(0, 'HALT', 'PREFLIGHT_EXPIRED', verb);
    }
    s.spent++;
    this.note(`spent ${s.spent}/${s.steps} on ${verb} by ${by}`);
    if (s.spent >= s.steps) {
      this.state = null;
      this.note(`disarmed ${s.reqId} (budget spent)`);
    }
    return null;
  }

  disarm(reason: string): void {
    if (this.state) this.note(`disarmed ${this.state.reqId} (${reason})`);
    this.state = null;
  }

  snapshot() {
    const s = this.state;
    return {
      armed: !!s,
      ...(s ? { reqId: s.reqId, pDomain: s.pDomain, triad: s.triad, stepsLeft: s.steps - s.spent, expiresInS: Math.max(0, Math.round((s.armedAt + GATE_TTL_MS - Date.now()) / 1000)) } : {}),
      log: this.log.slice(-20),
    };
  }

  private note(line: string): void {
    this.log.push(`${new Date().toISOString()} ${line}`);
    if (this.log.length > 200) this.log.shift();
  }
}

// ---------------------------------------------------------------------------------------------
// JIT cores
// ---------------------------------------------------------------------------------------------
type Engine = 'lua' | 'js' | 'r';
interface ExecResult { ok: boolean; output: string; dtUs: number; memKb: number; timedOut?: boolean; }

interface JitCore {
  readonly id: string;
  readonly engine: Engine;
  readonly createdAt: number;
  steps: number;
  lastDtUs: number;
  run(op: 'inject' | 'exec', code: string): Promise<ExecResult>;
  kill(): void;
  alive(): boolean;
}

const LUA_DRIVER = String.raw`
io.stdout:setvbuf("no")
local function pack(s)
  s = s:gsub("%%", "%%25"):gsub("#", "%%23"):gsub("\194\164", "%%A4")
  s = s:gsub("\r", "%%0D"):gsub("\n", "%%0A"):gsub("\t", "%%09"):gsub(" ", "\194\183")
  return s
end
local function unpack_cell(s)
  s = s:gsub("\194\183", " "):gsub("%%[Aa]4", "\194\164"):gsub("%%23", "#")
  s = s:gsub("%%0[Dd]", "\r"):gsub("%%0[Aa]", "\n"):gsub("%%09", "\t"):gsub("%%25", "%%")
  return s
end
local function show(v)
  if type(v) ~= "table" then return tostring(v) end
  local parts, n = {}, 0
  for k, x in pairs(v) do
    n = n + 1
    if n > 32 then parts[#parts + 1] = "..." break end
    parts[#parts + 1] = tostring(k) .. "=" .. tostring(x)
  end
  return "{" .. table.concat(parts, ",") .. "}"
end
local env = setmetatable({}, { __index = _G })
env._G = env
for line in io.lines() do
  local op, id, code = line:match("^(%a+)#(%d+)#(.*)$")
  if op then
    code = unpack_cell(code)
    collectgarbage("collect")
    local m0 = collectgarbage("count")
    local f, err
    if op == "exec" then f = loadstring("return " .. code, "=exec") end
    if not f then f, err = loadstring(code, "=" .. op) end
    local ok, res
    if f then setfenv(f, env); ok, res = pcall(f) else ok, res = false, err end
    local mem = collectgarbage("count") - m0
    if res == nil and ok then res = (op == "inject") and "injected" or "nil" end
    io.write("res#" .. id .. "#" .. (ok and "ok" or "err") .. "#" .. string.format("%.2f", mem) .. "#" .. pack(show(res)) .. "\n")
  end
end
`;

function findExe(names: readonly string[]): string | null {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  for (const n of names) for (const d of dirs) for (const e of exts) {
    const p = path.join(d, n + e);
    try { if (fs.statSync(p).isFile()) return p; } catch { /* keep looking */ }
  }
  return null;
}

class LuaCore implements JitCore {
  readonly engine = 'lua' as const;
  readonly createdAt = Date.now();
  steps = 0;
  lastDtUs = 0;
  private proc: ChildProcessWithoutNullStreams;
  private buf = '';
  private seq = 0;
  private pending = new Map<number, { resolve: (r: ExecResult) => void; t0: bigint; timer: NodeJS.Timeout }>();
  private dead = false;

  constructor(readonly id: string, exe: string, driverPath: string) {
    this.proc = spawn(exe, [driverPath], { stdio: 'pipe', windowsHide: true });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (d: string) => this.onData(d));
    this.proc.stderr.on('data', () => { /* runtime errors come back through pcall */ });
    this.proc.on('exit', () => {
      this.dead = true;
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.resolve({ ok: false, output: 'core exited', dtUs: 0, memKb: 0 }); }
      this.pending.clear();
    });
  }

  private onData(d: string): void {
    this.buf += d;
    let nl: number;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl).replace(/\r$/, '');
      this.buf = this.buf.slice(nl + 1);
      const m = /^res#(\d+)#(ok|err)#([-\d.]+)#(.*)$/.exec(line);
      if (!m) continue;
      const p = this.pending.get(Number(m[1]));
      if (!p) continue;
      this.pending.delete(Number(m[1]));
      clearTimeout(p.timer);
      p.resolve({ ok: m[2] === 'ok', memKb: Number(m[3]), output: unpackShitCell(m[4]), dtUs: Number(process.hrtime.bigint() - p.t0) / 1000 });
    }
  }

  run(op: 'inject' | 'exec', code: string): Promise<ExecResult> {
    if (this.dead) return Promise.resolve({ ok: false, output: 'core is dead', dtUs: 0, memKb: 0 });
    const id = ++this.seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.kill();
        resolve({ ok: false, output: `timeout after ${EXEC_TIMEOUT_MS} ms; core killed`, dtUs: EXEC_TIMEOUT_MS * 1000, memKb: 0, timedOut: true });
      }, EXEC_TIMEOUT_MS);
      this.pending.set(id, { resolve, t0: process.hrtime.bigint(), timer });
      this.proc.stdin.write(`${op}#${id}#${packShitCell(code)}\n`);
    });
  }

  kill(): void { if (!this.dead) { this.dead = true; this.proc.kill(); } }
  alive(): boolean { return !this.dead; }
}

class JsCore implements JitCore {
  readonly engine = 'js' as const;
  readonly createdAt = Date.now();
  steps = 0;
  lastDtUs = 0;
  private ctx: vm.Context | null;
  private printed: string[] = [];

  constructor(readonly id: string) {
    const print = (...a: unknown[]) => { this.printed.push(a.map(String).join(' ')); };
    // node:vm separates globals, not privileges: this core is gated by preflight like any exec.
    this.ctx = vm.createContext({ console: { log: print }, print, Math, JSON, Date, Number, String, Array, Object, BigInt });
  }

  async run(op: 'inject' | 'exec', code: string): Promise<ExecResult> {
    if (!this.ctx) return { ok: false, output: 'core is dead', dtUs: 0, memKb: 0 };
    this.printed = [];
    const h0 = process.memoryUsage().heapUsed;
    const t0 = process.hrtime.bigint();
    try {
      const v = vm.runInContext(code, this.ctx, { timeout: EXEC_TIMEOUT_MS, filename: `${this.id}.js` }) as unknown;
      const dtUs = Number(process.hrtime.bigint() - t0) / 1000;
      const shown = v === undefined ? (op === 'inject' ? 'injected' : 'undefined') : typeof v === 'object' ? JSON.stringify(v) : String(v);
      return { ok: true, dtUs, memKb: (process.memoryUsage().heapUsed - h0) / 1024, output: [...this.printed, shown].join('\n') };
    } catch (err) {
      const dtUs = Number(process.hrtime.bigint() - t0) / 1000;
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, dtUs, memKb: 0, output: msg, timedOut: /timed out/i.test(msg) };
    }
  }

  kill(): void { this.ctx = null; }
  alive(): boolean { return this.ctx !== null; }
}

/** R has no resident REPL protocol here: each exec runs Rscript with every injected chunk replayed. */
class RCore implements JitCore {
  readonly engine = 'r' as const;
  readonly createdAt = Date.now();
  steps = 0;
  lastDtUs = 0;
  private defs: string[] = [];
  private dead = false;
  constructor(readonly id: string, private readonly exe: string) {}

  run(op: 'inject' | 'exec', code: string): Promise<ExecResult> {
    if (this.dead) return Promise.resolve({ ok: false, output: 'core is dead', dtUs: 0, memKb: 0 });
    const script = [...this.defs, op === 'exec' ? `print(${code})` : code].join('\n');
    const t0 = process.hrtime.bigint();
    return new Promise((resolve) => {
      const p = spawn(this.exe, ['--vanilla', '-e', script], { windowsHide: true });
      let out = '', err = '';
      const timer = setTimeout(() => { p.kill(); resolve({ ok: false, output: `timeout after ${EXEC_TIMEOUT_MS} ms`, dtUs: EXEC_TIMEOUT_MS * 1000, memKb: 0, timedOut: true }); }, EXEC_TIMEOUT_MS);
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (err += d));
      p.on('close', (exitCode) => {
        clearTimeout(timer);
        const ok = exitCode === 0;
        if (ok && op === 'inject') this.defs.push(code);
        resolve({ ok, output: (ok ? out : err || out).trim() || (op === 'inject' ? 'injected' : ''), dtUs: Number(process.hrtime.bigint() - t0) / 1000, memKb: 0 });
      });
    });
  }

  kill(): void { this.dead = true; }
  alive(): boolean { return !this.dead; }
}

// ---------------------------------------------------------------------------------------------
// ConPTY sessions
// ---------------------------------------------------------------------------------------------
interface PtySession { readonly id: string; readonly proc: pty.IPty; readonly cmd: string; readonly cwd: string; cols: number; rows: number; scrollback: string; pendingOut: string; flushTimer: NodeJS.Timeout | null; readonly startedAt: number; }

function splitCmd(cmd: string): string[] {
  const out: string[] = [];
  for (const m of cmd.matchAll(/"([^"]*)"|(\S+)/g)) out.push(m[1] ?? m[2]);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Ether culture + proto chains persistence
// ---------------------------------------------------------------------------------------------
const NOTE_TAGS = new Set(['got_stuck', 'im_perplexed', 'sovereign_insight']);
interface Note { seq: number; ts: number; tag: string; target: string; body: string; by: string; }
interface Edge { seq: number; ts: number; o: string; s: string; p: string; rel: string; by: string; }
interface Proto { name: string; pDomain: string; target: string; argc: number; steps: string[]; }

function readRows(file: string): string[][] {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').replace(/\r?\n/g, '').split(SEP).filter(Boolean).map((r) => r.split('#'));
}

// ---------------------------------------------------------------------------------------------
// Host
// ---------------------------------------------------------------------------------------------
export class CapabilityHost {
  private readonly gate = new PreflightGate();
  private readonly cores = new Map<string, JitCore>();
  private readonly ptys = new Map<string, PtySession>();
  private readonly notes: Note[] = [];
  private readonly edges: Edge[] = [];
  private readonly protos = new Map<string, Proto>();
  private ctlSeq = 0;
  private coreSeq = 0;
  private noteSeq = 0;
  private edgeSeq = 0;
  private readonly luaExe = findExe(['luajit', 'lua5.1', 'lua']);
  private readonly rExe = findExe(['Rscript']);
  private readonly luaDriver: string;
  private readonly etherFile: string;
  private readonly protoFile: string;

  constructor(private readonly deps: CapabilityHostDeps) {
    fs.mkdirSync(deps.stateDir, { recursive: true });
    this.luaDriver = path.join(deps.stateDir, 'luacore_driver.lua');
    fs.writeFileSync(this.luaDriver, LUA_DRIVER, 'utf8');
    this.etherFile = path.join(deps.stateDir, 'ether_culture.shit');
    this.protoFile = path.join(deps.stateDir, 'proto_chains.shit');
    this.loadEther();
    this.loadProtos();
    const killAll = () => this.killEverything();
    process.once('exit', killAll);
    for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => { killAll(); process.exit(0); });
  }

  /** Spend a gate step; announce on the radio when that spends the last one. */
  private spendGate(verb: string, origin: string): string | null {
    const before = this.gate.snapshot();
    const halt = this.gate.spend(verb, origin);
    if (!halt && before.armed && !this.gate.snapshot().armed) {
      this.deps.emit(block('ctl', `HALT#DISARMED#${before.reqId}#budget_spent${SEP}`));
    }
    return halt;
  }

  /** Engines this machine can actually run. */
  engines() {
    return { lua: this.luaExe, js: process.execPath, r: this.rExe };
  }

  /** Handle a capability frame, or return null if the verb is not one of ours. */
  async handle(frame: string, origin: string): Promise<string | null> {
    const clean = frame.replace(/\r?\n/g, '').replace(/¤!?$/, '');
    const cells = clean.split('#');
    const verb = cells[0];
    const cap = CAPABILITY_VERBS.get(verb);
    if (!cap) return null;
    const check = validateCapabilityFrame(cap, verb, frame.endsWith(SEP) ? frame : `${frame}${SEP}`);
    if (!check.valid) return ctl(0, 'REJECT', packShitCell(check.violation ?? 'contract'));
    const args = cells.slice(1);
    try {
      switch (verb) {
        case 'preflight': return this.gate.arm(args, origin);
        case 'fuck': return this.veto(clean, args, origin);
        case 'spool': return this.spool(args);
        case 'inject':
        case 'exec': return await this.exec(verb, args, origin);
        case 'diag': return this.diag(args);
        case 'kill': return this.killCore(args[0] ?? '');
        case 'pty_spawn': return this.ptySpawn(args, origin);
        case 'pty_in': return this.ptyIn(args);
        case 'pty_resize': return this.ptyResize(args);
        case 'pty_stop': return this.ptyStop(args[0] ?? '');
        case 'note': return this.note(args, origin);
        case 'notes': return this.listNotes(args);
        case 'graph_up': return this.graphUp(args, origin);
        case 'proto_def': return this.protoDef(args);
        case 'proto_run': return await this.protoRun(args, origin);
        case 'proto_list': return this.protoList();
        default: return ctl(0, 'ERR', 'unhandled_verb', verb);
      }
    } catch (err) {
      return ctl(0, 'ERR', verb, packShitCell(err instanceof Error ? err.message : String(err)));
    }
  }

  /** Read-only state for MCP ax_read and diagnostics. */
  snapshot(what: 'gate' | 'cores' | 'pty' | 'notes' | 'protos', opts: { session?: string; limit?: number } = {}) {
    const limit = opts.limit ?? 32;
    switch (what) {
      case 'gate': return this.gate.snapshot();
      case 'cores': return { engines: this.engines(), cores: [...this.cores.values()].map((c) => ({ id: c.id, engine: c.engine, steps: c.steps, lastDtUs: c.lastDtUs, alive: c.alive() })) };
      case 'pty': {
        const s = opts.session ? this.ptys.get(opts.session) : undefined;
        if (opts.session && !s) throw new Error(`No pty session '${opts.session}'`);
        return s
          ? { id: s.id, cmd: s.cmd, cwd: s.cwd, pid: s.proc.pid, cols: s.cols, rows: s.rows, screen: stripAnsi(s.scrollback).slice(-limit * 120) }
          : { sessions: [...this.ptys.values()].map((p) => ({ id: p.id, cmd: p.cmd, cwd: p.cwd, pid: p.proc.pid, cols: p.cols, rows: p.rows })) };
      }
      case 'notes': return { notes: this.notes.slice(-limit), edges: this.edges.slice(-limit) };
      case 'protos': return { protos: [...this.protos.values()] };
    }
  }

  // --- preflight ------------------------------------------------------------------------------
  private veto(clean: string, args: string[], origin: string): string {
    // fuck#<req>#<target>#<reason>#sig=<hex>
    const [req = '0', targetCell = 'all', reasonCell = 'sovereign_preempt'] = args;
    const sigCell = args.find((a) => a.startsWith('sig=')) ?? 'sig=';
    const sigHex = sigCell.slice(4);
    let sigState = 'unverified';
    if (this.deps.sovereignPubKeyHex) {
      const signed = clean.slice(0, clean.lastIndexOf('#sig='));
      const ok = /^[0-9a-f]{128}$/i.test(sigHex) && verifyEd25519(this.deps.sovereignPubKeyHex, signed, sigHex);
      if (!ok) return ctl(0, 'REJECT', 'BAD_SIGNATURE', req);
      sigState = 'verified';
    }
    const target = unpackShitCell(targetCell);
    let killed = 0;
    for (const [id, s] of this.ptys) if (target === 'all' || target === id || target === 'conpty') { this.stopPty(s, 'veto'); killed++; }
    for (const [id, c] of this.cores) if (target === 'all' || target === id || target === 'jit') { c.kill(); this.cores.delete(id); killed++; }
    this.gate.disarm(`veto by ${origin}`);
    const frame = block('ctl', `HALT#fucked#${req}#${targetCell}#${reasonCell}#killed=${killed}#sig=${sigState}${SEP}`);
    this.deps.emit(frame);
    return frame;
  }

  // --- JIT cores ------------------------------------------------------------------------------
  private spool(args: string[]): string {
    const engine = (args[0] ?? 'lua') as Engine;
    const label = unpackShitCell(args[1] ?? engine).replace(/[^\w.-]+/g, '-').slice(0, 32) || engine;
    const id = `${label}-${String(++this.coreSeq).padStart(4, '0')}`;
    let core: JitCore;
    if (engine === 'lua') {
      if (!this.luaExe) return ctl(0, 'ERR', 'ENGINE_UNAVAILABLE', 'lua', 'install·luajit·on·PATH');
      core = new LuaCore(id, this.luaExe, this.luaDriver);
    } else if (engine === 'js') {
      core = new JsCore(id);
    } else if (engine === 'r') {
      if (!this.rExe) return ctl(0, 'ERR', 'ENGINE_UNAVAILABLE', 'r', 'install·R·(Rscript)·on·PATH');
      core = new RCore(id, this.rExe);
    } else {
      return ctl(0, 'ERR', 'UNKNOWN_ENGINE', packShitCell(String(engine)));
    }
    this.cores.set(id, core);
    const exe = engine === 'lua' ? path.basename(this.luaExe!) : engine === 'r' ? 'Rscript' : `node-vm@${process.version}`;
    return block('jit', `spooled#${id}#${engine}#ready·${packShitCell(exe)}${SEP}`);
  }

  private async exec(verb: 'inject' | 'exec', args: string[], origin: string): Promise<string> {
    // exec#<coreId>#<intent>#<packed code>
    const [coreId = '', intentCell = verb, ...codeCells] = args;
    const core = this.cores.get(coreId);
    if (!core || !core.alive()) return ctl(0, 'ERR', 'NO_SUCH_CORE', packShitCell(coreId));
    const halt = this.spendGate(verb, origin);
    if (halt) return halt;
    const code = unpackShitCell(codeCells.join('#'));
    const r = await core.run(verb, code);
    core.steps++;
    core.lastDtUs = r.dtUs;
    if (r.timedOut && core.engine === 'lua') this.cores.delete(coreId);
    const sig = !r.ok ? 'HALT' : r.dtUs > LAT_CEILING_US || r.memKb > HEAP_CEILING_KB ? 'THROTTLE' : 'CONTINUE';
    const flag = r.timedOut ? 'TIMEOUT' : !r.ok ? 'ERROR' : r.dtUs > LAT_CEILING_US ? 'OVER_LATENCY' : r.memKb > HEAP_CEILING_KB ? 'OVER_HEAP' : verb === 'inject' ? 'INJECTED' : 'NOMINAL';
    const seq = ++this.ctlSeq;
    const out = packShitCell(truncate(r.output, 2048));
    const head = `seq=${seq}#core=${coreId}#eng=${core.engine}#sig=${sig}#flag=${flag}#dt_us=${r.dtUs.toFixed(1)}#mem_kb=${r.memKb.toFixed(2)}`;
    // Wire density: the same telemetry as pretty JSON vs this SHIT row (honest, measured per call).
    const json = JSON.stringify({ seq, core: coreId, eng: core.engine, sig, flag, dt_us: Number(r.dtUs.toFixed(1)), mem_kb: Number(r.memKb.toFixed(2)), intent: unpackShitCell(intentCell), step: core.steps, output: r.output.slice(0, 2048) }, null, 2);
    const shitRow = `${head}#ratio=0.00#step=${core.steps}#${out}${SEP}`;
    const ratio = Buffer.byteLength(json) / Buffer.byteLength(shitRow);
    return block('ctl', `${head}#ratio=${ratio.toFixed(2)}#step=${core.steps}#${out}${SEP}`);
  }

  private diag(args: string[]): string {
    const filter = unpackShitCell(args[0] ?? '');
    const rows = [...this.cores.values()]
      .filter((c) => !filter || c.id.includes(filter) || c.engine === filter)
      .map((c) => `diag#${c.id}#eng=${c.engine}#steps=${c.steps}#last_dt_us=${c.lastDtUs.toFixed(1)}#alive=${c.alive() ? 1 : 0}${SEP}`)
      .join('');
    const eng = this.engines();
    return block('diag', `${rows}engines#lua=${eng.lua ? 1 : 0}#js=1#r=${eng.r ? 1 : 0}${SEP}gate#armed=${this.gate.snapshot().armed ? 1 : 0}${SEP}`);
  }

  private killCore(id: string): string {
    const c = this.cores.get(id);
    if (!c) return ctl(0, 'ERR', 'NO_SUCH_CORE', packShitCell(id));
    c.kill();
    this.cores.delete(id);
    return block('jit', `killed#${id}${SEP}`);
  }

  // --- ConPTY ---------------------------------------------------------------------------------
  private ptySpawn(args: string[], origin: string): string {
    const [sidCell = '', cmdCell = '', cwdCell = ''] = args;
    const sid = unpackShitCell(sidCell).replace(/[^\w.-]+/g, '-').slice(0, 32);
    if (!sid) return ctl(0, 'REJECT', 'missing_session_id');
    const existing = this.ptys.get(sid);
    if (existing) {
      // Re-attach: replay scrollback to everyone listening, no new process, no gate step.
      if (existing.scrollback) this.deps.emit(`pty.${sid}#${packShitCell(existing.scrollback.slice(-PTY_CHUNK))}${SEP}`);
      return `pty_started#${sid}#pid=${existing.proc.pid}#${existing.cols}#${existing.rows}#reattached${SEP}`;
    }
    const halt = this.spendGate('pty_spawn', origin);
    if (halt) return halt;
    const cmdLine = unpackShitCell(cmdCell).trim() || (process.platform === 'win32' ? 'pwsh.exe -NoLogo -NoProfile' : 'bash -l');
    const [file, ...argv] = splitCmd(cmdLine);
    let cwd = unpackShitCell(cwdCell).trim() || this.deps.repoRoot;
    if (!fs.existsSync(cwd)) cwd = this.deps.repoRoot;
    const proc = pty.spawn(file, argv, { name: 'xterm-256color', cols: 120, rows: 24, cwd, env: process.env as Record<string, string> });
    const s: PtySession = { id: sid, proc, cmd: cmdLine, cwd, cols: 120, rows: 24, scrollback: '', pendingOut: '', flushTimer: null, startedAt: Date.now() };
    this.ptys.set(sid, s);
    proc.onData((d) => {
      s.scrollback = (s.scrollback + d).slice(-PTY_SCROLLBACK);
      s.pendingOut += d;
      s.flushTimer ??= setTimeout(() => this.flushPty(s), 16);
    });
    proc.onExit(({ exitCode }) => {
      this.flushPty(s);
      if (this.ptys.get(sid) === s) this.ptys.delete(sid);
      this.deps.emit(`pty_stopped#${sid}#code=${exitCode}${SEP}`);
    });
    return `pty_started#${sid}#pid=${proc.pid}#120#24#${packShitCell(cwd)}${SEP}`;
  }

  private flushPty(s: PtySession): void {
    if (s.flushTimer) { clearTimeout(s.flushTimer); s.flushTimer = null; }
    const out = s.pendingOut;
    s.pendingOut = '';
    for (let i = 0; i < out.length; i += PTY_CHUNK) this.deps.emit(`pty.${s.id}#${packShitCell(out.slice(i, i + PTY_CHUNK))}${SEP}`);
  }

  private ptyIn(args: string[]): string {
    const s = this.ptys.get(args[0] ?? '');
    if (!s) return ctl(0, 'ERR', 'NO_SUCH_PTY', packShitCell(args[0] ?? ''), 'pty_spawn·first');
    s.proc.write(unpackShitCell(args.slice(1).join('#')));
    return '';
  }

  private ptyResize(args: string[]): string {
    const s = this.ptys.get(args[0] ?? '');
    if (!s) return '';
    const cols = Math.min(500, Math.max(10, Number(args[1]) || s.cols));
    const rows = Math.min(200, Math.max(4, Number(args[2]) || s.rows));
    if (cols !== s.cols || rows !== s.rows) { s.proc.resize(cols, rows); s.cols = cols; s.rows = rows; }
    return '';
  }

  private ptyStop(sid: string): string {
    const s = this.ptys.get(sid);
    if (!s) return `pty_stopped#${sid}#not_running${SEP}`;
    this.stopPty(s, 'pty_stop');
    return '';
  }

  private stopPty(s: PtySession, _why: string): void {
    this.ptys.delete(s.id);
    try { s.proc.kill(); } catch { /* already gone */ }
  }

  // --- ether culture --------------------------------------------------------------------------
  private loadEther(): void {
    for (const c of readRows(this.etherFile)) {
      if (c[0] === 'note_item' && c.length >= 7) {
        this.notes.push({ seq: Number(c[1]), ts: Number(c[2]), tag: c[3], target: unpackShitCell(c[4]), body: unpackShitCell(c[5]), by: unpackShitCell(c[6]) });
      } else if (c[0] === 'graph_edge' && c.length >= 8) {
        this.edges.push({ seq: Number(c[1]), ts: Number(c[2]), o: unpackShitCell(c[3]), s: unpackShitCell(c[4]), p: unpackShitCell(c[5]), rel: unpackShitCell(c[6]), by: unpackShitCell(c[7]) });
      }
    }
    this.noteSeq = Math.max(0, ...this.notes.map((n) => n.seq));
    this.edgeSeq = Math.max(0, ...this.edges.map((e) => e.seq));
    if (!fs.existsSync(this.etherFile)) fs.writeFileSync(this.etherFile, `$#!ether#6.9${SEP}\n`, 'utf8');
  }

  private noteRow(n: Note, root = 'note_item'): string {
    return `${root}#${n.seq}#${n.tag}#${packShitCell(n.target)}#${packShitCell(n.body)}${SEP}`;
  }

  private note(args: string[], origin: string): string {
    const [tag = 'got_stuck', targetCell = 'global', ...bodyCells] = args;
    if (!NOTE_TAGS.has(tag)) return ctl(0, 'REJECT', 'BAD_TAG', packShitCell(tag), [...NOTE_TAGS].join('|'));
    const body = unpackShitCell(bodyCells.join('#')).trim();
    if (!body) return ctl(0, 'REJECT', 'EMPTY_NOTE');
    const n: Note = { seq: ++this.noteSeq, ts: Math.floor(Date.now() / 1000), tag, target: unpackShitCell(targetCell), body, by: origin };
    this.notes.push(n);
    fs.appendFileSync(this.etherFile, `note_item#${n.seq}#${n.ts}#${tag}#${packShitCell(n.target)}#${packShitCell(body)}#${packShitCell(origin)}${SEP}\n`, 'utf8');
    const frame = block('notes', this.noteRow(n, 'note_ok'));
    this.deps.emit(frame);
    return frame;
  }

  private listNotes(args: string[]): string {
    const filter = args[0] ?? '';
    const limit = Math.min(200, Math.max(1, Number(args[1]) || 25));
    const rows = this.notes.filter((n) => !filter || n.tag === filter).slice(-limit).reverse().map((n) => this.noteRow(n)).join('');
    return block('notes', rows || `notes_empty#${filter || 'all'}${SEP}`);
  }

  private graphUp(args: string[], origin: string): string {
    const [o = '', s = '', p = '', rel = 'linked'] = args.map(unpackShitCell);
    if (!o.startsWith('O:') || !s.startsWith('S:') || !p.startsWith('P:')) return ctl(0, 'REJECT', 'edge_needs_O:_S:_P:');
    const e: Edge = { seq: ++this.edgeSeq, ts: Math.floor(Date.now() / 1000), o, s, p, rel, by: origin };
    this.edges.push(e);
    fs.appendFileSync(this.etherFile, `graph_edge#${e.seq}#${e.ts}#${packShitCell(o)}#${packShitCell(s)}#${packShitCell(p)}#${packShitCell(rel)}#${packShitCell(origin)}${SEP}\n`, 'utf8');
    this.deps.recordEdge(o, s, p.slice(2), origin, rel);
    return `graph_ok#${e.seq}#${packShitCell(o)}#${packShitCell(s)}#${packShitCell(p)}#${packShitCell(rel)}${SEP}`;
  }

  // --- proto chains ---------------------------------------------------------------------------
  private loadProtos(): void {
    for (const c of readRows(this.protoFile)) {
      if (c[0] === 'proto_item' && c.length >= 6) {
        this.protos.set(unpackShitCell(c[1]), { name: unpackShitCell(c[1]), pDomain: c[2], target: unpackShitCell(c[3]), argc: Number(c[4]) || 0, steps: c.slice(5).map(unpackShitCell) });
      }
    }
    if (this.protos.size === 0) {
      this.saveProto({ name: 'ax_hygiene_and_push', pDomain: 'ax_wire_core', target: 'EBINXV', argc: 1, steps: ['POST /api/ax/sanitize $1', 'GET /api/ax/conformance'] });
      this.saveProto({ name: 'grid_snapshot', pDomain: 'ax_wire_core', target: 'gMaulBM', argc: 0, steps: ['GET /api/ax/scopes', 'notes#got_stuck#5', 'diag#'] });
    }
  }

  private protoRow(p: Proto, root = 'proto_item'): string {
    return `${root}#${packShitCell(p.name)}#${p.pDomain}#${packShitCell(p.target)}#${p.argc}#${p.steps.map(packShitCell).join('#')}${SEP}`;
  }

  private saveProto(p: Proto): void {
    this.protos.set(p.name, p);
    fs.writeFileSync(this.protoFile, `$#!protos#6.9${SEP}\n${[...this.protos.values()].map((x) => this.protoRow(x)).join('\n')}\n`, 'utf8');
  }

  private protoDef(args: string[]): string {
    // proto_def#<name>#<pDomain>#<target>#<argc>#<step1>#<step2>...   (each step one packed cell)
    const [nameCell = '', pDomain = 'ax_wire_core', targetCell = '', argcCell = '0', ...stepCells] = args;
    const name = unpackShitCell(nameCell).trim();
    if (!/^[\w.-]{1,48}$/.test(name)) return ctl(0, 'REJECT', 'BAD_PROTO_NAME');
    const steps = stepCells.map(unpackShitCell).map((s) => s.trim()).filter(Boolean);
    if (steps.length === 0 || steps.length > 32) return ctl(0, 'REJECT', 'PROTO_NEEDS_1_TO_32_STEPS');
    const p: Proto = { name, pDomain, target: unpackShitCell(targetCell), argc: Math.max(0, Number(argcCell) || 0), steps };
    this.saveProto(p);
    return `proto_ok#${packShitCell(name)}#defined#steps=${steps.length}#argc=${p.argc}${SEP}`;
  }

  private protoList(): string {
    return block('protos', [...this.protos.values()].map((p) => this.protoRow(p)).join(''));
  }

  private async protoRun(args: string[], origin: string): Promise<string> {
    const name = unpackShitCell(args[0] ?? '');
    const p = this.protos.get(name);
    if (!p) return ctl(0, 'ERR', 'UNKNOWN_PROTO', packShitCell(name));
    const argv = args.slice(1).map(unpackShitCell);
    if (argv.length < p.argc) return ctl(0, 'REJECT', 'PROTO_ARGC', `need=${p.argc}`, `got=${argv.length}`);
    const bind = (s: string) => s.replace(/\$(\d+)/g, (m, i: string) => argv[Number(i) - 1] ?? m);
    const t0 = Date.now();
    const rows: string[] = [];
    let okCount = 0;
    for (let i = 0; i < p.steps.length; i++) {
      const step = bind(p.steps[i]);
      const r = await this.runStep(step, `${origin}>proto:${name}`);
      if (r.ok) okCount++;
      rows.push(`proto_step#${i + 1}#${r.ok ? 'ok' : 'err'}#${packShitCell(truncate(r.out, 480))}${SEP}`);
      if (!r.ok) break; // chains are deterministic: stop at the first failing step
    }
    const head = `proto_ok#${packShitCell(name)}#steps=${p.steps.length}#ok=${okCount}#ms=${Date.now() - t0}${SEP}`;
    return block('proto', head + rows.join(''));
  }

  private async runStep(step: string, origin: string): Promise<{ ok: boolean; out: string }> {
    const http = /^(GET|POST)\s+(\/\S*)(?:\s+([\s\S]+))?$/i.exec(step);
    if (http) {
      const [, method, urlPath, body] = http;
      if (!urlPath.startsWith('/api/ax/')) return { ok: false, out: 'proto HTTP steps may only call /api/ax/*' };
      const res = await fetch(this.deps.baseUrl() + urlPath, {
        method: method.toUpperCase(),
        ...(method.toUpperCase() === 'POST' ? { headers: { 'content-type': 'text/plain; charset=utf-8' }, body: body ?? '' } : {}),
      });
      const text = await res.text();
      return { ok: res.ok, out: `${res.status} ${text}` };
    }
    if (/^shit\s/.test(step)) {
      // Runs the repo CLI in a real shell: gated like any other execution.
      const halt = this.spendGate('proto_run:shit', origin);
      if (halt) return { ok: false, out: halt };
      return await this.runShitCli(splitCmd(step).slice(1));
    }
    if (/^[a-z_]+#/.test(step) || /^[a-z_]+$/.test(step)) {
      const out = await this.deps.route(step.endsWith(SEP) ? step : `${step}${SEP}`, origin);
      return { ok: !/(^|¤)ctl#0#(ERR|REJECT|HALT)#/.test(out), out };
    }
    return { ok: false, out: `unrecognised step: ${step}` };
  }

  private runShitCli(argv: string[]): Promise<{ ok: boolean; out: string }> {
    const exe = findExe(['pwsh', 'powershell']);
    if (!exe) return Promise.resolve({ ok: false, out: 'pwsh not found' });
    const script = path.join(this.deps.repoRoot, 'cli', 'shit.ps1');
    return new Promise((resolve) => {
      const p = spawn(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', script, ...argv], { cwd: this.deps.repoRoot, windowsHide: true });
      let out = '';
      const timer = setTimeout(() => { p.kill(); resolve({ ok: false, out: `${out}\ntimeout after 20 s` }); }, 20_000);
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (out += d));
      p.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, out: out.trim() || `exit ${code}` }); });
    });
  }

  private killEverything(): void {
    for (const s of this.ptys.values()) { try { s.proc.kill(); } catch { /* gone */ } }
    for (const c of this.cores.values()) c.kill();
  }
}

function verifyEd25519(pubHex: string, message: string, sigHex: string): boolean {
  try {
    const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(pubHex, 'hex')]);
    const key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(message, 'utf8'), key, Buffer.from(sigHex, 'hex'));
  } catch {
    return false;
  }
}
