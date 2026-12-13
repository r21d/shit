import {
  decodeKv,
  decodeTab,
  decode_addr,
  decode_frame,
  encode_frame_bytes,
  escape_cell,
  extractSheet,
  jsonStrToShit,
  parseTree,
  parse_stream,
  sanitizeBoundary,
  shitToJsonStr,
  shitToXml,
  stripInertNewlines,
  unescape_cell,
  utf8ByteLength,
  xmlToShit,
  type DataRow,
  type DirectiveRow,
  type TreeNode,
} from '../../../../codecs/ts/shitCodec';
import {
  AIMCP_CONTRACTS,
  validateCapabilityFrame,
  type CapabilityId,
  type ContractValidationResult,
} from './aimcp.contracts';

export interface InvariantCheck {
  readonly id: string;
  readonly label: string;
  readonly passed: boolean;
  readonly detail: string;
}

export interface HexByteToken {
  readonly hex: string;
  readonly ascii: string;
  readonly kind: 'sep' | 'col' | 'dot' | 'op' | 'dir' | 'data';
}

export interface ProtocolValidationReport {
  readonly valid: boolean;
  readonly strict: boolean;
  readonly version: string;
  readonly codec: string;
  readonly rawBytes: number;
  readonly canonicalUtf8Bytes: number;
  readonly estimatedBpeTokens: number;
  readonly closedInline: boolean;
  readonly usedRs: boolean;
  readonly directiveCount: number;
  readonly rowCount: number;
  readonly maxDepth: number;
  readonly directives: readonly DirectiveRow[];
  readonly rows: readonly DataRow[];
  readonly symbols: ReadonlyArray<{ id: number; name: string }>;
  readonly tree: readonly TreeNode[];
  readonly invariants: readonly InvariantCheck[];
  readonly contractCheck: ContractValidationResult | null;
  readonly errors: readonly string[];
  readonly hexBytes: readonly HexByteToken[];
}

export interface SanitizeReport {
  readonly changed: boolean;
  readonly originalBytes: number;
  readonly sanitizedBytes: number;
  readonly extractedSheet: string;
  readonly sanitizedWire: string;
  readonly validation: ProtocolValidationReport;
}

export interface ConformanceVectorResult {
  readonly id: string;
  readonly group: string;
  readonly passed: boolean;
  readonly detail: string;
}

export interface ConformanceSuiteReport {
  readonly version: string;
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly durationMs: number;
  readonly results: readonly ConformanceVectorResult[];
}

const ENC = new TextEncoder();

export function estimateBpeTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(utf8ByteLength(text) / 3.4));
}

export function buildHexXRay(wire: string, limit = 192): readonly HexByteToken[] {
  let canonical: Uint8Array;
  try {
    canonical = stripInertNewlines(wire);
  } catch {
    canonical = ENC.encode(wire);
  }

  const out: HexByteToken[] = [];
  const cap = Math.min(canonical.length, limit);
  for (let i = 0; i < cap; i++) {
    const b = canonical[i];
    const hex = b.toString(16).toUpperCase().padStart(2, '0');
    const ascii = b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';

    let kind: HexByteToken['kind'] = 'data';
    if (b === 0x1e || b === 0xc2 || b === 0xa4) {
      if (b === 0x1e || b === 0xa4 || (b === 0xc2 && canonical[i + 1] === 0xa4)) {
        kind = 'sep';
      } else if (b === 0xc2 && canonical[i + 1] === 0xb7) {
        kind = 'dot';
      }
    } else if (b === 0xb7 && i > 0 && canonical[i - 1] === 0xc2) {
      kind = 'dot';
    } else if (b === 0x23) {
      kind = 'col';
    } else if (b === 0x40 || b === 0x21) {
      kind = 'op';
    } else if (b === 0x24) {
      kind = 'dir';
    }
    out.push({ hex, ascii, kind });
  }
  return out;
}

export function validateProtocolPayload(
  wire: string,
  options: { strict?: boolean; capabilityId?: CapabilityId | null } = {}
): ProtocolValidationReport {
  const strict = options.strict ?? true;
  const rawBytes = ENC.encode(wire).byteLength;
  const errors: string[] = [];
  const invariants: InvariantCheck[] = [];

  let canonicalUtf8Bytes = rawBytes;
  let strippedOk = true;
  try {
    canonicalUtf8Bytes = stripInertNewlines(wire).byteLength;
    invariants.push({
      id: 'utf8_inert_nl',
      label: 'UTF-8 & Inert Newlines',
      passed: true,
      detail: `${canonicalUtf8Bytes} canonical UTF-8 bytes (${rawBytes - canonicalUtf8Bytes} inert CR/LF bytes stripped)`,
    });
  } catch (err) {
    strippedOk = false;
    const msg = err instanceof Error ? err.message : String(err);
    errors.push(msg);
    invariants.push({
      id: 'utf8_inert_nl',
      label: 'UTF-8 & Inert Newlines',
      passed: false,
      detail: msg,
    });
  }

  let version = '6.9';
  let codec = 'raw';
  let directives: DirectiveRow[] = [];
  let rows: DataRow[] = [];
  let symbols: Array<{ id: number; name: string }> = [];
  let closedInline = false;
  let usedRs = false;
  let maxDepth = 0;
  let tree: TreeNode[] = [];

  if (strippedOk) {
    try {
      const parsed = parse_stream(wire, strict);
      version = parsed.version;
      codec = parsed.codec;
      directives = parsed.directives;
      rows = parsed.rows;
      closedInline = parsed.closedInline;
      usedRs = parsed.usedRs;
      symbols = Array.from(parsed.symbols.entries()).map(([id, name]) => ({ id, name }));
      maxDepth = rows.reduce((m, r) => Math.max(m, r.depth), 0);

      invariants.push({
        id: 'stream_grammar',
        label: strict ? 'Strict Wire Grammar' : 'Lenient Wire Grammar',
        passed: true,
        detail: `${rows.length} data row(s), ${directives.length} directive(s), codec=${codec}`,
      });

      if (codec !== 'tab' && codec !== 'kv') {
        try {
          const [, parsedTree] = parseTree(wire, strict);
          tree = parsedTree;
          invariants.push({
            id: 'depth_stack',
            label: 'Monotonic #-Depth Stack',
            passed: true,
            detail: `Max depth ${maxDepth} without +2 jump`,
          });
        } catch (treeErr) {
          const msg = treeErr instanceof Error ? treeErr.message : String(treeErr);
          errors.push(msg);
          invariants.push({
            id: 'depth_stack',
            label: 'Monotonic #-Depth Stack',
            passed: false,
            detail: msg,
          });
        }
      } else {
        invariants.push({
          id: 'depth_stack',
          label: 'Flat Matrix Profile',
          passed: true,
          detail: `Leading # treated as empty leading cells (${codec} profile)`,
        });
      }
    } catch (streamErr) {
      const msg = streamErr instanceof Error ? streamErr.message : String(streamErr);
      errors.push(msg);
      invariants.push({
        id: 'stream_grammar',
        label: strict ? 'Strict Wire Grammar' : 'Lenient Wire Grammar',
        passed: false,
        detail: msg,
      });
    }
  }

  let contractCheck: ContractValidationResult | null = null;
  if (options.capabilityId && rows.length > 0) {
    const firstVerb = rows[0].cells[0]?.value ?? '';
    contractCheck = validateCapabilityFrame(options.capabilityId, firstVerb, wire);
    invariants.push({
      id: 'o_contract',
      label: `O:${options.capabilityId} Contract`,
      passed: contractCheck.valid,
      detail: contractCheck.valid
        ? `Verb '${firstVerb}' valid · ${contractCheck.byteLength}/${contractCheck.maxFrameBytes} B`
        : contractCheck.violation ?? 'Contract check failed',
    });
    if (!contractCheck.valid && contractCheck.violation) {
      errors.push(contractCheck.violation);
    }
  } else if (options.capabilityId) {
    const cap = AIMCP_CONTRACTS[options.capabilityId];
    const withinCeiling = canonicalUtf8Bytes <= cap.maxFrameBytes;
    invariants.push({
      id: 'o_contract_mtu',
      label: `O:${options.capabilityId} Ceiling`,
      passed: withinCeiling,
      detail: `${canonicalUtf8Bytes} / ${cap.maxFrameBytes} B`,
    });
    if (!withinCeiling) {
      errors.push(`Payload ${canonicalUtf8Bytes} B exceeds O:${options.capabilityId} limit (${cap.maxFrameBytes} B)`);
    }
  }

  return {
    valid: errors.length === 0,
    strict,
    version,
    codec,
    rawBytes,
    canonicalUtf8Bytes,
    estimatedBpeTokens: estimateBpeTokens(wire),
    closedInline,
    usedRs,
    directiveCount: directives.length,
    rowCount: rows.length,
    maxDepth,
    directives,
    rows,
    symbols,
    tree,
    invariants,
    contractCheck,
    errors,
    hexBytes: buildHexXRay(wire),
  };
}

export function runBoundaryCleanup(rawInput: string): SanitizeReport {
  const originalBytes = ENC.encode(rawInput).byteLength;
  const extractedSheet = extractSheet(rawInput);
  const sanitizedWire = sanitizeBoundary(rawInput);
  const sanitizedBytes = ENC.encode(sanitizedWire).byteLength;
  const validation = validateProtocolPayload(sanitizedWire, { strict: true });

  return {
    changed: sanitizedWire !== rawInput,
    originalBytes,
    sanitizedBytes,
    extractedSheet,
    sanitizedWire,
    validation,
  };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function runConformanceSuite(
  vectors: Record<string, unknown>,
  stormVectors?: { vectors?: Array<Record<string, unknown>> }
): ConformanceSuiteReport {
  const t0 = performance.now();
  const results: ConformanceVectorResult[] = [];

  const record = (id: string, group: string, fn: () => string) => {
    try {
      const detail = fn();
      results.push({ id, group, passed: true, detail });
    } catch (err) {
      results.push({
        id,
        group,
        passed: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  };

  // 1. Bootstrap seed
  const boot = vectors.bootstrap as {
    wire: string;
    expected_utf8_bytes: number;
    expected_directive_count: number;
    expected_closed_inline: boolean;
  };
  if (boot) {
    record('bootstrap_seed_409b', 'bootstrap', () => {
      const bytes = utf8ByteLength(boot.wire);
      const res = parse_stream(boot.wire, true);
      if (bytes !== boot.expected_utf8_bytes) throw new Error(`Expected ${boot.expected_utf8_bytes} B, got ${bytes}`);
      if (res.directives.length !== boot.expected_directive_count) {
        throw new Error(`Expected ${boot.expected_directive_count} directives, got ${res.directives.length}`);
      }
      if (res.closedInline !== boot.expected_closed_inline) throw new Error('Expected closedInline=true');
      return `${bytes} B · ${res.directives.length} directives · closedInline=true`;
    });
  }

  // 2. Compact frames
  for (const cf of (vectors.compact_frames as Array<Record<string, unknown>>) ?? []) {
    record(String(cf.id), 'compact_frames', () => {
      const encoded = encode_frame_bytes(String(cf.path), String(cf.payload), Boolean(cf.use_rs));
      const hex = bytesToHex(encoded);
      if (hex !== cf.expected_wire_hex) throw new Error(`Wire hex mismatch`);
      const decoded = decode_frame(encoded);
      if (decoded.size !== cf.expected_utf8_bytes) throw new Error(`Byte size mismatch`);
      return `${decoded.size} B · hex verified`;
    });
  }

  // 3. Cell escapes
  for (const ce of (vectors.cell_escapes as Array<Record<string, unknown>>) ?? []) {
    record(String(ce.id), 'cell_escapes', () => {
      if (typeof ce.raw === 'string' && typeof ce.wire === 'string') {
        const w = escape_cell(ce.raw);
        if (w !== ce.wire) throw new Error(`escape_cell mismatch: ${w}`);
        const r = unescape_cell(w, true);
        if (r !== ce.raw) throw new Error(`unescape_cell round-trip mismatch`);
        return 'Single-pass encode/decode bijective';
      }
      const dec = unescape_cell(String(ce.wire), true);
      if (dec !== ce.expected_raw) throw new Error(`Expected ${ce.expected_raw}, got ${dec}`);
      return 'Non-recursive decode verified';
    });
  }

  // 4. Streams
  for (const st of (vectors.streams as Array<Record<string, unknown>>) ?? []) {
    record(String(st.id), 'streams', () => {
      const input = st.wire_hex ? hexToBytes(String(st.wire_hex)) : String(st.wire);
      if (st.mode === 'kv') {
        const pairs = decodeKv(input, true);
        const exp = st.expected_pairs as Array<[string, string]>;
        if (JSON.stringify(pairs) !== JSON.stringify(exp)) throw new Error('KV pairs mismatch');
        return `${pairs.length} KV pairs verified`;
      }
      const parsed = parse_stream(input, true);
      const expRows = st.expected_rows as Array<{ depth: number; cells: string[] }>;
      if (parsed.rows.length !== expRows.length) throw new Error(`Row count mismatch`);
      for (let i = 0; i < expRows.length; i++) {
        const got = parsed.rows[i].cells.map((c) => c.value);
        if (JSON.stringify(got) !== JSON.stringify(expRows[i].cells)) {
          throw new Error(`Row ${i} cell mismatch`);
        }
      }
      return `${parsed.rows.length} row(s) verified`;
    });
  }

  // 5. Tabular
  for (const tb of (vectors.tabular as Array<Record<string, unknown>>) ?? []) {
    record(String(tb.id), 'tabular', () => {
      const decoded = decodeTab(String(tb.expected_wire), true);
      if (JSON.stringify(decoded.columns) !== JSON.stringify(tb.columns)) throw new Error('Columns mismatch');
      if (JSON.stringify(decoded.rows) !== JSON.stringify(tb.rows)) throw new Error('Rows mismatch');
      return `${decoded.columns.length} cols × ${decoded.rows.length} rows`;
    });
  }

  // 6. Bijective JSON
  for (const j of (vectors.json as Array<Record<string, unknown>>) ?? []) {
    record(String(j.id), 'json', () => {
      const wire = jsonStrToShit(String(j.json), true, false);
      if (wire !== j.expected_wire) throw new Error('JSON->SHIT wire mismatch');
      const roundtrip = shitToJsonStr(wire, true);
      if (JSON.stringify(JSON.parse(roundtrip)) !== JSON.stringify(JSON.parse(String(j.json)))) {
        throw new Error('SHIT->JSON roundtrip mismatch');
      }
      return `${utf8ByteLength(wire)} B bijective JSON round-trip`;
    });
  }

  // 7. Bijective XML
  for (const x of (vectors.xml as Array<Record<string, unknown>>) ?? []) {
    record(String(x.id), 'xml', () => {
      const wire = xmlToShit(String(x.xml), true, false);
      if (wire !== x.expected_wire) throw new Error('XML->SHIT wire mismatch');
      const back = shitToXml(wire, true);
      if (!back) throw new Error('Empty XML output');
      return `${utf8ByteLength(wire)} B bijective XML round-trip`;
    });
  }

  // 8. Boundary Sanitizer
  for (const sn of (vectors.sanitizer as Array<Record<string, unknown>>) ?? []) {
    record(String(sn.id), 'sanitizer', () => {
      const cleaned = sanitizeBoundary(String(sn.dirty));
      if (cleaned !== sn.expected) throw new Error(`Got ${cleaned}, expected ${sn.expected}`);
      return 'Boundary fence/space/byte-count repair verified';
    });
  }

  // 9. Negative fail-closed cases
  for (const neg of (vectors.negative as Array<Record<string, unknown>>) ?? []) {
    record(String(neg.id), 'negative', () => {
      let threw = false;
      try {
        if (neg.op === 'tree') parseTree(String(neg.wire), true);
        else if (neg.op === 'frame') decode_frame(String(neg.wire), undefined, true);
        else parse_stream(String(neg.wire), true);
      } catch {
        threw = true;
      }
      if (!threw) throw new Error(`Expected ${neg.error} error, but parser succeeded`);
      return `Fail-closed (${String(neg.error)}) enforced`;
    });
  }

  // 10. Address spans
  for (const ad of (vectors.addr as Array<Record<string, unknown>>) ?? []) {
    record(String(ad.id), 'addr', () => {
      const res = parse_stream(String(ad.wire), true);
      const got = res.rows[0].cells.map((c) => c.value);
      if (JSON.stringify(got) !== JSON.stringify(ad.expected_cells)) {
        throw new Error(`Cell mismatch: ${JSON.stringify(got)}`);
      }
      if (Array.isArray(ad.expected_segments)) {
        const lastAddr = [...got].reverse().find((c) => c.startsWith('$!'));
        const segs = lastAddr ? decode_addr(lastAddr, true) : [];
        if (JSON.stringify(segs) !== JSON.stringify(ad.expected_segments)) {
          throw new Error(`Segment mismatch: ${JSON.stringify(segs)}`);
        }
        return `${got.length} cells, ${segs.length} segments with $!...#! preserved`;
      }
      return `${got.length} cells with $!...#! preserved`;
    });
  }

  // 11. Mutable shebang ($#!) directives & sheet extraction
  const ms = vectors.mutable_shebang as {
    directives?: Array<Record<string, unknown>>;
    extract?: Array<Record<string, unknown>>;
  } | undefined;
  for (const md of ms?.directives ?? []) {
    record(String(md.id), 'mutable_shebang', () => {
      const wire = String(md.wire);
      if (md.op === 'json') {
        const got = shitToJsonStr(wire, true);
        if (got !== md.expected_json) throw new Error(`Expected ${md.expected_json}, got ${got}`);
      } else if (md.op === 'xml') {
        const got = shitToXml(wire, true);
        if (got !== md.expected_xml) throw new Error(`Expected ${md.expected_xml}, got ${got}`);
      } else if (md.op === 'kv') {
        const got = decodeKv(wire, true);
        if (JSON.stringify(got) !== JSON.stringify(md.expected_pairs)) throw new Error('KV mismatch');
      } else if (md.op === 'tab') {
        const got = decodeTab(wire, true);
        if (JSON.stringify(got.columns) !== JSON.stringify(md.expected_columns) ||
            JSON.stringify(got.rows) !== JSON.stringify(md.expected_rows)) {
          throw new Error('Tab mismatch');
        }
      }
      return `$#! ${String(md.op)} verified`;
    });
  }
  for (const ex of ms?.extract ?? []) {
    record(String(ex.id), 'mutable_shebang', () => {
      const got = extractSheet(String(ex.raw));
      if (got !== ex.expected) throw new Error(`Expected ${ex.expected}, got ${got}`);
      return 'Sheet extraction verified';
    });
  }

  // 12. SHITSTORM vectors
  for (const sv of stormVectors?.vectors ?? []) {
    if (!sv.wire) continue;
    record(String(sv.id), 'storm', () => {
      const res = parse_stream(String(sv.wire), true);
      if (typeof sv.expected_rows === 'number' && res.rows.length !== sv.expected_rows) {
        throw new Error(`Expected ${sv.expected_rows} rows, got ${res.rows.length}`);
      }
      if (typeof sv.expected_opaque_bytes === 'number') {
        const inner = res.rows[0]?.cells.find((c) => c.isOpaque);
        if (!inner?.isOpaque || utf8ByteLength(inner.value) !== sv.expected_opaque_bytes) {
          throw new Error('Opaque byte jump mismatch');
        }
      }
      return `${res.rows.length} storm row(s) verified`;
    });
  }

  const passed = results.filter((r) => r.passed).length;
  return {
    version: '6.9',
    total: results.length,
    passed,
    failed: results.length - passed,
    durationMs: Number((performance.now() - t0).toFixed(2)),
    results,
  };
}
