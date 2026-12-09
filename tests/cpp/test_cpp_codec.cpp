#include "../../codecs/cpp/shit_codec.hpp"
#include <cassert>
#include <iostream>

int main() {
    using namespace r21d::shit;

    // 1. Back-to-back leaf (#!) and directory (##!) address spans
    std::string w1 = "cp#$!#etc#nginx#nginx.conf#!$!#etc#nginx##!ok\xC2\xA4";
    auto s1 = parse_stream(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(w1.data()), w1.size()), true);
    assert(s1.rows.size() == 1);
    assert(s1.rows[0].cells.size() == 4);
    assert(s1.rows[0].cells[0].value == "cp");
    assert(s1.rows[0].cells[1].value == "$!#etc#nginx#nginx.conf#!");
    assert(s1.rows[0].cells[2].value == "$!#etc#nginx##!");
    assert(s1.rows[0].cells[3].value == "ok");

    auto dir_segs = decode_addr(s1.rows[0].cells[2].value, true);
    assert(dir_segs.size() == 4 && dir_segs[0].empty() && dir_segs[3].empty());

    // 2. Opaque @22! zero-escape nesting
    std::string w2 = "env#@22!$shit#ver#!6.9\xC2\xA4ok#1\xC2\xA4#done\xC2\xA4";
    auto s2 = parse_stream(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(w2.data()), w2.size()), true);
    assert(s2.rows.size() == 1 && s2.rows[0].cells.size() == 3);
    assert(s2.rows[0].cells[1].is_opaque && s2.rows[0].cells[1].value.size() == 22);
    assert(s2.rows[0].cells[2].value == "done");

    std::cout << "CPP20 SHIT CODEC PASS\n";
    return 0;
}
