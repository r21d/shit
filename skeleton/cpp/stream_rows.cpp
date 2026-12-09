#include "../../codecs/cpp/shit_codec.hpp"
#include <iostream>
#include <iterator>

int main() {
    using namespace r21d::shit;
    std::string input((std::istreambuf_iterator<char>(std::cin)), std::istreambuf_iterator<char>());
    if (input.empty()) input = "host#api.r21d.com\xC2\xA4port#8443\xC2\xA4";
    auto st = parse_stream(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(input.data()), input.size()), false);
    for (size_t i = 0; i < st.rows.size(); ++i) {
        std::cout << "row=" << i << " depth=" << st.rows[i].depth;
        for (const auto& c : st.rows[i].cells) std::cout << " [" << c.value << "]";
        std::cout << "\n";
    }
    return 0;
}
