// skeleton/cpp/udp_transport.cpp - Native Win32/POSIX UDP SHIT Worker (7-bit ASCII)
// Compile (MSVC): cl /std:c++20 /EHsc /O2 skeleton/cpp/udp_transport.cpp ws2_32.lib
// Compile (MinGW): g++ -std=c++20 -O2 skeleton/cpp/udp_transport.cpp -lws2_32 -o udp_transport.exe
#include "../../codecs/cpp/shit_codec.hpp"
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <string>

#ifdef _WIN32
  #define WIN32_LEAN_AND_MEAN
  #include <winsock2.h>
  #include <ws2tcpip.h>
  #pragma comment(lib, "ws2_32.lib")
  using sock_t = SOCKET;
  using socklen_t = int;
  inline void close_sock(sock_t s) { closesocket(s); }
#else
  #include <arpa/inet.h>
  #include <netinet/in.h>
  #include <sys/socket.h>
  #include <unistd.h>
  using sock_t = int;
  inline void close_sock(sock_t s) { close(s); }
#endif

int main(int argc, char** argv) {
    using namespace r21d::shit;

    const int listen_port = (argc > 1) ? std::atoi(argv[1]) : 24100;
    const char* fwd_host  = (argc > 2) ? argv[2] : "127.0.0.1";
    const int fwd_port    = (argc > 3) ? std::atoi(argv[3]) : 24101;

#ifdef _WIN32
    WSADATA wsa{};
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
        std::cerr << "WSAStartup failed\n";
        return 1;
    }
#endif

    sock_t fd = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    sockaddr_in bind_addr{};
    bind_addr.sin_family = AF_INET;
    bind_addr.sin_port = htons(static_cast<uint16_t>(listen_port));
    bind_addr.sin_addr.s_addr = INADDR_ANY;

    if (bind(fd, reinterpret_cast<sockaddr*>(&bind_addr), sizeof(bind_addr)) != 0) {
        std::cerr << "UDP bind failed on port " << listen_port << "\n";
        close_sock(fd);
        return 1;
    }

    sockaddr_in dst_addr{};
    dst_addr.sin_family = AF_INET;
    dst_addr.sin_port = htons(static_cast<uint16_t>(fwd_port));
    inet_pton(AF_INET, fwd_host, &dst_addr.sin_addr);

    std::cout << "cpp20-shit-worker listening udp://0.0.0.0:" << listen_port
              << " -> udp://" << fwd_host << ":" << fwd_port << "\n" << std::flush;

    uint8_t buf[65535];
    uint64_t seq = 0;
    while (true) {
        sockaddr_in from{};
        socklen_t from_len = sizeof(from);
        int n = static_cast<int>(recvfrom(fd, reinterpret_cast<char*>(buf), sizeof(buf), 0,
                                          reinterpret_cast<sockaddr*>(&from), &from_len));
        if (n <= 0) continue;
        seq++;
        auto st = parse_stream(std::span<const uint8_t>(buf, static_cast<size_t>(n)), false);
        std::string out = encode_row({
            "ack", std::to_string(seq),
            "rows", std::to_string(st.rows.size()),
            "bytes", std::to_string(n)
        });
        sendto(fd, out.data(), static_cast<int>(out.size()), 0,
               reinterpret_cast<sockaddr*>(&dst_addr), sizeof(dst_addr));
    }

    close_sock(fd);
#ifdef _WIN32
    WSACleanup();
#endif
    return 0;
}
