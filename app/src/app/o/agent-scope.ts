// O-PLANE: Isomorphic AgentScopeRegistry, Per-Agent Throttling & param_grid# Dispatcher
import { packShitCell, unpackShitCell } from './shit-pack.util';

export const KNOWN_P_DOMAINS: readonly string[] = [
  'ax_wire_core',
  'thejacket_osp_fabric',
  'studio_dsp_96k',
];

export interface AgentBinding {
  readonly agentId: string;
  readonly pDomain: string;
  readonly responsibility: string;
  readonly coreBinding: string;
  readonly throttlePct: number; // 0 = halted, 1..99 = rate-limited, 100 = full throughput
  readonly cooldownMs: number;
  readonly lastDispatchedTs: number;
  readonly updatedUnixTs: number;
}

export interface OsprScopeEdge {
  readonly rId: number;
  readonly oHash: string;
  readonly sNode: string;
  readonly pDomain: string;
  readonly authorUser: string;
  readonly wireRel: string;
}

export interface DispatchOutcome {
  readonly handled: boolean;
  readonly valid: boolean;
  readonly ackFrame: string;
  readonly broadcastFrame?: string;
  readonly binding?: AgentBinding;
  readonly edge?: OsprScopeEdge;
  readonly routedCells?: ReadonlyArray<{ key: string; target: string; value: string; throttled?: boolean }>;
}

const DEFAULT_FLEET: ReadonlyArray<
  Omit<AgentBinding, 'updatedUnixTs' | 'cooldownMs' | 'lastDispatchedTs'>
> = [
  { agentId: 'AMY', pDomain: 'ax_wire_core', responsibility: 'argon_wire_guard', coreBinding: 'luacore', throttlePct: 100 },
  { agentId: 'CATI', pDomain: 'thejacket_osp_fabric', responsibility: 'carbon_osp_fabric', coreBinding: 'luacore', throttlePct: 100 },
  { agentId: 'PENNY', pDomain: 'studio_dsp_96k', responsibility: 'hydrogen_dsp_96k', coreBinding: 'rcore', throttlePct: 100 },
  { agentId: 'OLIVIA', pDomain: 'ax_wire_core', responsibility: 'exo_relay_router', coreBinding: 'endo_exo', throttlePct: 100 },
  { agentId: 'SANNA', pDomain: 'thejacket_osp_fabric', responsibility: 'synth_graph_walker', coreBinding: 'rcore', throttlePct: 100 },
  { agentId: 'TERESA', pDomain: 'studio_dsp_96k', responsibility: 'terahertz_octave_sim', coreBinding: 'gpucore', throttlePct: 100 },
];

export function computeCooldownMs(throttlePct: number): number {
  const clamped = Math.max(0, Math.min(100, Math.round(throttlePct)));
  if (clamped === 0) return -1; // halted
  if (clamped >= 100) return 0;
  return Math.round((100 - clamped) * 50); // 1% -> 4950ms cooldown, 50% -> 2500ms, 90% -> 500ms
}

export class AgentScopeRegistry {
  private readonly bindings = new Map<string, AgentBinding>();
  private readonly liveParamGrid = new Map<string, string>();
  private readonly graphEdges: OsprScopeEdge[] = [];
  private rIdSeq = 0;

  constructor() {
    const now = Math.floor(Date.now() / 1000);
    for (const seed of DEFAULT_FLEET) {
      this.bindings.set(seed.agentId.toUpperCase(), {
        ...seed,
        cooldownMs: computeCooldownMs(seed.throttlePct),
        lastDispatchedTs: 0,
        updatedUnixTs: now,
      });
    }
  }

  private resolveDefaultCore(agentId: string, pDomain: string): string {
    const lower = agentId.toLowerCase();
    if (lower.startsWith('pwsh') || lower.endsWith('-cli')) {
      return 'conpty';
    }
    if (lower.startsWith('r-') || pDomain.toLowerCase() === 'studio_dsp_96k') {
      return 'rcore';
    }
    return 'luacore';
  }

  listBindings(): readonly AgentBinding[] {
    return Array.from(this.bindings.values());
  }

  listGrid(): Record<string, string> {
    return Object.fromEntries(this.liveParamGrid.entries());
  }

  listEdges(): readonly OsprScopeEdge[] {
    return [...this.graphEdges];
  }

  tryGet(agentId: string): AgentBinding | undefined {
    return this.bindings.get(agentId.trim().toUpperCase());
  }

  bind(
    agentId: string,
    pDomain: string,
    responsibility: string,
    explicitCore?: string,
    throttlePct?: number
  ): AgentBinding {
    const normalizedId = agentId.trim();
    const existing = this.tryGet(normalizedId);
    const core =
      explicitCore && explicitCore.trim().length > 0
        ? explicitCore.trim()
        : existing
          ? existing.coreBinding
          : this.resolveDefaultCore(normalizedId, pDomain);
    const pct =
      typeof throttlePct === 'number' && Number.isFinite(throttlePct)
        ? Math.max(0, Math.min(100, Math.round(throttlePct)))
        : existing?.throttlePct ?? 100;

    const binding: AgentBinding = {
      agentId: normalizedId,
      pDomain,
      responsibility,
      coreBinding: core,
      throttlePct: pct,
      cooldownMs: computeCooldownMs(pct),
      lastDispatchedTs: existing?.lastDispatchedTs ?? 0,
      updatedUnixTs: Math.floor(Date.now() / 1000),
    };
    this.bindings.set(normalizedId.toUpperCase(), binding);
    return binding;
  }

  setThrottle(agentId: string, pctRaw: number): AgentBinding {
    const normalizedId = agentId.trim();
    const existing = this.tryGet(normalizedId);
    const pct = Math.max(0, Math.min(100, Math.round(pctRaw)));
    const cooldownMs = computeCooldownMs(pct);
    const now = Math.floor(Date.now() / 1000);

    const updated: AgentBinding = existing
      ? { ...existing, throttlePct: pct, cooldownMs, updatedUnixTs: now }
      : {
          agentId: normalizedId,
          pDomain: 'ax_wire_core',
          responsibility: 'custom_worker',
          coreBinding: this.resolveDefaultCore(normalizedId, 'ax_wire_core'),
          throttlePct: pct,
          cooldownMs,
          lastDispatchedTs: 0,
          updatedUnixTs: now,
        };

    this.bindings.set(normalizedId.toUpperCase(), updated);
    return updated;
  }

  markDispatched(agentId: string): void {
    const existing = this.tryGet(agentId);
    if (!existing) return;
    this.bindings.set(existing.agentId.toUpperCase(), {
      ...existing,
      lastDispatchedTs: Date.now(),
    });
  }

  isThrottledNow(agentId: string): { throttled: boolean; reason?: string } {
    const binding = this.tryGet(agentId);
    if (!binding) return { throttled: false };
    if (binding.throttlePct <= 0) {
      return { throttled: true, reason: `${binding.agentId} halted (0% throttle)` };
    }
    if (binding.cooldownMs > 0 && binding.lastDispatchedTs > 0) {
      const elapsed = Date.now() - binding.lastDispatchedTs;
      if (elapsed < binding.cooldownMs) {
        return {
          throttled: true,
          reason: `${binding.agentId} cooling (${binding.throttlePct}% · ${binding.cooldownMs - elapsed}ms left)`,
        };
      }
    }
    return { throttled: false };
  }

  recordEdge(oHash: string, sNode: string, pDomain: string, authorUser: string, wireRel: string): OsprScopeEdge {
    const edge: OsprScopeEdge = {
      rId: ++this.rIdSeq,
      oHash,
      sNode,
      pDomain,
      authorUser,
      wireRel,
    };
    this.graphEdges.unshift(edge);
    if (this.graphEdges.length > 64) {
      this.graphEdges.length = 64;
    }
    return edge;
  }

  serializeToShit(): string {
    const lines: string[] = ['$#!scopes#6.9'];
    for (const b of this.bindings.values()) {
      lines.push(
        `scope_entry#${packShitCell(b.agentId)}#P:${b.pDomain}#core=${b.coreBinding}#throttle=${b.throttlePct}#resp=${packShitCell(b.responsibility)}`
      );
    }
    for (const [k, v] of this.liveParamGrid.entries()) {
      const atIdx = k.lastIndexOf('@');
      if (atIdx > 0) {
        lines.push(`grid_cell#${k.slice(0, atIdx)}=${packShitCell(v)}@${k.slice(atIdx + 1)}`);
      }
    }
    return `${lines.join('\u00a4')}\u00a4!`;
  }

  restoreFromShit(raw: string): void {
    for (const row of raw.split('\u00a4')) {
      const clean = row.replace(/[\r\n]/g, '');
      if (!clean || clean.startsWith('$') || clean === '!') continue;
      const cells = clean.split('#');
      if (cells[0] === 'scope_entry' && cells.length >= 6) {
        const agentId = unpackShitCell(cells[1]);
        const dom = cells[2].replace(/^P:/i, '');
        const core = cells[3].replace(/^core=/i, '');
        const throttle = Number(cells[4].replace(/^throttle=/i, ''));
        const resp = unpackShitCell(cells.slice(5).join('#').replace(/^resp=/i, ''));
        this.bind(agentId, dom, resp, core, Number.isFinite(throttle) ? throttle : 100);
      } else if (cells[0] === 'grid_cell' && cells.length >= 2) {
        const token = cells.slice(1).join('#');
        const eqIdx = token.indexOf('=');
        const atIdx = token.lastIndexOf('@');
        if (eqIdx > 0 && atIdx > eqIdx) {
          const key = token.slice(0, eqIdx).trim();
          const val = unpackShitCell(token.slice(eqIdx + 1, atIdx));
          const worker = token.slice(atIdx + 1).trim();
          this.liveParamGrid.set(`${key}@${worker}`, val);
        }
      }
    }
  }

  dispatchFrame(frame: string, sessionId = 'u2ax-console'): DispatchOutcome {
    const clean = frame.replace(/\r?\n/g, '').replace(/\u00a4!?$/, '');
    if (clean.startsWith('$#!r') || clean.startsWith('$#!console')) {
      return { handled: true, valid: true, ackFrame: '' };
    }

    const cells = clean.split('#');
    const verb = cells[0];

    if (verb === 'agent_throttle' && cells.length >= 3) {
      const agentId = cells[1].trim();
      const pct = Number(cells[2]);
      if (!agentId || !Number.isFinite(pct)) {
        return {
          handled: true,
          valid: false,
          ackFrame: `ctl#0#HALT#INVALID_THROTTLE:${packShitCell(frame)}\u00a4`,
        };
      }
      const binding = this.setThrottle(agentId, pct);
      const edge = this.recordEdge(
        `O:agent:${binding.agentId}`,
        `S:${binding.coreBinding}`,
        binding.pDomain,
        sessionId,
        `throttle=${binding.throttlePct}%`
      );
      const ackFrame = `throttle_ok#${binding.agentId}#pct=${binding.throttlePct}#cooldown_ms=${binding.cooldownMs}\u00a4`;
      return {
        handled: true,
        valid: true,
        ackFrame,
        broadcastFrame: ackFrame,
        binding,
        edge,
      };
    }

    if (verb === 'agent_scope' && cells.length >= 4) {
      const agentId = cells[1].trim();
      const rawDom = cells[2].trim();
      const pDomain = /^P:/i.test(rawDom) ? rawDom.slice(2).trim() : rawDom;
      const respRaw = /^resp=/i.test(cells[3]) ? cells[3].slice(5) : cells[3];
      const responsibility = unpackShitCell(respRaw);

      let explicitCore: string | undefined;
      let throttlePct: number | undefined;
      for (let i = 4; i < cells.length; i++) {
        if (/^core=/i.test(cells[i])) explicitCore = cells[i].slice(5).trim();
        else if (/^throttle=/i.test(cells[i])) {
          const parsed = Number(cells[i].slice(9));
          if (Number.isFinite(parsed)) throttlePct = parsed;
        }
      }

      if (!KNOWN_P_DOMAINS.includes(pDomain)) {
        return {
          handled: true,
          valid: false,
          ackFrame: `ctl#0#HALT#UNKNOWN_P_DOMAIN:${packShitCell(pDomain)}\u00a4`,
        };
      }

      const binding = this.bind(agentId, pDomain, responsibility, explicitCore, throttlePct);
      const edge = this.recordEdge(
        `O:agent:${binding.agentId}`,
        `S:${binding.coreBinding}`,
        binding.pDomain,
        sessionId,
        `resp=${binding.responsibility}`
      );
      const ackFrame = `scope_ok#${edge.rId}#${binding.agentId}#P:${binding.pDomain}#core=${binding.coreBinding}#throttle=${binding.throttlePct}#resp=${packShitCell(binding.responsibility)}\u00a4`;
      return {
        handled: true,
        valid: true,
        ackFrame,
        broadcastFrame: ackFrame,
        binding,
        edge,
      };
    }

    if (verb === 'param_grid' && cells.length >= 2) {
      const outboundCells: string[] = [];
      const dispatchLogs: string[] = [];
      const routedCells: Array<{ key: string; target: string; value: string; throttled?: boolean }> = [];

      for (let i = 1; i < cells.length; i++) {
        const token = cells[i];
        const eqIdx = token.indexOf('=');
        const atIdx = token.lastIndexOf('@');
        if (eqIdx <= 0 || atIdx <= eqIdx) continue;

        const key = token.slice(0, eqIdx).trim();
        const packedVal = token.slice(eqIdx + 1, atIdx);
        const targetWorker = token.slice(atIdx + 1).trim();
        const plainVal = unpackShitCell(packedVal);

        const isCommandTrigger =
          key.toLowerCase() === 'dictate_cmd' || key.toLowerCase().startsWith('cmd_');
        const compositeKey = `${key}@${targetWorker}`;
        const prevVal = this.liveParamGrid.get(compositeKey);
        if (!isCommandTrigger && prevVal === plainVal) {
          outboundCells.push(token);
          continue;
        }

        const throttleCheck = this.isThrottledNow(targetWorker);
        if (throttleCheck.throttled) {
          dispatchLogs.push(`${key}->${targetWorker}:THROTTLED`);
          routedCells.push({ key, target: targetWorker, value: plainVal, throttled: true });
          outboundCells.push(`${key}=${packShitCell(plainVal)}@${targetWorker}`);
          continue;
        }

        this.liveParamGrid.set(compositeKey, plainVal);
        const binding = this.tryGet(targetWorker);
        const effectiveTarget = binding ? binding.coreBinding : targetWorker;
        this.markDispatched(targetWorker);

        this.recordEdge(
          `O:param:${key}`,
          `S:${effectiveTarget}`,
          binding?.pDomain ?? 'ax_wire_core',
          sessionId,
          `${key}=${plainVal}`
        );

        const outPacked = packShitCell(plainVal);
        outboundCells.push(`${key}=${outPacked}@${targetWorker}`);
        dispatchLogs.push(`${key}->${targetWorker}:${outPacked}`);
        routedCells.push({ key, target: effectiveTarget, value: plainVal, throttled: false });
      }

      const broadcastFrame =
        outboundCells.length > 0 ? `param_grid#${outboundCells.join('#')}\u00a4` : undefined;
      const ackFrame = `grid_ok#${outboundCells.length}#${dispatchLogs.join('|')}\u00a4`;

      return {
        handled: true,
        valid: true,
        ackFrame,
        broadcastFrame,
        routedCells,
      };
    }

    return { handled: false, valid: false, ackFrame: '' };
  }
}
