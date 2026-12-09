#include "../../codecs/cpp/shit_codec.hpp"
#include <iostream>

int main(int argc, char** argv) {
    using namespace r21d::shit;
    std::string raw = (argc > 1) ? argv[1] : "bad % # $ ! \xC2\xA4 \xC2\xB7\nrow2";
    std::string safe = encode_cell(raw);
    std::string back = unescape_cell(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(safe.data()), safe.size()), true);
    std::cout << "wire=" << safe << "\nback=" << back << "\n";
    return (raw == back) ? 0 : 1;
}
