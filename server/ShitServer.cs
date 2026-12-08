// SHITSTORM Reference Server (shitserver) - Stdio Loop
// Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.

using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Text;
using R21D.Shit;

namespace R21D.Shit.Server;

public sealed class ShitServer
{
    private readonly Dictionary<string, Func<string, List<CellToken>, Action<string>, string>> _tools = new(StringComparer.Ordinal);
    private readonly Dictionary<int, string> _symToTool = new();
    private readonly ConcurrentDictionary<string, bool> _cancelled = new(StringComparer.Ordinal);
    private readonly TextWriter _out;
    private readonly bool _useRs;

    public ShitServer(TextWriter output, bool useRs = false)
    {
        _out = output;
        _useRs = useRs;
    }

    public int RegisterTool(string name, Func<string, List<CellToken>, Action<string>, string> handler)
    {
        int id = _symToTool.Count;
        _symToTool[id] = name;
        _tools[name] = handler;
        return id;
    }

    private void WriteRow(params string[] cells)
    {
        _out.Write(ShitFrameCodec.EncodeRow(0, cells, _useRs));
        _out.Flush();
    }

    public void SendHandshake(string serverId)
    {
        _out.Write(ShitFrameCodec.EncodeDirective("shit", new[] { "ver" }, new[] { ShitFrameCodec.Version }, _useRs));
        _out.Write(ShitFrameCodec.EncodeDirective("shit", new[] { "codec", "storm" }, new[] { ShitFrameCodec.Version }, _useRs));
        foreach (var kv in _symToTool)
        {
            _out.Write(ShitFrameCodec.EncodeDirective("sym", new[] { kv.Key.ToString() }, new[] { kv.Value }, _useRs));
        }
        WriteRow("hello", serverId, ShitFrameCodec.Version, "stream", "sub", "cancel");
        foreach (var kv in _symToTool)
        {
            WriteRow("cap", "tool", kv.Key.ToString(), kv.Value);
        }
    }

    public void ProcessWire(string wire)
    {
        var stream = ShitFrameCodec.ParseStream(wire, strict: true, initialCodec: "storm");
        foreach (var row in stream.Rows)
        {
            if (row.Cells.Count == 0) continue;
            string verb = row.Cells[0].Value;

            if (verb == "ping" && row.Cells.Count >= 2)
            {
                WriteRow("pong", row.Cells[1].Value);
            }
            else if (verb == "cancel" && row.Cells.Count >= 2)
            {
                _cancelled[row.Cells[1].Value] = true;
            }
            else if (verb == "call" && row.Cells.Count >= 3)
            {
                string reqId = row.Cells[1].Value;
                string target = row.Cells[2].Value;
                if (int.TryParse(target, out int symId) && _symToTool.TryGetValue(symId, out var resolved))
                {
                    target = resolved;
                }
                if (!_tools.TryGetValue(target, out var handler))
                {
                    WriteRow("err", reqId, "NOT_FOUND", $"unknown tool: {target}");
                    continue;
                }
                var args = row.Cells.GetRange(3, row.Cells.Count - 3);
                int seq = 0;
                try
                {
                    string result = handler(reqId, args, chunk =>
                    {
                        if (_cancelled.ContainsKey(reqId)) throw new OperationCanceledException();
                        WriteRow("chunk", reqId, (seq++).ToString(), chunk);
                    });
                    if (_cancelled.TryRemove(reqId, out _))
                    {
                        WriteRow("err", reqId, "CANCELLED", "request cancelled");
                    }
                    else
                    {
                        WriteRow("ok", reqId, result);
                    }
                }
                catch (OperationCanceledException)
                {
                    _cancelled.TryRemove(reqId, out _);
                    WriteRow("err", reqId, "CANCELLED", "request cancelled");
                }
                catch (Exception ex)
                {
                    WriteRow("err", reqId, "INTERNAL", ex.Message);
                }
            }
        }
    }

    public static void RunStdioDemo()
    {
        Console.InputEncoding = Encoding.UTF8;
        Console.OutputEncoding = Encoding.UTF8;
        var srv = new ShitServer(Console.Out);
        srv.RegisterTool("echo", (reqId, args, emitChunk) =>
        {
            for (int i = 0; i < args.Count; i++) emitChunk(args[i].Value);
            return "done";
        });
        srv.SendHandshake("shitserver-local");

        string? line;
        while ((line = Console.ReadLine()) is not null)
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            srv.ProcessWire(line);
        }
    }
}
