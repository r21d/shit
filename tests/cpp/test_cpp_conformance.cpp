// tests/cpp/test_cpp_conformance.cpp - SHIT v6.9.2 C++20 Conformance Suite (7-bit ASCII)
#include "../../codecs/cpp/shit_codec.hpp"
#include <cassert>
#include <iostream>

int main() {
    using namespace r21d::shit;

    // 1. Section 12.6: Back-to-back leaf (#!) & directory (##!) address spans
    std::string w1 = "cp#$!#etc#nginx#nginx.conf#!$!#etc#nginx##!ok\xC2\xA4";
    auto s1 = parse_stream(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(w1.data()), w1.size()), true);
    assert(s1.rows.size() == 1 && s1.rows[0].cells.size() == 4);
    auto dsegs = decode_addr(s1.rows[0].cells[2].value, true);
    assert(dsegs.size() == 4 && dsegs[0].empty() && dsegs[3].empty());

    // 2. Section 16.5: Zero-escape @22! opaque nesting
    std::string w2 = "env#@22!$shit#ver#!6.9\xC2\xA4ok#1\xC2\xA4#done\xC2\xA4";
    auto s2 = parse_stream(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(w2.data()), w2.size()), true);
    assert(s2.rows.size() == 1 && s2.rows[0].cells.size() == 3);
    assert(s2.rows[0].cells[1].is_opaque && s2.rows[0].cells[1].value.size() == 22);
    assert(s2.rows[0].cells[2].value == "done");

    // 3. Section 16.8: Binary 0x1E alias equivalence
    std::string w3 = "k1#v1\x1Ek2#v2\x1E";
    auto s3 = parse_stream(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(w3.data()), w3.size()), true);
    assert(s3.used_rs && s3.rows.size() == 2 && s3.rows[1].cells[1].value == "v2");

    // 4. Section 16.6: Bijective JSON round-trip
    JsonVal j_in = JsonVal::make_obj({
        {"service", JsonVal::make_str("gateway")},
        {"ok", JsonVal::make_bool(true)},
        {"empty", JsonVal::make_obj({})},
        {"tags", JsonVal::make_arr({JsonVal::make_str("a b"), JsonVal::make_null(), JsonVal::make_num("42")})}
    });
    std::string j_wire = encode_json(j_in);
    JsonVal j_out = decode_json(j_wire, false);
    assert(j_out.kind == JsonVal::Kind::Obj && j_out.obj.size() == 4);
    assert(j_out.obj[0].second.s == "gateway");
    assert(j_out.obj[1].second.b == true);
    assert(j_out.obj[3].second.arr.size() == 3);
    assert(j_out.obj[3].second.arr[0].s == "a b");
    assert(j_out.obj[3].second.arr[1].kind == JsonVal::Kind::Null);
    assert(j_out.obj[3].second.arr[2].s == "42");

    // 5. Section 16.7: Bijective XML round-trip ($sym + implicit closing)
    XmlNode x_in{false, "doc", {{"lang", "en"}}, {
        XmlNode{false, "p", {}, {
            XmlNode{true, "Hello ", {}, {}},
            XmlNode{false, "b", {}, {XmlNode{true, "world", {}, {}}}},
            XmlNode{true, "!", {}, {}}
        }}
    }};
    std::string x_wire = encode_xml(x_in);
    XmlNode x_out = decode_xml(x_wire, false);
    assert(x_out.tag == "doc" && x_out.attrs.size() == 1 && x_out.attrs[0].second == "en");
    assert(x_out.children.size() == 1 && x_out.children[0].tag == "p");
    assert(x_out.children[0].children.size() == 3);
    assert(x_out.children[0].children[1].tag == "b");
    assert(x_out.children[0].children[1].children[0].tag == "world");
    assert(x_out.children[0].children[2].tag == "!");

    std::cout << "CPP20 CONFORMANCE PASS (5/5)\n";
    return 0;
}
