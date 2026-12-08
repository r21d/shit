// SHITSTORM UDP transport: 0x1E binary row alias, 1200B MTU chunking, reassembly, nack, sha256.
// Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.

using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using R21D.Shit;

namespace R21D.Shit.Server;

public static class ShitUdp
{
    public const byte RowAlias = 0x1E;
    public const int Mtu = 1200;
    private static readonly UTF8Encoding Utf8 = new(false, true);

    /// Sends one frame as a single datagram. A trailing U+00A4 is mapped to 0x1E. Throws if over MTU.
    public static async Task SendFrameAsync(string host, int port, string wire, CancellationToken ct = default)
    {
        byte[] data = ToDatagram(wire);
        if (data.Length > Mtu) throw new ShitFramingException("frame exceeds 1200B MTU; use SendSheetAsync");
        using var udp = new UdpClient();
        await udp.SendAsync(data, data.Length, host, port).WaitAsync(ct);
    }

    internal static byte[] ToDatagram(string wire)
    {
        if (wire.Length > 0 && wire[^1] == '\u00A4') wire = wire[..^1];
        else if (wire.Length > 0 && wire[^1] == (char)RowAlias) wire = wire[..^1];
        var b = Utf8.GetBytes(wire);
        var o = new byte[b.Length + 1];
        Buffer.BlockCopy(b, 0, o, 0, b.Length);
        o[^1] = RowAlias;
        return o;
    }

    /// Binds a port and invokes onFrame for each datagram (text, 0x1E retained) until cancelled.
    public static async Task ListenAsync(int port, Action<string, IPEndPoint> onFrame, CancellationToken ct = default, UdpClient? bound = null)
    {
        using var udp = bound ?? new UdpClient(new IPEndPoint(IPAddress.Loopback, port));
        try
        {
            while (!ct.IsCancellationRequested)
            {
                var r = await udp.ReceiveAsync(ct);
                onFrame(Utf8.GetString(r.Buffer), r.RemoteEndPoint);
            }
        }
        catch (OperationCanceledException) { }
    }

    internal static List<string> Split(string id, string sheet, bool sha256)
    {
        string probe = $"chunk#{id}#9999999#9999999#@9999!";
        int room = Mtu - Utf8.GetByteCount(probe) - 1;
        var bytes = Utf8.GetBytes(sheet);
        var parts = new List<(int off, int len)>();
        int i = 0;
        while (i < bytes.Length)
        {
            int j = Math.Min(i + room, bytes.Length);
            while (j < bytes.Length && (bytes[j] & 0xC0) == 0x80) j--;
            parts.Add((i, j - i)); i = j;
        }
        if (parts.Count == 0) parts.Add((0, 0));
        var o = new List<string>();
        for (int k = 0; k < parts.Count; k++)
        {
            string payload = Utf8.GetString(bytes, parts[k].off, parts[k].len);
            o.Add($"chunk#{id}#{k}#{parts.Count}#@{parts[k].len}!{payload}\u001E");
        }
        if (sha256) o.Add($"fin#{id}#{Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant()}\u001E");
        return o;
    }

    /// Sends a sheet as <=1200B chunk datagrams, then (nackWaitMs) listens for nack rows and resends gaps.
    public static async Task SendSheetAsync(string host, int port, string id, Stream sheet, bool sha256 = true,
        int nackWaitMs = 300, CancellationToken ct = default, UdpClient? client = null)
    {
        using var rd = new StreamReader(sheet, Utf8, false, 65536, leaveOpen: true);
        string text = await rd.ReadToEndAsync(ct);
        var ds = Split(id, text, sha256);
        using var udp = client ?? new UdpClient();
        foreach (var d in ds) { var b = Utf8.GetBytes(d); await udp.SendAsync(b, b.Length, host, port).WaitAsync(ct); }
        if (nackWaitMs <= 0) return;
        for (int round = 0; round < 5; round++)
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(nackWaitMs);
            try
            {
                var r = await udp.ReceiveAsync(cts.Token);
                string row = Utf8.GetString(r.Buffer).TrimEnd((char)RowAlias);
                var c = row.Split('#');
                if (c.Length >= 3 && c[0] == "nack" && c[1] == id)
                    foreach (var s in c[2].Split(',', StringSplitOptions.RemoveEmptyEntries))
                    {
                        var b = Utf8.GetBytes(ds[int.Parse(s)]);
                        await udp.SendAsync(b, b.Length, r.RemoteEndPoint).WaitAsync(ct);
                    }
                else if (c.Length >= 2 && c[0] == "ok") return;
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return; }
        }
    }

    /// Receives a sheet: out-of-order reassembly, nack#id#csv for gaps after idleMs, sha256 verify if fin arrives.
    public static async Task<string> ReceiveSheetAsync(int port, Stream sink, int idleMs = 250, int timeoutMs = 10000,
        CancellationToken ct = default, UdpClient? bound = null)
    {
        using var udp = bound ?? new UdpClient(new IPEndPoint(IPAddress.Loopback, port));
        var parts = new Dictionary<int, byte[]>();
        int total = -1; string id = ""; string? sha = null; IPEndPoint? peer = null;
        var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        while (DateTime.UtcNow < deadline)
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(idleMs);
            try
            {
                var r = await udp.ReceiveAsync(cts.Token);
                peer = r.RemoteEndPoint;
                Parse(r.Buffer, parts, ref total, ref id, ref sha);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                if (total >= 0 && peer != null)
                {
                    var miss = new List<string>();
                    for (int k = 0; k < total; k++) if (!parts.ContainsKey(k)) miss.Add(k.ToString());
                    if (miss.Count > 0)
                    {
                        var b = ToDatagram($"nack#{id}#{string.Join(",", miss)}");
                        await udp.SendAsync(b, b.Length, peer);
                    }
                }
            }
            if (total >= 0 && parts.Count == total && (sha != null || true))
            {
                if (sha == null) { /* allow a short grace for the optional fin row */
                    using var g = CancellationTokenSource.CreateLinkedTokenSource(ct); g.CancelAfter(100);
                    try { var r = await udp.ReceiveAsync(g.Token); Parse(r.Buffer, parts, ref total, ref id, ref sha); } catch (OperationCanceledException) { }
                }
                break;
            }
        }
        if (total < 0 || parts.Count != total) throw new TimeoutException("sheet incomplete");
        using var ms = new MemoryStream();
        for (int k = 0; k < total; k++) ms.Write(parts[k]);
        var all = ms.ToArray();
        if (sha != null && Convert.ToHexString(SHA256.HashData(all)).ToLowerInvariant() != sha)
            throw new ShitDecodeException("sha256 mismatch");
        await sink.WriteAsync(all, ct);
        if (peer != null) { var b = ToDatagram($"ok#{id}"); await udp.SendAsync(b, b.Length, peer); }
        return Utf8.GetString(all);
    }

    private static void Parse(byte[] dg, Dictionary<int, byte[]> parts, ref int total, ref string id, ref string? sha)
    {
        int end = dg.Length; if (end > 0 && dg[end - 1] == RowAlias) end--;
        string head = Encoding.Latin1.GetString(dg, 0, Math.Min(end, 8));
        if (head.StartsWith("fin#"))
        {
            var c = Utf8.GetString(dg, 0, end).Split('#');
            sha = c[2]; return;
        }
        if (!head.StartsWith("chunk#")) return;
        int pos = 0; var f = new string[4];
        for (int k = 0; k < 4; k++)
        {
            int h = Array.IndexOf(dg, (byte)'#', pos);
            f[k] = Utf8.GetString(dg, pos, h - pos); pos = h + 1;
        }
        // f: chunk,id,seq,total ; remaining: @N!payload
        if (dg[pos] != (byte)'@') throw new ShitFramingException("chunk payload must be opaque");
        int bang = Array.IndexOf(dg, (byte)'!', pos);
        int len = int.Parse(Utf8.GetString(dg, pos + 1, bang - pos - 1));
        if (bang + 1 + len > end) throw new ShitFramingException("truncated chunk");
        id = f[1]; total = int.Parse(f[3]);
        var p = new byte[len]; Buffer.BlockCopy(dg, bang + 1, p, 0, len);
        parts[int.Parse(f[2])] = p;
    }
}
