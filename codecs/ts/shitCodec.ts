/**
 * Shorthand Implicative Text (SHIT / $#!¤) v6.9 Reference Codec (TypeScript)
 * Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
 * Zero external runtime dependencies; exact UTF-8 byte counting.
 */

export const VERSION = "6.9";
export const ROW_SEP = "\u00a4";
export const ROW_SEP_RS = "\x1e";
export const COL_SEP = "#";
export const BANG = "!";
export const VIS_SPACE = "\u00b7";
export const DEFAULT_MAX_FRAME_BYTES = 16 * 1024 * 1024;
export const DEFAULT_MAX_DEPTH = 128;
export const SUPPORTED_EXTENSIONS: ReadonlySet<string> = new Set([
  "core@6.9", "raw@6.9", "kv@6.9", "tab@6.9", "json@6.9", "xml@6.9", "storm@6.9",
]);

const enc = new TextEncoder();
const decStrict = new TextDecoder("utf-8", { fatal: true });
const decLenient = new TextDecoder("utf-8", { fatal: false });
const AT_DIGITS_BANG = /^@[0-9]+!/;
const IDENT_RE = /^[A-Za-z0-9_.\-/]+$/;
const JSON_NUM_FULL = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;
const JSON_NUM_PREFIX = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/;

export class ShitError extends Error { constructor(m: string) { super(m); this.name = "ShitError"; } }
export class ShitFramingError extends ShitError { constructor(m: string) { super(m); this.name = "ShitFramingError"; } }
export class ShitDecodeError extends ShitError { constructor(m: string) { super(m); this.name = "ShitDecodeError"; } }
export class DepthJumpError extends ShitError { constructor(m: string) { super(m); this.name = "DepthJumpError"; } }
export class UnsupportedRequirementError extends ShitError { constructor(m: string) { super(m); this.name = "UnsupportedRequirementError"; } }

export interface CellToken { value: string; isOpaque: boolean; rawBytes?: Uint8Array; }
export interface DirectiveRow { root: string; context: string[]; values: string[]; rawValues: CellToken[]; usedRs: boolean; }
export interface DataRow { depth: number; cells: CellToken[]; usedRs: boolean; }
export interface TreeNode { depth: number; cells: CellToken[]; children: TreeNode[]; }
export interface StreamResult { version: string; codec: string; directives: DirectiveRow[]; rows: DataRow[]; symbols: Map<number, string>; closedInline: boolean; consumedBytes: number; usedRs: boolean; }
export interface FrameDecodeResult { path: string; size: number; payload: string; usedRs: boolean; }

export function utf8ByteLength(s: string): number { return enc.encode(s).length; }
const toBytes = (x: string | Uint8Array): Uint8Array => (typeof x === "string" ? enc.encode(x) : x);
const decodeUtf8 = (b: Uint8Array): string => { try { return decStrict.decode(b); } catch (e) { throw new ShitDecodeError(String(e)); } };

export function stripInertNewlines(data: string | Uint8Array): Uint8Array {
  let raw = toBytes(data);
  if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) raw = raw.subarray(3);
  decodeUtf8(raw);
  let len = 0;
  for (let i = 0; i < raw.length; i++) if (raw[i] !== 0x0d && raw[i] !== 0x0a) len++;
  if (len === raw.length) return raw;
  const out = new Uint8Array(len);
  for (let i = 0, w = 0; i < raw.length; i++) if (raw[i] !== 0x0d && raw[i] !== 0x0a) out[w++] = raw[i];
  return out;
}

export function escape_cell(raw: string): string {
  if (!raw) return "";
  let out = "", i = 0;
  if (AT_DIGITS_BANG.test(raw)) { out += "%40"; i = 1; }
  for (; i < raw.length; i++) {
    const ch = raw[i], c = raw.charCodeAt(i);
    if (ch === "%") out += "%25";
    else if (ch === " ") out += VIS_SPACE;
    else if (ch === VIS_SPACE) out += "%B7";
    else if (ch === "#") out += "%23";
    else if (ch === ROW_SEP) out += "%A4";
    else if (ch === "$") out += "%24";
    else if (ch === "!") out += "%21";
    else if (ch === "\r") out += "%0D";
    else if (ch === "\n") out += "%0A";
    else if (ch === "\t") out += "%09";
    else if (c === 0x1e) out += "%1E";
    else if (c <= 0x1f || c === 0x7f) out += "%" + c.toString(16).toUpperCase().padStart(2, "0");
    else out += ch;
  }
  return out;
}

function pendingUtf8Len(buf: number[]): number {
  const n = buf.length;
  for (let back = 0; back < 3 && back < n; back++) {
    const b = buf[n - 1 - back];
    if ((b & 0xc0) !== 0x80) {
      const exp = b >= 0xc2 && b <= 0xdf ? 2 : b >= 0xe0 && b <= 0xef ? 3 : b >= 0xf0 && b <= 0xf4 ? 4 : 0;
      return exp > back + 1 ? exp - (back + 1) : 0;
    }
  }
  return 0;
}

const isHex = (b: number): boolean => (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x46) || (b >= 0x61 && b <= 0x66);
const hexV = (b: number): number => (b <= 0x39 ? b - 0x30 : b <= 0x46 ? b - 0x41 + 10 : b - 0x61 + 10);
const flushU8 = (buf: number[], strict: boolean): string => {
  if (!buf.length) return "";
  const u8 = new Uint8Array(buf); buf.length = 0;
  return strict ? decodeUtf8(u8) : decLenient.decode(u8);
};

export function unescape_cell(wire: string | Uint8Array, strict = true): string {
  const raw = toBytes(wire);
  if (strict) decodeUtf8(raw);
  let out = "", i = 0;
  const buf: number[] = [];
  while (i < raw.length) {
    const b = raw[i];
    if (b === 0xc2 && i + 1 < raw.length && raw[i + 1] === 0xb7) { out += flushU8(buf, strict) + " "; i += 2; continue; }
    if (b === 0x25) {
      if (i + 2 < raw.length && isHex(raw[i + 1]) && isHex(raw[i + 2])) {
        const val = (hexV(raw[i + 1]) << 4) | hexV(raw[i + 2]);
        if (pendingUtf8Len(buf) > 0 && val >= 0x80 && val <= 0xbf) buf.push(val);
        else if (val === 0xb7) { out += flushU8(buf, strict) + VIS_SPACE; }
        else if (val === 0xa4) { out += flushU8(buf, strict) + ROW_SEP; }
        else buf.push(val);
        i += 3; continue;
      }
      if (strict) throw new ShitDecodeError("malformed percent escape");
      buf.push(b); i++; continue;
    }
    if (strict && (b === 0x20 || b <= 0x1f || b === 0x7f || b === 0x21 || b === 0x24)) {
      throw new ShitDecodeError(`forbidden raw byte 0x${b.toString(16)}`);
    }
    buf.push(b); i++;
  }
  return out + flushU8(buf, strict);
}

/** Section 12.6: "$!" + escaped breadcrumb segments joined by "#" + "#!". First segment "" means POSIX root. */
export function encode_addr(segments: readonly string[]): string {
  if (!segments.length) throw new ShitDecodeError("address needs at least one segment");
  return "$!" + segments.map((s) => escape_cell(s)).join("#") + "#!";
}

/** Section 12.6: unescaped segments of an address cell; a trailing "" marks a directory (##!). */
export function decode_addr(cell: string, strict = false): string[] {
  if (!cell.startsWith("$!")) throw new ShitDecodeError("not an address cell");
  let body = cell.slice(2);
  if (body.endsWith("#!")) body = body.slice(0, -2);
  return body.split("#").map((s) => unescape_cell(s, strict));
}

export function encodeOpaqueCell(payload: string | Uint8Array): string {
  const c = stripInertNewlines(payload);
  return `@${c.length}!${decodeUtf8(c)}`;
}

export function encode_frame_bytes(path: string, payload: string | Uint8Array, useRs = false): Uint8Array {
  if (!path) throw new ShitFramingError("empty frame path");
  for (let i = 0; i < path.length; i++) {
    const c = path[i], k = path.charCodeAt(i);
    if (c === "#" || c === "!" || c === "$" || c === ROW_SEP || c === ROW_SEP_RS || c === " " || k <= 0x1f || k === 0x7f) {
      throw new ShitFramingError(`invalid frame path: ${path}`);
    }
  }
  const body = stripInertNewlines(payload);
  const hdr = enc.encode(`$${path}#${body.length}!`);
  const term = useRs ? new Uint8Array([0x1e]) : new Uint8Array([0xc2, 0xa4]);
  const out = new Uint8Array(hdr.length + body.length + term.length);
  out.set(hdr, 0); out.set(body, hdr.length); out.set(term, hdr.length + body.length);
  return out;
}

export function encode_frame(path: string, payload: string | Uint8Array, useRs = false): string {
  return decodeUtf8(encode_frame_bytes(path, payload, useRs));
}

export function decode_frame(wire: string | Uint8Array, maxFrameBytes = DEFAULT_MAX_FRAME_BYTES, requireEof = true): FrameDecodeResult {
  const buf = stripInertNewlines(wire), n = buf.length;
  if (n < 5 || buf[0] !== 0x24) throw new ShitFramingError("frame must start with '$'");
  const hIdx = buf.indexOf(0x23, 1);
  if (hIdx <= 1) throw new ShitFramingError("missing frame path");
  for (let i = 1; i < hIdx; i++) if (buf[i] <= 0x20 || buf[i] === 0x21 || buf[i] === 0x23 || buf[i] === 0x24 || buf[i] === 0x7f) throw new ShitFramingError("invalid frame path");
  const path = decodeUtf8(buf.subarray(1, hIdx));
  const bIdx = buf.indexOf(0x21, hIdx + 1);
  if (bIdx <= hIdx + 1) throw new ShitFramingError("missing frame size");
  let szStr = "";
  for (let i = hIdx + 1; i < bIdx; i++) { if (buf[i] < 0x30 || buf[i] > 0x39) throw new ShitFramingError("non-digit size"); szStr += String.fromCharCode(buf[i]); }
  const size = Number.parseInt(szStr, 10);
  if (size > maxFrameBytes) throw new ShitFramingError("frame size exceeds cap");
  const bStart = bIdx + 1, bEnd = bStart + size;
  if (bEnd >= n) throw new ShitFramingError("truncated body");
  const payload = decodeUtf8(buf.subarray(bStart, bEnd));
  let pos = bEnd, usedRs = false;
  if (buf[pos] === 0x1e) { usedRs = true; pos += 1; }
  else if (pos + 1 < n && buf[pos] === 0xc2 && buf[pos + 1] === 0xa4) { pos += 2; }
  else throw new ShitFramingError("missing single terminator");
  if (pos < n && buf[pos] === 0x21) pos += 1;
  if (requireEof && pos !== n) throw new ShitFramingError("trailing bytes or double terminator");
  return { path, size, payload, usedRs };
}

const sepAt = (b: Uint8Array, p: number, e: number): number => (p < e && b[p] === 0x1e ? 1 : p + 1 < e && b[p] === 0xc2 && b[p + 1] === 0xa4 ? 2 : 0);

interface PState { version: string; codec: string; directives: DirectiveRow[]; rows: DataRow[]; symbols: Map<number, string>; usedRs: boolean; }

function parseRegion(buf: Uint8Array, start: number, end: number, st: PState, strict: boolean, maxBytes: number, maxDepth: number, exts: ReadonlySet<string>): [number, boolean] {
  let pos = start;
  while (pos < end) {
    const es = sepAt(buf, pos, end);
    if (es > 0) {
      if (es === 1) st.usedRs = true;
      st.rows.push({ depth: 0, cells: [], usedRs: es === 1 });
      pos += es;
      if (pos < end && buf[pos] === 0x21) return [pos + 1, true];
      continue;
    }
    let leading = 0;
    while (pos < end && buf[pos] === 0x23) { leading++; if (leading > maxDepth) throw new ShitFramingError("maxDepth exceeded"); pos++; }
    const rawCells: Array<[boolean, Uint8Array]> = [];
    let rowRs = false, done = false;
    const sh = sepAt(buf, pos, end);
    if (sh > 0) { rowRs = sh === 1; if (rowRs) st.usedRs = true; pos += sh; rawCells.push([false, new Uint8Array(0)]); done = true; }
    while (!done) {
      if (pos >= end) throw new ShitFramingError("unterminated row");
      let isOp = false;
      if (buf[pos] === 0x40) {
        let dp = pos + 1;
        while (dp < end && buf[dp] >= 0x30 && buf[dp] <= 0x39) dp++;
        if (dp > pos + 1 && dp < end && buf[dp] === 0x21) {
          let ls = ""; for (let k = pos + 1; k < dp; k++) ls += String.fromCharCode(buf[k]);
          const ol = Number.parseInt(ls, 10);
          if (ol > maxBytes) throw new ShitFramingError("opaque cell exceeds cap");
          const ps = dp + 1, pe = ps + ol;
          if (pe > end) throw new ShitFramingError("truncated @<BYTES>! cell");
          const pb = buf.subarray(ps, pe); decodeUtf8(pb);
          rawCells.push([true, pb]); isOp = true; pos = pe;
          if (pos >= end) throw new ShitFramingError("missing delimiter after @<BYTES>!");
          if (buf[pos] === 0x23) {
            pos++; const st2 = sepAt(buf, pos, end);
            if (st2 > 0) { rawCells.push([false, new Uint8Array(0)]); rowRs = st2 === 1; if (rowRs) st.usedRs = true; pos += st2; done = true; }
          } else {
            const sa = sepAt(buf, pos, end);
            if (sa > 0) { rowRs = sa === 1; if (rowRs) st.usedRs = true; pos += sa; done = true; }
            else throw new ShitFramingError("invalid byte after @<BYTES>!");
          }
        }
      }
      if (!isOp && pos + 1 < end && buf[pos] === 0x24 && buf[pos + 1] === 0x21) {
        // Section 12.6 address span: '#' splits breadcrumbs; '#!' closes; row delimiter closes implicitly.
        const cs = pos; pos += 2;
        while (true) {
          if (pos >= end) throw new ShitFramingError("unterminated row");
          if (buf[pos] === 0x23 && pos + 1 < end && buf[pos + 1] === 0x21) {
            pos += 2; rawCells.push([false, buf.subarray(cs, pos)]);
            const sa = sepAt(buf, pos, end);
            if (sa > 0) { rowRs = sa === 1; if (rowRs) st.usedRs = true; pos += sa; done = true; }
            break;
          }
          const sa = sepAt(buf, pos, end);
          if (sa > 0) { rawCells.push([false, buf.subarray(cs, pos)]); rowRs = sa === 1; if (rowRs) st.usedRs = true; pos += sa; done = true; break; }
          pos++;
        }
        isOp = true;
      }
      if (!isOp) {
        const cs = pos;
        while (true) {
          if (pos >= end) throw new ShitFramingError("unterminated row");
          if (buf[pos] === 0x23) {
            rawCells.push([false, buf.subarray(cs, pos)]); pos++;
            const st2 = sepAt(buf, pos, end);
            if (st2 > 0) { rawCells.push([false, new Uint8Array(0)]); rowRs = st2 === 1; if (rowRs) st.usedRs = true; pos += st2; done = true; }
            break;
          }
          const sh2 = sepAt(buf, pos, end);
          if (sh2 > 0) { rawCells.push([false, buf.subarray(cs, pos)]); rowRs = sh2 === 1; if (rowRs) st.usedRs = true; pos += sh2; done = true; break; }
          pos++;
        }
      }
    }

    const isDir = leading === 0 && rawCells.length >= 2 && !rawCells[0][0] && rawCells[0][1][0] === 0x24 && !(rawCells[0][1].length >= 2 && rawCells[0][1][1] === 0x21) && rawCells.slice(1).some(([op, cb]) => !op && cb[0] === 0x21);
    if (isDir) {
      const ctx: string[] = [];
      const vals: string[] = [], toks: CellToken[] = [];
      let root = "";
      const isSlug = rawCells[0][1].length === 1 && !rawCells[1][0] && rawCells[1][1].length >= 1 && rawCells[1][1][0] === 0x21;
      if (isSlug) {
        const vb = rawCells[1][1].subarray(1);
        let vStart = 2;
        if (vb.length === 0) {
          root = "$#!";
        } else {
          const verb = decodeUtf8(vb);
          if (strict && !IDENT_RE.test(verb)) throw new ShitDecodeError(`invalid ident: ${verb}`);
          if (verb === "sym") {
            root = "$sym";
            if (rawCells.length >= 4) {
              if (rawCells[2][0]) throw new ShitDecodeError("opaque cell in directive context");
              const cs = decodeUtf8(rawCells[2][1]);
              if (strict && !IDENT_RE.test(cs)) throw new ShitDecodeError(`invalid ident: ${cs}`);
              ctx.push(cs); vStart = 3;
            }
          } else if (verb === "tab" || verb === "json" || verb === "xml" || verb === "kv" || verb === "storm" || verb === "raw") {
            root = "$shit"; ctx.push("codec", verb);
          } else if (verb === "ver" || verb === "boot" || verb === "name" || verb === "req") {
            root = "$shit"; ctx.push(verb);
          } else if (verb === "codec" || verb === "wire" || verb === "chk" || verb === "delim" || verb === "rule" || verb === "ai") {
            root = "$shit"; ctx.push(verb);
            if (rawCells.length >= 4) {
              if (rawCells[2][0]) throw new ShitDecodeError("opaque cell in directive context");
              const cs = decodeUtf8(rawCells[2][1]);
              if (strict && !IDENT_RE.test(cs)) throw new ShitDecodeError(`invalid ident: ${cs}`);
              ctx.push(cs); vStart = 3;
            }
          } else {
            root = "$#!"; ctx.push(verb);
          }
        }
        if (vStart >= rawCells.length) {
          vals.push(""); toks.push({ value: "", isOpaque: false });
        } else {
          for (let i = vStart; i < rawCells.length; i++) {
            const [op, cb] = rawCells[i];
            if (op) { const sv = decodeUtf8(cb); vals.push(sv); toks.push({ value: sv, isOpaque: true, rawBytes: cb }); }
            else if (cb.length >= 2 && cb[0] === 0x24 && cb[1] === 0x21) { const sv = decodeUtf8(cb); vals.push(sv); toks.push({ value: sv, isOpaque: false }); }
            else { const sv = unescape_cell(cb, strict); vals.push(sv); toks.push({ value: sv, isOpaque: false }); }
          }
        }
      } else {
        const rName = decodeUtf8(rawCells[0][1].subarray(1));
        if (strict && !IDENT_RE.test(rName)) throw new ShitDecodeError(`invalid directive root: ${rName}`);
        root = "$" + rName;
        let bIdx = -1;
        for (let i = 1; i < rawCells.length; i++) {
          const [op, cb] = rawCells[i];
          if (!op && cb[0] === 0x21) { bIdx = i; break; }
          if (op) throw new ShitDecodeError("opaque cell in directive context");
          const cs = decodeUtf8(cb);
          if (strict && !IDENT_RE.test(cs)) throw new ShitDecodeError(`invalid ident: ${cs}`);
          ctx.push(cs);
        }
        const v0 = unescape_cell(rawCells[bIdx][1].subarray(1), strict);
        vals.push(v0); toks.push({ value: v0, isOpaque: false });
        for (let i = bIdx + 1; i < rawCells.length; i++) {
          const [op, cb] = rawCells[i];
          if (op) { const sv = decodeUtf8(cb); vals.push(sv); toks.push({ value: sv, isOpaque: true, rawBytes: cb }); }
          else if (cb.length >= 2 && cb[0] === 0x24 && cb[1] === 0x21) { const sv = decodeUtf8(cb); vals.push(sv); toks.push({ value: sv, isOpaque: false }); }
          else { const sv = unescape_cell(cb, strict); vals.push(sv); toks.push({ value: sv, isOpaque: false }); }
        }
      }
      st.directives.push({ root, context: ctx, values: vals, rawValues: toks, usedRs: rowRs });
      if (root === "$shit") {
        if (ctx.length === 1 && ctx[0] === "ver" && vals.length) st.version = vals[0];
        else if (ctx.length === 2 && ctx[0] === "codec" && vals.length) st.codec = ctx[1];
        else if (ctx.length === 1 && ctx[0] === "req") { for (const it of vals) if (!exts.has(it)) throw new UnsupportedRequirementError(it); }
        else if (ctx.length === 2 && ctx[0] === "wire" && ctx[1] === "bytes" && vals.length) {
          if (!/^[0-9]+$/.test(vals[0])) throw new ShitFramingError("invalid wire#bytes");
          const bl = Number.parseInt(vals[0], 10);
          if (bl > maxBytes || pos + bl > end) throw new ShitFramingError("invalid or truncated wire#bytes");
          if (bl > 0) {
            const lb = buf[pos + bl - 1];
            if (!(lb === 0x1e || (bl >= 2 && buf[pos + bl - 2] === 0xc2 && lb === 0xa4))) throw new ShitFramingError("wire#bytes must end on ¤ or 0x1E");
          }
          const [se, sc] = parseRegion(buf, pos, pos + bl, st, strict, maxBytes, maxDepth, exts);
          pos = se;
          if (sc) return [pos, true];
          if (pos < end && buf[pos] === 0x21) return [pos + 1, true];
          continue;
        }
      } else if (root === "$sym" && ctx.length === 1 && /^[0-9]+$/.test(ctx[0]) && vals.length) {
        st.symbols.set(Number.parseInt(ctx[0], 10), vals[0]);
      }
      if (pos < end && buf[pos] === 0x21) return [pos + 1, true];
    } else {
      const toks: CellToken[] = []; let d = leading;
      if ((st.codec === "kv" || st.codec === "tab") && leading > 0) { for (let k = 0; k < leading; k++) toks.push({ value: "", isOpaque: false }); d = 0; }
      for (let i = 0; i < rawCells.length; i++) {
        const [op, cb] = rawCells[i];
        if (op) toks.push({ value: decodeUtf8(cb), isOpaque: true, rawBytes: cb });
        else {
          if (cb.length >= 2 && cb[0] === 0x24 && cb[1] === 0x21) { toks.push({ value: decodeUtf8(cb), isOpaque: false }); continue; }
          if (strict && i === 0 && d === 0 && cb[0] === 0x24) throw new ShitDecodeError("unescaped leading $");
          toks.push({ value: unescape_cell(cb, strict), isOpaque: false });
        }
      }
      st.rows.push({ depth: d, cells: toks, usedRs: rowRs });
      if (pos < end && buf[pos] === 0x21) return [pos + 1, true];
    }
  }
  return [pos, false];
}

export function parse_stream(wire: string | Uint8Array, strict = true, maxBytes = DEFAULT_MAX_FRAME_BYTES, maxDepth = DEFAULT_MAX_DEPTH, initialCodec = "raw", extraExts?: Iterable<string>): StreamResult {
  const buf = stripInertNewlines(wire);
  const exts = extraExts ? new Set([...SUPPORTED_EXTENSIONS, ...extraExts]) : SUPPORTED_EXTENSIONS;
  const st: PState = { version: VERSION, codec: initialCodec, directives: [], rows: [], symbols: new Map(), usedRs: false };
  const [pos, closed] = parseRegion(buf, 0, buf.length, st, strict, maxBytes, maxDepth, exts);
  return { version: st.version, codec: st.codec, directives: st.directives, rows: st.rows, symbols: st.symbols, closedInline: closed, consumedBytes: pos, usedRs: st.usedRs };
}

export function parseTree(wire: string | Uint8Array, strict = true, maxDepth = DEFAULT_MAX_DEPTH): [StreamResult, TreeNode[]] {
  const res = parse_stream(wire, strict, DEFAULT_MAX_FRAME_BYTES, maxDepth);
  const vr: TreeNode = { depth: -1, cells: [], children: [] };
  const stack: TreeNode[] = [vr];
  for (const r of res.rows) {
    if (r.depth > maxDepth || r.depth > stack.length - 1) throw new DepthJumpError(`invalid depth ${r.depth}`);
    while (stack.length - 1 > r.depth) stack.pop();
    const nd: TreeNode = { depth: r.depth, cells: r.cells, children: [] };
    stack[stack.length - 1].children.push(nd); stack.push(nd);
  }
  return [res, vr.children];
}

export function encodeDirective(root: string, ctx: readonly string[], vals: readonly string[], useRs = false): string {
  const cr = root.startsWith("$") ? root.slice(1) : root;
  const parts = [`$${cr}`, ...ctx, "!" + (vals.length ? escape_cell(vals[0]) : ""), ...vals.slice(1).map(escape_cell)];
  return parts.join(COL_SEP) + (useRs ? ROW_SEP_RS : ROW_SEP);
}

export function encodeRow(depth: number, cells: readonly string[], useRs = false): string {
  return COL_SEP.repeat(depth) + cells.map(escape_cell).join(COL_SEP) + (useRs ? ROW_SEP_RS : ROW_SEP);
}

export function wrapLengthFramed(bodyWire: string | Uint8Array, includeVer = true, useRs = false): Uint8Array {
  const raw = stripInertNewlines(bodyWire);
  const chunks: Uint8Array[] = [];
  if (includeVer) chunks.push(enc.encode(encodeDirective("shit", ["ver"], [VERSION], useRs)));
  if (useRs) chunks.push(enc.encode(encodeDirective("shit", ["wire", "alias"], ["0x1E"], true)));
  chunks.push(enc.encode(encodeDirective("shit", ["wire", "bytes"], [String(raw.length)], useRs)));
  chunks.push(raw);
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

export function encodeKv(pairs: ReadonlyArray<[string, string]>, includeHeader = true, useRs = false): string {
  let out = includeHeader ? encodeDirective("shit", ["ver"], [VERSION], useRs) + encodeDirective("shit", ["codec", "kv"], [VERSION], useRs) : "";
  for (const [k, v] of pairs) out += encodeRow(0, [k, v], useRs);
  return out;
}

export function decodeKv(wire: string | Uint8Array, strict = true): Array<[string, string]> {
  const res = parse_stream(wire, strict, DEFAULT_MAX_FRAME_BYTES, DEFAULT_MAX_DEPTH, "kv");
  const out: Array<[string, string]> = [];
  for (const r of res.rows) {
    if (!r.cells.length) continue;
    if (r.cells.length !== 2) throw new ShitDecodeError("kv row expected 2 cells");
    out.push([r.cells[0].value, r.cells[1].value]);
  }
  return out;
}

export function encodeTab(cols: readonly string[], rows: ReadonlyArray<readonly string[]>, includeHeader = true, useRs = false): string {
  let out = includeHeader ? encodeDirective("shit", ["ver"], [VERSION], useRs) + encodeDirective("shit", ["codec", "tab"], [VERSION], useRs) : "";
  out += encodeRow(0, cols, useRs);
  for (const r of rows) { if (r.length !== cols.length) throw new ShitDecodeError("tab width mismatch"); out += encodeRow(0, r, useRs); }
  return out;
}

export function decodeTab(wire: string | Uint8Array, strict = true): { columns: string[]; rows: string[][] } {
  const res = parse_stream(wire, strict, DEFAULT_MAX_FRAME_BYTES, DEFAULT_MAX_DEPTH, "tab");
  const ne = res.rows.filter((r) => r.cells.length > 0);
  if (!ne.length) return { columns: [], rows: [] };
  const columns = ne[0].cells.map((c) => c.value);
  const rows = ne.slice(1).map((r) => r.cells.map((c) => c.value));
  if (rows.some((r) => r.length !== columns.length)) throw new ShitDecodeError("tab width mismatch");
  return { columns, rows };
}

export function jsonStrToShit(jsonText: string, includeHeader = true, useRs = false): string {
  const n = jsonText.length; let pos = 0;
  const skip = (): void => { while (pos < n && " \t\r\n".includes(jsonText[pos])) pos++; };
  const pstr = (): string => {
    if (jsonText[pos++] !== '"') throw new ShitDecodeError("expected JSON string");
    let s = "";
    while (pos < n) {
      const ch = jsonText[pos++];
      if (ch === '"') return s;
      if (ch === "\\") {
        const e = jsonText[pos++];
        if (e === '"' || e === "\\" || e === "/") s += e;
        else if (e === "b") s += "\b"; else if (e === "f") s += "\f"; else if (e === "n") s += "\n"; else if (e === "r") s += "\r"; else if (e === "t") s += "\t";
        else if (e === "u") { s += String.fromCharCode(Number.parseInt(jsonText.slice(pos, pos + 4), 16)); pos += 4; }
        else throw new ShitDecodeError(`invalid escape \\${e}`);
      } else s += ch;
    }
    throw new ShitDecodeError("unterminated JSON string");
  };
  const sep = useRs ? ROW_SEP_RS : ROW_SEP;
  const parts = includeHeader ? [encodeDirective("shit", ["ver"], [VERSION], useRs), encodeDirective("shit", ["codec", "json"], [VERSION], useRs)] : [];
  const emitVal = (depth: number, key: string | null): void => {
    skip();
    const pre = COL_SEP.repeat(depth) + (key === null ? "" : `${key === "" ? "@0!" : escape_cell(key)}#`);
    const ch = jsonText[pos];
    if (ch === '"') { parts.push(`${pre}s:${escape_cell(pstr())}${sep}`); return; }
    if (ch === "{") {
      parts.push(`${pre}o:${sep}`); pos++; skip();
      if (jsonText[pos] === "}") { pos++; return; }
      while (true) {
        skip(); const k = pstr(); skip(); if (jsonText[pos++] !== ":") throw new ShitDecodeError("expected ':'");
        emitVal(depth + 1, k); skip();
        if (jsonText[pos] === ",") { pos++; continue; }
        if (jsonText[pos] === "}") { pos++; return; }
        throw new ShitDecodeError("expected ',' or '}'");
      }
    }
    if (ch === "[") {
      parts.push(`${pre}a:${sep}`); pos++; skip();
      if (jsonText[pos] === "]") { pos++; return; }
      while (true) {
        emitVal(depth + 1, null); skip();
        if (jsonText[pos] === ",") { pos++; continue; }
        if (jsonText[pos] === "]") { pos++; return; }
        throw new ShitDecodeError("expected ',' or ']'");
      }
    }
    if (jsonText.startsWith("true", pos)) { pos += 4; parts.push(`${pre}b:1${sep}`); return; }
    if (jsonText.startsWith("false", pos)) { pos += 5; parts.push(`${pre}b:0${sep}`); return; }
    if (jsonText.startsWith("null", pos)) { pos += 4; parts.push(`${pre}0:${sep}`); return; }
    const m = JSON_NUM_PREFIX.exec(jsonText.slice(pos));
    if (m) { pos += m[0].length; parts.push(`${pre}n:${m[0]}${sep}`); return; }
    throw new ShitDecodeError(`invalid JSON at ${pos}`);
  };
  emitVal(0, null);
  return parts.join("");
}

export function shitToJsonStr(wire: string | Uint8Array, strict = true): string {
  const [, roots] = parseTree(wire, strict);
  if (roots.length !== 1) throw new ShitDecodeError("json profile expects 1 root");
  const render = (tn: TreeNode, expectKey: boolean): string => {
    const pre = expectKey ? `${JSON.stringify(tn.cells[0].value)}:` : "";
    const txt = expectKey ? tn.cells[1].value : tn.cells[0].value;
    const tag = txt[0], body = txt.slice(2);
    if (tag === "o") return `${pre}{${tn.children.map((c) => render(c, true)).join(",")}}`;
    if (tag === "a") return `${pre}[${tn.children.map((c) => render(c, false)).join(",")}]`;
    if (tag === "s") return `${pre}${JSON.stringify(body)}`;
    if (tag === "n") { if (!JSON_NUM_FULL.test(body)) throw new ShitDecodeError("bad number"); return `${pre}${body}`; }
    if (tag === "b") return `${pre}${body === "1" ? "true" : "false"}`;
    if (tag === "0") return `${pre}null`;
    throw new ShitDecodeError(`unknown JSON tag ${tag}`);
  };
  return render(roots[0], false);
}

const xmlUnesc = (t: string): string => t.replace(/&(amp|lt|gt|quot|apos|#x[0-9A-Fa-f]+|#[0-9]+);/g, (_m, e: string) =>
  e === "amp" ? "&" : e === "lt" ? "<" : e === "gt" ? ">" : e === "quot" ? '"' : e === "apos" ? "'" :
  e.startsWith("#x") ? String.fromCodePoint(Number.parseInt(e.slice(2), 16)) : String.fromCodePoint(Number.parseInt(e.slice(1), 10)));
const xmlEscT = (t: string): string => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const xmlEscA = (t: string): string => xmlEscT(t).replace(/"/g, "&quot;").replace(/\r/g, "&#13;").replace(/\n/g, "&#10;").replace(/\t/g, "&#9;");

export function xmlToShit(xmlText: string, includeHeader = true, useRs = false): string {
  type XN = { k: string; tag?: string; attrs?: Array<[string, string]>; txt?: string; tgt?: string; ch?: XN[] };
  const n = xmlText.length; let pos = xmlText.startsWith("\ufeff") ? 1 : 0;
  const roots: XN[] = [], stack: XN[] = [];
  const add = (nd: XN): void => { (stack.length ? stack[stack.length - 1].ch! : roots).push(nd); };
  while (pos < n) {
    if (xmlText[pos] === "<") {
      if (xmlText.startsWith("<!--", pos)) { const e = xmlText.indexOf("-->", pos + 4); add({ k: "C", txt: xmlText.slice(pos + 4, e) }); pos = e + 3; }
      else if (xmlText.startsWith("<![CDATA[", pos)) { const e = xmlText.indexOf("]]>", pos + 9); add({ k: "D", txt: xmlText.slice(pos + 9, e) }); pos = e + 3; }
      else if (xmlText.startsWith("<?", pos)) {
        const e = xmlText.indexOf("?>", pos + 2), inn = xmlText.slice(pos + 2, e), ws = /[ \t\r\n]+/.exec(inn);
        const tgt = ws ? inn.slice(0, ws.index) : inn, dat = ws ? inn.slice(ws.index + ws[0].length) : "";
        if (tgt.toLowerCase() !== "xml") add({ k: "P", tgt, txt: dat });
        pos = e + 2;
      } else if (xmlText.startsWith("</", pos)) { pos = xmlText.indexOf(">", pos + 2) + 1; stack.pop(); }
      else {
        pos++; while (pos < n && " \t\r\n".includes(xmlText[pos])) pos++;
        const ts = pos; while (pos < n && !" \t\r\n/>".includes(xmlText[pos])) pos++;
        const tag = xmlText.slice(ts, pos), attrs: Array<[string, string]> = []; let sc = false;
        while (pos < n) {
          while (pos < n && " \t\r\n".includes(xmlText[pos])) pos++;
          if (xmlText.startsWith("/>", pos)) { sc = true; pos += 2; break; }
          if (xmlText[pos] === ">") { pos++; break; }
          const as = pos; while (pos < n && !"= \t\r\n/>".includes(xmlText[pos])) pos++;
          const an = xmlText.slice(as, pos);
          while (pos < n && " \t\r\n".includes(xmlText[pos])) pos++; pos++;
          while (pos < n && " \t\r\n".includes(xmlText[pos])) pos++;
          const q = xmlText[pos++], ve = xmlText.indexOf(q, pos);
          attrs.push([an, xmlUnesc(xmlText.slice(pos, ve))]); pos = ve + 1;
        }
        const el: XN = { k: "E", tag, attrs, ch: [] }; add(el); if (!sc) stack.push(el);
      }
    } else {
      let nx = xmlText.indexOf("<", pos); if (nx === -1) nx = n;
      const rt = xmlText.slice(pos, nx);
      if (stack.length || rt.trim()) add({ k: "T", txt: xmlUnesc(rt) });
      pos = nx;
    }
  }
  const s2i = new Map<string, number>(), i2s: string[] = [];
  const intern = (nm: string): void => { if (!s2i.has(nm)) { s2i.set(nm, i2s.length); i2s.push(nm); } };
  const col = (ls: XN[]): void => { for (const nd of ls) if (nd.k === "E") { intern(nd.tag!); for (const [ak] of nd.attrs!) intern(ak); col(nd.ch!); } };
  col(roots);
  const sep = useRs ? ROW_SEP_RS : ROW_SEP;
  const out = includeHeader ? [encodeDirective("shit", ["ver"], [VERSION], useRs), encodeDirective("shit", ["codec", "xml"], [VERSION], useRs)] : [];
  i2s.forEach((nm, id) => out.push(encodeDirective("sym", [String(id)], [nm], useRs)));
  const em = (nd: XN, d: number): void => {
    const p = COL_SEP.repeat(d);
    if (nd.k === "E") {
      out.push(`${p}E#${s2i.get(nd.tag!)}${nd.attrs!.map(([ak, av]) => `#${s2i.get(ak)}=${escape_cell(av)}`).join("")}${sep}`);
      for (const c of nd.ch!) em(c, d + 1);
    } else if (nd.k === "P") out.push(`${p}P#${escape_cell(nd.tgt!)}#${escape_cell(nd.txt!)}${sep}`);
    else out.push(`${p}${nd.k}#${escape_cell(nd.txt!)}${sep}`);
  };
  for (const nd of roots) em(nd, 0);
  return out.join("");
}

export function shitToXml(wire: string | Uint8Array, strict = true): string {
  const [res, roots] = parseTree(wire, strict);
  const syms = res.symbols;
  const render = (tn: TreeNode): string => {
    const k = tn.cells[0].value;
    if (k === "E") {
      const tag = syms.get(Number(tn.cells[1].value))!;
      const attrs = tn.cells.slice(2).map((c) => {
        const eq = c.value.indexOf("=");
        return ` ${syms.get(Number(c.value.slice(0, eq)))}="${xmlEscA(c.value.slice(eq + 1))}"`;
      }).join("");
      return tn.children.length ? `<${tag}${attrs}>${tn.children.map(render).join("")}</${tag}>` : `<${tag}${attrs}/>`;
    }
    if (k === "T") return xmlEscT(tn.cells[1].value);
    if (k === "C") return `<!--${tn.cells[1].value}-->`;
    if (k === "D") return `<![CDATA[${tn.cells[1].value}]]>`;
    return tn.cells[2].value ? `<?${tn.cells[1].value} ${tn.cells[2].value}?>` : `<?${tn.cells[1].value}?>`;
  };
  return roots.map(render).join("");
}

function findOpaqueEnd(text: string, bangIdx: number, declared: number): number {
  const after = text.slice(bangIdx + 1), ab = enc.encode(after);
  if (declared >= 0 && declared <= ab.length) {
    try {
      const ps = decStrict.decode(ab.subarray(0, declared));
      if (!ps.startsWith("$") || ps.endsWith(ROW_SEP) || ps.endsWith(ROW_SEP_RS)) {
        const r = ab.subarray(declared);
        if (!r.length || r[0] === 0x23 || r[0] === 0x1e || (r.length >= 2 && r[0] === 0xc2 && r[1] === 0xa4)) return bangIdx + 1 + ps.length;
      }
    } catch {}
  }
  if (declared >= 0 && declared <= after.length) {
    const ei = bangIdx + 1 + declared, t = text[ei];
    if (t === undefined || t === "#" || t === ROW_SEP || t === ROW_SEP_RS) return ei;
  }
  if (after.startsWith("$")) {
    for (let i = 0; i < after.length; i++) {
      if ((after[i] === ROW_SEP || after[i] === ROW_SEP_RS) && (after[i + 1] === undefined || after[i + 1] === "#" || after[i + 1] === ROW_SEP || after[i + 1] === ROW_SEP_RS)) return bangIdx + 1 + i + 1;
    }
  }
  return text.length;
}

function repairCells(seg: string): string {
  let out = "", i = 0, atB = true;
  while (i < seg.length) {
    const ch = seg[i];
    if (atB && ch === "@") {
      let j = i + 1; while (j < seg.length && seg[j] >= "0" && seg[j] <= "9") j++;
      if (j > i + 1 && j < seg.length && seg[j] === "!") {
        const ei = findOpaqueEnd(seg, j, Number.parseInt(seg.slice(i + 1, j), 10));
        const fix = repairCells(seg.slice(j + 1, ei));
        out += `@${utf8ByteLength(fix)}!${fix}`; i = ei; atB = false; continue;
      }
    }
    if (ch === " ") { out += VIS_SPACE; atB = false; }
    else if (ch === "#" || ch === ROW_SEP || ch === ROW_SEP_RS) { out += ch; atB = true; }
    else { out += ch; atB = false; }
    i++;
  }
  return out;
}

export function extractSheet(raw: string | Uint8Array): string {
  const text = typeof raw === "string" ? raw : decodeUtf8(raw);
  if (!text) return "";
  const stripped = text.split(/\r?\n/).filter((l) => !l.trimStart().startsWith("```")).join("");
  const buf = stripInertNewlines(stripped);
  const n = buf.length;
  if (n < 3) return "";

  let startPos = -1, isSlug = false, i = 0;
  while (i < n) {
    if (buf[i] === 0x24) {
      if (i + 2 < n && buf[i + 1] === 0x23 && buf[i + 2] === 0x21) { startPos = i; isSlug = true; break; }
      if (i + 5 < n && buf[i + 1] === 0x73 && buf[i + 2] === 0x68 && buf[i + 3] === 0x69 && buf[i + 4] === 0x74 && buf[i + 5] === 0x23) {
        startPos = i; isSlug = false; break;
      }
      if (i + 1 < n && buf[i + 1] === 0x21) {
        let j = i + 2;
        while (j < n) {
          if (buf[j] === 0x23 && j + 1 < n && buf[j + 1] === 0x21) { j += 2; break; }
          const sp = sepAt(buf, j, n);
          if (sp > 0) { j += sp; break; }
          if (buf[j] === 0x20 || buf[j] === 0x09) break;
          j++;
        }
        i = j; continue;
      }
    }
    i++;
  }
  if (startPos < 0) return "";

  let bookend = false, bodyStart = startPos;
  if (isSlug) {
    const bsep = sepAt(buf, startPos + 3, n);
    if (bsep > 0) {
      bookend = true; bodyStart = startPos + 3 + bsep;
    } else {
      let p = startPos + 3, hashIdx = -1, bangIdx = -1, verbOk = true;
      while (p < n) {
        if (sepAt(buf, p, n) > 0) break;
        if (buf[p] === 0x23 && hashIdx < 0) {
          hashIdx = p; let dp = p + 1;
          while (dp < n && buf[dp] >= 0x30 && buf[dp] <= 0x39) dp++;
          if (dp > p + 1 && dp < n && buf[dp] === 0x21) bangIdx = dp;
          break;
        }
        if (buf[p] <= 0x20 || buf[p] === 0x21 || buf[p] === 0x24 || buf[p] === 0x7f) { verbOk = false; break; }
        p++;
      }
      if (verbOk && hashIdx > startPos + 3 && bangIdx > hashIdx + 1) {
        const vStr = decodeUtf8(buf.subarray(startPos + 3, hashIdx));
        let ls = ""; for (let k = hashIdx + 1; k < bangIdx; k++) ls += String.fromCharCode(buf[k]);
        const blen = Number.parseInt(ls, 10), bpos = bangIdx + 1;
        if (bpos + blen <= n) return "$#!" + vStr + ROW_SEP + decodeUtf8(buf.subarray(bpos, bpos + blen));
      }
    }
  }

  let pos = bodyStart, atCellStart = true, lastSepEnd = 0;
  while (pos < n) {
    if (atCellStart && buf[pos] === 0x40) {
      let dp = pos + 1;
      while (dp < n && buf[dp] >= 0x30 && buf[dp] <= 0x39) dp++;
      if (dp > pos + 1 && dp < n && buf[dp] === 0x21) {
        let ls = ""; for (let k = pos + 1; k < dp; k++) ls += String.fromCharCode(buf[k]);
        const pend = dp + 1 + Number.parseInt(ls, 10);
        if (pend <= n) { pos = pend; atCellStart = false; continue; }
      }
    }
    if (atCellStart && pos + 1 < n && buf[pos] === 0x24 && buf[pos + 1] === 0x21) {
      pos += 2;
      while (pos < n) {
        if (buf[pos] === 0x23 && pos + 1 < n && buf[pos + 1] === 0x21) { pos += 2; atCellStart = false; break; }
        if (sepAt(buf, pos, n) > 0) break;
        pos++;
      }
      continue;
    }
    if (bookend && atCellStart && pos + 2 < n && buf[pos] === 0x24 && buf[pos + 1] === 0x23 && buf[pos + 2] === 0x21) {
      if (sepAt(buf, pos + 3, n) > 0) return decodeUtf8(buf.subarray(bodyStart, pos));
    }
    if (buf[pos] === 0x23) { atCellStart = true; pos++; continue; }
    const sp = sepAt(buf, pos, n);
    if (sp > 0) {
      lastSepEnd = pos + sp;
      if (!bookend && pos + sp < n && buf[pos + sp] === 0x21) return decodeUtf8(buf.subarray(startPos, pos + sp + 1));
      pos += sp; atCellStart = true; continue;
    }
    atCellStart = false; pos++;
  }
  if (bookend) return decodeUtf8(buf.subarray(bodyStart, lastSepEnd > bodyStart ? lastSepEnd : n));
  return decodeUtf8(buf.subarray(startPos, lastSepEnd > startPos ? lastSepEnd : n));
}

export function sanitizeBoundary(rawText: string): string {
  let cleaned = extractSheet(rawText);
  if (!cleaned) {
    cleaned = rawText.split(/\r?\n/).filter((l) => !l.trimStart().startsWith("```")).join("").replace(/[\r\n]/g, "");
  }
  const hc = cleaned.endsWith(ROW_SEP + BANG) || cleaned.endsWith(ROW_SEP_RS + BANG);
  const core = hc ? cleaned.slice(0, -1) : cleaned;
  const m = /\$(shit#wire#bytes#!|#!wire#bytes#)([0-9]+)(\u00a4|\x1e)/.exec(core);
  const reb = m
    ? `${repairCells(core.slice(0, m.index))}${m[1].startsWith("#!") ? "$#!wire#bytes#" : "$shit#wire#bytes#!"}${utf8ByteLength(repairCells(core.slice(m.index + m[0].length)))}${m[3]}${repairCells(core.slice(m.index + m[0].length))}`
    : repairCells(core);
  return hc ? reb + BANG : reb;
}

export {
  escape_cell as escapeCell,
  unescape_cell as unescapeCell,
  encode_frame_bytes as encodeFrameBytes,
  encode_frame as encodeFrame,
  decode_frame as decodeFrame,
  parse_stream as parseStream,
};

