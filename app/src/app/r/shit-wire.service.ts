// R-PLANE: Root Transport Orchestrator, Wire State & Loopback Validator
import { Injectable, OnDestroy, computed, signal } from '@angular/core';
import { compileVisualBeacon, type VisualBeaconFrame } from '../o/O';
import { packShitCell, unpackShitCell } from '../o/shit-pack.util';
import {
  validateProtocolPayload,
  type ProtocolValidationReport,
} from '../o/protocol-validator';
import { type CapabilityId } from '../o/aimcp.contracts';
import {
  AgentScopeRegistry,
  type AgentBinding,
  type OsprScopeEdge,
} from '../o/agent-scope';
import {
  HeadlessTableRouter,
  type ScourReport,
  type SignalRow,
  type SignalTableMeta,
} from '../o/headless-table-router';

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder('utf-8');

export interface ProjectedRow {
  readonly byteStart: number;
  readonly depth: number;
  readonly cells: readonly string[];
}

export interface PtyChunk {
  readonly sessionId: string;
  readonly data: string;
  readonly seq: number;
}

export interface TelemetryEntry {
  readonly id: number;
  readonly direction: 'IN' | 'OUT' | 'LOOPBACK';
  readonly timestamp: string;
  readonly frame: string;
  readonly valid: boolean;
  readonly summary: string;
}

@Injectable({ providedIn: 'root' })
export class ShitWireService implements OnDestroy {
  readonly wsConnected = signal<boolean>(false);
  readonly transportMode = signal<'live' | 'loopback'>('loopback');
  readonly reconnectAttempt = signal<number>(0);
  readonly lastExoSeq = signal<number>(1042);

  readonly wireBytes = signal<Uint8Array>(
    ENCODER.encode(
      '$shit#ver#!6.9\u00a4$shit#codec#storm#!6.9\u00a4hello#u2ax-looking-glass#6.9#stream#sub\u00a4' +
        'beacon#1042#1765241440#endo.lab#bytes=64#sha256=9f4a2e1b88c0d1f3a4e5b6c7d8e9f01234567890abcdef1234567890abcdef12\u00a4!'
    )
  );
  readonly legibleOutlook = signal<boolean>(false);
  readonly strictValidation = signal<boolean>(true);
  readonly activeCapability = signal<CapabilityId | null>(null);
  readonly ctlHistory = signal<readonly string[]>([]);
  readonly telemetryLog = signal<readonly TelemetryEntry[]>([]);
  private readonly scopeRegistry = new AgentScopeRegistry();
  private readonly tableRouter = new HeadlessTableRouter(this.scopeRegistry);
  readonly agentBindings = signal<readonly AgentBinding[]>(this.scopeRegistry.listBindings());
  readonly scopeEdges = signal<readonly OsprScopeEdge[]>(this.scopeRegistry.listEdges());
  readonly liveParamGrid = signal<Record<string, string>>(this.scopeRegistry.listGrid());
  readonly activeTableMeta = signal<SignalTableMeta>(this.tableRouter.getTableMeta());
  readonly signalTableRows = signal<readonly SignalRow[]>(this.tableRouter.readSortedRows());
  readonly availableTables = signal<readonly string[]>(this.tableRouter.listTableNames());
  readonly renderedTableWire = signal<string>(this.tableRouter.renderActiveTableWire());
  readonly unackedCount = computed<number>(
    () =>
      this.signalTableRows().filter(
        (r) => r.ackState !== 'ACKED' && r.loopMode !== 'muted' && r.status !== 'MUTED'
      ).length
  );
  readonly lastScourSummary = signal<string>('Idle — ready to scour un-ACKed tickets');
  readonly lastSpoolMeta = signal<{ filePath: string; bytes: number; sha256: string } | null>(null);
  readonly lastVisualSha256 = signal<string>('');
  readonly visualBeaconsSent = signal<number>(0);

  private ptySeq = 0;
  private logSeq = 0;
  private ctlSeq = 0;
  readonly ptyChunk = signal<PtyChunk | null>(null);
  readonly activePtySession = signal<string>('pwsh-ax');

  private static readonly MAX_OUTBOUND_QUEUE = 128;
  private readonly outboundQueue: string[] = [];
  readonly queuedCount = signal<number>(0);

  readonly rawWireText = computed(() => DECODER.decode(this.wireBytes()));

  readonly validationReport = computed<ProtocolValidationReport>(() =>
    validateProtocolPayload(this.rawWireText(), {
      strict: this.strictValidation(),
      capabilityId: this.activeCapability(),
    })
  );

  readonly projectedRows = computed<readonly ProjectedRow[]>(() => {
    const raw = this.rawWireText();
    const rows: ProjectedRow[] = [];
    let byteOffset = 0;

    for (const seg of raw.split('\u00a4')) {
      const clean = seg.replace(/[\r\n]/g, '');
      if (clean.length > 0) {
        let depth = 0;
        while (depth < clean.length && clean[depth] === '#') depth++;
        const cells = clean.slice(depth).split('#').map(unpackShitCell);
        rows.push({ byteStart: byteOffset, depth, cells });
      }
      byteOffset += ENCODER.encode(seg + '\u00a4').byteLength;
    }
    return rows;
  });

  private socket: WebSocket | null = null;
  private activeUrl = 'ws://127.0.0.1:24102';
  private manualClose = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private localAutoMode = false;

  private static readonly RADIO_VERBS: ReadonlySet<string> = new Set(['exo_since', 'exo_pull', 'throw']);
  private static readonly PEER_STATE_VERBS: ReadonlySet<string> = new Set([
    'agent_scope', 'agent_throttle', 'param_grid',
    'table_select', 'col_filter', 'weight_sort', 'assign', 'clip_trigger', 'ticket_ack', 'ticket_scour',
  ]);

  private static readonly BASE_DELAY_MS = 1000;
  private static readonly MAX_DELAY_MS = 16000;

  connectRadio(url = 'ws://127.0.0.1:24102', allowRetry = true): void {
    this.activeUrl = url;
    this.manualClose = !allowRetry;
    this.localAutoMode = false;
    this.clearReconnectTimer();
    this.openSocket();
  }

  disconnectRadio(): void {
    this.manualClose = true;
    this.clearReconnectTimer();
    this.socket?.close(1000, 'manual_disconnect');
    this.socket = null;
    this.wsConnected.set(false);
    this.transportMode.set('loopback');
  }

  clearOutboundQueue(): void {
    this.outboundQueue.length = 0;
    this.queuedCount.set(0);
  }

  private openSocket(): void {
    if (typeof WebSocket === 'undefined') {
      this.transportMode.set('loopback');
      return;
    }

    // Avoid browser console noise on hosted non-localhost previews unless user explicitly connects
    const isHostedPreview =
      typeof window !== 'undefined' &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1' &&
      this.activeUrl.includes('127.0.0.1');

    if (isHostedPreview && !this.localAutoMode) {
      this.wsConnected.set(false);
      this.transportMode.set('loopback');
      this.recordLog('LOOPBACK', '$#!u2ax#6.9\u00a4mode#loopback\u00a4!', 'Hosted preview active — deterministic local codec loopback enabled');
      return;
    }

    if (this.socket) {
      this.socket.onopen = null;
      this.socket.onclose = null;
      this.socket.onerror = null;
      this.socket.onmessage = null;
      try {
        this.socket.close();
      } catch {
        // Ignore already closed socket
      }
    }

    try {
      const ws = new WebSocket(this.activeUrl);
      ws.binaryType = 'arraybuffer';

      ws.onopen = () => {
        this.wsConnected.set(true);
        this.transportMode.set('live');
        this.reconnectAttempt.set(0);
        const checkpoint = this.lastExoSeq();
        ws.send(`exo_since#${checkpoint}#32\u00a4`);
        this.flushOutboundQueue(ws);
      };

      ws.onmessage = (ev: MessageEvent) => {
        const bytes =
          ev.data instanceof ArrayBuffer
            ? new Uint8Array(ev.data)
            : ENCODER.encode(String(ev.data));
        const text = DECODER.decode(bytes);
        this.handleIncomingSocketText(text, bytes);
      };

      ws.onerror = () => {
        this.transportMode.set('loopback');
      };

      ws.onclose = () => {
        this.wsConnected.set(false);
        this.transportMode.set('loopback');
        if (!this.manualClose && this.reconnectAttempt() < 3) {
          this.scheduleReconnect();
        }
      };

      this.socket = ws;
    } catch {
      this.wsConnected.set(false);
      this.transportMode.set('loopback');
    }
  }

  private flushOutboundQueue(ws: WebSocket): void {
    while (this.outboundQueue.length > 0 && ws.readyState === WebSocket.OPEN) {
      const nextFrame = this.outboundQueue.shift();
      if (nextFrame !== undefined) {
        ws.send(nextFrame);
      }
    }
    this.queuedCount.set(this.outboundQueue.length);
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const attempt = this.reconnectAttempt() + 1;
    this.reconnectAttempt.set(attempt);
    const expDelay = Math.min(
      ShitWireService.MAX_DELAY_MS,
      ShitWireService.BASE_DELAY_MS * Math.pow(2, attempt - 1)
    );
    this.reconnectTimer = setTimeout(() => {
      if (!this.manualClose) {
        this.openSocket();
      }
    }, expDelay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private handleIncomingSocketText(text: string, rawBytes: Uint8Array, source: 'IN' | 'LOOPBACK' = 'IN'): void {
    const clean = text.endsWith('\u00a4') ? text.slice(0, -1) : text;
    if (clean.startsWith('pty.')) {
      const hashIdx = clean.indexOf('#');
      if (hashIdx > 4) {
        const sessionId = clean.slice(4, hashIdx);
        const vtData = unpackShitCell(clean.slice(hashIdx + 1));
        this.ptyChunk.set({ sessionId, data: vtData, seq: ++this.ptySeq });
        this.recordLog(source, text, `ConPTY chunk -> pty.${sessionId} (${vtData.length} chars)`);
        return;
      }
    }

    for (const row of text.split('\u00a4')) {
      if (!row) continue;
      if (row.startsWith('beacon#') || row.startsWith('endo_tx#') || row.startsWith('endo_ptr#')) {
        const firstHash = row.indexOf('#');
        const secondHash = row.indexOf('#', firstHash + 1);
        const seqStr = secondHash > 0 ? row.slice(firstHash + 1, secondHash) : '';
        const parsedSeq = Number(seqStr);
        if (Number.isFinite(parsedSeq) && parsedSeq > this.lastExoSeq()) {
          this.lastExoSeq.set(parsedSeq);
        }
      }
    }

    // A scope/table frame relayed from another radio peer updates this console's param grid and table.
    if (source === 'IN' && ShitWireService.PEER_STATE_VERBS.has(text.split('#', 1)[0])) {
      const verb = text.split('#', 1)[0];
      if (verb === 'agent_scope' || verb === 'agent_throttle' || verb === 'param_grid') {
        this.scopeRegistry.dispatchFrame(text, 'radio-peer');
        this.syncStateFromRegistries();
      } else {
        const outcome = this.tableRouter.dispatchVerb(text, 'radio-peer');
        this.syncStateFromRegistries(outcome.tableWire);
      }
    }

    this.wireBytes.set(rawBytes);
    if (text.includes('ctl#') || text.startsWith('$#!ctl') || text.includes('seq=')) {
      this.ctlHistory.update((prev) => [text, ...prev].slice(0, 50));
    }
    const report = validateProtocolPayload(text, { strict: false });
    this.recordLog(source, text, `${report.rowCount} row(s) · ${report.canonicalUtf8Bytes} B`, report.valid);
  }

  ingestWire(wire: string): void {
    const normalized = wire.endsWith('\u00a4') || wire.endsWith('\u00a4!') ? wire : `${wire}\u00a4`;
    this.wireBytes.set(ENCODER.encode(normalized));
    const report = validateProtocolPayload(normalized, { strict: this.strictValidation() });
    this.recordLog('IN', normalized, `${report.rowCount} row(s) · ${report.canonicalUtf8Bytes} B`, report.valid);
  }

  emitVisualBeacon(frame: VisualBeaconFrame): string {
    this.lastVisualSha256.set(frame.sha256Hex);
    this.visualBeaconsSent.update((c) => c + 1);
    const jacket = compileVisualBeacon(frame);
    this.sendWire(jacket);
    return jacket;
  }

  sendWire(frame: string): void {
    const normalized = frame.endsWith('\u00a4') || frame.endsWith('\u00a4!') ? frame : `${frame}\u00a4`;
    const report = validateProtocolPayload(normalized, { strict: this.strictValidation() });
    this.recordLog('OUT', normalized, `${report.rowCount} row(s) · ${report.canonicalUtf8Bytes} B`, report.valid);

    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(normalized);
      // The radio hub answers radio verbs itself; everything else (scope/table state, ConPTY, JIT
      // cores, notes) still runs locally so the console keeps working while connected.
      if (!ShitWireService.RADIO_VERBS.has(normalized.split('#', 1)[0])) {
        this.simulateLoopbackResponse(normalized);
      }
      return;
    }

    if (this.outboundQueue.length >= ShitWireService.MAX_OUTBOUND_QUEUE) {
      this.outboundQueue.shift();
    }
    this.outboundQueue.push(normalized);
    this.queuedCount.set(this.outboundQueue.length);

    // Deterministic loopback simulation so every O-S-P-R control responds interactively offline
    this.simulateLoopbackResponse(normalized);
  }

  private simulateLoopbackResponse(frame: string): void {
    const clean = frame.replace(/\u00a4!?$/, '');
    const parts = clean.split('#');
    const verb = parts[0];
    let reply = '';

    if (verb === 'spool') {
      const eng = parts[1] || 'lua';
      const lbl = parts[2] || eng;
      const coreId = `${unpackShitCell(lbl).replace(/\s+/g, '-')}-${String(++this.ctlSeq).padStart(4, '0')}`;
      reply = `$#!jit#6.9\u00a4spooled#${coreId}#${eng}#ready\u00a4`;
    } else if (verb === 'kill') {
      reply = `$#!jit#6.9\u00a4killed#${parts[1] || ''}\u00a4`;
    } else if (verb === 'inject' || verb === 'exec' || verb === 'diag') {
      const cid = parts[1] || 'core-0001';
      const seq = ++this.ctlSeq;
      const dt = (180 + (seq * 73) % 920).toFixed(1);
      const mem = (12.4 + ((seq * 1.7) % 48)).toFixed(2);
      const ratio = (4.6 + ((seq * 0.35) % 2.4)).toFixed(2);
      const out = verb === 'diag' ? 'nominal_0_faults' : 'ok_evaluated_440_shift40=483.785_THz';
      reply = `$#!ctl#6.9\u00a4seq=${seq}#core=${cid}#eng=lua#sig=CONTINUE#flag=NOMINAL#dt_us=${dt}#mem_kb=${mem}#ratio=${ratio}#step=${seq}#${packShitCell(out)}\u00a4`;
    } else if (verb === 'preflight') {
      reply = `$#!ctl#6.9\u00a4PREFLIGHT_ARMED#${parts[1] || 'r1'}#${parts[2] || 'P:ax_wire_core'}\u00a4`;
    } else if (verb === 'fuck') {
      reply = `$#!ctl#6.9\u00a4HALT#fucked#${parts[1] || 'r1'}#${parts[2] || 'all'}\u00a4`;
    } else if (verb === 'exo_since') {
      const nextSeq = this.lastExoSeq() + 1;
      reply =
        `$#!exo#6.9\u00a4` +
        `beacon#${nextSeq}#1765241480#endo.lab#bytes=128#sha256=a1b2c3d4e5f60718293a4b5c6d7e8f901234567890abcdef1234567890abcdef\u00a4` +
        `beacon#${nextSeq + 1}#1765241495#exo.relay#bytes=256#sha256=f0e1d2c3b4a5968778695a4b3c2d1e0f1234567890abcdef1234567890abcdef\u00a4`;
    } else if (verb === 'exo_pull') {
      reply = `$#!exo#6.9\u00a4exo_data#${parts[1] || '1'}#${packShitCell('$shit#ver#!6.9\u00a4beacon#verified_sealed_payload\u00a4!')}\u00a4`;
    } else if (verb === 'throw') {
      reply = `endo_tx#${this.lastExoSeq() + 1}#${parts[2] || 'endo.lab'}#ok\u00a4`;
    } else if (verb === 'knob') {
      reply = `$#!ctl#6.9\u00a4knob_ack#${parts.slice(1).join('#')}\u00a4`;
    } else if (verb === 'pty_spawn') {
      const sid = parts[1] || 'pwsh-ax';
      reply = `pty.${sid}#${packShitCell(`\r\n[ConPTY:${sid}] session spawned\r\nPS> `)}\u00a4`;
    } else if (verb === 'pty_in') {
      const sid = parts[1] || 'pwsh-ax';
      const txt = unpackShitCell(parts[2] || '');
      const echo = txt === '\r' ? `\r\nPS> ` : txt;
      reply = `pty.${sid}#${packShitCell(echo)}\u00a4`;
    } else if (verb === 'note') {
      const seq = ++this.ctlSeq;
      reply = `$#!notes#6.9\u00a4note_ok#${seq}#${parts[1] || 'got_stuck'}#${parts[2] || 'node'}#${parts[3] || ''}\u00a4`;
    } else if (verb === 'notes') {
      const seq = ++this.ctlSeq;
      reply = `$#!notes#6.9\u00a4note_item#${seq}#im_perplexed#luacore#${packShitCell('Verify @<N>! byte length before UDP multicast throw')}\u00a4`;
    } else if (verb === 'graph_up') {
      reply = `graph_ok#${++this.ctlSeq}\u00a4`;
    } else if (verb === 'proto_def' || verb === 'proto_run') {
      reply = `proto_ok#${parts[1] || 'macro'}#0_tokens\u00a4`;
    } else if (verb === 'agent_scope' || verb === 'agent_throttle' || verb === 'param_grid') {
      const outcome = this.scopeRegistry.dispatchFrame(frame, 'u2ax-loopback');
      this.syncStateFromRegistries();
      if (outcome.routedCells) {
        for (const cell of outcome.routedCells) {
          if (cell.target === 'conpty' || cell.target === 'pwsh-ax') {
            this.ptyChunk.set({
              sessionId: 'pwsh-ax',
              data: `\r\n[param_grid -> ${cell.target}] ${cell.value}\r\nPS> `,
              seq: ++this.ptySeq,
            });
          }
        }
      }
      reply = outcome.broadcastFrame && outcome.broadcastFrame !== outcome.ackFrame
        ? `${outcome.broadcastFrame}${outcome.ackFrame}`
        : outcome.ackFrame;
    } else if (
      verb === 'table_select' ||
      verb === 'col_filter' ||
      verb === 'weight_sort' ||
      verb === 'assign' ||
      verb === 'clip_trigger' ||
      verb === 'ticket_ack' ||
      verb === 'ticket_scour'
    ) {
      const outcome = this.tableRouter.dispatchVerb(frame, 'u2ax-loopback');
      this.syncStateFromRegistries(outcome.tableWire);
      if (outcome.scourReport) {
        this.recordScourReport(outcome.scourReport);
      }
      reply = outcome.tableWire;
    } else if (clean.includes('visual_beacon#')) {
      const seg = clean
        .split('\u00a4')
        .find((s) => s.startsWith('visual_beacon#')) ?? '';
      const targetPart = seg.split('#').find((p) => p.startsWith('target=')) ?? 'target=TERESA';
      const shaPart = seg.split('#').find((p) => p.startsWith('sha256=')) ?? 'sha256=';
      const srcPart = seg.split('#').find((p) => p.startsWith('src=')) ?? 'src=camera';
      const target = targetPart.slice(7);
      const throttle = this.scopeRegistry.isThrottledNow(target);
      if (!throttle.throttled) {
        this.scopeRegistry.markDispatched(target);
        this.scopeRegistry.recordEdge(`O:visual:${srcPart.slice(4)}`, `S:${target}`, 'studio_dsp_96k', 'u2ax-loopback', shaPart.slice(0, 20));
        this.syncStateFromRegistries();
      }
      reply = throttle.throttled
        ? `ctl#0#HALT#THROTTLED:${packShitCell(throttle.reason ?? target)}\u00a4`
        : `$#!exo#6.9\u00a4visual_ok#${srcPart}#${targetPart}#${shaPart}\u00a4`;
    }

    if (reply) {
      this.handleIncomingSocketText(reply, ENCODER.encode(reply), 'LOOPBACK');
    }
  }

  private syncStateFromRegistries(tableWireOverride?: string): void {
    this.agentBindings.set(this.scopeRegistry.listBindings());
    this.scopeEdges.set(this.scopeRegistry.listEdges());
    this.liveParamGrid.set(this.scopeRegistry.listGrid());
    this.activeTableMeta.set(this.tableRouter.getTableMeta());
    this.signalTableRows.set(this.tableRouter.readSortedRows());
    this.availableTables.set(this.tableRouter.listTableNames());
    this.renderedTableWire.set(tableWireOverride ?? this.tableRouter.renderActiveTableWire());
  }

  private recordScourReport(report: ScourReport): void {
    this.lastScourSummary.set(
      `Scoured ${report.checkedCount} row(s): repeated=${report.repeatedIds.length} · throttled=${report.throttledIds.length} · acked=${report.ackedIds.length}`
    );
  }

  applyServerTablePayload(payload: {
    meta?: SignalTableMeta;
    rows?: readonly SignalRow[];
    tables?: readonly string[];
    bindings?: readonly AgentBinding[];
    liveParamGrid?: Record<string, string>;
    wire?: string;
    tableWire?: string;
    scourReport?: ScourReport;
    repeatedIds?: readonly string[];
    throttledIds?: readonly string[];
    ackedIds?: readonly string[];
    checkedCount?: number;
    spool?: { filePath: string; bytes: number; sha256: string };
  }): void {
    if (payload.bindings) {
      this.agentBindings.set(payload.bindings);
      for (const b of payload.bindings) {
        this.scopeRegistry.bind(b.agentId, b.pDomain, b.responsibility, b.coreBinding, b.throttlePct);
      }
    }
    if (payload.liveParamGrid) {
      this.liveParamGrid.set(payload.liveParamGrid);
    }
    if (payload.meta) {
      this.activeTableMeta.set(payload.meta);
    }
    if (payload.rows) {
      this.signalTableRows.set(payload.rows);
    }
    if (payload.tables) {
      this.availableTables.set(payload.tables);
    }
    const nextWire = payload.tableWire ?? payload.wire;
    if (nextWire) {
      this.renderedTableWire.set(nextWire);
    }
    if (payload.spool) {
      this.lastSpoolMeta.set(payload.spool);
    }
    if (payload.scourReport) {
      this.recordScourReport(payload.scourReport);
    } else if (typeof payload.checkedCount === 'number' && payload.repeatedIds) {
      this.lastScourSummary.set(
        `Scoured ${payload.checkedCount} row(s): repeated=${payload.repeatedIds.length} · throttled=${payload.throttledIds?.length ?? 0} · acked=${payload.ackedIds?.length ?? 0}`
      );
    }
  }

  private recordLog(
    direction: TelemetryEntry['direction'],
    frame: string,
    summary: string,
    valid = true
  ): void {
    const timestamp = new Date().toISOString().slice(11, 23);
    this.telemetryLog.update((prev) =>
      [{ id: ++this.logSeq, direction, timestamp, frame, valid, summary }, ...prev].slice(0, 60)
    );
  }

  toggleOutlook(): void {
    this.legibleOutlook.update((v) => !v);
  }

  ngOnDestroy(): void {
    this.disconnectRadio();
  }
}
