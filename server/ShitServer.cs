// SHITSTORM Reference Server (shitserver) - Spoolable Stdio & NativeAOT Server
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
    private sealed record ToolEntry(
        int Id,
        string Name,
        string[] Signature,
        Func<string, Dictionary<string, string>, List<CellToken>, Action<string>, string> Handler);

    private readonly Dictionary<string, ToolEntry> _tools = new(StringComparer.Ordinal);
    private readonly Dictionary<int, string> _symToTool = new();
    private readonly List<ToolEntry> _orderedTools = new();
    private readonly ConcurrentDictionary<string, bool> _cancelled = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, string> _subscriptions = new(StringComparer.Ordinal);
    private readonly TextWriter _out;
    private readonly bool _useRs;
    private readonly string _rootDir;

    public ShitServer(TextWriter output, string? rootDir = null, bool useRs = false)
    {
        _out = output;
        _useRs = useRs;
        _rootDir = Path.GetFullPath(string.IsNullOrWhiteSpace(rootDir) ? Directory.GetCurrentDirectory() : rootDir);
    }

    public int RegisterTool(
        string name,
        string[] signature,
        Func<string, Dictionary<string, string>, List<CellToken>, Action<string>, string> handler)
    {
        int id = _orderedTools.Count;
        var entry = new ToolEntry(id, name, signature, handler);
        _symToTool[id] = name;
        _tools[name] = entry;
        _orderedTools.Add(entry);
        return id;
    }

    public void RegisterDefaultTools()
    {
        RegisterTool("fs.read", new[] { "path" }, (_, kv, rawArgs, emitChunk) =>
        {
            string rel = kv.TryGetValue("path", out var p) ? p : (rawArgs.Count > 0 ? rawArgs[0].Value : "");
            if (string.IsNullOrWhiteSpace(rel)) throw new ArgumentException("missing path");
            string full = ResolveSandboxedPath(rel);
            if (!File.Exists(full)) throw new FileNotFoundException("file not found", rel);

            string text = File.ReadAllText(full, Encoding.UTF8);
            const int chunkSize = 4096;
            for (int i = 0; i < text.Length; i += chunkSize)
            {
                int len = Math.Min(chunkSize, text.Length - i);
                emitChunk(text.Substring(i, len));
            }
            return "done";
        });

        RegisterTool("fs.list", new[] { "dir" }, (_, kv, rawArgs, emitChunk) =>
        {
            string rel = kv.TryGetValue("dir", out var d) ? d : (rawArgs.Count > 0 ? rawArgs[0].Value : ".");
            string full = ResolveSandboxedPath(string.IsNullOrWhiteSpace(rel) ? "." : rel);
            if (!Directory.Exists(full)) throw new DirectoryNotFoundException($"directory not found: {rel}");

            foreach (string entry in Directory.EnumerateFileSystemEntries(full))
            {
                string relative = Path.GetRelativePath(_rootDir, entry).Replace('\\', '/');
                emitChunk(Directory.Exists(entry) ? relative + "/" : relative);
            }
            return "done";
        });

        RegisterTool("tab.query", new[] { "file", "col", "val" }, (_, kv, rawArgs, emitChunk) =>
        {
            string rel = kv.TryGetValue("file", out var f) ? f : (rawArgs.Count > 0 ? rawArgs[0].Value : "");
            string col = kv.TryGetValue("col", out var c) ? c : (rawArgs.Count > 1 ? rawArgs[1].Value : "");
            string val = kv.TryGetValue("val", out var v) ? v : (rawArgs.Count > 2 ? rawArgs[2].Value : "");
            if (string.IsNullOrWhiteSpace(rel) || string.IsNullOrWhiteSpace(col))
                throw new ArgumentException("missing file or col");

            string full = ResolveSandboxedPath(rel);
            if (!File.Exists(full)) throw new FileNotFoundException("file not found", rel);

            string content = File.ReadAllText(full, Encoding.UTF8);
            var parsed = ShitFrameCodec.ParseStream(content, strict: false, initialCodec: "tab");
            if (parsed.Rows.Count == 0) return "done";

            var header = parsed.Rows[0].Cells;
            int colIdx = -1;
            for (int i = 0; i < header.Count; i++)
            {
                if (string.Equals(header[i].Value, col, StringComparison.Ordinal))
                {
                    colIdx = i;
                    break;
                }
            }
            if (colIdx < 0) return "done";

            for (int r = 1; r < parsed.Rows.Count; r++)
            {
                var row = parsed.Rows[r];
                if (colIdx < row.Cells.Count && string.Equals(row.Cells[colIdx].Value, val, StringComparison.Ordinal))
                {
                    var parts = new string[row.Cells.Count];
                    for (int cIdx = 0; cIdx < row.Cells.Count; cIdx++) parts[cIdx] = row.Cells[cIdx].Value;
                    emitChunk(string.Join("#", parts));
                }
            }
            return "done";
        });

        RegisterTool("echo", new[] { "args" }, (_, kv, rawArgs, emitChunk) =>
        {
            if (kv.Count > 0 && rawArgs.Count == 1 && rawArgs[0].IsOpaque)
            {
                foreach (var pair in kv) emitChunk($"{pair.Key}={pair.Value}");
            }
            else
            {
                for (int i = 0; i < rawArgs.Count; i++) emitChunk(rawArgs[i].Value);
            }
            return "done";
        });
    }

    private string ResolveSandboxedPath(string relativePath)
    {
        string normalized = relativePath.Replace('/', Path.DirectorySeparatorChar).Replace('\\', Path.DirectorySeparatorChar);
        if (Path.IsPathRooted(normalized))
            throw new UnauthorizedAccessException("absolute paths are not permitted");

        string combined = Path.GetFullPath(Path.Combine(_rootDir, normalized));
        string rootWithSep = _rootDir.EndsWith(Path.DirectorySeparatorChar)
            ? _rootDir
            : _rootDir + Path.DirectorySeparatorChar;

        if (!string.Equals(combined, _rootDir, StringComparison.OrdinalIgnoreCase) &&
            !combined.StartsWith(rootWithSep, StringComparison.OrdinalIgnoreCase))
        {
            throw new UnauthorizedAccessException("path traversal blocked");
        }
        return combined;
    }

    private void WriteRow(params string[] cells)
    {
        _out.Write(ShitFrameCodec.EncodeRow(0, cells, _useRs));
    }

    private void FlushLine()
    {
        _out.Write('\n');
        _out.Flush();
    }

    public void SendHandshake(string serverId = "shitserver-cs")
    {
        _out.Write(ShitFrameCodec.EncodeDirective("shit", new[] { "ver" }, new[] { ShitFrameCodec.Version }, _useRs));
        _out.Write(ShitFrameCodec.EncodeDirective("shit", new[] { "codec", "storm" }, new[] { ShitFrameCodec.Version }, _useRs));
        foreach (var tool in _orderedTools)
        {
            _out.Write(ShitFrameCodec.EncodeDirective("sym", new[] { tool.Id.ToString() }, new[] { tool.Name }, _useRs));
        }
        WriteRow("hello", serverId, ShitFrameCodec.Version, "stream", "sub", "cancel");
        foreach (var tool in _orderedTools)
        {
            var capCells = new List<string>(3 + tool.Signature.Length) { "cap", "tool", tool.Id.ToString(), tool.Name };
            capCells.AddRange(tool.Signature);
            WriteRow(capCells.ToArray());
        }
        FlushLine();
    }

    private static Dictionary<string, string> ParseToolArgs(List<CellToken> args)
    {
        var kv = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var cell in args)
        {
            if (cell.IsOpaque && cell.RawBytes is not null)
            {
                string inner = Encoding.UTF8.GetString(cell.RawBytes);
                try
                {
                    var parsed = ShitFrameCodec.ParseStream(inner, strict: false, initialCodec: "json");
                    foreach (var row in parsed.Rows)
                    {
                        if (row.Cells.Count >= 2 && !string.IsNullOrEmpty(row.Cells[0].Value))
                        {
                            string rawVal = row.Cells[1].Value;
                            if (rawVal.Length >= 2 && (rawVal.StartsWith("s:") || rawVal.StartsWith("n:") || rawVal.StartsWith("b:")))
                                rawVal = rawVal.Substring(2);
                            kv[row.Cells[0].Value] = rawVal;
                        }
                    }
                }
                catch
                {
                    kv["raw"] = inner;
                }
            }
            else
            {
                int eq = cell.Value.IndexOf('=');
                if (eq > 0)
                    kv[cell.Value.Substring(0, eq)] = cell.Value.Substring(eq + 1);
            }
        }
        return kv;
    }

    public void ProcessWire(string wire)
    {
        var stream = ShitFrameCodec.ParseStream(wire, strict: false, initialCodec: "storm");
        bool wroteAny = false;

        foreach (var row in stream.Rows)
        {
            if (row.Cells.Count == 0) continue;
            string verb = row.Cells[0].Value;

            if (verb == "ping" && row.Cells.Count >= 2)
            {
                WriteRow("pong", row.Cells[1].Value);
                wroteAny = true;
            }
            else if (verb == "cancel" && row.Cells.Count >= 2)
            {
                _cancelled[row.Cells[1].Value] = true;
            }
            else if (verb == "sub" && row.Cells.Count >= 3)
            {
                string subId = row.Cells[1].Value;
                string topic = row.Cells[2].Value;
                _subscriptions[subId] = topic;
                WriteRow("ok", subId, "subscribed");
                wroteAny = true;
            }
            else if (verb == "unsub" && row.Cells.Count >= 2)
            {
                string subId = row.Cells[1].Value;
                _subscriptions.TryRemove(subId, out _);
                WriteRow("ok", subId, "unsubscribed");
                wroteAny = true;
            }
            else if (verb == "call" && row.Cells.Count >= 3)
            {
                string reqId = row.Cells[1].Value;
                string target = row.Cells[2].Value;
                if (int.TryParse(target, out int symId) && _symToTool.TryGetValue(symId, out var resolved))
                {
                    target = resolved;
                }
                if (!_tools.TryGetValue(target, out var tool))
                {
                    WriteRow("err", reqId, "NOT_FOUND", $"unknown tool: {target}");
                    wroteAny = true;
                    continue;
                }

                var args = row.Cells.GetRange(3, row.Cells.Count - 3);
                var kv = ParseToolArgs(args);
                int seq = 0;
                try
                {
                    string result = tool.Handler(reqId, kv, args, chunk =>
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
                catch (UnauthorizedAccessException ex)
                {
                    WriteRow("err", reqId, "FORBIDDEN", ex.Message);
                }
                catch (FileNotFoundException ex)
                {
                    WriteRow("err", reqId, "NOT_FOUND", ex.Message);
                }
                catch (DirectoryNotFoundException ex)
                {
                    WriteRow("err", reqId, "NOT_FOUND", ex.Message);
                }
                catch (ArgumentException ex)
                {
                    WriteRow("err", reqId, "INVALID_ARGS", ex.Message);
                }
                catch (Exception ex)
                {
                    WriteRow("err", reqId, "INTERNAL", ex.Message);
                }
                wroteAny = true;
            }
        }

        if (wroteAny) FlushLine();
    }

    public static void RunStdio(string[] args)
    {
        Console.InputEncoding = Encoding.UTF8;
        Console.OutputEncoding = Encoding.UTF8;

        string? rootDir = null;
        bool demoMode = false;

        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--root" && i + 1 < args.Length)
            {
                rootDir = args[++i];
            }
            else if (args[i] == "--demo")
            {
                demoMode = true;
            }
        }

        var srv = new ShitServer(Console.Out, rootDir);
        if (demoMode)
        {
            srv.RegisterTool("echo", new[] { "args" }, (_, _, rawArgs, emitChunk) =>
            {
                for (int i = 0; i < rawArgs.Count; i++) emitChunk(rawArgs[i].Value);
                return "done";
            });
            srv.SendHandshake("shitserver-local");
        }
        else
        {
            srv.RegisterDefaultTools();
            srv.SendHandshake("shitserver-cs");
        }

        string? line;
        while ((line = Console.ReadLine()) is not null)
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            srv.ProcessWire(line);
        }
    }

    public static void RunStdioDemo() => RunStdio(new[] { "--demo" });
}
