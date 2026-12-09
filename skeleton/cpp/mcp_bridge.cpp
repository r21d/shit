// skeleton/cpp/mcp_bridge.cpp - Stateless SHIT MCP++++ Stdio Dispatcher (7-bit ASCII)
// Input wire example:  call#1#$!tools#echo#!hello world\xC2\xA4
// Output wire example: res#1#ok#hello\xC2\xB7world\xC2\xA4
#include "../../codecs/cpp/shit_codec.hpp"
#include <iostream>
#include <string>

int main() {
    using namespace r21d::shit;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        auto st = parse_stream(
            std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(line.data()), line.size()),
            false
        );
        for (const auto& r : st.rows) {
            if (r.cells.size() < 3 || r.cells[0].value != "call") continue;
            const std::string& id   = r.cells[1].value;
            const std::string& addr = r.cells[2].value;
            const std::string  arg  = (r.cells.size() > 3) ? r.cells[3].value : "";

            auto segs = decode_addr(addr, false);
            std::string tool = segs.empty() ? addr : segs.back();

            if (tool == "ping") {
                std::cout << encode_row({"res", id, "ok", "pong"}) << "\n" << std::flush;
            } else if (tool == "echo") {
                std::cout << encode_row({"res", id, "ok", arg}) << "\n" << std::flush;
            } else if (tool == "tools.list") {
                std::cout << encode_row({"res", id, "ok", "$!tools#ping#!$!tools#echo#!"}) << "\n" << std::flush;
            } else {
                std::cout << encode_row({"res", id, "err", "unknown_tool:" + tool}) << "\n" << std::flush;
            }
        }
    }
    return 0;
}
