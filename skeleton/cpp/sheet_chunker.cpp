#include "../../codecs/cpp/shit_codec.hpp"
#include <iostream>

int main() {
    using namespace r21d::shit;
    constexpr size_t kMaxDatagram = 1200; // Safe WAN/QUIC MTU floor
    std::string header = encode_directive("shit", {"codec", "tab"}, "6.9") + encode_row({"seq", "val"});
    std::vector<std::string> chunks;
    std::string cur = header;

    for (int i = 0; i < 400; ++i) {
        std::string row = encode_row({std::to_string(i), "payload_item_" + std::to_string(i)});
        if (cur.size() + row.size() > kMaxDatagram && cur.size() > header.size()) {
            chunks.push_back(std::move(cur));
            cur = header;
        }
        cur.append(row);
    }
    if (cur.size() > header.size()) chunks.push_back(std::move(cur));

    std::cout << "chunks=" << chunks.size() << " first_bytes=" << chunks.front().size()
              << " last_bytes=" << chunks.back().size() << "\n";
    return 0;
}
