#include "../../codecs/cpp/shit_codec.hpp"
#include <cassert>
#include <iostream>

int main() {
    using namespace r21d::shit;
    Table src{{"id", "path", "note"}, {{"1", "$!#etc#nginx##!", "hello world"}, {"2", "$!U:#Saved Games#shit#!", "100% #ok"}}};
    std::string wire = encode_tab(src);
    Table dst = decode_tab(wire, false);
    assert(dst.headers == src.headers);
    assert(dst.rows.size() == src.rows.size());
    assert(dst.rows[0][2] == "hello world");
    assert(dst.rows[1][2] == "100% #ok");
    std::cout << wire << "\n";
    return 0;
}
