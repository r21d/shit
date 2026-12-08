// STUB (pseudocode only): udp_transport
// PSEUDO send_frame: map row delim to 0x1E, if bytes > 1200 fail else sendto
// PSEUDO  listen: bind port, loop recv datagram, hand decoded text to handler
// PSEUDO  send_sheet/receive_sheet delegate to sheet_chunker
// PSEUDO  ref: skeleton/python/udp_transport.py
// Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
using System;
namespace R21D.Shit;

public static class UdpTransport
{
    public static void Run(params object[] args) => throw new NotImplementedException();
}
