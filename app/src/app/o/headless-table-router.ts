// O-PLANE: Headless Single-Active-Table, Ticket ACK/Repeat Scour & Loop-Pedal Signal-Routing Engine
import { AgentScopeRegistry } from './agent-scope';
import { packShitCell, unpackShitCell } from './shit-pack.util';

export type LoopMode = 'one_shot' | 'loop' | 'overdub' | 'muted';
export type SignalStatus = 'QUEUED' | 'RUNNING' | 'DONE' | 'LOOPING' | 'MUTED';
export type AckState = 'PENDING' | 'ACKED' | 'RETRYING';
export type TableSortBy = 'assignee' | 'weight' | 'status' | 'id';

export interface SignalTableMeta {
  readonly tableName: string;
  readonly isActive: boolean;
  readonly visibleCols: string;
  readonly colWeights: string;
  readonly sortBy: TableSortBy;
}

export interface SignalRow {
  readonly tableName: string;
  readonly rowId: string;
  readonly assignee: string;
  readonly weight: number;
  readonly status: SignalStatus;
  readonly loopMode: LoopMode;
  readonly paramIn: string;
  readonly signalOut: string;
  readonly ackState: AckState;
  readonly attempts: number;
  readonly lastBroadcastTs: number;
  readonly updatedTs: number;
}

export interface ScourReport {
  readonly tableName: string;
  readonly checkedCount: number;
  readonly repeatedIds: readonly string[];
  readonly throttledIds: readonly string[];
  readonly ackedIds: readonly string[];
  readonly wire: string;
}

export interface TableDispatchOutcome {
  readonly handled: boolean;
  readonly valid: boolean;
  readonly tableWire: string;
  readonly meta: SignalTableMeta;
  readonly rows: readonly SignalRow[];
  readonly scourReport?: ScourReport;
  readonly error?: string;
}

const DEFAULT_COLS = 'id,assignee,weight,status,param_in,signal_out,loop_mode,ack,attempts';
const DEFAULT_WEIGHTS = 'weight=0.50,status=0.25,assignee=0.25';

export class HeadlessTableRouter {
  private readonly tables = new Map<string, SignalTableMeta>();
  private readonly rows = new Map<string, SignalRow[]>();

  constructor(private readonly agentScopes: AgentScopeRegistry) {
    const now = Math.floor(Date.now() / 1000);
    this.tables.set('ops_grid', {
      tableName: 'ops_grid',
      isActive: true,
      visibleCols: DEFAULT_COLS,
      colWeights: DEFAULT_WEIGHTS,
      sortBy: 'assignee',
    });
    this.tables.set('clip_deck', {
      tableName: 'clip_deck',
      isActive: false,
      visibleCols: DEFAULT_COLS,
      colWeights: 'weight=0.60,status=0.40',
      sortBy: 'weight',
    });

    this.rows.set('ops_grid', [
      {
        tableName: 'ops_grid',
        rowId: 'T-01',
        assignee: 'AMY',
        weight: 0.9,
        status: 'DONE',
        loopMode: 'one_shot',
        paramIn: 'verify_wire_6.9',
        signalOut: 'luacore:AMY:409B_clean',
        ackState: 'ACKED',
        attempts: 1,
        lastBroadcastTs: now,
        updatedTs: now,
      },
      {
        tableName: 'ops_grid',
        rowId: 'T-02',
        assignee: 'OLIVIA',
        weight: 0.75,
        status: 'LOOPING',
        loopMode: 'loop',
        paramIn: 'exo_since#1042#32',
        signalOut: 'endo_exo:OLIVIA:beacons=2',
        ackState: 'RETRYING',
        attempts: 2,
        lastBroadcastTs: now - 30,
        updatedTs: now,
      },
      {
        tableName: 'ops_grid',
        rowId: 'T-03',
        assignee: 'PENNY',
        weight: 0.95,
        status: 'QUEUED',
        loopMode: 'overdub',
        paramIn: '440*2^40',
        signalOut: 'pending',
        ackState: 'PENDING',
        attempts: 0,
        lastBroadcastTs: now - 60,
        updatedTs: now,
      },
      {
        tableName: 'ops_grid',
        rowId: 'T-04',
        assignee: 'TERESA',
        weight: 0.85,
        status: 'QUEUED',
        loopMode: 'one_shot',
        paramIn: 'octave_shift_THz',
        signalOut: 'pending',
        ackState: 'PENDING',
        attempts: 0,
        lastBroadcastTs: now - 45,
        updatedTs: now,
      },
      {
        tableName: 'ops_grid',
        rowId: 'T-05',
        assignee: 'CATI',
        weight: 0.78,
        status: 'QUEUED',
        loopMode: 'one_shot',
        paramIn: 'ospr_walk#p=thejacket',
        signalOut: 'pending',
        ackState: 'PENDING',
        attempts: 0,
        lastBroadcastTs: now - 20,
        updatedTs: now,
      },
      {
        tableName: 'ops_grid',
        rowId: 'T-06',
        assignee: 'SANNA',
        weight: 0.72,
        status: 'QUEUED',
        loopMode: 'loop',
        paramIn: 'synth_graph_weights',
        signalOut: 'pending',
        ackState: 'PENDING',
        attempts: 0,
        lastBroadcastTs: now - 15,
        updatedTs: now,
      },
    ]);

    this.rows.set('clip_deck', [
      {
        tableName: 'clip_deck',
        rowId: 'C-01',
        assignee: 'CATI',
        weight: 0.88,
        status: 'QUEUED',
        loopMode: 'overdub',
        paramIn: 'ospr_edge_sync',
        signalOut: 'pending',
        ackState: 'PENDING',
        attempts: 0,
        lastBroadcastTs: now,
        updatedTs: now,
      },
      {
        tableName: 'clip_deck',
        rowId: 'C-02',
        assignee: 'SANNA',
        weight: 0.72,
        status: 'QUEUED',
        loopMode: 'loop',
        paramIn: 'synth_graph_weights',
        signalOut: 'pending',
        ackState: 'PENDING',
        attempts: 0,
        lastBroadcastTs: now,
        updatedTs: now,
      },
    ]);
  }

  listTableNames(): readonly string[] {
    return Array.from(this.tables.keys());
  }

  getActiveTableName(): string {
    for (const meta of this.tables.values()) {
      if (meta.isActive) return meta.tableName;
    }
    return 'ops_grid';
  }

  getTableMeta(tableName?: string): SignalTableMeta {
    const name = tableName || this.getActiveTableName();
    return (
      this.tables.get(name) ?? {
        tableName: name,
        isActive: true,
        visibleCols: DEFAULT_COLS,
        colWeights: DEFAULT_WEIGHTS,
        sortBy: 'assignee',
      }
    );
  }

  readSortedRows(tableName?: string): readonly SignalRow[] {
    const meta = this.getTableMeta(tableName);
    const list = [...(this.rows.get(meta.tableName) ?? [])];
    const sortBy = meta.sortBy;

    list.sort((a, b) => {
      if (sortBy === 'weight') {
        return b.weight - a.weight || a.rowId.localeCompare(b.rowId);
      }
      if (sortBy === 'status') {
        return a.status.localeCompare(b.status) || b.weight - a.weight;
      }
      if (sortBy === 'id') {
        return a.rowId.localeCompare(b.rowId);
      }
      return (
        a.assignee.localeCompare(b.assignee) ||
        b.weight - a.weight ||
        a.rowId.localeCompare(b.rowId)
      );
    });
    return list;
  }

  selectTable(tableName: string): string {
    const target = tableName.trim() || 'ops_grid';
    for (const [key, meta] of this.tables.entries()) {
      this.tables.set(key, { ...meta, isActive: key === target });
    }
    if (!this.tables.has(target)) {
      this.tables.set(target, {
        tableName: target,
        isActive: true,
        visibleCols: DEFAULT_COLS,
        colWeights: DEFAULT_WEIGHTS,
        sortBy: 'assignee',
      });
      this.rows.set(target, []);
    }
    return this.renderActiveTableWire(target);
  }

  filterColumns(csvCols: string): string {
    const active = this.getActiveTableName();
    const prev = this.getTableMeta(active);
    const cleaned = csvCols
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .join(',');
    this.tables.set(active, {
      ...prev,
      visibleCols: cleaned || DEFAULT_COLS,
    });
    return this.renderActiveTableWire(active);
  }

  weightAndSort(weightsSpec: string, sortByRaw: string): string {
    const active = this.getActiveTableName();
    const prev = this.getTableMeta(active);
    const lower = sortByRaw.trim().toLowerCase();
    const sortBy: TableSortBy =
      lower === 'weight' || lower === 'status' || lower === 'id' ? lower : 'assignee';

    this.tables.set(active, {
      ...prev,
      colWeights: weightsSpec.trim() || prev.colWeights,
      sortBy,
    });
    return this.renderActiveTableWire(active);
  }

  assignRow(
    rowId: string,
    assignee: string,
    weight?: number,
    paramIn?: string,
    loopMode?: LoopMode
  ): string {
    const active = this.getActiveTableName();
    const list = [...(this.rows.get(active) ?? [])];
    const idx = list.findIndex((r) => r.rowId === rowId);
    const existing = idx >= 0 ? list[idx] : undefined;
    const now = Math.floor(Date.now() / 1000);

    const updated: SignalRow = {
      tableName: active,
      rowId,
      assignee: assignee.trim() || existing?.assignee || 'AMY',
      weight:
        typeof weight === 'number' && Number.isFinite(weight)
          ? Math.max(0, Math.min(1, weight))
          : existing?.weight ?? 0.8,
      status: existing?.status ?? 'QUEUED',
      loopMode: loopMode ?? existing?.loopMode ?? 'one_shot',
      paramIn: paramIn !== undefined ? paramIn : existing?.paramIn ?? 'noop',
      signalOut: existing?.signalOut ?? 'pending',
      ackState: existing?.ackState ?? 'PENDING',
      attempts: existing?.attempts ?? 0,
      lastBroadcastTs: existing?.lastBroadcastTs ?? now,
      updatedTs: now,
    };

    if (idx >= 0) list[idx] = updated;
    else list.push(updated);
    this.rows.set(active, list);
    return this.renderActiveTableWire(active);
  }

  ackTicket(rowId: string): { ok: boolean; wire: string; error?: string } {
    const active = this.getActiveTableName();
    const list = [...(this.rows.get(active) ?? [])];
    const idx = list.findIndex((r) => r.rowId === rowId);
    if (idx < 0) {
      return {
        ok: false,
        wire: `ctl#0#HALT#ROW_NOT_FOUND:${packShitCell(rowId)}\u00a4`,
        error: `Row '${rowId}' not found in ${active}`,
      };
    }

    const row = list[idx];
    const now = Math.floor(Date.now() / 1000);
    list[idx] = {
      ...row,
      ackState: 'ACKED',
      status: row.loopMode === 'loop' ? 'LOOPING' : 'DONE',
      updatedTs: now,
    };
    this.rows.set(active, list);
    return { ok: true, wire: this.renderActiveTableWire(active) };
  }

  triggerClip(
    sessionId: string,
    rowId: string,
    overrideLoopMode?: string
  ): { ok: boolean; wire: string; error?: string } {
    const active = this.getActiveTableName();
    const list = [...(this.rows.get(active) ?? [])];
    const idx = list.findIndex((r) => r.rowId === rowId);
    if (idx < 0) {
      const errWire = `ctl#0#HALT#ROW_NOT_FOUND:${packShitCell(rowId)}\u00a4`;
      return { ok: false, wire: errWire, error: `Row '${rowId}' not found in ${active}` };
    }

    const row = list[idx];
    const rawMode = (overrideLoopMode || row.loopMode).trim().toLowerCase();
    const mode: LoopMode =
      rawMode === 'loop' || rawMode === 'overdub' || rawMode === 'muted' ? rawMode : 'one_shot';
    const now = Math.floor(Date.now() / 1000);

    if (mode === 'muted') {
      list[idx] = { ...row, status: 'MUTED', loopMode: 'muted', updatedTs: now };
      this.rows.set(active, list);
      return { ok: true, wire: this.renderActiveTableWire(active) };
    }

    const throttleCheck = this.agentScopes.isThrottledNow(row.assignee);
    if (throttleCheck.throttled) {
      list[idx] = {
        ...row,
        status: 'QUEUED',
        loopMode: mode,
        ackState: 'RETRYING',
        signalOut: throttleCheck.reason ?? 'throttled',
        updatedTs: now,
      };
      this.rows.set(active, list);
      return {
        ok: true,
        wire: this.renderActiveTableWire(active),
        error: throttleCheck.reason,
      };
    }

    const effectiveInput =
      mode === 'overdub' && row.signalOut !== 'pending' && !row.signalOut.includes('throttled')
        ? `${row.paramIn}|prev=${row.signalOut}`
        : row.paramIn;

    const binding = this.agentScopes.tryGet(row.assignee);
    const targetCore = binding?.coreBinding ?? 'luacore';
    const gridFrame = `param_grid#${row.rowId}=${packShitCell(effectiveInput)}@${row.assignee}\u00a4`;
    this.agentScopes.dispatchFrame(gridFrame, sessionId);

    const generatedSignal = this.evaluateSignal(targetCore, row.assignee, effectiveInput);
    const nextStatus: SignalStatus = mode === 'loop' ? 'LOOPING' : 'DONE';

    list[idx] = {
      ...row,
      status: nextStatus,
      loopMode: mode,
      signalOut: generatedSignal,
      ackState: mode === 'loop' ? 'RETRYING' : 'ACKED',
      attempts: row.attempts + 1,
      lastBroadcastTs: now,
      updatedTs: now,
    };
    this.rows.set(active, list);
    return { ok: true, wire: this.renderActiveTableWire(active) };
  }

  /**
   * Scours all rows in the active table; repeats/re-broadcasts any ticket whose ackState != ACKED
   * and is not muted, honoring each deployed agent's individual throttlePct.
   */
  scourUnackedTickets(sessionId = 'ax-scour'): ScourReport {
    const active = this.getActiveTableName();
    const list = [...(this.rows.get(active) ?? [])];
    const now = Math.floor(Date.now() / 1000);
    const repeatedIds: string[] = [];
    const throttledIds: string[] = [];
    const ackedIds: string[] = [];

    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (r.ackState === 'ACKED') {
        ackedIds.push(r.rowId);
        continue;
      }
      if (r.loopMode === 'muted' || r.status === 'MUTED') {
        continue;
      }

      const throttleCheck = this.agentScopes.isThrottledNow(r.assignee);
      if (throttleCheck.throttled) {
        throttledIds.push(r.rowId);
        list[i] = {
          ...r,
          ackState: 'RETRYING',
          signalOut: throttleCheck.reason ?? 'throttled',
          updatedTs: now,
        };
        continue;
      }

      const binding = this.agentScopes.tryGet(r.assignee);
      const targetCore = binding?.coreBinding ?? 'luacore';
      const gridFrame = `param_grid#${r.rowId}=${packShitCell(r.paramIn)}@${r.assignee}\u00a4`;
      this.agentScopes.dispatchFrame(gridFrame, sessionId);
      const out = this.evaluateSignal(targetCore, r.assignee, r.paramIn);

      repeatedIds.push(r.rowId);
      list[i] = {
        ...r,
        status: r.loopMode === 'loop' ? 'LOOPING' : 'RUNNING',
        ackState: 'RETRYING',
        attempts: r.attempts + 1,
        signalOut: `${out}#retry=${r.attempts + 1}`,
        lastBroadcastTs: now,
        updatedTs: now,
      };
    }

    this.rows.set(active, list);
    return {
      tableName: active,
      checkedCount: list.length,
      repeatedIds,
      throttledIds,
      ackedIds,
      wire: this.renderActiveTableWire(active),
    };
  }

  private evaluateSignal(core: string, assignee: string, input: string): string {
    if (input.includes('440*2^40')) {
      return `${core}:${assignee}:483.785_THz`;
    }
    const compact = input.length > 26 ? `${input.slice(0, 26)}...` : input;
    return `${core}:${assignee}:ok(${compact})`;
  }

  renderActiveTableWire(tableName?: string): string {
    const active = tableName || this.getActiveTableName();
    const meta = this.getTableMeta(active);
    const sorted = this.readSortedRows(active);
    const cols = meta.visibleCols
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    const activeCols =
      cols.length > 0
        ? cols
        : ['id', 'assignee', 'weight', 'status', 'param_in', 'signal_out', 'loop_mode', 'ack', 'attempts'];

    const lines: string[] = [
      '$#!table#6.9',
      `meta#table=${packShitCell(active)}#active=1#sort_by=${meta.sortBy}#visible_cols=${activeCols.join(',')}`,
      `weights#${meta.colWeights}`,
      activeCols.join('#'),
    ];

    for (const r of sorted) {
      const projected = activeCols.map((col) => {
        switch (col.toLowerCase()) {
          case 'id':
            return packShitCell(r.rowId);
          case 'assignee':
            return packShitCell(r.assignee);
          case 'weight':
            return r.weight.toFixed(2);
          case 'status':
            return packShitCell(r.status);
          case 'loop_mode':
            return packShitCell(r.loopMode);
          case 'param_in':
            return packShitCell(r.paramIn);
          case 'signal_out':
            return packShitCell(r.signalOut);
          case 'ack':
            return packShitCell(r.ackState);
          case 'attempts':
            return String(r.attempts);
          default:
            return '-';
        }
      });
      lines.push(projected.join('#'));
    }

    return `${lines.join('\u00a4')}\u00a4!\u00a4`;
  }

  /**
   * Serializes every signal_table definition and every signal_row across all tables
   * as canonical $#!-delimited SHIT rows for x86 binary / terminal / savefile persistence.
   */
  serializeAllToShit(): string {
    const lines: string[] = ['$#!shitshow_spool#6.9'];
    for (const meta of this.tables.values()) {
      lines.push(
        `tbl_meta#${packShitCell(meta.tableName)}#${meta.isActive ? 1 : 0}#${meta.sortBy}#${meta.visibleCols}#${packShitCell(meta.colWeights)}`
      );
      for (const r of this.rows.get(meta.tableName) ?? []) {
        lines.push(
          `tbl_row#${packShitCell(r.tableName)}#${packShitCell(r.rowId)}#${packShitCell(r.assignee)}#${r.weight.toFixed(2)}#${r.status}#${r.loopMode}#${r.ackState}#${r.attempts}#${r.lastBroadcastTs}#${packShitCell(r.paramIn)}#${packShitCell(r.signalOut)}`
        );
      }
    }
    lines.push('!');
    return `${lines.join('\u00a4')}\n`;
  }

  restoreAllFromShit(raw: string): void {
    const loadedTables = new Map<string, SignalTableMeta>();
    const loadedRows = new Map<string, SignalRow[]>();

    for (const seg of raw.split('\u00a4')) {
      const clean = seg.replace(/[\r\n]/g, '');
      if (!clean || clean.startsWith('$') || clean === '!') continue;
      const cells = clean.split('#');
      if (cells[0] === 'tbl_meta' && cells.length >= 6) {
        const tableName = unpackShitCell(cells[1]);
        const isActive = cells[2] === '1';
        const sortByRaw = cells[3] as TableSortBy;
        const visibleCols = cells[4] || DEFAULT_COLS;
        const colWeights = unpackShitCell(cells.slice(5).join('#')) || DEFAULT_WEIGHTS;
        loadedTables.set(tableName, {
          tableName,
          isActive,
          sortBy: sortByRaw === 'weight' || sortByRaw === 'status' || sortByRaw === 'id' ? sortByRaw : 'assignee',
          visibleCols,
          colWeights,
        });
        if (!loadedRows.has(tableName)) loadedRows.set(tableName, []);
      } else if (cells[0] === 'tbl_row' && cells.length >= 12) {
        const tableName = unpackShitCell(cells[1]);
        const rowId = unpackShitCell(cells[2]);
        const assignee = unpackShitCell(cells[3]);
        const weight = Number(cells[4]) || 0.5;
        const status = (cells[5] as SignalStatus) || 'QUEUED';
        const loopMode = (cells[6] as LoopMode) || 'one_shot';
        const ackState = (cells[7] as AckState) || 'PENDING';
        const attempts = Number(cells[8]) || 0;
        const lastBroadcastTs = Number(cells[9]) || Math.floor(Date.now() / 1000);
        const paramIn = unpackShitCell(cells[10]);
        const signalOut = unpackShitCell(cells.slice(11).join('#'));
        const list = loadedRows.get(tableName) ?? [];
        list.push({
          tableName,
          rowId,
          assignee,
          weight,
          status,
          loopMode,
          ackState,
          attempts,
          lastBroadcastTs,
          paramIn,
          signalOut,
          updatedTs: lastBroadcastTs,
        });
        loadedRows.set(tableName, list);
      }
    }

    if (loadedTables.size > 0) {
      this.tables.clear();
      this.rows.clear();
      for (const [k, v] of loadedTables.entries()) this.tables.set(k, v);
      for (const [k, v] of loadedRows.entries()) this.rows.set(k, v);
    }
  }

  dispatchVerb(frame: string, sessionId = 'u2ax-table'): TableDispatchOutcome {
    const clean = frame.replace(/\r?\n/g, '').replace(/\u00a4!?$/, '');
    const cells = clean.split('#');
    const verb = cells[0];

    if (verb === 'table_select' && cells.length >= 2) {
      const wire = this.selectTable(cells[1]);
      return {
        handled: true,
        valid: true,
        tableWire: wire,
        meta: this.getTableMeta(),
        rows: this.readSortedRows(),
      };
    }

    if (verb === 'col_filter' && cells.length >= 2) {
      const wire = this.filterColumns(cells[1]);
      return {
        handled: true,
        valid: true,
        tableWire: wire,
        meta: this.getTableMeta(),
        rows: this.readSortedRows(),
      };
    }

    if (verb === 'weight_sort' && cells.length >= 2) {
      const weights = cells[1].trim();
      const sortBy = cells.length >= 3 ? cells[2].trim() : 'assignee';
      const wire = this.weightAndSort(weights, sortBy);
      return {
        handled: true,
        valid: true,
        tableWire: wire,
        meta: this.getTableMeta(),
        rows: this.readSortedRows(),
      };
    }

    if (verb === 'assign' && cells.length >= 3) {
      const rowId = cells[1].trim();
      const assignee = cells[2].trim();
      let weight: number | undefined;
      let paramIn: string | undefined;
      let loopMode: LoopMode | undefined;

      for (let i = 3; i < cells.length; i++) {
        if (/^weight=/i.test(cells[i])) {
          const parsed = Number(cells[i].slice(7));
          if (Number.isFinite(parsed)) weight = parsed;
        } else if (/^param_in=/i.test(cells[i])) {
          paramIn = unpackShitCell(cells[i].slice(9));
        } else if (/^loop=/i.test(cells[i])) {
          const raw = cells[i].slice(5).trim().toLowerCase();
          if (raw === 'one_shot' || raw === 'loop' || raw === 'overdub' || raw === 'muted') {
            loopMode = raw;
          }
        }
      }

      const wire = this.assignRow(rowId, assignee, weight, paramIn, loopMode);
      return {
        handled: true,
        valid: true,
        tableWire: wire,
        meta: this.getTableMeta(),
        rows: this.readSortedRows(),
      };
    }

    if (verb === 'clip_trigger' && cells.length >= 2) {
      const rowId = cells[1].trim();
      const overrideMode = cells.length >= 3 ? cells[2].trim() : undefined;
      const result = this.triggerClip(sessionId, rowId, overrideMode);
      return {
        handled: true,
        valid: result.ok,
        tableWire: result.wire,
        meta: this.getTableMeta(),
        rows: this.readSortedRows(),
        error: result.error,
      };
    }

    if (verb === 'ticket_ack' && cells.length >= 2) {
      const result = this.ackTicket(cells[1].trim());
      return {
        handled: true,
        valid: result.ok,
        tableWire: result.wire,
        meta: this.getTableMeta(),
        rows: this.readSortedRows(),
        error: result.error,
      };
    }

    if (verb === 'ticket_scour') {
      const report = this.scourUnackedTickets(sessionId);
      return {
        handled: true,
        valid: true,
        tableWire: report.wire,
        meta: this.getTableMeta(),
        rows: this.readSortedRows(),
        scourReport: report,
      };
    }

    return {
      handled: false,
      valid: false,
      tableWire: '',
      meta: this.getTableMeta(),
      rows: this.readSortedRows(),
    };
  }
}
