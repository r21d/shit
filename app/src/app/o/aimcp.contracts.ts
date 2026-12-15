// O-PLANE: Immutable capability contracts for aimcp+++ modules
export const WIRE_VERSION = '6.9' as const;

export type CapabilityId =
  | 'jit_cores'
  | 'conpty_host'
  | 'preflight_gate'
  | 'endo_exo_radio'
  | 'ether_culture'
  | 'proto_chains'
  | 'agent_orchestrator'
  | 'table_router'
  | 'av_beacon';

export interface ImmutableModuleContract {
  readonly id: CapabilityId;
  readonly label: string;
  readonly pDomain: string;
  readonly inboundVerbs: readonly string[];
  readonly outboundPrefixes: readonly string[];
  readonly maxFrameBytes: number;
  readonly invariantNote: string;
}

export const AIMCP_CONTRACTS: Readonly<Record<CapabilityId, ImmutableModuleContract>> = Object.freeze({
  jit_cores: Object.freeze({
    id: 'jit_cores',
    label: 'JIT Compute Cores',
    pDomain: 'thejacket_osp_fabric',
    inboundVerbs: ['spool', 'inject', 'exec', 'diag', 'kill'],
    outboundPrefixes: ['$#!jit', '$#!ctl', '$#!diag'],
    maxFrameBytes: 65536,
    invariantNote: 'Latency ceiling 25,000 us · Heap delta <= 2,048 KB · Wire ratio >= 4.0x',
  }),
  conpty_host: Object.freeze({
    id: 'conpty_host',
    label: 'ConPTY Terminals',
    pDomain: 'ax_wire_core',
    inboundVerbs: ['pty_spawn', 'pty_in', 'pty_resize', 'pty_stop'],
    outboundPrefixes: ['pty.', 'pty_started#', 'pty_stopped#'],
    maxFrameBytes: 16384,
    invariantNote: 'VT100 frames escaped via cell packing; preserves per-session scrollback',
  }),
  preflight_gate: Object.freeze({
    id: 'preflight_gate',
    label: 'Pre-Flight Gate',
    pDomain: 'ax_wire_core',
    inboundVerbs: ['preflight', 'fuck'],
    outboundPrefixes: ['ctl#', 'fucked#'],
    maxFrameBytes: 256,
    invariantNote: 'Hard 256-byte triad ceiling; Ed25519 signature required on sovereign preempt',
  }),
  endo_exo_radio: Object.freeze({
    id: 'endo_exo_radio',
    label: 'ENDO / EXO Radio',
    pDomain: 'ax_wire_core',
    inboundVerbs: ['throw', 'knob', 'exo_since', 'exo_pull'],
    outboundPrefixes: ['endo_tx#', 'endo_ptr#', '$#!exo', 'exo_data#'],
    maxFrameBytes: 1400,
    invariantNote: 'UDP multicast MTU 1400 B ceiling (automatic TCP spillover above 1400 B)',
  }),
  ether_culture: Object.freeze({
    id: 'ether_culture',
    label: 'Ether Culture',
    pDomain: 'thejacket_osp_fabric',
    inboundVerbs: ['note', 'notes', 'graph_up'],
    outboundPrefixes: ['note_ok#', '$#!notes', 'graph_ok#'],
    maxFrameBytes: 8192,
    invariantNote: 'Appendable O-S-P-R graph edges and structured got_stuck / im_perplexed offload',
  }),
  proto_chains: Object.freeze({
    id: 'proto_chains',
    label: 'Proto Chains',
    pDomain: 'ax_wire_core',
    inboundVerbs: ['proto_def', 'proto_run', 'proto_list'],
    outboundPrefixes: ['proto_ok#', '$#!proto', '$#!protos', 'ctl#'],
    maxFrameBytes: 4096,
    invariantNote: 'Zero-token deterministic macro chains with positional $1..$N parameter binding',
  }),
  agent_orchestrator: Object.freeze({
    id: 'agent_orchestrator',
    label: 'Agent Scope & Grid Router',
    pDomain: 'ax_wire_core',
    inboundVerbs: ['agent_scope', 'param_grid', 'agent_throttle'],
    outboundPrefixes: ['scope_ok#', 'grid_ok#', 'param_grid#', 'throttle_ok#', 'ctl#'],
    maxFrameBytes: 16384,
    invariantNote: 'Binds 6-agent fleet P-domains, individual throttling, and key=val@worker routing',
  }),
  table_router: Object.freeze({
    id: 'table_router',
    label: 'Headless Table Router',
    pDomain: 'thejacket_osp_fabric',
    inboundVerbs: ['table_select', 'col_filter', 'weight_sort', 'assign', 'clip_trigger', 'ticket_ack', 'ticket_scour'],
    outboundPrefixes: ['$#!table', 'ctl#'],
    maxFrameBytes: 32768,
    invariantNote: 'Single-active-table projection, ACK/repeat scour, and loop-pedal clip triggers',
  }),
  av_beacon: Object.freeze({
    id: 'av_beacon',
    label: 'Visual I/O Sensor & Dictateur',
    pDomain: 'studio_dsp_96k',
    inboundVerbs: ['visual_beacon', 'param_grid'],
    outboundPrefixes: ['visual_ok#', 'grid_ok#', 'ctl#'],
    maxFrameBytes: 262144,
    invariantNote: 'Camera/screenshare frames <=640px hashed with SHA-256 + Phone Dictateur voice triggers',
  }),
});

export interface ContractValidationResult {
  readonly valid: boolean;
  readonly capabilityId: CapabilityId;
  readonly verb: string;
  readonly byteLength: number;
  readonly maxFrameBytes: number;
  readonly violation?: string;
}

const UTF8_ENC = new TextEncoder();

export function validateCapabilityFrame(
  capabilityId: CapabilityId,
  verb: string,
  frame: string
): ContractValidationResult {
  const contract = AIMCP_CONTRACTS[capabilityId];
  const byteLength = UTF8_ENC.encode(frame).byteLength;

  if (!contract.inboundVerbs.includes(verb)) {
    return {
      valid: false,
      capabilityId,
      verb,
      byteLength,
      maxFrameBytes: contract.maxFrameBytes,
      violation: `O-Invariant Violation: verb '${verb}' is not permitted on O:${capabilityId}`,
    };
  }

  if (byteLength > contract.maxFrameBytes) {
    return {
      valid: false,
      capabilityId,
      verb,
      byteLength,
      maxFrameBytes: contract.maxFrameBytes,
      violation: `Frame size ${byteLength} B exceeds O:${capabilityId} ceiling (${contract.maxFrameBytes} B)`,
    };
  }

  return {
    valid: true,
    capabilityId,
    verb,
    byteLength,
    maxFrameBytes: contract.maxFrameBytes,
  };
}
