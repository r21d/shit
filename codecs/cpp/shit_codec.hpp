// codecs/cpp/shit_codec.hpp - SHIT v6.9.2 C++20 Reference Codec (7-bit ASCII)
#pragma once
#include <cstdint>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <variant>
#include <vector>

namespace r21d::shit {

struct Cell {
    std::string value;
    bool is_opaque = false;
    bool is_addr = false;
};

struct Row {
    int depth = 0;
    std::vector<Cell> cells;
    bool used_rs = false;
};

struct Stream {
    std::vector<Row> rows;
    bool used_rs = false;
};

inline int row_sep_len(std::span<const uint8_t> buf, size_t pos) {
    if (pos >= buf.size()) return 0;
    if (buf[pos] == 0x1E) return 1;
    if (buf[pos] == 0xC2 && pos + 1 < buf.size() && buf[pos + 1] == 0xA4) return 2;
    return 0;
}

inline int hex_val(uint8_t c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
}

inline std::string unescape_cell(std::span<const uint8_t> raw, bool strict = false) {
    std::string out;
    out.reserve(raw.size());
    size_t i = 0;
    while (i < raw.size()) {
        uint8_t b = raw[i];
        if (b == 0xC2 && i + 1 < raw.size() && raw[i + 1] == 0xB7) {
            out.push_back(' ');
            i += 2;
            continue;
        }
        if (b == '%') {
            if (i + 2 < raw.size()) {
                int h1 = hex_val(raw[i + 1]);
                int h2 = hex_val(raw[i + 2]);
                if (h1 >= 0 && h2 >= 0) {
                    out.push_back(static_cast<char>((h1 << 4) | h2));
                    i += 3;
                    continue;
                }
            }
            if (strict) throw std::runtime_error("ShitDecodeError: malformed percent escape");
            out.push_back('%');
            i++;
            continue;
        }
        if (strict && (b == 0x20 || b <= 0x1F || b == 0x7F || b == 0x21 || b == 0x24)) {
            throw std::runtime_error("ShitDecodeError: forbidden raw byte in cell");
        }
        out.push_back(static_cast<char>(b));
        i++;
    }
    return out;
}

inline std::vector<std::string> decode_addr(std::string_view wire_addr, bool strict = false) {
    if (wire_addr.size() >= 2 && wire_addr[0] == '$' && wire_addr[1] == '!') {
        wire_addr.remove_prefix(2);
    }
    if (wire_addr.size() >= 2 && wire_addr[wire_addr.size() - 2] == '#' && wire_addr.back() == '!') {
        wire_addr.remove_suffix(2);
    }
    std::vector<std::string> segs;
    size_t start = 0;
    while (true) {
        size_t pos = wire_addr.find('#', start);
        std::string_view part = (pos == std::string_view::npos)
            ? wire_addr.substr(start)
            : wire_addr.substr(start, pos - start);
        std::span<const uint8_t> sp(reinterpret_cast<const uint8_t*>(part.data()), part.size());
        segs.push_back(unescape_cell(sp, strict));
        if (pos == std::string_view::npos) break;
        start = pos + 1;
    }
    return segs;
}

inline std::string strip_inert_and_fences(std::string_view raw) {
    std::string out;
    out.reserve(raw.size());
    size_t i = 0, n = raw.size();
    while (i < n) {
        size_t ls = i;
        while (i < n && raw[i] != '\n' && raw[i] != '\r') i++;
        std::string_view line = raw.substr(ls, i - ls);
        size_t trim = 0;
        while (trim < line.size() && (line[trim] == ' ' || line[trim] == '\t')) trim++;
        if (!(trim + 3 <= line.size() && line.substr(trim, 3) == "```")) {
            out.append(line);
        }
        while (i < n && (raw[i] == '\r' || raw[i] == '\n')) i++;
    }
    return out;
}

inline std::string extract_sheet(std::string_view raw) {
    if (raw.empty()) return "";
    std::string cleaned = strip_inert_and_fences(raw);
    const auto* buf = reinterpret_cast<const uint8_t*>(cleaned.data());
    size_t n = cleaned.size();
    if (n < 3) return "";

    size_t start_pos = std::string::npos;
    bool is_slug = false;
    for (size_t i = 0; i < n;) {
        if (buf[i] == 0x24) {
            if (i + 2 < n && buf[i + 1] == 0x23 && buf[i + 2] == 0x21) {
                start_pos = i; is_slug = true; break;
            }
            if (i + 5 < n && cleaned.compare(i, 6, "$shit#") == 0) {
                start_pos = i; is_slug = false; break;
            }
            if (i + 1 < n && buf[i + 1] == 0x21) {
                size_t j = i + 2;
                while (j < n) {
                    if (buf[j] == 0x23 && j + 1 < n && buf[j + 1] == 0x21) { j += 2; break; }
                    int sp = row_sep_len(std::span<const uint8_t>(buf, n), j);
                    if (sp > 0) { j += static_cast<size_t>(sp); break; }
                    if (buf[j] == 0x20 || buf[j] == 0x09) break;
                    j++;
                }
                i = j; continue;
            }
        }
        i++;
    }
    if (start_pos == std::string::npos) return "";

    std::span<const uint8_t> sp_all(buf, n);
    bool bookend = false;
    size_t body_start = start_pos;
    if (is_slug) {
        int bsep = row_sep_len(sp_all, start_pos + 3);
        if (bsep > 0) {
            bookend = true;
            body_start = start_pos + 3 + static_cast<size_t>(bsep);
        } else {
            size_t p = start_pos + 3, hash_idx = std::string::npos, bang_idx = std::string::npos;
            bool verb_ok = true;
            while (p < n) {
                if (row_sep_len(sp_all, p) > 0) break;
                if (buf[p] == 0x23 && hash_idx == std::string::npos) {
                    hash_idx = p;
                    size_t dp = p + 1;
                    while (dp < n && buf[dp] >= '0' && buf[dp] <= '9') dp++;
                    if (dp > p + 1 && dp < n && buf[dp] == '!') bang_idx = dp;
                    break;
                }
                if (buf[p] <= 0x20 || buf[p] == '!' || buf[p] == '$' || buf[p] == 0x7F) { verb_ok = false; break; }
                p++;
            }
            if (verb_ok && hash_idx != std::string::npos && bang_idx != std::string::npos && hash_idx > start_pos + 3) {
                size_t blen = 0;
                for (size_t k = hash_idx + 1; k < bang_idx; ++k) blen = blen * 10 + static_cast<size_t>(buf[k] - '0');
                size_t bpos = bang_idx + 1;
                if (bpos + blen <= n) {
                    std::string out = "$#!";
                    out.append(cleaned.substr(start_pos + 3, hash_idx - (start_pos + 3)));
                    out.append("\xC2\xA4");
                    out.append(cleaned.substr(bpos, blen));
                    return out;
                }
            }
        }
    }

    size_t pos = body_start, last_sep_end = 0;
    bool at_cell_start = true;
    while (pos < n) {
        if (at_cell_start && buf[pos] == '@') {
            size_t dp = pos + 1;
            while (dp < n && buf[dp] >= '0' && buf[dp] <= '9') dp++;
            if (dp > pos + 1 && dp < n && buf[dp] == '!') {
                size_t ol = 0;
                for (size_t k = pos + 1; k < dp; ++k) ol = ol * 10 + static_cast<size_t>(buf[k] - '0');
                size_t pend = dp + 1 + ol;
                if (pend <= n) { pos = pend; at_cell_start = false; continue; }
            }
        }
        if (at_cell_start && pos + 1 < n && buf[pos] == '$' && buf[pos + 1] == '!') {
            pos += 2;
            while (pos < n) {
                if (buf[pos] == '#' && pos + 1 < n && buf[pos + 1] == '!') { pos += 2; at_cell_start = false; break; }
                if (row_sep_len(sp_all, pos) > 0) break;
                pos++;
            }
            continue;
        }
        if (bookend && at_cell_start && pos + 2 < n && buf[pos] == '$' && buf[pos + 1] == '#' && buf[pos + 2] == '!') {
            if (row_sep_len(sp_all, pos + 3) > 0) return cleaned.substr(body_start, pos - body_start);
        }
        if (buf[pos] == '#') { at_cell_start = true; pos++; continue; }
        int sp = row_sep_len(sp_all, pos);
        if (sp > 0) {
            last_sep_end = pos + static_cast<size_t>(sp);
            if (!bookend && pos + static_cast<size_t>(sp) < n && buf[pos + static_cast<size_t>(sp)] == '!') {
                return cleaned.substr(start_pos, (pos + static_cast<size_t>(sp) + 1) - start_pos);
            }
            pos += static_cast<size_t>(sp); at_cell_start = true; continue;
        }
        at_cell_start = false; pos++;
    }
    if (bookend) return cleaned.substr(body_start, (last_sep_end > body_start ? last_sep_end : n) - body_start);
    return cleaned.substr(start_pos, (last_sep_end > start_pos ? last_sep_end : n) - start_pos);
}

inline std::string shit_extract_sheet(std::string_view raw) { return extract_sheet(raw); }

inline Stream parse_stream(std::span<const uint8_t> buf, bool strict = false, size_t max_frame_bytes = 16777216) {
    Stream st;
    size_t pos = 0;
    const size_t end = buf.size();

    while (pos < end) {
        // Skip inert CR/LF between rows
        while (pos < end && (buf[pos] == '\r' || buf[pos] == '\n')) pos++;
        if (pos >= end) break;

        int empty_sep = row_sep_len(buf, pos);
        if (empty_sep > 0) {
            Row r;
            r.used_rs = (empty_sep == 1);
            if (r.used_rs) st.used_rs = true;
            st.rows.push_back(std::move(r));
            pos += empty_sep;
            continue;
        }

        Row row;
        while (pos < end && buf[pos] == '#') {
            row.depth++;
            pos++;
        }

        bool row_done = false;
        int sep_h = row_sep_len(buf, pos);
        if (sep_h > 0) {
            row.used_rs = (sep_h == 1);
            if (row.used_rs) st.used_rs = true;
            row.cells.push_back(Cell{"", false, false});
            pos += sep_h;
            row_done = true;
        }

        while (!row_done) {
            if (pos >= end) {
                if (strict) throw std::runtime_error("ShitFramingError: unterminated row");
                break;
            }
            bool handled = false;

            // 1. Opaque @<BYTES>! cell
            if (buf[pos] == '@') {
                size_t d = pos + 1;
                while (d < end && buf[d] >= '0' && buf[d] <= '9') d++;
                if (d > pos + 1 && d < end && buf[d] == '!') {
                    size_t op_len = 0;
                    for (size_t k = pos + 1; k < d; ++k) op_len = op_len * 10 + (buf[k] - '0');
                    if (op_len > max_frame_bytes) throw std::runtime_error("ShitFramingError: opaque cap exceeded");
                    size_t p_start = d + 1;
                    size_t p_end = p_start + op_len;
                    if (p_end > end) throw std::runtime_error("ShitFramingError: truncated @<BYTES>! cell");
                    row.cells.push_back(Cell{
                        std::string(reinterpret_cast<const char*>(buf.data() + p_start), op_len),
                        true, false
                    });
                    handled = true;
                    pos = p_end;
                    if (pos < end && buf[pos] == '#') {
                        pos++;
                        int sep_t = row_sep_len(buf, pos);
                        if (sep_t > 0) {
                            row.cells.push_back(Cell{"", false, false});
                            row.used_rs = (sep_t == 1);
                            if (row.used_rs) st.used_rs = true;
                            pos += sep_t;
                            row_done = true;
                        }
                    } else {
                        int sep_a = row_sep_len(buf, pos);
                        if (sep_a > 0) {
                            row.used_rs = (sep_a == 1);
                            if (row.used_rs) st.used_rs = true;
                            pos += sep_a;
                            row_done = true;
                        } else if (strict) {
                            throw std::runtime_error("ShitFramingError: invalid byte after @<BYTES>!");
                        }
                    }
                }
            }

            // 2. Section 12.6 Inline Address Span ($!...#! / $!...##!)
            if (!handled && pos + 1 < end && buf[pos] == '$' && buf[pos + 1] == '!') {
                size_t a_start = pos;
                pos += 2;
                while (pos < end) {
                    if (buf[pos] == '#' && pos + 1 < end && buf[pos + 1] == '!') {
                        pos += 2;
                        row.cells.push_back(Cell{
                            std::string(reinterpret_cast<const char*>(buf.data() + a_start), pos - a_start),
                            false, true
                        });
                        handled = true;
                        int sep_a = row_sep_len(buf, pos);
                        if (sep_a > 0) {
                            row.used_rs = (sep_a == 1);
                            if (row.used_rs) st.used_rs = true;
                            pos += sep_a;
                            row_done = true;
                        }
                        break;
                    }
                    int sep_e = row_sep_len(buf, pos);
                    if (sep_e > 0) {
                        row.cells.push_back(Cell{
                            std::string(reinterpret_cast<const char*>(buf.data() + a_start), pos - a_start),
                            false, true
                        });
                        handled = true;
                        row.used_rs = (sep_e == 1);
                        if (row.used_rs) st.used_rs = true;
                        pos += sep_e;
                        row_done = true;
                        break;
                    }
                    pos++;
                }
                if (!handled) {
                    row.cells.push_back(Cell{
                        std::string(reinterpret_cast<const char*>(buf.data() + a_start), pos - a_start),
                        false, true
                    });
                    row_done = true;
                }
            }

            // 3. Normal cell (preserve raw leading directive ident/slugbang cells at depth == 0)
            if (!handled) {
                size_t c_start = pos;
                bool allow_raw_dir = (row.depth == 0 &&
                    ((row.cells.empty() && buf[pos] == '$') ||
                     (!row.cells.empty() && !row.cells[0].value.empty() && row.cells[0].value[0] == '$' && buf[pos] == '!')));
                while (true) {
                    if (pos >= end) {
                        if (strict) throw std::runtime_error("ShitFramingError: unterminated row");
                        row.cells.push_back(Cell{allow_raw_dir
                            ? std::string(reinterpret_cast<const char*>(buf.data() + c_start), pos - c_start)
                            : unescape_cell(buf.subspan(c_start, pos - c_start), strict), false, false});
                        row_done = true;
                        break;
                    }
                    if (buf[pos] == '#') {
                        row.cells.push_back(Cell{allow_raw_dir
                            ? std::string(reinterpret_cast<const char*>(buf.data() + c_start), pos - c_start)
                            : unescape_cell(buf.subspan(c_start, pos - c_start), strict), false, false});
                        pos++;
                        int sep_t = row_sep_len(buf, pos);
                        if (sep_t > 0) {
                            row.cells.push_back(Cell{"", false, false});
                            row.used_rs = (sep_t == 1);
                            if (row.used_rs) st.used_rs = true;
                            pos += sep_t;
                            row_done = true;
                        }
                        break;
                    }
                    int sep_h2 = row_sep_len(buf, pos);
                    if (sep_h2 > 0) {
                        std::string v = allow_raw_dir
                            ? ("!" + unescape_cell(buf.subspan(c_start + (buf[c_start] == '!' ? 1 : 0), pos - c_start - (buf[c_start] == '!' ? 1 : 0)), strict))
                            : unescape_cell(buf.subspan(c_start, pos - c_start), strict);
                        if (allow_raw_dir && row.cells.empty()) {
                            v = std::string(reinterpret_cast<const char*>(buf.data() + c_start), pos - c_start);
                        } else if (allow_raw_dir && buf[c_start] != '!') {
                            v = unescape_cell(buf.subspan(c_start, pos - c_start), strict);
                        }
                        row.cells.push_back(Cell{std::move(v), false, false});
                        row.used_rs = (sep_h2 == 1);
                        if (row.used_rs) st.used_rs = true;
                        pos += sep_h2;
                        row_done = true;
                        break;
                    }
                    pos++;
                }
            }
        }
        st.rows.push_back(std::move(row));
    }
    return st;
}

inline constexpr std::string_view kSepUtf8 = "\xC2\xA4";
inline constexpr std::string_view kDotUtf8 = "\xC2\xB7";

inline std::string encode_cell(std::string_view raw) {
    static constexpr char kHex[] = "0123456789ABCDEF";
    std::string out;
    out.reserve(raw.size() + 8);
    const auto* p = reinterpret_cast<const uint8_t*>(raw.data());
    size_t i = 0, n = raw.size();
    while (i < n) {
        uint8_t b = p[i];
        if (b == ' ') {
            out.append(kDotUtf8);
            i++;
        } else if (b == 0xC2 && i + 1 < n && p[i + 1] == 0xB7) {
            out.append("%B7");
            i += 2;
        } else if (b == 0xC2 && i + 1 < n && p[i + 1] == 0xA4) {
            out.append("%A4");
            i += 2;
        } else if (b == '%' || b == '#' || b == '$' || b == '!' || b <= 0x1F || b == 0x7F) {
            out.push_back('%');
            out.push_back(kHex[(b >> 4) & 0xF]);
            out.push_back(kHex[b & 0xF]);
            i++;
        } else if (i == 0 && b == '@') {
            // Escape leading '@' only if followed by <digits>!
            size_t d = 1;
            while (d < n && p[d] >= '0' && p[d] <= '9') d++;
            if (d > 1 && d < n && p[d] == '!') {
                out.append("%40");
                i++;
            } else {
                out.push_back('@');
                i++;
            }
        } else {
            out.push_back(static_cast<char>(b));
            i++;
        }
    }
    return out;
}

inline std::string encode_opaque(std::string_view payload) {
    return "@" + std::to_string(payload.size()) + "!" + std::string(payload);
}

inline std::string encode_addr(const std::vector<std::string>& segments) {
    std::string out = "$!";
    for (size_t i = 0; i < segments.size(); ++i) {
        if (i > 0) out.push_back('#');
        out.append(encode_cell(segments[i]));
    }
    out.append("#!");
    return out;
}

inline std::string encode_row(const std::vector<std::string>& cells, int depth = 0, bool use_rs = false) {
    std::string out(static_cast<size_t>(depth), '#');
    for (size_t i = 0; i < cells.size(); ++i) {
        if (i > 0) out.push_back('#');
        out.append(encode_cell(cells[i]));
    }
    if (use_rs) out.push_back(0x1E);
    else out.append(kSepUtf8);
    return out;
}

inline std::string encode_directive(std::string_view root, const std::vector<std::string>& ctx,
                                    std::string_view bang_val, bool use_rs = false) {
    std::string out = "$";
    out.append(root);
    for (const auto& c : ctx) {
        out.push_back('#');
        out.append(c);
    }
    out.append("#!");
    out.append(encode_cell(bang_val));
    if (use_rs) out.push_back(0x1E);
    else out.append(kSepUtf8);
    return out;
}

inline std::string wrap_frame(std::string_view path, std::string_view body) {
    std::string out = "$";
    out.append(path);
    out.push_back('#');
    out.append(std::to_string(body.size()));
    out.push_back('!');
    out.append(body);
    return out;
}

struct Frame {
    std::string path;
    std::string body;
};

inline Frame unwrap_frame(std::span<const uint8_t> buf, size_t max_frame_bytes = 16777216) {
    if (buf.size() < 5 || buf[0] != '$') throw std::runtime_error("ShitFramingError: missing leading $");
    size_t h = 1;
    while (h < buf.size() && buf[h] != '#') h++;
    if (h <= 1 || h >= buf.size()) throw std::runtime_error("ShitFramingError: missing frame path");
    size_t b = h + 1;
    while (b < buf.size() && buf[b] != '!') b++;
    if (b <= h + 1 || b >= buf.size()) throw std::runtime_error("ShitFramingError: missing frame size");
    size_t len = 0;
    for (size_t i = h + 1; i < b; ++i) {
        if (buf[i] < '0' || buf[i] > '9') throw std::runtime_error("ShitFramingError: non-digit size");
        len = len * 10 + (buf[i] - '0');
    }
    if (len > max_frame_bytes || b + 1 + len > buf.size()) {
        throw std::runtime_error("ShitFramingError: invalid frame length");
    }
    return Frame{
        std::string(reinterpret_cast<const char*>(buf.data() + 1), h - 1),
        std::string(reinterpret_cast<const char*>(buf.data() + b + 1), len)
    };
}

inline std::string encode_kv(const std::vector<std::pair<std::string, std::string>>& pairs, bool header = false) {
    std::string out;
    if (header) {
        out.append(encode_directive("shit", {"ver"}, "6.9"));
        out.append(encode_directive("shit", {"codec", "kv"}, "6.9"));
    }
    for (const auto& [k, v] : pairs) out.append(encode_row({k, v}));
    return out;
}

inline std::vector<std::pair<std::string, std::string>> decode_kv(std::string_view wire, bool strict = false) {
    auto st = parse_stream(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(wire.data()), wire.size()), strict);
    std::vector<std::pair<std::string, std::string>> out;
    for (const auto& r : st.rows) {
        if (r.cells.size() >= 2 && !(r.depth == 0 && !r.cells[0].value.empty() && r.cells[0].value[0] == '$')) {
            out.emplace_back(r.cells[0].value, r.cells[1].value);
        }
    }
    return out;
}

struct Table {
    std::vector<std::string> headers;
    std::vector<std::vector<std::string>> rows;
};

inline std::string encode_tab(const Table& t, bool header = true) {
    std::string out;
    if (header) out.append(encode_directive("shit", {"codec", "tab"}, "6.9"));
    if (!t.headers.empty()) out.append(encode_row(t.headers));
    for (const auto& r : t.rows) out.append(encode_row(r));
    return out;
}

inline Table decode_tab(std::string_view wire, bool strict = false) {
    auto st = parse_stream(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(wire.data()), wire.size()), strict);
    Table t;
    for (const auto& r : st.rows) {
        if (r.cells.empty()) continue;
        if (r.depth == 0 && !r.cells[0].value.empty() && r.cells[0].value[0] == '$') continue;
        std::vector<std::string> vals;
        vals.reserve(r.cells.size());
        for (const auto& c : r.cells) vals.push_back(c.value);
        if (t.headers.empty()) t.headers = std::move(vals);
        else t.rows.push_back(std::move(vals));
    }
    return t;
}

// --- Bijective JSON Codec ($shit#codec#json#!6.9\xC2\xA4) ---
struct JsonVal;
using JsonArr = std::vector<JsonVal>;
using JsonObj = std::vector<std::pair<std::string, JsonVal>>;

struct JsonVal {
    enum class Kind { Null, Bool, Num, Str, Arr, Obj };
    Kind kind = Kind::Null;
    bool b = false;
    std::string s; // holds raw number text for Num, string value for Str
    JsonArr arr;
    JsonObj obj;

    static JsonVal make_null() { return JsonVal{}; }
    static JsonVal make_bool(bool v) { JsonVal j; j.kind = Kind::Bool; j.b = v; return j; }
    static JsonVal make_num(std::string v) { JsonVal j; j.kind = Kind::Num; j.s = std::move(v); return j; }
    static JsonVal make_str(std::string v) { JsonVal j; j.kind = Kind::Str; j.s = std::move(v); return j; }
    static JsonVal make_arr(JsonArr v) { JsonVal j; j.kind = Kind::Arr; j.arr = std::move(v); return j; }
    static JsonVal make_obj(JsonObj v) { JsonVal j; j.kind = Kind::Obj; j.obj = std::move(v); return j; }
};

inline std::string encode_json_scalar(const JsonVal& v) {
    switch (v.kind) {
        case JsonVal::Kind::Null: return "0:";
        case JsonVal::Kind::Bool: return v.b ? "b:1" : "b:0";
        case JsonVal::Kind::Num:  return "n:" + v.s;
        case JsonVal::Kind::Str:  return "s:" + v.s;
        case JsonVal::Kind::Arr:  return "a:";
        case JsonVal::Kind::Obj:  return "o:";
    }
    return "0:";
}

inline void emit_json_node(const JsonVal& v, int depth, std::string_view key, bool has_key, std::string& out) {
    if (has_key) {
        out.append(encode_row({std::string(key), encode_json_scalar(v)}, depth));
    } else {
        out.append(encode_row({encode_json_scalar(v)}, depth));
    }
    if (v.kind == JsonVal::Kind::Obj) {
        for (const auto& [k, child] : v.obj) emit_json_node(child, depth + 1, k, true, out);
    } else if (v.kind == JsonVal::Kind::Arr) {
        for (const auto& child : v.arr) emit_json_node(child, depth + 1, "", false, out);
    }
}

inline std::string encode_json(const JsonVal& root, bool header = true) {
    std::string out;
    if (header) {
        out.append(encode_directive("shit", {"ver"}, "6.9"));
        out.append(encode_directive("shit", {"codec", "json"}, "6.9"));
    }
    emit_json_node(root, 0, "", false, out);
    return out;
}

inline JsonVal parse_json_token(std::string_view tok) {
    if (tok == "0:") return JsonVal::make_null();
    if (tok == "b:1") return JsonVal::make_bool(true);
    if (tok == "b:0") return JsonVal::make_bool(false);
    if (tok == "a:") return JsonVal::make_arr({});
    if (tok == "o:") return JsonVal::make_obj({});
    if (tok.size() >= 2 && tok[0] == 'n' && tok[1] == ':') return JsonVal::make_num(std::string(tok.substr(2)));
    if (tok.size() >= 2 && tok[0] == 's' && tok[1] == ':') return JsonVal::make_str(std::string(tok.substr(2)));
    return JsonVal::make_str(std::string(tok));
}

inline JsonVal decode_json(std::string_view wire, bool strict = false) {
    auto st = parse_stream(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(wire.data()), wire.size()), strict);
    JsonVal root = JsonVal::make_null();
    std::vector<std::pair<int, JsonVal*>> stack;

    for (const auto& r : st.rows) {
        if (r.cells.empty()) continue;
        if (r.depth == 0 && !r.cells[0].value.empty() && r.cells[0].value[0] == '$') continue;

        while (!stack.empty() && stack.back().first >= r.depth) stack.pop_back();

        if (stack.empty()) {
            root = parse_json_token(r.cells.back().value);
            if (root.kind == JsonVal::Kind::Obj || root.kind == JsonVal::Kind::Arr) {
                stack.emplace_back(r.depth, &root);
            }
            continue;
        }

        JsonVal* parent = stack.back().second;
        if (parent->kind == JsonVal::Kind::Obj && r.cells.size() >= 2) {
            parent->obj.emplace_back(r.cells[0].value, parse_json_token(r.cells[1].value));
            JsonVal* child = &parent->obj.back().second;
            if (child->kind == JsonVal::Kind::Obj || child->kind == JsonVal::Kind::Arr) {
                stack.emplace_back(r.depth, child);
            }
        } else if (parent->kind == JsonVal::Kind::Arr) {
            parent->arr.push_back(parse_json_token(r.cells[0].value));
            JsonVal* child = &parent->arr.back();
            if (child->kind == JsonVal::Kind::Obj || child->kind == JsonVal::Kind::Arr) {
                stack.emplace_back(r.depth, child);
            }
        }
    }
    return root;
}

// --- Bijective XML Codec ($shit#codec#xml#!6.9\xC2\xA4 with $sym interning & implicit closing) ---
struct XmlNode {
    bool is_text = false;
    std::string tag;  // element tag or text content when is_text == true
    std::vector<std::pair<std::string, std::string>> attrs;
    std::vector<XmlNode> children;
};

inline void collect_xml_syms(const XmlNode& n, std::vector<std::string>& syms,
                             std::unordered_map<std::string, size_t>& idx) {
    if (n.is_text) return;
    if (idx.emplace(n.tag, syms.size()).second) syms.push_back(n.tag);
    for (const auto& [k, _] : n.attrs) {
        if (idx.emplace(k, syms.size()).second) syms.push_back(k);
    }
    for (const auto& c : n.children) collect_xml_syms(c, syms, idx);
}

inline void emit_xml_node(const XmlNode& n, int depth,
                          const std::unordered_map<std::string, size_t>& idx, std::string& out) {
    if (n.is_text) {
        out.append(encode_row({"T", n.tag}, depth));
        return;
    }
    std::vector<std::string> cells;
    cells.push_back("E");
    cells.push_back(std::to_string(idx.at(n.tag)));
    for (const auto& [k, v] : n.attrs) {
        cells.push_back(std::to_string(idx.at(k)) + "=" + v);
    }
    out.append(encode_row(cells, depth));
    for (const auto& c : n.children) emit_xml_node(c, depth + 1, idx, out);
}

inline std::string encode_xml(const XmlNode& root, bool header = true) {
    std::vector<std::string> syms;
    std::unordered_map<std::string, size_t> idx;
    collect_xml_syms(root, syms, idx);

    std::string out;
    if (header) {
        out.append(encode_directive("shit", {"ver"}, "6.9"));
        out.append(encode_directive("shit", {"codec", "xml"}, "6.9"));
    }
    for (size_t i = 0; i < syms.size(); ++i) {
        out.append(encode_directive("sym", {std::to_string(i)}, syms[i]));
    }
    emit_xml_node(root, 0, idx, out);
    return out;
}

inline XmlNode decode_xml(std::string_view wire, bool strict = false) {
    auto st = parse_stream(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(wire.data()), wire.size()), strict);
    std::unordered_map<std::string, std::string> syms;
    XmlNode root;
    bool has_root = false;
    std::vector<std::pair<int, XmlNode*>> stack;

    for (const auto& r : st.rows) {
        if (r.cells.empty()) continue;
        // Parse $sym#<id>#!<name> or $#!sym#<id>#<name> directives
        if (r.depth == 0 && r.cells[0].value == "$sym" && r.cells.size() >= 3) {
            std::string val = r.cells[2].value;
            if (!val.empty() && val[0] == '!') val.erase(0, 1);
            syms[r.cells[1].value] = std::move(val);
            continue;
        }
        if (r.depth == 0 && r.cells[0].value == "$" && r.cells.size() >= 4 && r.cells[1].value == "!sym") {
            syms[r.cells[2].value] = r.cells[3].value;
            continue;
        }
        if (r.depth == 0 && !r.cells[0].value.empty() && r.cells[0].value[0] == '$' && !r.cells[0].is_addr) continue;

        // Implicitly close all deeper open elements
        while (!stack.empty() && stack.back().first >= r.depth) stack.pop_back();

        XmlNode node;
        if (r.cells[0].value == "T" && r.cells.size() >= 2) {
            node.is_text = true;
            node.tag = r.cells[1].value;
        } else if (r.cells[0].value == "E" && r.cells.size() >= 2) {
            node.is_text = false;
            auto it = syms.find(r.cells[1].value);
            node.tag = (it != syms.end()) ? it->second : r.cells[1].value;
            for (size_t i = 2; i < r.cells.size(); ++i) {
                size_t eq = r.cells[i].value.find('=');
                if (eq != std::string::npos) {
                    std::string ak = r.cells[i].value.substr(0, eq);
                    std::string av = r.cells[i].value.substr(eq + 1);
                    auto ait = syms.find(ak);
                    node.attrs.emplace_back((ait != syms.end()) ? ait->second : ak, std::move(av));
                }
            }
        } else {
            continue;
        }

        if (!has_root) {
            root = std::move(node);
            has_root = true;
            if (!root.is_text) stack.emplace_back(r.depth, &root);
        } else if (!stack.empty()) {
            stack.back().second->children.push_back(std::move(node));
            XmlNode* child = &stack.back().second->children.back();
            if (!child->is_text) stack.emplace_back(r.depth, child);
        }
    }
    return root;
}

} // namespace r21d::shit
