"""Shorthand Implicative Text (SHIT / $#!¤) v6.9 Reference Codec (Python 3)

Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
Zero external runtime dependencies; exact UTF-8 byte counting.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

VERSION = "6.9"
ROW_SEP = "\u00a4"
ROW_SEP_RS = "\x1e"
COL_SEP = "#"
DIR_ROOT = "$"
BANG = "!"
VIS_SPACE = "\u00b7"
DEFAULT_MAX_FRAME_BYTES = 16 * 1024 * 1024
DEFAULT_MAX_DEPTH = 128

SUPPORTED_EXTENSIONS = frozenset({
    "core@6.9",
    "raw@6.9",
    "kv@6.9",
    "tab@6.9",
    "json@6.9",
    "xml@6.9",
    "storm@6.9",
})

_AT_DIGITS_BANG_RE = re.compile(r"^@[0-9]+!")
_IDENT_RE = re.compile(r"^[A-Za-z0-9_.\-/]+$")
_JSON_NUM_RE = re.compile(r"^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$")
_JSON_NUM_PREFIX_RE = re.compile(r"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?")
_XML_ENTITY_RE = re.compile(r"&(#x[0-9A-Fa-f]+|#[0-9]+|[A-Za-z_:][A-Za-z0-9._:-]*);")


class ShitError(Exception): pass
class ShitFramingError(ShitError): pass
class ShitDecodeError(ShitError): pass
class DepthJumpError(ShitError): pass
class UnsupportedRequirementError(ShitError): pass


@dataclass(frozen=True)
class CellToken:
    value: str
    is_opaque: bool = False
    raw_bytes: Optional[bytes] = None


@dataclass
class DirectiveRow:
    root: str
    context: List[str]
    values: List[str]
    raw_values: List[CellToken]
    used_rs: bool = False


@dataclass
class DataRow:
    depth: int
    cells: List[CellToken]
    used_rs: bool = False


@dataclass
class TreeNode:
    depth: int
    cells: List[CellToken]
    children: List["TreeNode"] = field(default_factory=list)


@dataclass
class StreamResult:
    version: str
    codec: str
    directives: List[DirectiveRow]
    rows: List[DataRow]
    symbols: Dict[int, str]
    closed_inline: bool
    consumed_bytes: int
    used_rs: bool


def strip_inert_newlines(data: Union[str, bytes, bytearray]) -> bytes:
    raw = data.encode("utf-8") if isinstance(data, str) else bytes(data)
    if raw.startswith(b"\xef\xbb\xbf"):
        raw = raw[3:]
    try:
        raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ShitDecodeError(f"invalid UTF-8 input: {exc}") from exc
    return raw.replace(b"\r", b"").replace(b"\n", b"")


def escape_cell(raw: str) -> str:
    if not raw:
        return ""
    out: List[str] = []
    start = 0
    if _AT_DIGITS_BANG_RE.match(raw):
        out.append("%40")
        start = 1
    for ch in raw[start:]:
        code = ord(ch)
        if ch == "%": out.append("%25")
        elif ch == " ": out.append(VIS_SPACE)
        elif ch == VIS_SPACE: out.append("%B7")
        elif ch == "#": out.append("%23")
        elif ch == ROW_SEP: out.append("%A4")
        elif ch == "$": out.append("%24")
        elif ch == "!": out.append("%21")
        elif ch == "\r": out.append("%0D")
        elif ch == "\n": out.append("%0A")
        elif ch == "\t": out.append("%09")
        elif code == 0x1E: out.append("%1E")
        elif code <= 0x1F or code == 0x7F: out.append(f"%{code:02X}")
        else: out.append(ch)
    return "".join(out)


def _pending_utf8_len(buf: bytearray) -> int:
    n = len(buf)
    for back in range(min(3, n)):
        b = buf[n - 1 - back]
        if (b & 0xC0) != 0x80:
            exp = 2 if 0xC2 <= b <= 0xDF else 3 if 0xE0 <= b <= 0xEF else 4 if 0xF0 <= b <= 0xF4 else 0
            return exp - (back + 1) if exp > (back + 1) else 0
    return 0


def _flush_utf8(buf: bytearray, out: List[str], strict: bool) -> None:
    if not buf:
        return
    try:
        out.append(bytes(buf).decode("utf-8"))
    except UnicodeDecodeError as exc:
        if strict:
            raise ShitDecodeError(f"invalid UTF-8 escape: {exc}") from exc
        out.append(bytes(buf).decode("utf-8", errors="replace"))
    buf.clear()


def _is_hex(b: int) -> bool:
    return (0x30 <= b <= 0x39) or (0x41 <= b <= 0x46) or (0x61 <= b <= 0x66)


def unescape_cell(wire: Union[str, bytes], strict: bool = True) -> str:
    raw = wire.encode("utf-8") if isinstance(wire, str) else bytes(wire)
    if strict:
        try:
            raw.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise ShitDecodeError(f"invalid UTF-8 in cell: {exc}") from exc
    out: List[str] = []
    buf = bytearray()
    i, n = 0, len(raw)
    while i < n:
        b = raw[i]
        if b == 0xC2 and i + 1 < n and raw[i + 1] == 0xB7:
            _flush_utf8(buf, out, strict); out.append(" "); i += 2; continue
        if b == 0x25:
            if i + 2 < n and _is_hex(raw[i + 1]) and _is_hex(raw[i + 2]):
                val = int(raw[i + 1 : i + 3].decode("ascii"), 16)
                if _pending_utf8_len(buf) > 0 and 0x80 <= val <= 0xBF:
                    buf.append(val)
                elif val == 0xB7:
                    _flush_utf8(buf, out, strict); out.append(VIS_SPACE)
                elif val == 0xA4:
                    _flush_utf8(buf, out, strict); out.append(ROW_SEP)
                else:
                    buf.append(val)
                i += 3; continue
            if strict:
                raise ShitDecodeError("malformed percent escape in cell")
            buf.append(b); i += 1; continue
        if strict and (b == 0x20 or b <= 0x1F or b == 0x7F or b in (0x21, 0x24)):
            raise ShitDecodeError(f"forbidden raw byte 0x{b:02X} in cell")
        buf.append(b); i += 1
    _flush_utf8(buf, out, strict)
    return "".join(out)


def encode_addr(segments: Sequence[str]) -> str:
    """Section 12.6: '$!' + escaped breadcrumb segments joined by '#' + '#!'. First segment '' means POSIX root."""
    if not segments: raise ShitDecodeError("address needs at least one segment")
    return "$!" + "#".join(escape_cell(x) for x in segments) + "#!"


def decode_addr(cell: str, strict: bool = False) -> List[str]:
    if not cell.startswith("$!"): raise ShitDecodeError("not an address cell")
    body = cell[2:]
    if body.endswith("#!"): body = body[:-2]
    return [unescape_cell(x, strict) for x in body.split("#")]


def encode_opaque_cell(payload: Union[str, bytes]) -> str:
    clean = strip_inert_newlines(payload)
    return f"@{len(clean)}!{clean.decode('utf-8')}"


def encode_frame_bytes(path: str, payload: Union[str, bytes], use_rs: bool = False) -> bytes:
    if not path or any(c in path for c in ("#", "!", "$", ROW_SEP, ROW_SEP_RS, " ")) or any(ord(c) <= 0x1F or ord(c) == 0x7F for c in path):
        raise ShitFramingError(f"invalid frame path: {path!r}")
    body = strip_inert_newlines(payload)
    term = b"\x1e" if use_rs else b"\xc2\xa4"
    return f"${path}#{len(body)}!".encode("utf-8") + body + term


def encode_frame(path: str, payload: Union[str, bytes], use_rs: bool = False) -> str:
    return encode_frame_bytes(path, payload, use_rs=use_rs).decode("utf-8")


def decode_frame(wire: Union[str, bytes], max_frame_bytes: int = DEFAULT_MAX_FRAME_BYTES, require_eof: bool = True) -> Tuple[str, str, bool]:
    buf = strip_inert_newlines(wire)
    n = len(buf)
    if n < 5 or buf[0] != 0x24:
        raise ShitFramingError("frame must start with '$'")
    h_idx = buf.find(b"#", 1)
    if h_idx <= 1:
        raise ShitFramingError("missing frame path")
    for b in buf[1:h_idx]:
        if b <= 0x20 or b in (0x21, 0x23, 0x24, 0x7F):
            raise ShitFramingError("invalid byte in frame path")
    path = buf[1:h_idx].decode("utf-8")
    b_idx = buf.find(b"!", h_idx + 1)
    if b_idx <= h_idx + 1 or not all(0x30 <= b <= 0x39 for b in buf[h_idx + 1 : b_idx]):
        raise ShitFramingError("invalid frame byte size")
    size = int(buf[h_idx + 1 : b_idx].decode("ascii"))
    if size > max_frame_bytes:
        raise ShitFramingError(f"frame size {size} exceeds cap {max_frame_bytes}")
    b_start, b_end = b_idx + 1, b_idx + 1 + size
    if b_end >= n:
        raise ShitFramingError("truncated frame body or missing terminator")
    payload = buf[b_start:b_end].decode("utf-8")
    pos = b_end
    if buf[pos] == 0x1E:
        used_rs = True; pos += 1
    elif pos + 1 < n and buf[pos] == 0xC2 and buf[pos + 1] == 0xA4:
        used_rs = False; pos += 2
    else:
        raise ShitFramingError("missing single row terminator")
    if pos < n and buf[pos] == 0x21:
        pos += 1
    if require_eof and pos != n:
        raise ShitFramingError("trailing bytes or double terminator")
    return path, payload, used_rs


def _parse_region(buf: bytes, start: int, end: int, state: Dict[str, Any], strict: bool, max_frame_bytes: int, max_depth: int, exts: frozenset[str]) -> Tuple[int, bool]:
    pos = start
    while pos < end:
        if buf[pos] == 0x1E:
            state["used_rs"] = True; state["rows"].append(DataRow(0, [], True)); pos += 1
            if pos < end and buf[pos] == 0x21: return pos + 1, True
            continue
        if pos + 1 < end and buf[pos] == 0xC2 and buf[pos + 1] == 0xA4:
            state["rows"].append(DataRow(0, [], False)); pos += 2
            if pos < end and buf[pos] == 0x21: return pos + 1, True
            continue

        leading = 0
        while pos < end and buf[pos] == 0x23:
            leading += 1
            if leading > max_depth: raise ShitFramingError("max_depth exceeded")
            pos += 1

        raw_cells: List[Tuple[bool, bytes]] = []
        row_rs, done = False, False
        if pos < end and (buf[pos] == 0x1E or (pos + 1 < end and buf[pos] == 0xC2 and buf[pos + 1] == 0xA4)):
            row_rs = buf[pos] == 0x1E
            if row_rs: state["used_rs"] = True
            pos += 1 if row_rs else 2
            raw_cells.append((False, b"")); done = True

        while not done:
            if pos >= end: raise ShitFramingError("unterminated row")
            is_op = False
            if buf[pos] == 0x40:
                dp = pos + 1
                while dp < end and 0x30 <= buf[dp] <= 0x39: dp += 1
                if dp > pos + 1 and dp < end and buf[dp] == 0x21:
                    op_len = int(buf[pos + 1 : dp].decode("ascii"))
                    if op_len > max_frame_bytes: raise ShitFramingError("opaque cell exceeds cap")
                    ps, pe = dp + 1, dp + 1 + op_len
                    if pe > end: raise ShitFramingError("truncated @<BYTES>! cell")
                    pb = buf[ps:pe]; pb.decode("utf-8")
                    raw_cells.append((True, pb)); is_op = True; pos = pe
                    if pos >= end: raise ShitFramingError("missing delimiter after @<BYTES>!")
                    if buf[pos] == 0x23:
                        pos += 1
                        if pos < end and (buf[pos] == 0x1E or (pos + 1 < end and buf[pos] == 0xC2 and buf[pos + 1] == 0xA4)):
                            row_rs = buf[pos] == 0x1E
                            if row_rs: state["used_rs"] = True
                            pos += 1 if row_rs else 2
                            raw_cells.append((False, b"")); done = True
                    elif buf[pos] == 0x1E:
                        row_rs = True; state["used_rs"] = True; pos += 1; done = True
                    elif pos + 1 < end and buf[pos] == 0xC2 and buf[pos + 1] == 0xA4:
                        pos += 2; done = True
                    else:
                        raise ShitFramingError("invalid byte after @<BYTES>!")
            if not is_op and buf[pos : pos + 2] == b"$!":
                # Section 12.6 address span: '#' splits breadcrumbs; '#!' closes; row delimiter closes implicitly.
                cs = pos; pos += 2
                while True:
                    if pos >= end: raise ShitFramingError("unterminated row")
                    if buf[pos] == 0x23 and pos + 1 < end and buf[pos + 1] == 0x21:
                        pos += 2; raw_cells.append((False, buf[cs:pos]))
                        if pos < end and buf[pos] == 0x1E: row_rs = True; state["used_rs"] = True; pos += 1; done = True
                        elif pos + 1 < end and buf[pos] == 0xC2 and buf[pos + 1] == 0xA4: pos += 2; done = True
                        break
                    if buf[pos] == 0x1E:
                        raw_cells.append((False, buf[cs:pos])); row_rs = True; state["used_rs"] = True; pos += 1; done = True; break
                    if buf[pos] == 0xC2 and pos + 1 < end and buf[pos + 1] == 0xA4:
                        raw_cells.append((False, buf[cs:pos])); pos += 2; done = True; break
                    pos += 1
                is_op = True
            if not is_op:
                cs = pos
                while True:
                    if pos >= end: raise ShitFramingError("unterminated row")
                    b = buf[pos]
                    if b == 0x23:
                        raw_cells.append((False, buf[cs:pos])); pos += 1
                        if pos < end and (buf[pos] == 0x1E or (pos + 1 < end and buf[pos] == 0xC2 and buf[pos + 1] == 0xA4)):
                            row_rs = buf[pos] == 0x1E
                            if row_rs: state["used_rs"] = True
                            pos += 1 if row_rs else 2
                            raw_cells.append((False, b"")); done = True
                        break
                    if b == 0x1E:
                        raw_cells.append((False, buf[cs:pos])); row_rs = True; state["used_rs"] = True; pos += 1; done = True; break
                    if b == 0xC2 and pos + 1 < end and buf[pos + 1] == 0xA4:
                        raw_cells.append((False, buf[cs:pos])); pos += 2; done = True; break
                    pos += 1

        is_dir = leading == 0 and len(raw_cells) >= 2 and not raw_cells[0][0] and raw_cells[0][1].startswith(b"$") and not raw_cells[0][1].startswith(b"$!") and any((not op) and cb.startswith(b"!") for op, cb in raw_cells[1:])
        if is_dir:
            ctx: List[str] = []
            vals: List[str] = []
            toks: List[CellToken] = []
            is_slug = len(raw_cells[0][1]) == 1 and not raw_cells[1][0] and raw_cells[1][1].startswith(b"!")
            if is_slug:
                verb_b = raw_cells[1][1][1:]
                v_start = 2
                if not verb_b:
                    root = "$#!"
                else:
                    verb = verb_b.decode("utf-8")
                    if strict and not _IDENT_RE.match(verb):
                        raise ShitDecodeError(f"invalid directive ident: {verb}")
                    if verb == "sym":
                        root = "$sym"
                        if len(raw_cells) >= 4:
                            if raw_cells[2][0]: raise ShitDecodeError("opaque cell in directive context")
                            cs = raw_cells[2][1].decode("utf-8")
                            if strict and not _IDENT_RE.match(cs): raise ShitDecodeError(f"invalid directive ident: {cs}")
                            ctx.append(cs); v_start = 3
                    elif verb in ("tab", "json", "xml", "kv", "storm", "raw"):
                        root = "$shit"; ctx.extend(["codec", verb])
                    elif verb in ("ver", "boot", "name", "req"):
                        root = "$shit"; ctx.append(verb)
                    elif verb in ("codec", "wire", "chk", "delim", "rule", "ai"):
                        root = "$shit"; ctx.append(verb)
                        if len(raw_cells) >= 4:
                            if raw_cells[2][0]: raise ShitDecodeError("opaque cell in directive context")
                            cs = raw_cells[2][1].decode("utf-8")
                            if strict and not _IDENT_RE.match(cs): raise ShitDecodeError(f"invalid directive ident: {cs}")
                            ctx.append(cs); v_start = 3
                    else:
                        root = "$#!"; ctx.append(verb)
                if v_start >= len(raw_cells):
                    vals.append(""); toks.append(CellToken(""))
                else:
                    for op, cb in raw_cells[v_start:]:
                        if op:
                            sv = cb.decode("utf-8"); vals.append(sv); toks.append(CellToken(sv, True, cb))
                        elif cb.startswith(b"$!"):
                            sv = cb.decode("utf-8"); vals.append(sv); toks.append(CellToken(sv))
                        else:
                            sv = unescape_cell(cb, strict); vals.append(sv); toks.append(CellToken(sv))
            else:
                root_s = raw_cells[0][1][1:].decode("utf-8")
                if strict and not _IDENT_RE.match(root_s): raise ShitDecodeError(f"invalid directive root: {root_s}")
                root = "$" + root_s
                b_idx = -1
                for i in range(1, len(raw_cells)):
                    op, cb = raw_cells[i]
                    if not op and cb.startswith(b"!"): b_idx = i; break
                    if op: raise ShitDecodeError("opaque cell in directive context")
                    cs = cb.decode("utf-8")
                    if strict and not _IDENT_RE.match(cs): raise ShitDecodeError(f"invalid directive ident: {cs}")
                    ctx.append(cs)
                v0 = unescape_cell(raw_cells[b_idx][1][1:], strict)
                vals.append(v0); toks.append(CellToken(v0))
                for op, cb in raw_cells[b_idx + 1 :]:
                    if op:
                        sv = cb.decode("utf-8"); vals.append(sv); toks.append(CellToken(sv, True, cb))
                    elif cb.startswith(b"$!"):
                        sv = cb.decode("utf-8"); vals.append(sv); toks.append(CellToken(sv))
                    else:
                        sv = unescape_cell(cb, strict); vals.append(sv); toks.append(CellToken(sv))
            state["directives"].append(DirectiveRow(root, ctx, vals, toks, row_rs))
            if root == "$shit":
                if ctx == ["ver"] and vals: state["version"] = vals[0]
                elif len(ctx) == 2 and ctx[0] == "codec" and vals: state["codec"] = ctx[1]
                elif ctx == ["req"] and vals:
                    for it in vals:
                        if it not in exts: raise UnsupportedRequirementError(f"unsupported requirement: {it}")
                elif len(ctx) == 2 and ctx[0] == "chk" and vals: state["pending_chk"] = (ctx[1].lower(), vals[0].lower())
                elif ctx == ["wire", "bytes"] and vals:
                    if not vals[0].isdigit(): raise ShitFramingError("invalid wire#bytes")
                    blen = int(vals[0])
                    if blen > max_frame_bytes or pos + blen > end: raise ShitFramingError("invalid or truncated wire#bytes")
                    if blen > 0:
                        lb = buf[pos + blen - 1]
                        if not (lb == 0x1E or (blen >= 2 and buf[pos + blen - 2] == 0xC2 and lb == 0xA4)):
                            raise ShitFramingError("wire#bytes body must end on ¤ or 0x1E")
                    chk = state.pop("pending_chk", None)
                    if chk and chk[0] == "sha256" and hashlib.sha256(buf[pos : pos + blen]).hexdigest().lower() != chk[1]:
                        raise ShitFramingError("sha256 checksum mismatch")
                    pos, sub_c = _parse_region(buf, pos, pos + blen, state, strict, max_frame_bytes, max_depth, exts)
                    if sub_c: return pos, True
                    if pos < end and buf[pos] == 0x21: return pos + 1, True
                    continue
            elif root == "$sym" and len(ctx) == 1 and ctx[0].isdigit() and vals:
                state["symbols"][int(ctx[0])] = vals[0]
            if pos < end and buf[pos] == 0x21: return pos + 1, True
        else:
            tokens: List[CellToken] = []
            d = leading
            if state["codec"] in ("kv", "tab") and leading > 0:
                tokens.extend(CellToken("") for _ in range(leading)); d = 0
            for idx, (op, cb) in enumerate(raw_cells):
                if op: tokens.append(CellToken(cb.decode("utf-8"), True, cb))
                else:
                    if cb.startswith(b"$!"): tokens.append(CellToken(cb.decode("utf-8"))); continue
                    if strict and idx == 0 and d == 0 and cb.startswith(b"$"): raise ShitDecodeError("unescaped leading $")
                    tokens.append(CellToken(unescape_cell(cb, strict)))
            state["rows"].append(DataRow(d, tokens, row_rs))
            if pos < end and buf[pos] == 0x21: return pos + 1, True
    return pos, False


def parse_stream(wire: Union[str, bytes], strict: bool = True, max_frame_bytes: int = DEFAULT_MAX_FRAME_BYTES, max_depth: int = DEFAULT_MAX_DEPTH, initial_codec: str = "raw", supported_extensions: Optional[Sequence[str]] = None) -> StreamResult:
    buf = strip_inert_newlines(wire)
    exts = SUPPORTED_EXTENSIONS if supported_extensions is None else (SUPPORTED_EXTENSIONS | frozenset(supported_extensions))
    state: Dict[str, Any] = {"version": VERSION, "codec": initial_codec, "directives": [], "rows": [], "symbols": {}, "used_rs": False}
    pos, closed = _parse_region(buf, 0, len(buf), state, strict, max_frame_bytes, max_depth, exts)
    return StreamResult(state["version"], state["codec"], state["directives"], state["rows"], state["symbols"], closed, pos, state["used_rs"])


def build_tree(rows: Sequence[DataRow], max_depth: int = DEFAULT_MAX_DEPTH) -> List[TreeNode]:
    vroot = TreeNode(-1, [])
    stack = [vroot]
    for r in rows:
        if r.depth > max_depth or r.depth > len(stack) - 1:
            raise DepthJumpError(f"invalid depth {r.depth}")
        while len(stack) - 1 > r.depth:
            stack.pop()
        nd = TreeNode(r.depth, list(r.cells))
        stack[-1].children.append(nd); stack.append(nd)
    return vroot.children


def parse_tree(wire: Union[str, bytes], strict: bool = True, max_depth: int = DEFAULT_MAX_DEPTH) -> Tuple[StreamResult, List[TreeNode]]:
    res = parse_stream(wire, strict=strict, max_depth=max_depth)
    return res, build_tree(res.rows, max_depth=max_depth)


def encode_directive(root: str, ctx: Sequence[str], values: Sequence[str], use_rs: bool = False) -> str:
    cr = root[1:] if root.startswith("$") else root
    parts = [f"${cr}", *ctx]
    parts.append("!" + (escape_cell(values[0]) if values else ""))
    parts.extend(escape_cell(v) for v in values[1:])
    return COL_SEP.join(parts) + (ROW_SEP_RS if use_rs else ROW_SEP)


def encode_row(depth: int, cells: Sequence[Union[str, CellToken]], use_rs: bool = False) -> str:
    fmt = lambda c: (encode_opaque_cell(c.raw_bytes or c.value) if c.is_opaque else escape_cell(c.value)) if isinstance(c, CellToken) else escape_cell(c)
    return (COL_SEP * depth) + COL_SEP.join(fmt(c) for c in cells) + (ROW_SEP_RS if use_rs else ROW_SEP)


def wrap_length_framed(body_wire: Union[str, bytes], include_ver: bool = True, use_rs: bool = False, include_sha256: bool = False) -> bytes:
    raw = strip_inert_newlines(body_wire)
    chunks: List[bytes] = []
    if include_ver: chunks.append(encode_directive("shit", ["ver"], [VERSION], use_rs).encode("utf-8"))
    if use_rs: chunks.append(encode_directive("shit", ["wire", "alias"], ["0x1E"], True).encode("utf-8"))
    if include_sha256: chunks.append(encode_directive("shit", ["chk", "sha256"], [hashlib.sha256(raw).hexdigest()], use_rs).encode("utf-8"))
    chunks.append(encode_directive("shit", ["wire", "bytes"], [str(len(raw))], use_rs).encode("utf-8"))
    chunks.append(raw)
    return b"".join(chunks)


def encode_kv(pairs: Union[Dict[str, str], Sequence[Tuple[str, str]]], include_header: bool = True, use_rs: bool = False) -> str:
    items = list(pairs.items()) if isinstance(pairs, dict) else list(pairs)
    out = [encode_directive("shit", ["ver"], [VERSION], use_rs), encode_directive("shit", ["codec", "kv"], [VERSION], use_rs)] if include_header else []
    out.extend(encode_row(0, [str(k), str(v)], use_rs) for k, v in items)
    return "".join(out)


def decode_kv(wire: Union[str, bytes], strict: bool = True) -> List[Tuple[str, str]]:
    res = parse_stream(wire, strict=strict, initial_codec="kv")
    out: List[Tuple[str, str]] = []
    for r in res.rows:
        if not r.cells: continue
        if len(r.cells) != 2: raise ShitDecodeError(f"kv row expected 2 cells, got {len(r.cells)}")
        out.append((r.cells[0].value, r.cells[1].value))
    return out


def encode_tab(columns: Sequence[str], rows: Sequence[Sequence[str]], include_header: bool = True, use_rs: bool = False) -> str:
    out = [encode_directive("shit", ["ver"], [VERSION], use_rs), encode_directive("shit", ["codec", "tab"], [VERSION], use_rs)] if include_header else []
    out.append(encode_row(0, [str(c) for c in columns], use_rs))
    for r in rows:
        if len(r) != len(columns): raise ShitDecodeError("tabular row width mismatch")
        out.append(encode_row(0, [str(v) for v in r], use_rs))
    return "".join(out)


def decode_tab(wire: Union[str, bytes], strict: bool = True) -> Tuple[List[str], List[List[str]]]:
    res = parse_stream(wire, strict=strict, initial_codec="tab")
    ne = [r for r in res.rows if r.cells]
    if not ne: return [], []
    hdr = [c.value for c in ne[0].cells]
    rows = [[c.value for c in r.cells] for r in ne[1:]]
    if any(len(r) != len(hdr) for r in rows): raise ShitDecodeError("tabular row width mismatch")
    return hdr, rows


def _parse_json_ast(text: str) -> Tuple[str, Any]:
    n, pos = len(text), 0
    def skip():
        nonlocal pos
        while pos < n and text[pos] in " \t\r\n": pos += 1
    def pstr() -> str:
        nonlocal pos
        if pos >= n or text[pos] != '"': raise ShitDecodeError("expected JSON string")
        pos += 1; out: List[str] = []
        while pos < n:
            ch = text[pos]
            if ch == '"': pos += 1; return "".join(out)
            if ch == "\\":
                pos += 1; esc = text[pos]; pos += 1
                if esc in ('"', "\\", "/"): out.append(esc)
                elif esc == "b": out.append("\b")
                elif esc == "f": out.append("\f")
                elif esc == "n": out.append("\n")
                elif esc == "r": out.append("\r")
                elif esc == "t": out.append("\t")
                elif esc == "u":
                    cp = int(text[pos : pos + 4], 16); pos += 4
                    if 0xD800 <= cp <= 0xDBFF and text[pos : pos + 2] == "\\u":
                        cp2 = int(text[pos + 2 : pos + 6], 16)
                        if 0xDC00 <= cp2 <= 0xDFFF: pos += 6; cp = 0x10000 + ((cp - 0xD800) << 10) + (cp2 - 0xDC00)
                    out.append(chr(cp))
                else: raise ShitDecodeError(f"invalid escape \\{esc}")
            else: out.append(ch); pos += 1
        raise ShitDecodeError("unterminated JSON string")
    def pval() -> Tuple[str, Any]:
        nonlocal pos
        skip()
        if pos >= n: raise ShitDecodeError("unexpected end of JSON")
        ch = text[pos]
        if ch == '"': return ("s", pstr())
        if ch == "{":
            pos += 1; skip(); items = []
            if pos < n and text[pos] == "}": pos += 1; return ("o", items)
            while True:
                skip(); k = pstr(); skip()
                if pos >= n or text[pos] != ":": raise ShitDecodeError("expected ':'")
                pos += 1; items.append((k, pval())); skip()
                if pos < n and text[pos] == ",": pos += 1; continue
                if pos < n and text[pos] == "}": pos += 1; return ("o", items)
                raise ShitDecodeError("expected ',' or '}'")
        if ch == "[":
            pos += 1; skip(); els = []
            if pos < n and text[pos] == "]": pos += 1; return ("a", els)
            while True:
                els.append(pval()); skip()
                if pos < n and text[pos] == ",": pos += 1; continue
                if pos < n and text[pos] == "]": pos += 1; return ("a", els)
                raise ShitDecodeError("expected ',' or ']'")
        if text.startswith("true", pos): pos += 4; return ("b", "1")
        if text.startswith("false", pos): pos += 5; return ("b", "0")
        if text.startswith("null", pos): pos += 4; return ("0", "")
        m = _JSON_NUM_PREFIX_RE.match(text, pos)
        if m: pos += len(m.group(0)); return ("n", m.group(0))
        raise ShitDecodeError(f"invalid JSON token at {pos}")
    ast = pval(); skip()
    if pos != n: raise ShitDecodeError("trailing JSON data")
    return ast


def _py_to_ast(v: Any) -> Tuple[str, Any]:
    if v is None: return ("0", "")
    if isinstance(v, bool): return ("b", "1" if v else "0")
    if isinstance(v, int): return ("n", str(v))
    if isinstance(v, float): return ("n", json.dumps(v))
    if isinstance(v, str): return ("s", v)
    if isinstance(v, dict): return ("o", [(str(k), _py_to_ast(val)) for k, val in v.items()])
    if isinstance(v, (list, tuple)): return ("a", [_py_to_ast(x) for x in v])
    raise ShitDecodeError(f"unsupported type {type(v).__name__}")


def _emit_json(ast: Tuple[str, Any], include_header: bool = True, use_rs: bool = False) -> str:
    sep = ROW_SEP_RS if use_rs else ROW_SEP
    out = [encode_directive("shit", ["ver"], [VERSION], use_rs), encode_directive("shit", ["codec", "json"], [VERSION], use_rs)] if include_header else []
    def emit(nd: Tuple[str, Any], depth: int, key: Optional[str]) -> None:
        k, v = nd
        tag = f"s:{escape_cell(v)}" if k == "s" else f"{k}:{v}" if k in ("n", "b") else f"{k}:"
        if key is None: out.append(f"{COL_SEP * depth}{tag}{sep}")
        else:
            kc = "@0!" if key == "" else escape_cell(key)
            out.append(f"{COL_SEP * depth}{kc}#{tag}{sep}")
        if k == "o":
            for mk, mv in v: emit(mv, depth + 1, mk)
        elif k == "a":
            for el in v: emit(el, depth + 1, None)
    emit(ast, 0, None)
    return "".join(out)


def encode_json(value: Any, include_header: bool = True, use_rs: bool = False) -> str:
    return _emit_json(_py_to_ast(value), include_header, use_rs)


def json_str_to_shit(json_text: str, include_header: bool = True, use_rs: bool = False) -> str:
    return _emit_json(_parse_json_ast(json_text), include_header, use_rs)


def _decode_json_ast(wire: Union[str, bytes], strict: bool = True) -> Tuple[str, Any]:
    _, roots = parse_tree(wire, strict=strict)
    if len(roots) != 1: raise ShitDecodeError("json profile expects 1 root")
    def conv(tn: TreeNode, expect_key: bool) -> Tuple[Optional[str], Tuple[str, Any]]:
        if expect_key:
            if len(tn.cells) != 2: raise ShitDecodeError("expected key#val")
            key, txt = tn.cells[0].value, tn.cells[1].value
        else:
            if len(tn.cells) != 1: raise ShitDecodeError("expected 1 cell")
            key, txt = None, tn.cells[0].value
        if len(txt) < 2 or txt[1] != ":": raise ShitDecodeError(f"bad JSON tag: {txt}")
        tag, body = txt[0], txt[2:]
        if tag == "o": return key, ("o", [conv(c, True) for c in tn.children])
        if tag == "a": return key, ("a", [conv(c, False)[1] for c in tn.children])
        if tn.children: raise ShitDecodeError("scalar cannot have children")
        if tag == "n" and not _JSON_NUM_RE.match(body): raise ShitDecodeError(f"invalid number: {body}")
        if tag == "b" and body not in ("0", "1"): raise ShitDecodeError(f"invalid bool: {body}")
        return key, (tag, body)
    return conv(roots[0], False)[1]


def decode_json(wire: Union[str, bytes], strict: bool = True) -> Any:
    def to_py(nd: Tuple[str, Any]) -> Any:
        k, v = nd
        if k == "s": return v
        if k == "0": return None
        if k == "b": return v == "1"
        if k == "n": return float(v) if ("." in v or "e" in v or "E" in v) else int(v)
        if k == "o": return {mk: to_py(mv) for mk, mv in v}
        return [to_py(el) for el in v]
    return to_py(_decode_json_ast(wire, strict))


def shit_to_json_str(wire: Union[str, bytes], strict: bool = True) -> str:
    def to_s(nd: Tuple[str, Any]) -> str:
        k, v = nd
        if k == "s": return json.dumps(v, ensure_ascii=False)
        if k == "0": return "null"
        if k == "b": return "true" if v == "1" else "false"
        if k == "n": return v
        if k == "o": return "{" + ",".join(f"{json.dumps(mk, ensure_ascii=False)}:{to_s(mv)}" for mk, mv in v) + "}"
        return "[" + ",".join(to_s(el) for el in v) + "]"
    return to_s(_decode_json_ast(wire, strict))


def _xml_unescape(t: str) -> str:
    def r(m: re.Match[str]) -> str:
        e = m.group(1)
        if e == "amp": return "&"
        if e == "lt": return "<"
        if e == "gt": return ">"
        if e == "quot": return '"'
        if e == "apos": return "'"
        return chr(int(e[2:], 16)) if e.startswith("#x") else chr(int(e[1:], 10))
    return _XML_ENTITY_RE.sub(r, t)


def xml_to_shit(xml_text: str, include_header: bool = True, use_rs: bool = False) -> str:
    n, pos = len(xml_text), 1 if xml_text.startswith("\ufeff") else 0
    roots: List[Any] = []; stack: List[Any] = []
    def add(nd: Any) -> None: (stack[-1][3] if stack else roots).append(nd)
    while pos < n:
        if xml_text[pos] == "<":
            if xml_text.startswith("<!--", pos):
                e = xml_text.find("-->", pos + 4); add(("C", xml_text[pos + 4 : e])); pos = e + 3
            elif xml_text.startswith("<![CDATA[", pos):
                e = xml_text.find("]]>", pos + 9); add(("D", xml_text[pos + 9 : e])); pos = e + 3
            elif xml_text.startswith("<?", pos):
                e = xml_text.find("?>", pos + 2); parts = re.split(r"[ \t\r\n]+", xml_text[pos + 2 : e], maxsplit=1)
                if parts[0].lower() != "xml": add(("P", parts[0], parts[1] if len(parts) > 1 else ""))
                pos = e + 2
            elif xml_text.startswith("</", pos):
                e = xml_text.find(">", pos + 2); stack.pop(); pos = e + 1
            else:
                pos += 1
                while pos < n and xml_text[pos] in " \t\r\n": pos += 1
                ts = pos
                while pos < n and xml_text[pos] not in " \t\r\n/>": pos += 1
                tag = xml_text[ts:pos]; attrs: List[Tuple[str, str]] = []; sc = False
                while pos < n:
                    while pos < n and xml_text[pos] in " \t\r\n": pos += 1
                    if xml_text.startswith("/>", pos): sc = True; pos += 2; break
                    if xml_text[pos] == ">": pos += 1; break
                    a_s = pos
                    while pos < n and xml_text[pos] not in "= \t\r\n/>": pos += 1
                    an = xml_text[a_s:pos]
                    while pos < n and xml_text[pos] in " \t\r\n": pos += 1
                    pos += 1
                    while pos < n and xml_text[pos] in " \t\r\n": pos += 1
                    q = xml_text[pos]; pos += 1; ve = xml_text.find(q, pos)
                    attrs.append((an, _xml_unescape(xml_text[pos:ve]))); pos = ve + 1
                el = ("E", tag, attrs, [])
                add(el)
                if not sc: stack.append(el)
        else:
            nx = xml_text.find("<", pos); nx = n if nx == -1 else nx
            rt = xml_text[pos:nx]
            if stack or rt.strip(): add(("T", _xml_unescape(rt)))
            pos = nx
    s2i: Dict[str, int] = {}; i2s: List[str] = []
    def intern(nm: str) -> int:
        if nm not in s2i: s2i[nm] = len(i2s); i2s.append(nm)
        return s2i[nm]
    def col(ls: Sequence[Any]) -> None:
        for nd in ls:
            if nd[0] == "E":
                intern(nd[1])
                for ak, _ in nd[2]: intern(ak)
                col(nd[3])
    col(roots)
    sep = ROW_SEP_RS if use_rs else ROW_SEP
    out = [encode_directive("shit", ["ver"], [VERSION], use_rs), encode_directive("shit", ["codec", "xml"], [VERSION], use_rs)] if include_header else []
    out.extend(encode_directive("sym", [str(i)], [nm], use_rs) for i, nm in enumerate(i2s))
    def em(nd: Any, d: int) -> None:
        p = COL_SEP * d
        if nd[0] == "E":
            cells = ["E", str(s2i[nd[1]]), *(f"{s2i[ak]}={escape_cell(av)}" for ak, av in nd[2])]
            out.append(p + COL_SEP.join(cells) + sep)
            for ch in nd[3]: em(ch, d + 1)
        elif nd[0] == "P": out.append(f"{p}P#{escape_cell(nd[1])}#{escape_cell(nd[2])}{sep}")
        else: out.append(f"{p}{nd[0]}#{escape_cell(nd[1])}{sep}")
    for nd in roots: em(nd, 0)
    return "".join(out)


def shit_to_xml(wire: Union[str, bytes], strict: bool = True) -> str:
    res, roots = parse_tree(wire, strict=strict)
    syms = res.symbols
    esc_t = lambda s: s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    esc_a = lambda s: esc_t(s).replace('"', "&quot;").replace("\r", "&#13;").replace("\n", "&#10;").replace("\t", "&#9;")
    def render(tn: TreeNode) -> str:
        k = tn.cells[0].value
        if k == "E":
            tag = syms[int(tn.cells[1].value)]
            attrs = "".join(f' {syms[int(c.value[:c.value.index("=")])]}="{esc_a(c.value[c.value.index("=")+1:])}"' for c in tn.cells[2:])
            return f"<{tag}{attrs}/>" if not tn.children else f"<{tag}{attrs}>{''.join(render(c) for c in tn.children)}</{tag}>"
        if k == "T": return esc_t(tn.cells[1].value)
        if k == "C": return f"<!--{tn.cells[1].value}-->"
        if k == "D": return f"<![CDATA[{tn.cells[1].value}]]>"
        if k == "P": return f"<?{tn.cells[1].value} {tn.cells[2].value}?>" if tn.cells[2].value else f"<?{tn.cells[1].value}?>"
        raise ShitDecodeError(f"unknown XML kind {k}")
    return "".join(render(r) for r in roots)


def _find_opaque_end(text: str, bang_idx: int, declared: int) -> int:
    after = text[bang_idx + 1 :]; after_b = after.encode("utf-8")
    if 0 <= declared <= len(after_b):
        try:
            ps = after_b[:declared].decode("utf-8")
            if (not ps.startswith("$")) or ps.endswith(ROW_SEP) or ps.endswith(ROW_SEP_RS):
                rest = after_b[declared:]
                if rest == b"" or rest[:1] in (b"#", b"\x1e") or rest.startswith(b"\xc2\xa4"):
                    return bang_idx + 1 + len(ps)
        except UnicodeDecodeError:
            pass
    if 0 <= declared <= len(after):
        ei = bang_idx + 1 + declared
        if text[ei : ei + 1] in ("", "#", ROW_SEP, ROW_SEP_RS): return ei
    if after.startswith("$"):
        for i, ch in enumerate(after):
            if ch in (ROW_SEP, ROW_SEP_RS) and after[i + 1 : i + 2] in ("", "#", ROW_SEP, ROW_SEP_RS):
                return bang_idx + 1 + i + 1
    return len(text)


def _repair_cells(seg: str) -> str:
    out: List[str] = []; i, n, at_b = 0, len(seg), True
    while i < n:
        ch = seg[i]
        if at_b and ch == "@":
            j = i + 1
            while j < n and "0" <= seg[j] <= "9": j += 1
            if j > i + 1 and j < n and seg[j] == "!":
                ei = _find_opaque_end(seg, j, int(seg[i + 1 : j]))
                fix = _repair_cells(seg[j + 1 : ei])
                out.append(f"@{len(fix.encode('utf-8'))}!{fix}"); i = ei; at_b = False; continue
        if ch == " ": out.append(VIS_SPACE); at_b = False
        elif ch in ("#", ROW_SEP, ROW_SEP_RS): out.append(ch); at_b = True
        else: out.append(ch); at_b = False
        i += 1
    return "".join(out)


def _sep_len_at(buf: bytes, pos: int) -> int:
    n = len(buf)
    if pos < n and buf[pos] == 0x1E:
        return 1
    if pos + 1 < n and buf[pos] == 0xC2 and buf[pos + 1] == 0xA4:
        return 2
    return 0


def extract_sheet(raw: Union[str, bytes, bytearray]) -> str:
    """Extracts an inline SHIT sheet ($#!... or $shit#...) from noisy text.
    Collision-free against Section 12.6 ($!...#!) address spans and skips inside @<BYTES>! payloads.
    """
    text = raw.decode("utf-8") if isinstance(raw, (bytes, bytearray)) else raw
    if not text:
        return ""
    stripped = "".join(ln for ln in text.splitlines() if not ln.lstrip().startswith("```"))
    buf = strip_inert_newlines(stripped)
    n = len(buf)
    if n < 3:
        return ""

    start_pos = -1
    is_slug = False
    i = 0
    while i < n:
        if buf[i] == 0x24:
            if i + 2 < n and buf[i + 1] == 0x23 and buf[i + 2] == 0x21:
                start_pos = i; is_slug = True; break
            if i + 5 < n and buf[i : i + 6] == b"$shit#":
                start_pos = i; is_slug = False; break
            if i + 1 < n and buf[i + 1] == 0x21:
                j = i + 2
                while j < n:
                    if buf[j] == 0x23 and j + 1 < n and buf[j + 1] == 0x21:
                        j += 2; break
                    sp = _sep_len_at(buf, j)
                    if sp > 0:
                        j += sp; break
                    if buf[j] in (0x20, 0x09):
                        break
                    j += 1
                i = j
                continue
        i += 1
    if start_pos < 0:
        return ""

    bookend = False
    body_start = start_pos
    if is_slug:
        bsep = _sep_len_at(buf, start_pos + 3)
        if bsep > 0:
            bookend = True
            body_start = start_pos + 3 + bsep
        else:
            p = start_pos + 3
            hash_idx = -1
            bang_idx = -1
            verb_ok = True
            while p < n:
                if _sep_len_at(buf, p) > 0:
                    break
                if buf[p] == 0x23 and hash_idx < 0:
                    hash_idx = p
                    dp = p + 1
                    while dp < n and 0x30 <= buf[dp] <= 0x39:
                        dp += 1
                    if dp > p + 1 and dp < n and buf[dp] == 0x21:
                        bang_idx = dp
                    break
                if buf[p] <= 0x20 or buf[p] in (0x21, 0x24, 0x7F):
                    verb_ok = False; break
                p += 1
            if verb_ok and hash_idx > start_pos + 3 and bang_idx > hash_idx + 1:
                v_str = buf[start_pos + 3 : hash_idx].decode("utf-8")
                blen = int(buf[hash_idx + 1 : bang_idx].decode("ascii"))
                bpos = bang_idx + 1
                if bpos + blen <= n:
                    return "$#!" + v_str + ROW_SEP + buf[bpos : bpos + blen].decode("utf-8")

    pos = body_start
    at_cell_start = True
    last_sep_end = 0
    while pos < n:
        if at_cell_start and buf[pos] == 0x40:
            dp = pos + 1
            while dp < n and 0x30 <= buf[dp] <= 0x39:
                dp += 1
            if dp > pos + 1 and dp < n and buf[dp] == 0x21:
                op_len = int(buf[pos + 1 : dp].decode("ascii"))
                pend = dp + 1 + op_len
                if pend <= n:
                    pos = pend; at_cell_start = False; continue
        if at_cell_start and pos + 1 < n and buf[pos] == 0x24 and buf[pos + 1] == 0x21:
            pos += 2
            while pos < n:
                if buf[pos] == 0x23 and pos + 1 < n and buf[pos + 1] == 0x21:
                    pos += 2; at_cell_start = False; break
                if _sep_len_at(buf, pos) > 0:
                    break
                pos += 1
            continue
        if bookend and at_cell_start and pos + 2 < n and buf[pos : pos + 3] == b"$#!":
            if _sep_len_at(buf, pos + 3) > 0:
                return buf[body_start:pos].decode("utf-8")
        if buf[pos] == 0x23:
            at_cell_start = True; pos += 1; continue
        sp = _sep_len_at(buf, pos)
        if sp > 0:
            last_sep_end = pos + sp
            if not bookend and pos + sp < n and buf[pos + sp] == 0x21:
                return buf[start_pos : pos + sp + 1].decode("utf-8")
            pos += sp; at_cell_start = True; continue
        at_cell_start = False
        pos += 1
    if bookend:
        if last_sep_end > body_start:
            return buf[body_start:last_sep_end].decode("utf-8")
        return buf[body_start:n].decode("utf-8")
    if last_sep_end > start_pos:
        return buf[start_pos:last_sep_end].decode("utf-8")
    return buf[start_pos:n].decode("utf-8")


def sanitize_boundary(raw_text: str) -> str:
    cleaned = extract_sheet(raw_text)
    if not cleaned:
        cleaned = "".join(ln for ln in raw_text.splitlines() if not ln.lstrip().startswith("```")).replace("\r", "").replace("\n", "")
    hc = cleaned.endswith(ROW_SEP + BANG) or cleaned.endswith(ROW_SEP_RS + BANG)
    core = cleaned[:-1] if hc else cleaned
    m = re.search(r"\$(shit#wire#bytes#!|#!wire#bytes#)([0-9]+)(\u00a4|\x1e)", core)
    if m:
        pre, sc, bod = _repair_cells(core[: m.start()]), m.group(3), _repair_cells(core[m.end() :])
        hdr = "$#!wire#bytes#" if m.group(1).startswith("#!") else "$shit#wire#bytes#!"
        reb = f"{pre}{hdr}{len(bod.encode('utf-8'))}{sc}{bod}"
    else:
        reb = _repair_cells(core)
    return reb + (BANG if hc else "")


def iter_rows(stream, bufsize: int = 65536):
    """O(1)-memory row reader: delimiters U+00A4 or 0x1E, inert CR/LF, @N! cells may straddle buffer reads."""
    buf = b""; eof = False
    while True:
        i = 0; start = 0; cell_start = True; need_more = False
        while i < len(buf):
            c = buf[i:i+1]
            if cell_start and c == b"@":
                j = buf.find(b"!", i)
                if j < 0: need_more = True; break
                if buf[i+1:j].isdigit():
                    end = j + 1 + int(buf[i+1:j])
                    if end > len(buf): need_more = True; break
                    i = end; cell_start = False; continue
            if c == b"\x1e":
                yield buf[start:i].replace(b"\r", b"").replace(b"\n", b"").decode("utf-8")
                i += 1; start = i; cell_start = True; continue
            if c == b"\xc2":
                if i + 1 >= len(buf): need_more = True; break
                if buf[i+1:i+2] == b"\xa4":
                    yield buf[start:i].replace(b"\r", b"").replace(b"\n", b"").decode("utf-8")
                    i += 2; start = i; cell_start = True; continue
            cell_start = (c == b"#")
            i += 1
        buf = buf[start:]
        if eof:
            tail = buf.replace(b"\r", b"").replace(b"\n", b"").strip()
            if tail and tail != b"!": raise ValueError("truncated row at EOF")
            return
        chunk = stream.read(bufsize)
        if not chunk: eof = True
        buf += chunk
