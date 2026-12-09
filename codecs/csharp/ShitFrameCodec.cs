// Shorthand Implicative Text (SHIT / $#!¤) v6.9 Reference Codec (C#)
// Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
// Zero external dependencies; exact UTF-8 byte slicing on ReadOnlySpan<byte>.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace R21D.Shit;

public class ShitException : Exception { public ShitException(string m) : base(m) { } }
public sealed class ShitFramingException : ShitException { public ShitFramingException(string m) : base(m) { } }
public sealed class ShitDecodeException : ShitException { public ShitDecodeException(string m) : base(m) { } }
public sealed class DepthJumpException : ShitException { public DepthJumpException(string m) : base(m) { } }
public sealed class UnsupportedRequirementException : ShitException { public UnsupportedRequirementException(string m) : base(m) { } }

public readonly struct ShitFrameView
{
    public string Path { get; }
    public int Size { get; }
    public byte[] PayloadBytes { get; }
    public string PayloadString => Encoding.UTF8.GetString(PayloadBytes);
    public bool UsedRecordSeparator { get; }

    public ShitFrameView(string path, int size, byte[] payloadBytes, bool usedRs)
    {
        Path = path; Size = size; PayloadBytes = payloadBytes; UsedRecordSeparator = usedRs;
    }
}

public sealed record CellToken(string Value, bool IsOpaque = false, byte[]? RawBytes = null);
public sealed record DirectiveRow(string Root, List<string> Context, List<string> Values, List<CellToken> RawValues, bool UsedRs);
public sealed record DataRow(int Depth, List<CellToken> Cells, bool UsedRs);
public sealed class TreeNode
{
    public int Depth { get; }
    public List<CellToken> Cells { get; }
    public List<TreeNode> Children { get; } = new();
    public TreeNode(int depth, List<CellToken> cells) { Depth = depth; Cells = cells; }
}
public sealed record StreamResult(string Version, string Codec, List<DirectiveRow> Directives, List<DataRow> Rows, Dictionary<int, string> Symbols, bool ClosedInline, int ConsumedBytes, bool UsedRs);

public static class ShitFrameCodec
{
    // O(1)-memory streaming row reader (row delim U+00A4 or 0x1E, inert CR/LF, @N! cells may straddle reads).
    public static IEnumerable<string> StreamRows(System.IO.Stream input, int bufferSize = 65536)
    {
        if (bufferSize < 16) bufferSize = 16;
        var chunk = new byte[bufferSize];
        var row = new List<byte>();
        bool cellStart = true;
        long opaque = 0;   // bytes of an @N! cell still to copy verbatim
        int pending = 0;   // 0 none, 1 saw '@', 2 reading digits
        long num = 0;
        bool pendC2 = false;
        var raw = new List<byte>(); // bytes after '@' held until '!' confirms an opaque header
        int n;
        while ((n = input.Read(chunk, 0, chunk.Length)) > 0)
        {
            for (int i = 0; i < n; i++)
            {
                byte c = chunk[i];
                if (opaque > 0) { row.Add(c); opaque--; if (opaque == 0) cellStart = false; continue; }
                if (pendC2)
                {
                    pendC2 = false;
                    if (c == 0xA4) { yield return Flush(row); cellStart = true; continue; }
                    row.Add(0xC2); cellStart = false;
                }
                if (pending != 0)
                {
                    if (c >= (byte)'0' && c <= (byte)'9') { raw.Add(c); num = num * 10 + (c - '0'); pending = 2; if (num > int.MaxValue) throw new ShitFramingException("opaque length too large"); continue; }
                    if (c == (byte)'!' && pending == 2) { row.AddRange(raw); row.Add(c); raw.Clear(); opaque = num; pending = 0; if (opaque == 0) cellStart = false; continue; }
                    row.AddRange(raw); raw.Clear(); pending = 0; cellStart = false;
                    // fall through to normal handling of c
                }
                if (c == 0x1E) { yield return Flush(row); cellStart = true; continue; }
                if (c == 0xC2) { pendC2 = true; continue; }
                if (c == (byte)'\r' || c == (byte)'\n') continue;
                if (cellStart && c == (byte)'@') { row.Add(c); pending = 1; num = 0; continue; }
                row.Add(c);
                cellStart = c == (byte)'#';
            }
        }
        if (pending != 0 || opaque > 0 || pendC2) throw new ShitFramingException("truncated row at EOF");
        if (row.Count > 0)
        {
            string tail = StrictUtf8.GetString(row.ToArray());
            if (tail != "!") throw new ShitFramingException("truncated row at EOF");
        }
    }

    private static string Flush(List<byte> row)
    {
        string s = StrictUtf8.GetString(row.ToArray());
        row.Clear();
        return s;
    }

    public const string Version = "6.9";
    public const string RowSep = "\u00a4";
    public const string RowSepRs = "\x1e";
    public const string VisSpace = "\u00b7";
    public const int DefaultMaxFrameBytes = 16 * 1024 * 1024;
    public const int DefaultMaxDepth = 128;

    private static readonly UTF8Encoding StrictUtf8 = new(false, true);
    private static readonly JsonSerializerOptions RelaxedJson = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    private static readonly Regex AtDigitsBang = new(@"^@[0-9]+!", RegexOptions.Compiled);
    private static readonly Regex IdentRe = new(@"^[A-Za-z0-9_.\-/]+$", RegexOptions.Compiled);
    private static readonly Regex JsonNumRe = new(@"^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$", RegexOptions.Compiled);
    private static readonly Regex WireBytesRe = new(@"\$(shit#wire#bytes#!|#!wire#bytes#)([0-9]+)(\u00a4|\x1e)", RegexOptions.Compiled);
    private static readonly Regex XmlEntRe = new(@"&(amp|lt|gt|quot|apos|#x[0-9A-Fa-f]+|#[0-9]+);", RegexOptions.Compiled);
    private static readonly HashSet<string> SupportedExts = new(StringComparer.Ordinal) { "core@6.9", "raw@6.9", "kv@6.9", "tab@6.9", "json@6.9", "xml@6.9", "storm@6.9" };

    public static byte[] StripInertNewlines(string text) => StripInertNewlines(StrictUtf8.GetBytes(text));

    public static byte[] StripInertNewlines(ReadOnlySpan<byte> raw)
    {
        if (raw.Length >= 3 && raw[0] == 0xEF && raw[1] == 0xBB && raw[2] == 0xBF) raw = raw.Slice(3);
        try { _ = StrictUtf8.GetCharCount(raw); } catch (DecoderFallbackException ex) { throw new ShitDecodeException(ex.Message); }
        int cnt = 0;
        for (int i = 0; i < raw.Length; i++) if (raw[i] != 0x0D && raw[i] != 0x0A) cnt++;
        byte[] outB = new byte[cnt];
        for (int i = 0, w = 0; i < raw.Length; i++) if (raw[i] != 0x0D && raw[i] != 0x0A) outB[w++] = raw[i];
        return outB;
    }

    public static string EscapeCell(string raw)
    {
        if (string.IsNullOrEmpty(raw)) return string.Empty;
        var sb = new StringBuilder(raw.Length + 8);
        int i = 0;
        if (AtDigitsBang.IsMatch(raw)) { sb.Append("%40"); i = 1; }
        for (; i < raw.Length; i++)
        {
            char c = raw[i];
            switch (c)
            {
                case '%': sb.Append("%25"); break;
                case ' ': sb.Append(VisSpace); break;
                case '\u00b7': sb.Append("%B7"); break;
                case '#': sb.Append("%23"); break;
                case '\u00a4': sb.Append("%A4"); break;
                case '$': sb.Append("%24"); break;
                case '!': sb.Append("%21"); break;
                case '\r': sb.Append("%0D"); break;
                case '\n': sb.Append("%0A"); break;
                case '\t': sb.Append("%09"); break;
                case '\x1e': sb.Append("%1E"); break;
                default:
                    if (c <= 0x1F || c == 0x7F) sb.Append($"%{(int)c:X2}");
                    else sb.Append(c);
                    break;
            }
        }
        return sb.ToString();
    }

    private static int PendingUtf8(List<byte> buf)
    {
        for (int back = 0; back < 3 && back < buf.Count; back++)
        {
            byte b = buf[buf.Count - 1 - back];
            if ((b & 0xC0) != 0x80)
            {
                int exp = b is >= 0xC2 and <= 0xDF ? 2 : b is >= 0xE0 and <= 0xEF ? 3 : b is >= 0xF0 and <= 0xF4 ? 4 : 0;
                return exp > back + 1 ? exp - (back + 1) : 0;
            }
        }
        return 0;
    }

    private static void FlushU8(List<byte> buf, StringBuilder sb, bool strict)
    {
        if (buf.Count == 0) return;
        byte[] a = buf.ToArray(); buf.Clear();
        if (strict)
        {
            try { sb.Append(StrictUtf8.GetString(a)); } catch (DecoderFallbackException ex) { throw new ShitDecodeException(ex.Message); }
        }
        else sb.Append(Encoding.UTF8.GetString(a));
    }

    private static bool IsHex(byte b) => b is (>= (byte)'0' and <= (byte)'9') or (>= (byte)'A' and <= (byte)'F') or (>= (byte)'a' and <= (byte)'f');
    private static int HexVal(byte b) => b <= '9' ? b - '0' : b <= 'F' ? b - 'A' + 10 : b - 'a' + 10;

    public static string UnescapeCell(string wire, bool strict = true) => UnescapeCell(StrictUtf8.GetBytes(wire), strict);

    public static string UnescapeCell(ReadOnlySpan<byte> raw, bool strict = true)
    {
        if (strict) try { _ = StrictUtf8.GetCharCount(raw); } catch (DecoderFallbackException ex) { throw new ShitDecodeException(ex.Message); }
        var sb = new StringBuilder(raw.Length);
        var buf = new List<byte>();
        for (int i = 0; i < raw.Length;)
        {
            byte b = raw[i];
            if (b == 0xC2 && i + 1 < raw.Length && raw[i + 1] == 0xB7) { FlushU8(buf, sb, strict); sb.Append(' '); i += 2; continue; }
            if (b == 0x25)
            {
                if (i + 2 < raw.Length && IsHex(raw[i + 1]) && IsHex(raw[i + 2]))
                {
                    byte v = (byte)((HexVal(raw[i + 1]) << 4) | HexVal(raw[i + 2]));
                    if (PendingUtf8(buf) > 0 && v is >= 0x80 and <= 0xBF) buf.Add(v);
                    else if (v == 0xB7) { FlushU8(buf, sb, strict); sb.Append(VisSpace); }
                    else if (v == 0xA4) { FlushU8(buf, sb, strict); sb.Append(RowSep); }
                    else buf.Add(v);
                    i += 3; continue;
                }
                if (strict) throw new ShitDecodeException("malformed percent escape");
                buf.Add(b); i++; continue;
            }
            if (strict && (b == 0x20 || b <= 0x1F || b == 0x7F || b == 0x21 || b == 0x24)) throw new ShitDecodeException($"forbidden raw byte 0x{b:X2}");
            buf.Add(b); i++;
        }
        FlushU8(buf, sb, strict);
        return sb.ToString();
    }

    public static string EncodeOpaqueCell(ReadOnlySpan<byte> payload)
    {
        byte[] clean = StripInertNewlines(payload);
        return $"@{clean.Length}!{StrictUtf8.GetString(clean)}";
    }

    public static string EncodeOpaqueCell(string payload) => EncodeOpaqueCell(StrictUtf8.GetBytes(payload));

    public static byte[] EncodeFrameBytes(string path, ReadOnlySpan<byte> payload, bool useRs = false)
    {
        if (string.IsNullOrEmpty(path)) throw new ShitFramingException("empty frame path");
        foreach (char c in path) if (c is '#' or '!' or '$' or '\u00a4' or '\x1e' or ' ' || c <= 0x1F || c == 0x7F) throw new ShitFramingException("invalid frame path");
        byte[] body = StripInertNewlines(payload);
        byte[] hdr = StrictUtf8.GetBytes($"${path}#{body.Length}!");
        byte[] term = useRs ? new byte[] { 0x1E } : new byte[] { 0xC2, 0xA4 };
        byte[] outB = new byte[hdr.Length + body.Length + term.Length];
        Buffer.BlockCopy(hdr, 0, outB, 0, hdr.Length);
        Buffer.BlockCopy(body, 0, outB, hdr.Length, body.Length);
        Buffer.BlockCopy(term, 0, outB, hdr.Length + body.Length, term.Length);
        return outB;
    }

    public static byte[] EncodeFrameBytes(string path, string payload, bool useRs = false) => EncodeFrameBytes(path, StrictUtf8.GetBytes(payload), useRs);
    public static string EncodeFrameString(string path, ReadOnlySpan<byte> payload, bool useRs = false) => StrictUtf8.GetString(EncodeFrameBytes(path, payload, useRs));
    public static string EncodeFrameString(string path, string payload, bool useRs = false) => StrictUtf8.GetString(EncodeFrameBytes(path, StrictUtf8.GetBytes(payload), useRs));

    public static bool TryParseFrame(ReadOnlySpan<byte> wire, out ShitFrameView view, out int bytesConsumed, int maxFrameBytes = DefaultMaxFrameBytes)
    {
        view = default; bytesConsumed = 0;
        byte[] buf;
        try { buf = StripInertNewlines(wire); } catch (ShitException) { return false; }
        int n = buf.Length;
        if (n < 5 || buf[0] != 0x24) return false;
        int hIdx = Array.IndexOf(buf, (byte)'#', 1);
        if (hIdx <= 1) return false;
        for (int i = 1; i < hIdx; i++) if (buf[i] <= 0x20 || buf[i] is (byte)'!' or (byte)'#' or (byte)'$' or 0x7F) return false;
        string path = StrictUtf8.GetString(buf, 1, hIdx - 1);
        int bIdx = Array.IndexOf(buf, (byte)'!', hIdx + 1);
        if (bIdx <= hIdx + 1) return false;
        if (!int.TryParse(Encoding.ASCII.GetString(buf, hIdx + 1, bIdx - hIdx - 1), NumberStyles.None, CultureInfo.InvariantCulture, out int size) || size > maxFrameBytes) return false;
        int bs = bIdx + 1, be = bs + size;
        if (be >= n) return false;
        byte[] pBytes = new byte[size];
        Buffer.BlockCopy(buf, bs, pBytes, 0, size);
        try { _ = StrictUtf8.GetCharCount(pBytes); } catch (DecoderFallbackException) { return false; }
        int pos = be; bool rs;
        if (buf[pos] == 0x1E) { rs = true; pos += 1; }
        else if (pos + 1 < n && buf[pos] == 0xC2 && buf[pos + 1] == 0xA4) { rs = false; pos += 2; }
        else return false;
        if (pos < n && buf[pos] == 0x21) pos += 1;
        view = new ShitFrameView(path, size, pBytes, rs);
        bytesConsumed = pos;
        return true;
    }

    public static ShitFrameView DecodeFrame(ReadOnlySpan<byte> wire, int maxFrameBytes = DefaultMaxFrameBytes, bool requireEof = true)
    {
        byte[] clean = StripInertNewlines(wire);
        if (!TryParseFrame(clean, out var view, out int consumed, maxFrameBytes)) throw new ShitFramingException("invalid compact frame");
        if (requireEof && consumed != clean.Length) throw new ShitFramingException("trailing bytes or double terminator");
        return view;
    }

    public static ShitFrameView DecodeFrame(string wire, int maxFrameBytes = DefaultMaxFrameBytes, bool requireEof = true) => DecodeFrame(StrictUtf8.GetBytes(wire), maxFrameBytes, requireEof);

    private sealed class PState
    {
        public string Version = ShitFrameCodec.Version;
        public string Codec = "raw";
        public readonly List<DirectiveRow> Directives = new();
        public readonly List<DataRow> Rows = new();
        public readonly Dictionary<int, string> Symbols = new();
        public bool UsedRs;
        public (string Algo, string Hex)? PendingChk;
    }

    private static int SepAt(byte[] b, int p, int e) => p < e && b[p] == 0x1E ? 1 : p + 1 < e && b[p] == 0xC2 && b[p + 1] == 0xA4 ? 2 : 0;

    private static (int NextPos, bool Closed) ParseRegion(byte[] buf, int start, int end, PState st, bool strict, int maxBytes, int maxDepth, HashSet<string> exts)
    {
        int pos = start;
        while (pos < end)
        {
            int es = SepAt(buf, pos, end);
            if (es > 0)
            {
                if (es == 1) st.UsedRs = true;
                st.Rows.Add(new DataRow(0, new List<CellToken>(), es == 1));
                pos += es;
                if (pos < end && buf[pos] == 0x21) return (pos + 1, true);
                continue;
            }
            int leading = 0;
            while (pos < end && buf[pos] == 0x23) { leading++; if (leading > maxDepth) throw new ShitFramingException("maxDepth exceeded"); pos++; }
            var rc = new List<(bool Op, int Off, int Len)>();
            bool rowRs = false, done = false;
            int sh = SepAt(buf, pos, end);
            if (sh > 0) { rowRs = sh == 1; if (rowRs) st.UsedRs = true; pos += sh; rc.Add((false, 0, 0)); done = true; }
            while (!done)
            {
                if (pos >= end) throw new ShitFramingException("unterminated row");
                bool isOp = false;
                if (buf[pos] == 0x40)
                {
                    int dp = pos + 1;
                    while (dp < end && buf[dp] is >= (byte)'0' and <= (byte)'9') dp++;
                    if (dp > pos + 1 && dp < end && buf[dp] == 0x21)
                    {
                        if (!int.TryParse(Encoding.ASCII.GetString(buf, pos + 1, dp - pos - 1), NumberStyles.None, CultureInfo.InvariantCulture, out int ol) || ol > maxBytes)
                            throw new ShitFramingException("invalid opaque length");
                        int ps = dp + 1, pe = ps + ol;
                        if (pe > end) throw new ShitFramingException("truncated @<BYTES>! cell");
                        try { _ = StrictUtf8.GetCharCount(buf.AsSpan(ps, ol)); } catch (DecoderFallbackException ex) { throw new ShitDecodeException(ex.Message); }
                        rc.Add((true, ps, ol)); isOp = true; pos = pe;
                        if (pos >= end) throw new ShitFramingException("missing delimiter after @<BYTES>!");
                        if (buf[pos] == 0x23)
                        {
                            pos++; int st2 = SepAt(buf, pos, end);
                            if (st2 > 0) { rc.Add((false, 0, 0)); rowRs = st2 == 1; if (rowRs) st.UsedRs = true; pos += st2; done = true; }
                        }
                        else
                        {
                            int sa = SepAt(buf, pos, end);
                            if (sa > 0) { rowRs = sa == 1; if (rowRs) st.UsedRs = true; pos += sa; done = true; }
                            else throw new ShitFramingException("invalid byte after @<BYTES>!");
                        }
                    }
                }
                if (!isOp)
                {
                    int cs = pos;
                    while (true)
                    {
                        if (pos >= end) throw new ShitFramingException("unterminated row");
                        if (buf[pos] == 0x23)
                        {
                            rc.Add((false, cs, pos - cs)); pos++;
                            int st2 = SepAt(buf, pos, end);
                            if (st2 > 0) { rc.Add((false, 0, 0)); rowRs = st2 == 1; if (rowRs) st.UsedRs = true; pos += st2; done = true; }
                            break;
                        }
                        int sh2 = SepAt(buf, pos, end);
                        if (sh2 > 0) { rc.Add((false, cs, pos - cs)); rowRs = sh2 == 1; if (rowRs) st.UsedRs = true; pos += sh2; done = true; break; }
                        pos++;
                    }
                }
            }

            bool isDir = false;
            if (leading == 0 && rc.Count >= 2 && !rc[0].Op && rc[0].Len > 0 && buf[rc[0].Off] == 0x24 && !(rc[0].Len >= 2 && buf[rc[0].Off + 1] == 0x21))
                for (int i = 1; i < rc.Count; i++) if (!rc[i].Op && rc[i].Len > 0 && buf[rc[i].Off] == 0x21) { isDir = true; break; }

            if (isDir)
            {
                var ctx = new List<string>();
                var vals = new List<string>(); var toks = new List<CellToken>();
                string root;
                bool isSlug = rc[0].Len == 1 && !rc[1].Op && rc[1].Len >= 1 && buf[rc[1].Off] == 0x21;
                if (isSlug)
                {
                    int vStart = 2;
                    if (rc[1].Len == 1)
                    {
                        root = "$#!";
                    }
                    else
                    {
                        string verb = StrictUtf8.GetString(buf, rc[1].Off + 1, rc[1].Len - 1);
                        if (strict && !IdentRe.IsMatch(verb)) throw new ShitDecodeException($"invalid directive ident: {verb}");
                        if (verb == "sym")
                        {
                            root = "$sym";
                            if (rc.Count >= 4)
                            {
                                if (rc[2].Op) throw new ShitDecodeException("opaque cell in directive context");
                                string cs = StrictUtf8.GetString(buf, rc[2].Off, rc[2].Len);
                                if (strict && !IdentRe.IsMatch(cs)) throw new ShitDecodeException($"invalid ident: {cs}");
                                ctx.Add(cs); vStart = 3;
                            }
                        }
                        else if (verb is "tab" or "json" or "xml" or "kv" or "storm" or "raw")
                        {
                            root = "$shit"; ctx.Add("codec"); ctx.Add(verb);
                        }
                        else if (verb is "ver" or "boot" or "name" or "req")
                        {
                            root = "$shit"; ctx.Add(verb);
                        }
                        else if (verb is "codec" or "wire" or "chk" or "delim" or "rule" or "ai")
                        {
                            root = "$shit"; ctx.Add(verb);
                            if (rc.Count >= 4)
                            {
                                if (rc[2].Op) throw new ShitDecodeException("opaque cell in directive context");
                                string cs = StrictUtf8.GetString(buf, rc[2].Off, rc[2].Len);
                                if (strict && !IdentRe.IsMatch(cs)) throw new ShitDecodeException($"invalid ident: {cs}");
                                ctx.Add(cs); vStart = 3;
                            }
                        }
                        else
                        {
                            root = "$#!"; ctx.Add(verb);
                        }
                    }
                    if (vStart >= rc.Count) { vals.Add(string.Empty); toks.Add(new CellToken(string.Empty)); }
                    else
                    {
                        for (int i = vStart; i < rc.Count; i++)
                        {
                            if (rc[i].Op) { byte[] cp = buf.AsSpan(rc[i].Off, rc[i].Len).ToArray(); string sv = StrictUtf8.GetString(cp); vals.Add(sv); toks.Add(new CellToken(sv, true, cp)); }
                            else if (rc[i].Len >= 2 && buf[rc[i].Off] == 0x24 && buf[rc[i].Off + 1] == 0x21) { string sv = StrictUtf8.GetString(buf, rc[i].Off, rc[i].Len); vals.Add(sv); toks.Add(new CellToken(sv)); }
                            else { string sv = UnescapeCell(buf.AsSpan(rc[i].Off, rc[i].Len), strict); vals.Add(sv); toks.Add(new CellToken(sv)); }
                        }
                    }
                }
                else
                {
                    string rName = StrictUtf8.GetString(buf, rc[0].Off + 1, rc[0].Len - 1);
                    if (strict && !IdentRe.IsMatch(rName)) throw new ShitDecodeException($"invalid directive root: {rName}");
                    root = "$" + rName;
                    int bIdx = -1;
                    for (int i = 1; i < rc.Count; i++)
                    {
                        if (!rc[i].Op && rc[i].Len > 0 && buf[rc[i].Off] == 0x21) { bIdx = i; break; }
                        if (rc[i].Op) throw new ShitDecodeException("opaque cell in directive context");
                        string cs = StrictUtf8.GetString(buf, rc[i].Off, rc[i].Len);
                        if (strict && !IdentRe.IsMatch(cs)) throw new ShitDecodeException($"invalid ident: {cs}");
                        ctx.Add(cs);
                    }
                    string v0 = UnescapeCell(buf.AsSpan(rc[bIdx].Off + 1, rc[bIdx].Len - 1), strict);
                    vals.Add(v0); toks.Add(new CellToken(v0));
                    for (int i = bIdx + 1; i < rc.Count; i++)
                    {
                        if (rc[i].Op) { byte[] cp = buf.AsSpan(rc[i].Off, rc[i].Len).ToArray(); string sv = StrictUtf8.GetString(cp); vals.Add(sv); toks.Add(new CellToken(sv, true, cp)); }
                        else { string sv = UnescapeCell(buf.AsSpan(rc[i].Off, rc[i].Len), strict); vals.Add(sv); toks.Add(new CellToken(sv)); }
                    }
                }
                st.Directives.Add(new DirectiveRow(root, ctx, vals, toks, rowRs));
                if (root == "$shit")
                {
                    if (ctx.Count == 1 && ctx[0] == "ver" && vals.Count > 0) st.Version = vals[0];
                    else if (ctx.Count == 2 && ctx[0] == "codec" && vals.Count > 0) st.Codec = ctx[1];
                    else if (ctx.Count == 1 && ctx[0] == "req") { foreach (var it in vals) if (!exts.Contains(it)) throw new UnsupportedRequirementException(it); }
                    else if (ctx.Count == 2 && ctx[0] == "chk" && vals.Count > 0) st.PendingChk = (ctx[1].ToLowerInvariant(), vals[0].ToLowerInvariant());
                    else if (ctx.Count == 2 && ctx[0] == "wire" && ctx[1] == "bytes" && vals.Count > 0)
                    {
                        if (!int.TryParse(vals[0], NumberStyles.None, CultureInfo.InvariantCulture, out int bl) || bl > maxBytes || pos + bl > end) throw new ShitFramingException("invalid wire#bytes");
                        if (bl > 0 && buf[pos + bl - 1] != 0x1E && !(bl >= 2 && buf[pos + bl - 2] == 0xC2 && buf[pos + bl - 1] == 0xA4)) throw new ShitFramingException("wire#bytes must end on ¤ or 0x1E");
                        if (st.PendingChk is { } chk)
                        {
                            st.PendingChk = null;
                            if (chk.Algo == "sha256" && Convert.ToHexString(SHA256.HashData(buf.AsSpan(pos, bl))).ToLowerInvariant() != chk.Hex) throw new ShitFramingException("sha256 mismatch");
                        }
                        var (se, sc) = ParseRegion(buf, pos, pos + bl, st, strict, maxBytes, maxDepth, exts);
                        pos = se;
                        if (sc) return (pos, true);
                        if (pos < end && buf[pos] == 0x21) return (pos + 1, true);
                        continue;
                    }
                }
                else if (root == "$sym" && ctx.Count == 1 && int.TryParse(ctx[0], NumberStyles.None, CultureInfo.InvariantCulture, out int sid) && vals.Count > 0)
                {
                    st.Symbols[sid] = vals[0];
                }
                if (pos < end && buf[pos] == 0x21) return (pos + 1, true);
            }
            else
            {
                var toks = new List<CellToken>(); int d = leading;
                if ((st.Codec == "kv" || st.Codec == "tab") && leading > 0) { for (int k = 0; k < leading; k++) toks.Add(new CellToken(string.Empty)); d = 0; }
                for (int i = 0; i < rc.Count; i++)
                {
                    if (rc[i].Op) { byte[] cp = buf.AsSpan(rc[i].Off, rc[i].Len).ToArray(); toks.Add(new CellToken(StrictUtf8.GetString(cp), true, cp)); }
                    else
                    {
                        if (rc[i].Len >= 2 && buf[rc[i].Off] == 0x24 && buf[rc[i].Off + 1] == 0x21) { toks.Add(new CellToken(StrictUtf8.GetString(buf.AsSpan(rc[i].Off, rc[i].Len)))); continue; }
                        if (strict && i == 0 && d == 0 && rc[i].Len > 0 && buf[rc[i].Off] == 0x24) throw new ShitDecodeException("unescaped leading $");
                        toks.Add(new CellToken(UnescapeCell(buf.AsSpan(rc[i].Off, rc[i].Len), strict)));
                    }
                }
                st.Rows.Add(new DataRow(d, toks, rowRs));
                if (pos < end && buf[pos] == 0x21) return (pos + 1, true);
            }
        }
        return (pos, false);
    }

    public static StreamResult ParseStream(string wire, bool strict = true, int maxBytes = DefaultMaxFrameBytes, int maxDepth = DefaultMaxDepth, string initialCodec = "raw", IEnumerable<string>? extraExts = null) =>
        ParseStream(StrictUtf8.GetBytes(wire), strict, maxBytes, maxDepth, initialCodec, extraExts);

    public static StreamResult ParseStream(ReadOnlySpan<byte> wire, bool strict = true, int maxBytes = DefaultMaxFrameBytes, int maxDepth = DefaultMaxDepth, string initialCodec = "raw", IEnumerable<string>? extraExts = null)
    {
        byte[] buf = StripInertNewlines(wire);
        var exts = new HashSet<string>(SupportedExts, StringComparer.Ordinal);
        if (extraExts is not null) foreach (var e in extraExts) exts.Add(e);
        var st = new PState { Codec = initialCodec };
        var (pos, closed) = ParseRegion(buf, 0, buf.Length, st, strict, maxBytes, maxDepth, exts);
        return new StreamResult(st.Version, st.Codec, st.Directives, st.Rows, st.Symbols, closed, pos, st.UsedRs);
    }

    public static (StreamResult Stream, List<TreeNode> Roots) ParseTree(ReadOnlySpan<byte> wire, bool strict = true, int maxDepth = DefaultMaxDepth)
    {
        var res = ParseStream(wire, strict, DefaultMaxFrameBytes, maxDepth);
        var vr = new TreeNode(-1, new List<CellToken>());
        var stack = new List<TreeNode> { vr };
        foreach (var r in res.Rows)
        {
            if (r.Depth > maxDepth || r.Depth > stack.Count - 1) throw new DepthJumpException($"invalid depth {r.Depth}");
            while (stack.Count - 1 > r.Depth) stack.RemoveAt(stack.Count - 1);
            var nd = new TreeNode(r.Depth, r.Cells);
            stack[^1].Children.Add(nd); stack.Add(nd);
        }
        return (res, vr.Children);
    }

    public static (StreamResult Stream, List<TreeNode> Roots) ParseTree(string wire, bool strict = true, int maxDepth = DefaultMaxDepth) => ParseTree(StrictUtf8.GetBytes(wire), strict, maxDepth);

    public static string EncodeDirective(string root, IReadOnlyList<string> ctx, IReadOnlyList<string> vals, bool useRs = false)
    {
        string cr = root.StartsWith("$", StringComparison.Ordinal) ? root[1..] : root;
        var parts = new List<string> { "$" + cr };
        parts.AddRange(ctx);
        parts.Add("!" + (vals.Count > 0 ? EscapeCell(vals[0]) : string.Empty));
        for (int i = 1; i < vals.Count; i++) parts.Add(EscapeCell(vals[i]));
        return string.Join("#", parts) + (useRs ? RowSepRs : RowSep);
    }

    public static string EncodeRow(int depth, IReadOnlyList<string> cells, bool useRs = false)
    {
        var esc = new string[cells.Count];
        for (int i = 0; i < cells.Count; i++) esc[i] = EscapeCell(cells[i]);
        return new string('#', depth) + string.Join("#", esc) + (useRs ? RowSepRs : RowSep);
    }

    public static byte[] WrapLengthFramed(ReadOnlySpan<byte> bodyWire, bool includeVer = true, bool useRs = false, bool includeSha256 = false)
    {
        byte[] raw = StripInertNewlines(bodyWire);
        var chunks = new List<byte[]>();
        if (includeVer) chunks.Add(StrictUtf8.GetBytes(EncodeDirective("shit", new[] { "ver" }, new[] { Version }, useRs)));
        if (useRs) chunks.Add(StrictUtf8.GetBytes(EncodeDirective("shit", new[] { "wire", "alias" }, new[] { "0x1E" }, true)));
        if (includeSha256) chunks.Add(StrictUtf8.GetBytes(EncodeDirective("shit", new[] { "chk", "sha256" }, new[] { Convert.ToHexString(SHA256.HashData(raw)).ToLowerInvariant() }, useRs)));
        chunks.Add(StrictUtf8.GetBytes(EncodeDirective("shit", new[] { "wire", "bytes" }, new[] { raw.Length.ToString(CultureInfo.InvariantCulture) }, useRs)));
        chunks.Add(raw);
        int total = 0;
        foreach (var c in chunks) total += c.Length;
        byte[] outB = new byte[total];
        int off = 0;
        foreach (var c in chunks) { Buffer.BlockCopy(c, 0, outB, off, c.Length); off += c.Length; }
        return outB;
    }

    public static string EncodeKv(IEnumerable<KeyValuePair<string, string>> pairs, bool includeHeader = true, bool useRs = false)
    {
        var sb = new StringBuilder();
        if (includeHeader) { sb.Append(EncodeDirective("shit", new[] { "ver" }, new[] { Version }, useRs)); sb.Append(EncodeDirective("shit", new[] { "codec", "kv" }, new[] { Version }, useRs)); }
        foreach (var kv in pairs) sb.Append(EncodeRow(0, new[] { kv.Key, kv.Value }, useRs));
        return sb.ToString();
    }

    public static List<KeyValuePair<string, string>> DecodeKv(ReadOnlySpan<byte> wire, bool strict = true)
    {
        var res = ParseStream(wire, strict, DefaultMaxFrameBytes, DefaultMaxDepth, "kv");
        var list = new List<KeyValuePair<string, string>>();
        foreach (var r in res.Rows) { if (r.Cells.Count == 0) continue; if (r.Cells.Count != 2) throw new ShitDecodeException("kv row expected 2 cells"); list.Add(new(r.Cells[0].Value, r.Cells[1].Value)); }
        return list;
    }

    public static List<KeyValuePair<string, string>> DecodeKv(string wire, bool strict = true) => DecodeKv(StrictUtf8.GetBytes(wire), strict);

    public static string EncodeTab(IReadOnlyList<string> cols, IReadOnlyList<IReadOnlyList<string>> rows, bool includeHeader = true, bool useRs = false)
    {
        var sb = new StringBuilder();
        if (includeHeader) { sb.Append(EncodeDirective("shit", new[] { "ver" }, new[] { Version }, useRs)); sb.Append(EncodeDirective("shit", new[] { "codec", "tab" }, new[] { Version }, useRs)); }
        sb.Append(EncodeRow(0, cols, useRs));
        foreach (var r in rows) { if (r.Count != cols.Count) throw new ShitDecodeException("tab width mismatch"); sb.Append(EncodeRow(0, r, useRs)); }
        return sb.ToString();
    }

    public static (List<string> Columns, List<List<string>> Rows) DecodeTab(string wire, bool strict = true)
    {
        var res = ParseStream(wire, strict, DefaultMaxFrameBytes, DefaultMaxDepth, "tab");
        var ne = res.Rows.FindAll(r => r.Cells.Count > 0);
        if (ne.Count == 0) return (new(), new());
        var cols = ne[0].Cells.ConvertAll(c => c.Value);
        var rows = new List<List<string>>();
        for (int i = 1; i < ne.Count; i++) { if (ne[i].Cells.Count != cols.Count) throw new ShitDecodeException("tab width mismatch"); rows.Add(ne[i].Cells.ConvertAll(c => c.Value)); }
        return (cols, rows);
    }

    public static string JsonStrToShit(string jsonText, bool includeHeader = true, bool useRs = false)
    {
        using var doc = JsonDocument.Parse(jsonText);
        string sep = useRs ? RowSepRs : RowSep;
        var sb = new StringBuilder();
        if (includeHeader) { sb.Append(EncodeDirective("shit", new[] { "ver" }, new[] { Version }, useRs)); sb.Append(EncodeDirective("shit", new[] { "codec", "json" }, new[] { Version }, useRs)); }
        void Emit(JsonElement el, int d, string? k)
        {
            if (d > 0) sb.Append('#', d);
            if (k is not null) sb.Append(k.Length == 0 ? "@0!" : EscapeCell(k)).Append('#');
            switch (el.ValueKind)
            {
                case JsonValueKind.Object: sb.Append("o:").Append(sep); foreach (var p in el.EnumerateObject()) Emit(p.Value, d + 1, p.Name); break;
                case JsonValueKind.Array: sb.Append("a:").Append(sep); foreach (var it in el.EnumerateArray()) Emit(it, d + 1, null); break;
                case JsonValueKind.String: sb.Append("s:").Append(EscapeCell(el.GetString() ?? "")).Append(sep); break;
                case JsonValueKind.Number: sb.Append("n:").Append(el.GetRawText()).Append(sep); break;
                case JsonValueKind.True: sb.Append("b:1").Append(sep); break;
                case JsonValueKind.False: sb.Append("b:0").Append(sep); break;
                case JsonValueKind.Null: sb.Append("0:").Append(sep); break;
            }
        }
        Emit(doc.RootElement, 0, null);
        return sb.ToString();
    }

    public static string ShitToJsonStr(string wire, bool strict = true)
    {
        var (_, roots) = ParseTree(wire, strict);
        if (roots.Count != 1) throw new ShitDecodeException("json profile expects 1 root");
        var sb = new StringBuilder();
        void Write(TreeNode tn, bool ek)
        {
            string txt = ek ? tn.Cells[1].Value : tn.Cells[0].Value;
            if (ek) sb.Append(JsonSerializer.Serialize(tn.Cells[0].Value, RelaxedJson)).Append(':');
            char tag = txt[0]; string body = txt[2..];
            if (tag == 'o') { sb.Append('{'); for (int i = 0; i < tn.Children.Count; i++) { if (i > 0) sb.Append(','); Write(tn.Children[i], true); } sb.Append('}'); }
            else if (tag == 'a') { sb.Append('['); for (int i = 0; i < tn.Children.Count; i++) { if (i > 0) sb.Append(','); Write(tn.Children[i], false); } sb.Append(']'); }
            else if (tag == 's') sb.Append(JsonSerializer.Serialize(body, RelaxedJson));
            else if (tag == 'n') { if (!JsonNumRe.IsMatch(body)) throw new ShitDecodeException("bad number"); sb.Append(body); }
            else if (tag == 'b') sb.Append(body == "1" ? "true" : "false");
            else if (tag == '0') sb.Append("null");
            else throw new ShitDecodeException($"unknown JSON tag {tag}");
        }
        Write(roots[0], false);
        return sb.ToString();
    }

    private sealed class XNode { public required string K; public string Tag = "", Txt = "", Tgt = ""; public readonly List<(string A, string V)> Attrs = new(); public readonly List<XNode> Ch = new(); }
    private static string XUnesc(string t) => XmlEntRe.Replace(t, m => m.Groups[1].Value switch
    { "amp" => "&", "lt" => "<", "gt" => ">", "quot" => "\"", "apos" => "'", var e when e.StartsWith("#x") => char.ConvertFromUtf32(int.Parse(e[2..], NumberStyles.HexNumber)), var e => char.ConvertFromUtf32(int.Parse(e[1..])) });
    private static string XEscT(string t) => t.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;");
    private static string XEscA(string t) => XEscT(t).Replace("\"", "&quot;").Replace("\r", "&#13;").Replace("\n", "&#10;").Replace("\t", "&#9;");

    public static string XmlToShit(string xml, bool includeHeader = true, bool useRs = false)
    {
        int n = xml.Length, pos = xml.Length > 0 && xml[0] == '\ufeff' ? 1 : 0;
        var roots = new List<XNode>(); var stack = new List<XNode>();
        void Add(XNode nd) { if (stack.Count > 0) stack[^1].Ch.Add(nd); else roots.Add(nd); }
        while (pos < n)
        {
            if (xml[pos] == '<')
            {
                if (string.CompareOrdinal(xml, pos, "<!--", 0, 4) == 0) { int e = xml.IndexOf("-->", pos + 4, StringComparison.Ordinal); Add(new XNode { K = "C", Txt = xml[(pos + 4)..e] }); pos = e + 3; }
                else if (string.CompareOrdinal(xml, pos, "<![CDATA[", 0, 9) == 0) { int e = xml.IndexOf("]]>", pos + 9, StringComparison.Ordinal); Add(new XNode { K = "D", Txt = xml[(pos + 9)..e] }); pos = e + 3; }
                else if (string.CompareOrdinal(xml, pos, "<?", 0, 2) == 0)
                {
                    int e = xml.IndexOf("?>", pos + 2, StringComparison.Ordinal); string inn = xml[(pos + 2)..e];
                    int ws = inn.IndexOfAny(new[] { ' ', '\t', '\r', '\n' });
                    string tgt = ws >= 0 ? inn[..ws] : inn, dat = ws >= 0 ? inn[ws..].TrimStart(' ', '\t', '\r', '\n') : "";
                    if (!tgt.Equals("xml", StringComparison.OrdinalIgnoreCase)) Add(new XNode { K = "P", Tgt = tgt, Txt = dat });
                    pos = e + 2;
                }
                else if (string.CompareOrdinal(xml, pos, "</", 0, 2) == 0) { pos = xml.IndexOf('>', pos + 2) + 1; stack.RemoveAt(stack.Count - 1); }
                else
                {
                    pos++; while (pos < n && " \t\r\n".Contains(xml[pos])) pos++;
                    int ts = pos; while (pos < n && !" \t\r\n/>".Contains(xml[pos])) pos++;
                    var el = new XNode { K = "E", Tag = xml[ts..pos] }; bool sc = false;
                    while (pos < n)
                    {
                        while (pos < n && " \t\r\n".Contains(xml[pos])) pos++;
                        if (string.CompareOrdinal(xml, pos, "/>", 0, 2) == 0) { sc = true; pos += 2; break; }
                        if (xml[pos] == '>') { pos++; break; }
                        int aS = pos; while (pos < n && !"= \t\r\n/>".Contains(xml[pos])) pos++;
                        string an = xml[aS..pos];
                        while (pos < n && " \t\r\n".Contains(xml[pos])) pos++; pos++;
                        while (pos < n && " \t\r\n".Contains(xml[pos])) pos++;
                        char q = xml[pos++]; int ve = xml.IndexOf(q, pos);
                        el.Attrs.Add((an, XUnesc(xml[pos..ve]))); pos = ve + 1;
                    }
                    Add(el); if (!sc) stack.Add(el);
                }
            }
            else
            {
                int nx = xml.IndexOf('<', pos); if (nx < 0) nx = n;
                string rt = xml[pos..nx]; if (stack.Count > 0 || !string.IsNullOrWhiteSpace(rt)) Add(new XNode { K = "T", Txt = XUnesc(rt) });
                pos = nx;
            }
        }
        var s2i = new Dictionary<string, int>(StringComparer.Ordinal); var i2s = new List<string>();
        void Intern(string nm) { if (!s2i.ContainsKey(nm)) { s2i[nm] = i2s.Count; i2s.Add(nm); } }
        void Col(List<XNode> ls) { foreach (var nd in ls) if (nd.K == "E") { Intern(nd.Tag); foreach (var (ak, _) in nd.Attrs) Intern(ak); Col(nd.Ch); } }
        Col(roots);
        string sep = useRs ? RowSepRs : RowSep;
        var sb = new StringBuilder();
        if (includeHeader) { sb.Append(EncodeDirective("shit", new[] { "ver" }, new[] { Version }, useRs)); sb.Append(EncodeDirective("shit", new[] { "codec", "xml" }, new[] { Version }, useRs)); }
        for (int i = 0; i < i2s.Count; i++) sb.Append(EncodeDirective("sym", new[] { i.ToString(CultureInfo.InvariantCulture) }, new[] { i2s[i] }, useRs));
        void Em(XNode nd, int d)
        {
            if (d > 0) sb.Append('#', d);
            if (nd.K == "E") { sb.Append("E#").Append(s2i[nd.Tag]); foreach (var (ak, av) in nd.Attrs) sb.Append('#').Append(s2i[ak]).Append('=').Append(EscapeCell(av)); sb.Append(sep); foreach (var c in nd.Ch) Em(c, d + 1); }
            else if (nd.K == "P") sb.Append("P#").Append(EscapeCell(nd.Tgt)).Append('#').Append(EscapeCell(nd.Txt)).Append(sep);
            else sb.Append(nd.K).Append('#').Append(EscapeCell(nd.Txt)).Append(sep);
        }
        foreach (var nd in roots) Em(nd, 0);
        return sb.ToString();
    }

    public static string ShitToXml(string wire, bool strict = true)
    {
        var (res, roots) = ParseTree(wire, strict);
        var syms = res.Symbols; var sb = new StringBuilder();
        void Render(TreeNode tn)
        {
            string k = tn.Cells[0].Value;
            if (k == "E")
            {
                string tag = syms[int.Parse(tn.Cells[1].Value, CultureInfo.InvariantCulture)];
                sb.Append('<').Append(tag);
                for (int i = 2; i < tn.Cells.Count; i++)
                {
                    string raw = tn.Cells[i].Value; int eq = raw.IndexOf('=');
                    sb.Append(' ').Append(syms[int.Parse(raw[..eq], CultureInfo.InvariantCulture)]).Append("=\"").Append(XEscA(raw[(eq + 1)..])).Append('"');
                }
                if (tn.Children.Count == 0) sb.Append("/>");
                else { sb.Append('>'); foreach (var c in tn.Children) Render(c); sb.Append("</").Append(tag).Append('>'); }
            }
            else if (k == "T") sb.Append(XEscT(tn.Cells[1].Value));
            else if (k == "C") sb.Append("<!--").Append(tn.Cells[1].Value).Append("-->");
            else if (k == "D") sb.Append("<![CDATA[").Append(tn.Cells[1].Value).Append("]]>");
            else { sb.Append("<?").Append(tn.Cells[1].Value); if (tn.Cells[2].Value.Length > 0) sb.Append(' ').Append(tn.Cells[2].Value); sb.Append("?>"); }
        }
        foreach (var r in roots) Render(r);
        return sb.ToString();
    }

    private static int FindOpaqueEnd(string text, int bangIdx, int declared)
    {
        string after = text[(bangIdx + 1)..]; byte[] ab = StrictUtf8.GetBytes(after);
        if (declared >= 0 && declared <= ab.Length)
        {
            try
            {
                string ps = StrictUtf8.GetString(ab, 0, declared);
                if (!ps.StartsWith("$", StringComparison.Ordinal) || ps.EndsWith(RowSep, StringComparison.Ordinal) || ps.EndsWith(RowSepRs, StringComparison.Ordinal))
                {
                    int rem = ab.Length - declared;
                    if (rem == 0 || ab[declared] is 0x23 or 0x1E || (rem >= 2 && ab[declared] == 0xC2 && ab[declared + 1] == 0xA4)) return bangIdx + 1 + ps.Length;
                }
            }
            catch (DecoderFallbackException) { }
        }
        if (declared >= 0 && declared <= after.Length)
        {
            int ei = bangIdx + 1 + declared;
            if (ei == text.Length || text[ei] is '#' or '\u00a4' or '\x1e') return ei;
        }
        if (after.StartsWith("$", StringComparison.Ordinal))
            for (int i = 0; i < after.Length; i++)
                if (after[i] is '\u00a4' or '\x1e' && (i + 1 == after.Length || after[i + 1] is '#' or '\u00a4' or '\x1e')) return bangIdx + 1 + i + 1;
        return text.Length;
    }

    private static string RepairCells(string seg)
    {
        var sb = new StringBuilder(seg.Length); int i = 0; bool atB = true;
        while (i < seg.Length)
        {
            char ch = seg[i];
            if (atB && ch == '@')
            {
                int j = i + 1; while (j < seg.Length && seg[j] is >= '0' and <= '9') j++;
                if (j > i + 1 && j < seg.Length && seg[j] == '!')
                {
                    int ei = FindOpaqueEnd(seg, j, int.Parse(seg[(i + 1)..j], CultureInfo.InvariantCulture));
                    string fix = RepairCells(seg[(j + 1)..ei]);
                    sb.Append('@').Append(StrictUtf8.GetByteCount(fix)).Append('!').Append(fix);
                    i = ei; atB = false; continue;
                }
            }
            if (ch == ' ') { sb.Append(VisSpace); atB = false; }
            else if (ch is '#' or '\u00a4' or '\x1e') { sb.Append(ch); atB = true; }
            else { sb.Append(ch); atB = false; }
            i++;
        }
        return sb.ToString();
    }

    public static string ExtractSheet(string rawText)
    {
        if (string.IsNullOrEmpty(rawText)) return string.Empty;
        var sb = new StringBuilder(rawText.Length);
        foreach (string ln in rawText.Split(new[] { "\r\n", "\n", "\r" }, StringSplitOptions.None))
            if (!ln.TrimStart().StartsWith("```", StringComparison.Ordinal)) sb.Append(ln);
        byte[] buf = StripInertNewlines(sb.ToString());
        int n = buf.Length;
        if (n < 3) return string.Empty;

        int startPos = -1;
        bool isSlug = false;
        int i = 0;
        while (i < n)
        {
            if (buf[i] == 0x24)
            {
                if (i + 2 < n && buf[i + 1] == 0x23 && buf[i + 2] == 0x21) { startPos = i; isSlug = true; break; }
                if (i + 5 < n && buf[i + 1] == (byte)'s' && buf[i + 2] == (byte)'h' && buf[i + 3] == (byte)'i' && buf[i + 4] == (byte)'t' && buf[i + 5] == 0x23)
                {
                    startPos = i; isSlug = false; break;
                }
                if (i + 1 < n && buf[i + 1] == 0x21)
                {
                    int j = i + 2;
                    while (j < n)
                    {
                        if (buf[j] == 0x23 && j + 1 < n && buf[j + 1] == 0x21) { j += 2; break; }
                        int sp = SepAt(buf, j, n);
                        if (sp > 0) { j += sp; break; }
                        if (buf[j] is 0x20 or 0x09) break;
                        j++;
                    }
                    i = j; continue;
                }
            }
            i++;
        }
        if (startPos < 0) return string.Empty;

        bool bookend = false;
        int bodyStart = startPos;
        if (isSlug)
        {
            int bsep = SepAt(buf, startPos + 3, n);
            if (bsep > 0)
            {
                bookend = true;
                bodyStart = startPos + 3 + bsep;
            }
            else
            {
                int p = startPos + 3, hashIdx = -1, bangIdx = -1;
                bool verbOk = true;
                while (p < n)
                {
                    if (SepAt(buf, p, n) > 0) break;
                    if (buf[p] == 0x23 && hashIdx < 0)
                    {
                        hashIdx = p; int dp = p + 1;
                        while (dp < n && buf[dp] is >= (byte)'0' and <= (byte)'9') dp++;
                        if (dp > p + 1 && dp < n && buf[dp] == 0x21) bangIdx = dp;
                        break;
                    }
                    if (buf[p] <= 0x20 || buf[p] is 0x21 or 0x24 or 0x7F) { verbOk = false; break; }
                    p++;
                }
                if (verbOk && hashIdx > startPos + 3 && bangIdx > hashIdx + 1)
                {
                    string vStr = StrictUtf8.GetString(buf, startPos + 3, hashIdx - (startPos + 3));
                    int blen = int.Parse(Encoding.ASCII.GetString(buf, hashIdx + 1, bangIdx - hashIdx - 1), CultureInfo.InvariantCulture);
                    int bpos = bangIdx + 1;
                    if (bpos + blen <= n) return "$#!" + vStr + RowSep + StrictUtf8.GetString(buf, bpos, blen);
                }
            }
        }

        int pos = bodyStart, lastSepEnd = 0;
        bool atCellStart = true;
        while (pos < n)
        {
            if (atCellStart && buf[pos] == 0x40)
            {
                int dp = pos + 1;
                while (dp < n && buf[dp] is >= (byte)'0' and <= (byte)'9') dp++;
                if (dp > pos + 1 && dp < n && buf[dp] == 0x21)
                {
                    int pend = dp + 1 + int.Parse(Encoding.ASCII.GetString(buf, pos + 1, dp - pos - 1), CultureInfo.InvariantCulture);
                    if (pend <= n) { pos = pend; atCellStart = false; continue; }
                }
            }
            if (atCellStart && pos + 1 < n && buf[pos] == 0x24 && buf[pos + 1] == 0x21)
            {
                pos += 2;
                while (pos < n)
                {
                    if (buf[pos] == 0x23 && pos + 1 < n && buf[pos + 1] == 0x21) { pos += 2; atCellStart = false; break; }
                    if (SepAt(buf, pos, n) > 0) break;
                    pos++;
                }
                continue;
            }
            if (bookend && atCellStart && pos + 2 < n && buf[pos] == 0x24 && buf[pos + 1] == 0x23 && buf[pos + 2] == 0x21)
            {
                if (SepAt(buf, pos + 3, n) > 0) return StrictUtf8.GetString(buf, bodyStart, pos - bodyStart);
            }
            if (buf[pos] == 0x23) { atCellStart = true; pos++; continue; }
            int sp = SepAt(buf, pos, n);
            if (sp > 0)
            {
                lastSepEnd = pos + sp;
                if (!bookend && pos + sp < n && buf[pos + sp] == 0x21)
                    return StrictUtf8.GetString(buf, startPos, (pos + sp + 1) - startPos);
                pos += sp; atCellStart = true; continue;
            }
            atCellStart = false; pos++;
        }
        if (bookend) return StrictUtf8.GetString(buf, bodyStart, (lastSepEnd > bodyStart ? lastSepEnd : n) - bodyStart);
        return StrictUtf8.GetString(buf, startPos, (lastSepEnd > startPos ? lastSepEnd : n) - startPos);
    }

    public static string SanitizeBoundary(string rawText)
    {
        string cl = ExtractSheet(rawText);
        if (string.IsNullOrEmpty(cl))
        {
            var sb = new StringBuilder();
            foreach (string ln in rawText.Split(new[] { "\r\n", "\n", "\r" }, StringSplitOptions.None))
                if (!ln.TrimStart().StartsWith("```", StringComparison.Ordinal)) sb.Append(ln);
            cl = sb.ToString();
        }
        bool hc = cl.EndsWith(RowSep + "!", StringComparison.Ordinal) || cl.EndsWith(RowSepRs + "!", StringComparison.Ordinal);
        string core = hc ? cl[..^1] : cl;
        var m = WireBytesRe.Match(core);
        string reb = m.Success
            ? $"{RepairCells(core[..m.Index])}{(m.Groups[1].Value.StartsWith("#!", StringComparison.Ordinal) ? "$#!wire#bytes#" : "$shit#wire#bytes#!")}{StrictUtf8.GetByteCount(RepairCells(core[(m.Index + m.Length)..]))}{m.Groups[3].Value}{RepairCells(core[(m.Index + m.Length)..])}"
            : RepairCells(core);
        return hc ? reb + "!" : reb;
    }
}
