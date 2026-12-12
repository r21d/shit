-- skeleton/lua/udp_transport.lua
-- Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
-- SHIT v6.9.2 LuaJIT FFI UDP Multicast Worker (239.21.0.1:24100)
-- 100% 7-bit ASCII, LF. Supports Windows (ws2_32) and Linux/macOS (libc).

local ok_ffi, ffi = pcall(require, "ffi")
if not ok_ffi then
    io.stderr:write("err#luajit_ffi_required\194\164\n")
    os.exit(1)
end

local bit = require("bit")
local IS_WIN = (ffi.os == "Windows")
local IS_OSX = (ffi.os == "OSX")

local SEP = "\194\164"
local RS  = "\030"
local DOT = "\194\183"

local DEFAULT_GROUP = "239.21.0.1"
local DEFAULT_PORT  = 24100
local DEFAULT_IFACE = "0.0.0.0"

local AF_INET     = 2
local SOCK_DGRAM  = 2
local IPPROTO_IP  = 0
local IPPROTO_UDP = 17

local SOL_SOCKET        = IS_WIN and 0xFFFF or (IS_OSX and 0xFFFF or 1)
local SO_REUSEADDR      = IS_WIN and 0x0004 or (IS_OSX and 0x0004 or 2)
local SO_REUSEPORT      = IS_OSX and 0x0200 or 15
local SO_RCVTIMEO       = IS_WIN and 0x1006 or (IS_OSX and 0x1006 or 20)
local IP_MULTICAST_IF   = IS_WIN and 9  or (IS_OSX and 9  or 32)
local IP_MULTICAST_TTL  = IS_WIN and 10 or (IS_OSX and 10 or 33)
local IP_MULTICAST_LOOP = IS_WIN and 11 or (IS_OSX and 11 or 34)
local IP_ADD_MEMBERSHIP = IS_WIN and 12 or (IS_OSX and 12 or 35)
local ERR_TIMEDOUT      = IS_WIN and 10060 or (IS_OSX and 35 or 11)

if IS_OSX then
    pcall(ffi.cdef, [[
        typedef struct {
            uint8_t  sin_len;
            uint8_t  sin_family;
            uint16_t sin_port;
            uint32_t sin_addr;
            uint8_t  sin_zero[8];
        } shit_sockaddr_in_t;
    ]])
else
    pcall(ffi.cdef, [[
        typedef struct {
            uint16_t sin_family;
            uint16_t sin_port;
            uint32_t sin_addr;
            uint8_t  sin_zero[8];
        } shit_sockaddr_in_t;
    ]])
end

pcall(ffi.cdef, [[
    typedef struct {
        uint32_t imr_multiaddr;
        uint32_t imr_interface;
    } shit_ip_mreq_t;

    typedef union {
        uint32_t u32;
        uint8_t  b[4];
    } shit_ipv4_u;

    typedef struct {
        long tv_sec;
        long tv_usec;
    } shit_timeval_t;
]])

local net
local INVALID_SOCKET

if IS_WIN then
    pcall(ffi.cdef, [[
        typedef uintptr_t shit_socket_t;
        int WSAStartup(uint16_t wVersionRequested, void *lpWSAData);
        int WSAGetLastError(void);
        shit_socket_t socket(int af, int type, int protocol);
        int setsockopt(shit_socket_t s, int level, int optname, const void *optval, int optlen);
        int bind(shit_socket_t s, const void *name, int namelen);
        int sendto(shit_socket_t s, const void *buf, int len, int flags, const void *to, int tolen);
        int recvfrom(shit_socket_t s, void *buf, int len, int flags, void *from, int *fromlen);
        int closesocket(shit_socket_t s);
    ]])
    net = ffi.load("ws2_32")
    INVALID_SOCKET = ffi.cast("shit_socket_t", -1)
    local wsa = ffi.new("uint8_t[512]")
    local rc = net.WSAStartup(0x0202, wsa)
    if rc ~= 0 then
        error("WSAStartup failed: " .. tostring(rc))
    end
else
    pcall(ffi.cdef, [[
        typedef int32_t shit_socket_t;
        shit_socket_t socket(int domain, int type, int protocol);
        int setsockopt(shit_socket_t s, int level, int optname, const void *optval, uint32_t optlen);
        int bind(shit_socket_t s, const void *addr, uint32_t addrlen);
        intptr_t sendto(shit_socket_t s, const void *buf, size_t len, int flags, const void *dest, uint32_t addrlen);
        intptr_t recvfrom(shit_socket_t s, void *buf, size_t len, int flags, void *src, uint32_t *addrlen);
        int close(shit_socket_t s);
    ]])
    net = ffi.C
    INVALID_SOCKET = -1
end

local function last_err()
    if IS_WIN then
        return net.WSAGetLastError()
    end
    return ffi.errno()
end

local function close_sock(s)
    if IS_WIN then
        net.closesocket(s)
    else
        net.close(s)
    end
end

local function htons(p)
    if ffi.abi("le") then
        return bit.bor(bit.lshift(bit.band(p, 0xFF), 8), bit.band(bit.rshift(p, 8), 0xFF))
    end
    return p
end

local ntohs = htons

local function parse_ipv4(ip)
    local a, b, c, d = (ip or "0.0.0.0"):match("^(%d+)%.(%d+)%.(%d+)%.(%d+)$")
    if not a then
        error("invalid ipv4: " .. tostring(ip))
    end
    local u = ffi.new("shit_ipv4_u")
    u.b[0] = tonumber(a)
    u.b[1] = tonumber(b)
    u.b[2] = tonumber(c)
    u.b[3] = tonumber(d)
    return u.u32
end

local function format_ipv4(u32)
    local u = ffi.new("shit_ipv4_u")
    u.u32 = u32
    return string.format("%d.%d.%d.%d", u.b[0], u.b[1], u.b[2], u.b[3])
end

local function make_sockaddr(ip, port)
    local sa = ffi.new("shit_sockaddr_in_t")
    if IS_OSX then
        sa.sin_len = ffi.sizeof("shit_sockaddr_in_t")
    end
    sa.sin_family = AF_INET
    sa.sin_port = htons(port)
    sa.sin_addr = parse_ipv4(ip)
    return sa
end

-- ---------- Minimal SHIT v6.9.2 cell helpers (7-bit ASCII) ----------

local function encode_cell(raw)
    if not raw or #raw == 0 then return "" end
    local out = {}
    local i, n = 1, #raw
    while i <= n do
        local b = raw:byte(i)
        if b == 0x20 then
            out[#out + 1] = DOT
            i = i + 1
        elseif b == 0xC2 and i + 1 <= n and raw:byte(i + 1) == 0xB7 then
            out[#out + 1] = "%B7"
            i = i + 2
        elseif b == 0xC2 and i + 1 <= n and raw:byte(i + 1) == 0xA4 then
            out[#out + 1] = "%A4"
            i = i + 2
        elseif b == 0x25 or b == 0x23 or b == 0x24 or b == 0x21 or b <= 0x1F or b == 0x7F then
            out[#out + 1] = string.format("%%%02X", b)
            i = i + 1
        elseif i == 1 and b == 0x40 and raw:match("^@%d+!") then
            out[#out + 1] = "%40"
            i = i + 1
        else
            out[#out + 1] = string.char(b)
            i = i + 1
        end
    end
    return table.concat(out)
end

local function unescape_cell(wire)
    if not wire or #wire == 0 then return "" end
    local out = {}
    local i, n = 1, #wire
    while i <= n do
        local b = wire:byte(i)
        if b == 0xC2 and i + 1 <= n and wire:byte(i + 1) == 0xB7 then
            out[#out + 1] = " "
            i = i + 2
        elseif b == 0x25 and i + 2 <= n then
            local hx = wire:sub(i + 1, i + 2)
            if hx:match("^[0-9A-Fa-f][0-9A-Fa-f]$") then
                local v = tonumber(hx, 16)
                if v == 0xB7 then
                    out[#out + 1] = DOT
                elseif v == 0xA4 then
                    out[#out + 1] = SEP
                else
                    out[#out + 1] = string.char(v)
                end
                i = i + 3
            else
                out[#out + 1] = "%"
                i = i + 1
            end
        else
            out[#out + 1] = string.char(b)
            i = i + 1
        end
    end
    return table.concat(out)
end

local function sep_len(buf, pos, n)
    if pos > n then return 0 end
    local b = buf:byte(pos)
    if b == 0x1E then return 1 end
    if b == 0xC2 and pos + 1 <= n and buf:byte(pos + 1) == 0xA4 then return 2 end
    return 0
end

local function parse_rows(buf)
    local rows = {}
    local pos, n = 1, #buf
    while pos <= n do
        while pos <= n and (buf:byte(pos) == 0x0D or buf:byte(pos) == 0x0A) do
            pos = pos + 1
        end
        if pos > n then break end
        local sl0 = sep_len(buf, pos, n)
        if sl0 > 0 then
            pos = pos + sl0
        else
            local depth = 0
            while pos <= n and buf:byte(pos) == 0x23 do
                depth = depth + 1
                pos = pos + 1
            end
            local cells = {}
            local done = false
            while not done and pos <= n do
                local handled = false
                if buf:byte(pos) == 0x40 then
                    local d = pos + 1
                    while d <= n and buf:byte(d) >= 0x30 and buf:byte(d) <= 0x39 do
                        d = d + 1
                    end
                    if d > pos + 1 and d <= n and buf:byte(d) == 0x21 then
                        local blen = tonumber(buf:sub(pos + 1, d - 1))
                        local pstart = d + 1
                        local pend = math.min(n, pstart + blen - 1)
                        cells[#cells + 1] = buf:sub(pstart, pend)
                        pos = pend + 1
                        handled = true
                        if pos <= n and buf:byte(pos) == 0x23 then
                            pos = pos + 1
                        else
                            local sl = sep_len(buf, pos, n)
                            if sl > 0 then pos = pos + sl; done = true end
                        end
                    end
                end
                if not handled and pos + 1 <= n and buf:byte(pos) == 0x24 and buf:byte(pos + 1) == 0x21 then
                    local astart = pos
                    pos = pos + 2
                    while pos <= n do
                        if buf:byte(pos) == 0x23 and pos + 1 <= n and buf:byte(pos + 1) == 0x21 then
                            pos = pos + 2
                            cells[#cells + 1] = buf:sub(astart, pos - 1)
                            handled = true
                            local sl = sep_len(buf, pos, n)
                            if sl > 0 then pos = pos + sl; done = true end
                            break
                        end
                        local sl = sep_len(buf, pos, n)
                        if sl > 0 then
                            cells[#cells + 1] = buf:sub(astart, pos - 1)
                            handled = true
                            pos = pos + sl
                            done = true
                            break
                        end
                        pos = pos + 1
                    end
                    if not handled then
                        cells[#cells + 1] = buf:sub(astart, n)
                        done = true
                    end
                end
                if not handled then
                    local cstart = pos
                    while pos <= n do
                        if buf:byte(pos) == 0x23 then
                            cells[#cells + 1] = unescape_cell(buf:sub(cstart, pos - 1))
                            pos = pos + 1
                            local sl = sep_len(buf, pos, n)
                            if sl > 0 then
                                cells[#cells + 1] = ""
                                pos = pos + sl
                                done = true
                            end
                            break
                        end
                        local sl = sep_len(buf, pos, n)
                        if sl > 0 then
                            cells[#cells + 1] = unescape_cell(buf:sub(cstart, pos - 1))
                            pos = pos + sl
                            done = true
                            break
                        end
                        pos = pos + 1
                    end
                    if not done and pos > n then
                        cells[#cells + 1] = unescape_cell(buf:sub(cstart, n))
                        done = true
                    end
                end
            end
            rows[#rows + 1] = { depth = depth, cells = cells }
        end
    end
    return rows
end

local function fnv1a32(s)
    local h = 0x811C9DC5
    for i = 1, #s do
        h = bit.bxor(h, s:byte(i))
        local lo = bit.band(h, 0xFFFF) * 0x0193
        local hi = bit.band(bit.rshift(h, 16) * 0x0193 + bit.band(h, 0xFFFF) * 0x0100, 0xFFFF)
        h = bit.tobit(bit.lshift(hi, 16) + lo)
    end
    if h < 0 then h = h + 4294967296 end
    return string.format("%08x", h)
end

-- ---------- Multicast Socket API ----------

local M = {}
M.DEFAULT_GROUP = DEFAULT_GROUP
M.DEFAULT_PORT  = DEFAULT_PORT
M.SEP = SEP

function M.set_recv_timeout(sock, ms)
    if IS_WIN then
        local tv = ffi.new("uint32_t[1]", ms)
        return net.setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, tv, ffi.sizeof(tv)) == 0
    else
        local tv = ffi.new("shit_timeval_t")
        tv.tv_sec = math.floor(ms / 1000)
        tv.tv_usec = (ms % 1000) * 1000
        return net.setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, tv, ffi.sizeof(tv)) == 0
    end
end

function M.open_multicast(group, port, opts)
    opts = opts or {}
    group = group or DEFAULT_GROUP
    port  = tonumber(port) or DEFAULT_PORT
    local iface = opts.iface or DEFAULT_IFACE
    local ttl   = tonumber(opts.ttl) or 1
    local loop  = (opts.loop == false) and 0 or 1

    local s = net.socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
    if s == INVALID_SOCKET then
        return nil, "socket_failed:" .. tostring(last_err())
    end

    local one = ffi.new("int32_t[1]", 1)
    if net.setsockopt(s, SOL_SOCKET, SO_REUSEADDR, one, ffi.sizeof(one)) ~= 0 then
        local err = last_err()
        close_sock(s)
        return nil, "SO_REUSEADDR_failed:" .. tostring(err)
    end
    if not IS_WIN then
        pcall(function()
            net.setsockopt(s, SOL_SOCKET, SO_REUSEPORT, one, ffi.sizeof(one))
        end)
    end

    local bind_sa = make_sockaddr("0.0.0.0", port)
    if net.bind(s, bind_sa, ffi.sizeof("shit_sockaddr_in_t")) ~= 0 then
        local err = last_err()
        close_sock(s)
        return nil, "bind_failed:" .. tostring(err)
    end

    local mreq = ffi.new("shit_ip_mreq_t")
    mreq.imr_multiaddr = parse_ipv4(group)
    mreq.imr_interface = parse_ipv4(iface)
    if net.setsockopt(s, IPPROTO_IP, IP_ADD_MEMBERSHIP, mreq, ffi.sizeof("shit_ip_mreq_t")) ~= 0 then
        local err = last_err()
        close_sock(s)
        return nil, "IP_ADD_MEMBERSHIP_failed:" .. tostring(err)
    end

    if IS_OSX then
        local b_loop = ffi.new("uint8_t[1]", loop)
        local b_ttl  = ffi.new("uint8_t[1]", ttl)
        net.setsockopt(s, IPPROTO_IP, IP_MULTICAST_LOOP, b_loop, 1)
        net.setsockopt(s, IPPROTO_IP, IP_MULTICAST_TTL, b_ttl, 1)
    else
        local i_loop = ffi.new("int32_t[1]", loop)
        local i_ttl  = ffi.new("int32_t[1]", ttl)
        net.setsockopt(s, IPPROTO_IP, IP_MULTICAST_LOOP, i_loop, ffi.sizeof(i_loop))
        net.setsockopt(s, IPPROTO_IP, IP_MULTICAST_TTL, i_ttl, ffi.sizeof(i_ttl))
    end

    if iface ~= "0.0.0.0" then
        local if_addr = ffi.new("uint32_t[1]", parse_ipv4(iface))
        net.setsockopt(s, IPPROTO_IP, IP_MULTICAST_IF, if_addr, ffi.sizeof(if_addr))
    end

    if opts.timeout_ms and opts.timeout_ms > 0 then
        M.set_recv_timeout(s, opts.timeout_ms)
    end

    return {
        sock = s,
        group = group,
        port = port,
        iface = iface,
        dest = make_sockaddr(group, port),
        rx_buf = ffi.new("uint8_t[65535]"),
        rx_sa = ffi.new("shit_sockaddr_in_t"),
        rx_len = IS_WIN and ffi.new("int32_t[1]") or ffi.new("uint32_t[1]")
    }
end

function M.close(h)
    if h and h.sock and h.sock ~= INVALID_SOCKET then
        close_sock(h.sock)
        h.sock = INVALID_SOCKET
    end
end

function M.send_to(h, payload, dest_sa)
    local target = dest_sa or h.dest
    local n = net.sendto(h.sock, payload, #payload, 0, target, ffi.sizeof("shit_sockaddr_in_t"))
    if n < 0 then
        return nil, "sendto_failed:" .. tostring(last_err())
    end
    return tonumber(n)
end

function M.recv(h)
    h.rx_len[0] = ffi.sizeof("shit_sockaddr_in_t")
    local n = net.recvfrom(h.sock, h.rx_buf, 65535, 0, h.rx_sa, h.rx_len)
    if n < 0 then
        local e = last_err()
        if e == ERR_TIMEDOUT then
            return nil, "timeout"
        end
        return nil, "recvfrom_failed:" .. tostring(e)
    end
    local data = ffi.string(h.rx_buf, tonumber(n))
    return data, format_ipv4(h.rx_sa.sin_addr), ntohs(h.rx_sa.sin_port), h.rx_sa
end

-- ---------- Worker Dispatch Loop ----------

function M.handle_frame(node, data, stats, filter_prefix)
    if not data or #data == 0 then return nil, false end
    local rows = parse_rows(data)
    if #rows == 0 or #rows[1].cells == 0 then return nil, false end

    local head = rows[1].cells[1]
    if head == "ack" or head == "res" or head == "ready" then
        return nil, false
    end

    if head == "$ctrl" and rows[1].cells[2] == "stop" then
        local tgt = (rows[1].cells[3] or ""):gsub("^!", "")
        if tgt == "" or tgt == "*" or tgt == node then
            return string.format("ack#ctrl#node#%s#state#stopped%s", encode_cell(node), SEP), true
        end
        return nil, false
    end

    if filter_prefix and #filter_prefix > 0 then
        if not data:find(filter_prefix, 1, true) then
            return nil, false
        end
    end

    local t0 = os.clock()
    stats.seq = stats.seq + 1
    stats.bytes_in = stats.bytes_in + #data
    local sep_out = data:find(RS, 1, true) and RS or SEP

    if head == "ping" then
        local echo = rows[1].cells[2] or "pong"
        local us = math.floor((os.clock() - t0) * 1000000)
        return string.format("ack#ping#node#%s#echo#%s#seq#%d#us#%d%s",
            encode_cell(node), encode_cell(echo), stats.seq, us, sep_out), false
    end

    if head == "call" and #rows[1].cells >= 3 then
        local cid  = rows[1].cells[2]
        local addr = rows[1].cells[3]
        local arg1 = rows[1].cells[4] or ""
        local val
        if addr == "$!tools#ping#!" then
            val = "pong"
        elseif addr == "$!tools#echo#!" then
            val = arg1
        elseif addr == "$!tools#hash#!" then
            val = fnv1a32(arg1)
        elseif addr == "$!tools#stats#!" then
            val = string.format("seq=%d,bytes=%d", stats.seq, stats.bytes_in)
        else
            val = string.format("grabbed:%s", addr)
        end
        local us = math.floor((os.clock() - t0) * 1000000)
        return string.format("res#%s#ok#node#%s#val#%s#us#%d%s",
            encode_cell(cid), encode_cell(node), encode_cell(val), us, sep_out), false
    end

    local us = math.floor((os.clock() - t0) * 1000000)
    return string.format("ack#%s#node#%s#rows#%d#bytes#%d#seq#%d#us#%d%s",
        encode_cell(head), encode_cell(node), #rows, #data, stats.seq, us, sep_out), false
end

function M.run_worker(opts)
    opts = opts or {}
    local group = opts.group or DEFAULT_GROUP
    local port  = tonumber(opts.port) or DEFAULT_PORT
    local node  = opts.node or string.format("luajit-%04d", math.floor((os.clock() * 100000) % 10000))
    local max_n = tonumber(opts.max) or 0

    local h, err = M.open_multicast(group, port, opts)
    if not h then
        io.stderr:write("err#" .. encode_cell(err) .. SEP .. "\n")
        return false, err
    end

    io.stdout:write(string.format("ready#%s#$!mcast#%s#%d#!%s\n", encode_cell(node), group, port, SEP))
    io.stdout:flush()

    local stats = { seq = 0, bytes_in = 0 }
    local handled = 0
    while true do
        local data, src_ip, src_port, src_sa = M.recv(h)
        if data then
            local reply, should_stop = M.handle_frame(node, data, stats, opts.filter)
            if reply then
                M.send_to(h, reply, h.dest)
                if src_port ~= port then
                    local unicast_sa = make_sockaddr(src_ip, src_port)
                    M.send_to(h, reply, unicast_sa)
                end
                handled = handled + 1
            end
            if should_stop or (max_n > 0 and handled >= max_n) then
                break
            end
        elseif src_ip ~= "timeout" then
            io.stderr:write("err#" .. encode_cell(tostring(src_ip)) .. SEP .. "\n")
            break
        end
    end

    M.close(h)
    return true
end

function M.send_and_collect(payload, opts)
    opts = opts or {}
    local group   = opts.group or DEFAULT_GROUP
    local port    = tonumber(opts.port) or DEFAULT_PORT
    local wait_ms = tonumber(opts.wait_ms) or 250

    local h, err = M.open_multicast(group, port, {
        iface = opts.iface,
        ttl = opts.ttl,
        loop = true,
        timeout_ms = wait_ms
    })
    if not h then
        return nil, err
    end

    if not payload:find(SEP, 1, true) and not payload:find(RS, 1, true) then
        payload = payload .. SEP
    end

    local sent, serr = M.send_to(h, payload, h.dest)
    if not sent then
        M.close(h)
        return nil, serr
    end

    local replies = {}
    local deadline = os.clock() + (wait_ms / 1000.0)
    while os.clock() < deadline do
        local rem = math.max(10, math.floor((deadline - os.clock()) * 1000))
        M.set_recv_timeout(h.sock, rem)
        local data, rerr = M.recv(h)
        if not data then
            if rerr == "timeout" then break end
            break
        end
        if data ~= payload then
            replies[#replies + 1] = data
        end
    end

    M.close(h)
    return table.concat(replies)
end

function M.self_test(port)
    local p = tonumber(port) or 24199
    local w1, e1 = M.open_multicast(DEFAULT_GROUP, p, { timeout_ms = 500 })
    assert(w1, "worker1 open failed: " .. tostring(e1))
    local w2, e2 = M.open_multicast(DEFAULT_GROUP, p, { timeout_ms = 500 })
    assert(w2, "worker2 SO_REUSEADDR open failed: " .. tostring(e2))

    local probe = "ping#swarm_test" .. SEP
    assert(M.send_to(w1, probe, w1.dest))
    local d1 = M.recv(w1)
    local d2 = M.recv(w2)

    local s1, s2 = { seq = 0, bytes_in = 0 }, { seq = 0, bytes_in = 0 }
    local r1 = M.handle_frame("w1", d1, s1)
    local r2 = M.handle_frame("w2", d2, s2)

    M.close(w1)
    M.close(w2)

    assert(d1 == probe and d2 == probe, "multicast fanout mismatch")
    assert(r1 and r1:find("ack#ping#node#w1", 1, true), "worker1 ack mismatch")
    assert(r2 and r2:find("ack#ping#node#w2", 1, true), "worker2 ack mismatch")
    return true
end

-- Backward-compatible roundtrip alias
M.roundtrip = M.self_test

-- ---------- CLI Entrypoint ----------

local function is_main_script()
    if type(arg) ~= "table" or not arg[0] then return false end
    if pcall(debug.getlocal, 4, 1) then return false end
    return arg[0]:match("udp_transport%.lua$") ~= nil
end

if is_main_script() then
    local mode = "worker"
    local opts = { group = DEFAULT_GROUP, port = DEFAULT_PORT, iface = DEFAULT_IFACE, ttl = 1, wait_ms = 250 }
    local send_payload = nil
    local i = 1
    while i <= #arg do
        local a = arg[i]
        if a == "--selftest" or a == "selftest" or a == "test" then
            mode = "selftest"
        elseif a == "--send" or a == "send" then
            mode = "send"
            i = i + 1; send_payload = arg[i] or ("ping#cli" .. SEP)
        elseif a == "worker" or a == "listen" then
            mode = "worker"
        elseif a == "--node" then
            i = i + 1; opts.node = arg[i]
        elseif a == "--group" then
            i = i + 1; opts.group = arg[i]
        elseif a == "--port" then
            i = i + 1; opts.port = tonumber(arg[i])
        elseif a == "--iface" then
            i = i + 1; opts.iface = arg[i]
        elseif a == "--ttl" then
            i = i + 1; opts.ttl = tonumber(arg[i])
        elseif a == "--filter" then
            i = i + 1; opts.filter = arg[i]
        elseif a == "--max" then
            i = i + 1; opts.max = tonumber(arg[i])
        elseif a == "--wait" then
            i = i + 1; opts.wait_ms = tonumber(arg[i])
        elseif a:match("^%d+$") then
            opts.port = tonumber(a)
        end
        i = i + 1
    end

    if mode == "selftest" then
        M.self_test(opts.port == DEFAULT_PORT and 24199 or opts.port)
        io.stdout:write("ok (luajit ffi mcast)\n")
        os.exit(0)
    elseif mode == "send" then
        local out, err = M.send_and_collect(send_payload, opts)
        if not out then
            io.stderr:write("err#" .. encode_cell(tostring(err)) .. SEP .. "\n")
            os.exit(1)
        end
        io.stdout:write(out .. "\n")
        os.exit(0)
    else
        local ok = M.run_worker(opts)
        os.exit(ok and 0 or 1)
    end
end

return M
