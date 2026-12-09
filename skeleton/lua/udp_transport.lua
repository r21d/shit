-- skeleton/lua/udp_transport.lua - LuaJIT FFI UDP SHIT Worker (7-bit ASCII)
-- Usage: luajit skeleton/lua/udp_transport.lua [listen_port] [forward_host] [forward_port]
package.path = "./codecs/lua/?.lua;" .. package.path
local shit = require("shit_codec")
local ffi  = require("ffi")
local bit  = require("bit")

local is_win = (ffi.os == "Windows")
local SEP = "\194\164"

if is_win then
  ffi.cdef[[
    typedef uintptr_t SOCKET;
    typedef struct { uint8_t data[408]; } WSADATA;
    typedef struct { int16_t sin_family; uint16_t sin_port; uint32_t sin_addr; char sin_zero[8]; } sockaddr_in;
    int WSAStartup(uint16_t wVersionRequested, WSADATA *lpWSAData);
    SOCKET socket(int af, int type, int protocol);
    int bind(SOCKET s, const void *name, int namelen);
    int recvfrom(SOCKET s, char *buf, int len, int flags, void *from, int *fromlen);
    int sendto(SOCKET s, const char *buf, int len, int flags, const void *to, int tolen);
    uint32_t inet_addr(const char *cp);
    int closesocket(SOCKET s);
  ]]
else
  ffi.cdef[[
    typedef int SOCKET;
    typedef struct { uint16_t sin_family; uint16_t sin_port; uint32_t sin_addr; char sin_zero[8]; } sockaddr_in;
    int socket(int domain, int type, int protocol);
    int bind(int sockfd, const void *addr, uint32_t addrlen);
    ssize_t recvfrom(int sockfd, char *buf, size_t len, int flags, void *src_addr, uint32_t *addrlen);
    ssize_t sendto(int sockfd, const char *buf, size_t len, int flags, const void *dest_addr, uint32_t addrlen);
    uint32_t inet_addr(const char *cp);
    int close(int fd);
  ]]
end

local socklib = is_win and ffi.load("ws2_32") or ffi.C
if is_win then
  local wsa = ffi.new("WSADATA")
  assert(socklib.WSAStartup(0x0202, wsa) == 0, "WSAStartup failed")
end

local function htons(p)
  return bit.bor(bit.lshift(bit.band(p, 0xFF), 8), bit.rshift(bit.band(p, 0xFF00), 8))
end

local function make_addr(ip, port)
  local a = ffi.new("sockaddr_in")
  a.sin_family = 2 -- AF_INET
  a.sin_port = htons(port)
  a.sin_addr = (ip == "0.0.0.0") and 0 or socklib.inet_addr(ip)
  return a
end

local listen_port = tonumber(arg[1]) or 24100
local fwd_host    = arg[2] or "127.0.0.1"
local fwd_port    = tonumber(arg[3]) or 24101

local fd = socklib.socket(2, 2, 17) -- AF_INET, SOCK_DGRAM, IPPROTO_UDP
local bind_addr = make_addr("0.0.0.0", listen_port)
assert(socklib.bind(fd, bind_addr, ffi.sizeof(bind_addr)) == 0, "UDP bind failed on port " .. listen_port)

local dst_addr = make_addr(fwd_host, fwd_port)
local buf = ffi.new("char[65535]")
local from_addr = ffi.new("sockaddr_in")
local from_len = is_win and ffi.new("int[1]", ffi.sizeof(from_addr)) or ffi.new("uint32_t[1]", ffi.sizeof(from_addr))

io.write(string.format("luajit-shit-worker listening udp://0.0.0.0:%d -> udp://%s:%d\n", listen_port, fwd_host, fwd_port))
io.flush()

local count = 0
while true do
  from_len[0] = ffi.sizeof(from_addr)
  local n = tonumber(socklib.recvfrom(fd, buf, 65535, 0, from_addr, from_len))
  if n and n > 0 then
    count = count + 1
    local raw = ffi.string(buf, n)
    local ok, parsed = pcall(shit.parse_stream, raw, false)
    local rows = (ok and parsed and parsed.rows) and #parsed.rows or 0
    local out = string.format("ack#%d#rows#%d#bytes#%d%s", count, rows, n, SEP)
    socklib.sendto(fd, out, #out, 0, dst_addr, ffi.sizeof(dst_addr))
  end
end
