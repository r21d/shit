// Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
using System.Net;
using System.Net.Sockets;
using System.Text;
using R21D.Shit;
using R21D.Shit.Server;

static void Check(bool ok, string what) { if (!ok) { Console.Error.WriteLine("FAIL " + what); Environment.Exit(1); } }

// StreamRows with tiny buffers
string src = "a#b\u00A4x#@5!h\u00A4i#z\u001Ec#d\r\n\u00A4!";
var rows = ShitFrameCodec.StreamRows(new MemoryStream(Encoding.UTF8.GetBytes(src)), 16).ToList();
Check(rows.Count == 3 && rows[0] == "a#b" && rows[1] == "x#@5!h\u00A4i#z" && rows[2] == "c#d", "StreamRows " + string.Join("|", rows));
var tiny = ShitFrameCodec.StreamRows(new MemoryStream(Encoding.UTF8.GetBytes(src)), 16).Count();
Check(tiny == 3, "tiny");

// single frame
var rx = new UdpClient(new IPEndPoint(IPAddress.Loopback, 0));
int p1 = ((IPEndPoint)rx.Client.LocalEndPoint!).Port;
string? got = null;
var cts = new CancellationTokenSource(2000);
var lt = ShitUdp.ListenAsync(0, (s, e) => { got = s; cts.Cancel(); }, cts.Token, rx);
await ShitUdp.SendFrameAsync("127.0.0.1", p1, "ping#1\u00A4");
await lt;
Check(got == "ping#1\u001E", "frame " + got);

// sheet with sha256, multi-chunk, multibyte
var sb = new StringBuilder();
for (int i = 0; i < 1500; i++) sb.Append("k\u00B7#v").Append(i).Append('\u00A4');
string sheet = sb.ToString();
var rx2 = new UdpClient(new IPEndPoint(IPAddress.Loopback, 0));
int p2 = ((IPEndPoint)rx2.Client.LocalEndPoint!).Port;
foreach (var d in ShitUdp.Split("t1", sheet, true)) Check(Encoding.UTF8.GetByteCount(d) <= ShitUdp.Mtu, "mtu");
var rcv = ShitUdp.ReceiveSheetAsync(0, new MemoryStream(), bound: rx2);
await ShitUdp.SendSheetAsync("127.0.0.1", p2, "t1", new MemoryStream(Encoding.UTF8.GetBytes(sheet)), true, 500);
string res = await rcv;
Check(res == sheet, "sheet roundtrip");
Console.WriteLine("ok");
