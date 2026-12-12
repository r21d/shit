-- Shorthand Implicative Text (SHIT / U+00A4) v6.9 Reference Codec (Lua)
-- Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
-- Zero external dependencies; compatible with Lua 5.1, LuaJIT, 5.2, 5.3, 5.4.

local M = {}

M.VERSION = "6.9"
M.ROW_SEP = string.char(0xC2, 0xA4)   -- U+00A4
M.ROW_SEP_RS = string.char(0x1E)      -- ASCII 0x1E
M.COL_SEP = "#"
M.DIR_ROOT = "$"
M.BANG = "!"
M.VIS_SPACE = string.char(0xC2, 0xB7) -- U+00B7
M.DEFAULT_MAX_FRAME_BYTES = 16 * 1024 * 1024
M.DEFAULT_MAX_DEPTH = 128

M.SUPPORTED_EXTENSIONS = {
  ["core@6.9"] = true,
  ["raw@6.9"] = true,
  ["kv@6.9"] = true,
  ["tab@6.9"] = true,
  ["json@6.9"] = true,
  ["xml@6.9"] = true,
  ["storm@6.9"] = true,
}

local byte = string.byte
local char = string.char
local sub = string.sub
local find = string.find
local format = string.format
local concat = table.concat
local floor = math.floor

local function validate_utf8(s)
  local i, n = 1, #s
  while i <= n do
    local b1 = byte(s, i)
    if b1 < 0x80 then
      i = i + 1
    elseif b1 >= 0xC2 and b1 <= 0xDF then
      if i + 1 > n then return false end
      local b2 = byte(s, i + 1)
      if b2 < 0x80 or b2 > 0xBF then return false end
      i = i + 2
    elseif b1 >= 0xE0 and b1 <= 0xEF then
      if i + 2 > n then return false end
      local b2, b3 = byte(s, i + 1), byte(s, i + 2)
      if b2 < 0x80 or b2 > 0xBF or b3 < 0x80 or b3 > 0xBF then return false end
      if b1 == 0xE0 and b2 < 0xA0 then return false end
      if b1 == 0xED and b2 >= 0xA0 then return false end -- surrogates
      i = i + 3
    elseif b1 >= 0xF0 and b1 <= 0xF4 then
      if i + 3 > n then return false end
      local b2, b3, b4 = byte(s, i + 1), byte(s, i + 2), byte(s, i + 3)
      if b2 < 0x80 or b2 > 0xBF or b3 < 0x80 or b3 > 0xBF or b4 < 0x80 or b4 > 0xBF then return false end
      if b1 == 0xF0 and b2 < 0x90 then return false end
      if b1 == 0xF4 and b2 > 0x8F then return false end
      i = i + 4
    else
      return false
    end
  end
  return true
end

local function utf8_encode_cp(cp)
  if cp < 0x80 then
    return char(cp)
  elseif cp < 0x800 then
    return char(0xC0 + floor(cp / 0x40), 0x80 + (cp % 0x40))
  elseif cp < 0x10000 then
    return char(0xE0 + floor(cp / 0x1000), 0x80 + (floor(cp / 0x40) % 0x40), 0x80 + (cp % 0x40))
  else
    return char(
      0xF0 + floor(cp / 0x40000),
      0x80 + (floor(cp / 0x1000) % 0x40),
      0x80 + (floor(cp / 0x40) % 0x40),
      0x80 + (cp % 0x40)
    )
  end
end

function M.strip_inert_newlines(wire)
  if type(wire) ~= "string" then error("ShitDecodeError: input must be string") end
  local s = wire
  if #s >= 3 and byte(s, 1) == 0xEF and byte(s, 2) == 0xBB and byte(s, 3) == 0xBF then
    s = sub(s, 4)
  end
  if not validate_utf8(s) then
    error("ShitDecodeError: invalid UTF-8 input")
  end
  return (s:gsub("[\r\n]", ""))
end

function M.escape_cell(raw)
  if raw == "" then return "" end
  local out = {}
  local i, n = 1, #raw
  if raw:match("^@[0-9]+!") then
    out[#out + 1] = "%40"
    i = 2
  end
  while i <= n do
    local b = byte(raw, i)
    if b == 0x25 then out[#out + 1] = "%25"; i = i + 1
    elseif b == 0x20 then out[#out + 1] = M.VIS_SPACE; i = i + 1
    elseif b == 0xC2 and i + 1 <= n and byte(raw, i + 1) == 0xB7 then out[#out + 1] = "%B7"; i = i + 2
    elseif b == 0x23 then out[#out + 1] = "%23"; i = i + 1
    elseif b == 0xC2 and i + 1 <= n and byte(raw, i + 1) == 0xA4 then out[#out + 1] = "%A4"; i = i + 2
    elseif b == 0x24 then out[#out + 1] = "%24"; i = i + 1
    elseif b == 0x21 then out[#out + 1] = "%21"; i = i + 1
    elseif b == 0x0D then out[#out + 1] = "%0D"; i = i + 1
    elseif b == 0x0A then out[#out + 1] = "%0A"; i = i + 1
    elseif b == 0x09 then out[#out + 1] = "%09"; i = i + 1
    elseif b == 0x1E then out[#out + 1] = "%1E"; i = i + 1
    elseif b <= 0x1F or b == 0x7F then out[#out + 1] = format("%%%02X", b); i = i + 1
    else out[#out + 1] = sub(raw, i, i); i = i + 1
    end
  end
  return concat(out)
end

local function is_hex_byte(b)
  return (b >= 0x30 and b <= 0x39) or (b >= 0x41 and b <= 0x46) or (b >= 0x61 and b <= 0x66)
end

local function hex_val(b)
  if b <= 0x39 then return b - 0x30 end
  if b <= 0x46 then return b - 0x41 + 10 end
  return b - 0x61 + 10
end

local function pending_utf8_len(buf)
  local n = #buf
  for back = 0, 2 do
    if back >= n then break end
    local b = buf[n - back]
    if b < 0x80 or b >= 0xC0 then
      local exp = (b >= 0xC2 and b <= 0xDF) and 2
        or (b >= 0xE0 and b <= 0xEF) and 3
        or (b >= 0xF0 and b <= 0xF4) and 4 or 0
      if exp > back + 1 then return exp - (back + 1) end
      return 0
    end
  end
  return 0
end

local function flush_utf8(buf, out, strict)
  if #buf == 0 then return end
  local tmp = {}
  for k = 1, #buf do tmp[k] = char(buf[k]) end
  local s = concat(tmp)
  for k = #buf, 1, -1 do buf[k] = nil end
  if strict and not validate_utf8(s) then
    error("ShitDecodeError: invalid UTF-8 escape sequence")
  end
  out[#out + 1] = s
end

function M.unescape_cell(wire, strict)
  if strict == nil then strict = true end
  if strict and not validate_utf8(wire) then
    error("ShitDecodeError: invalid UTF-8 in cell")
  end
  local out, buf = {}, {}
  local i, n = 1, #wire
  while i <= n do
    local b = byte(wire, i)
    if b == 0xC2 and i + 1 <= n and byte(wire, i + 1) == 0xB7 then
      flush_utf8(buf, out, strict)
      out[#out + 1] = " "
      i = i + 2
    elseif b == 0x25 then
      if i + 2 <= n and is_hex_byte(byte(wire, i + 1)) and is_hex_byte(byte(wire, i + 2)) then
        local v = hex_val(byte(wire, i + 1)) * 16 + hex_val(byte(wire, i + 2))
        if pending_utf8_len(buf) > 0 and v >= 0x80 and v <= 0xBF then
          buf[#buf + 1] = v
        elseif v == 0xB7 then
          flush_utf8(buf, out, strict)
          out[#out + 1] = M.VIS_SPACE
        elseif v == 0xA4 then
          flush_utf8(buf, out, strict)
          out[#out + 1] = M.ROW_SEP
        else
          buf[#buf + 1] = v
        end
        i = i + 3
      else
        if strict then error("ShitDecodeError: malformed percent escape") end
        buf[#buf + 1] = b
        i = i + 1
      end
    else
      if strict and (b == 0x20 or b <= 0x1F or b == 0x7F or b == 0x21 or b == 0x24) then
        error(format("ShitDecodeError: forbidden raw byte 0x%02X in cell", b))
      end
      buf[#buf + 1] = b
      i = i + 1
    end
  end
  flush_utf8(buf, out, strict)
  return concat(out)
end

function M.encode_opaque_cell(payload)
  local clean = M.strip_inert_newlines(payload)
  return "@" .. tostring(#clean) .. "!" .. clean
end

function M.encode_frame(path, payload, use_rs)
  if type(path) ~= "string" or #path == 0 then
    error("ShitFramingError: empty frame path")
  end
  for i = 1, #path do
    local b = byte(path, i)
    if b <= 0x20 or b == 0x21 or b == 0x23 or b == 0x24 or b == 0x7F then
      error("ShitFramingError: invalid character in frame path")
    end
    if b == 0xC2 and i + 1 <= #path and byte(path, i + 1) == 0xA4 then
      error("ShitFramingError: invalid U+00A4 in frame path")
    end
  end
  local body = M.strip_inert_newlines(payload)
  local term = use_rs and M.ROW_SEP_RS or M.ROW_SEP
  return "$" .. path .. "#" .. tostring(#body) .. "!" .. body .. term
end

function M.decode_frame(wire, max_frame_bytes, require_eof)
  max_frame_bytes = max_frame_bytes or M.DEFAULT_MAX_FRAME_BYTES
  if require_eof == nil then require_eof = true end
  local buf = M.strip_inert_newlines(wire)
  local n = #buf
  if n < 5 or byte(buf, 1) ~= 0x24 then
    error("ShitFramingError: frame must start with '$'")
  end
  local h_idx = find(buf, "#", 2, true)
  if not h_idx or h_idx <= 2 then
    error("ShitFramingError: missing frame path")
  end
  for i = 2, h_idx - 1 do
    local b = byte(buf, i)
    if b <= 0x20 or b == 0x21 or b == 0x23 or b == 0x24 or b == 0x7F then
      error("ShitFramingError: invalid character in frame path")
    end
  end
  local path = sub(buf, 2, h_idx - 1)
  local b_idx = find(buf, "!", h_idx + 1, true)
  if not b_idx or b_idx <= h_idx + 1 then
    error("ShitFramingError: missing frame byte size")
  end
  local size_str = sub(buf, h_idx + 1, b_idx - 1)
  if not size_str:match("^[0-9]+$") then
    error("ShitFramingError: non-digit frame size")
  end
  local size = tonumber(size_str)
  if size > max_frame_bytes then
    error("ShitFramingError: frame size exceeds cap")
  end
  local body_start = b_idx + 1
  local body_end = body_start + size - 1
  if body_end >= n then
    error("ShitFramingError: truncated frame body or missing terminator")
  end
  local payload = sub(buf, body_start, body_end)
  if not validate_utf8(payload) then
    error("ShitFramingError: invalid UTF-8 in frame body")
  end
  local pos = body_end + 1
  local used_rs = false
  if byte(buf, pos) == 0x1E then
    used_rs = true
    pos = pos + 1
  elseif pos + 1 <= n and byte(buf, pos) == 0xC2 and byte(buf, pos + 1) == 0xA4 then
    pos = pos + 2
  else
    error("ShitFramingError: missing single row terminator")
  end
  if pos <= n and byte(buf, pos) == 0x21 then
    pos = pos + 1
  end
  if require_eof and pos ~= n + 1 then
    error("ShitFramingError: trailing bytes or double terminator")
  end
  return path, payload, used_rs
end

local function sep_len_at(buf, pos, end_pos)
  if pos <= end_pos and byte(buf, pos) == 0x1E then return 1 end
  if pos + 1 <= end_pos and byte(buf, pos) == 0xC2 and byte(buf, pos + 1) == 0xA4 then return 2 end
  return 0
end

local function valid_ident(s)
  return s:match("^[A-Za-z0-9_%.%-/]+$") ~= nil
end

local function parse_region(buf, start_pos, end_pos, st, strict, max_bytes, max_depth, exts)
  local pos = start_pos
  while pos <= end_pos do
    local es = sep_len_at(buf, pos, end_pos)
    if es > 0 then
      local rs = (es == 1)
      if rs then st.used_rs = true end
      st.rows[#st.rows + 1] = { depth = 0, cells = {}, used_rs = rs }
      pos = pos + es
      if pos <= end_pos and byte(buf, pos) == 0x21 then return pos + 1, true end
    else
      local leading = 0
      while pos <= end_pos and byte(buf, pos) == 0x23 do
        leading = leading + 1
        if leading > max_depth then error("ShitFramingError: max_depth exceeded") end
        pos = pos + 1
      end
      local raw_cells = {}
      local row_rs, done = false, false
      local sh = sep_len_at(buf, pos, end_pos)
      if sh > 0 then
        row_rs = (sh == 1); if row_rs then st.used_rs = true end
        pos = pos + sh
        raw_cells[#raw_cells + 1] = { is_opaque = false, raw = "" }
        done = true
      end
      while not done do
        if pos > end_pos then error("ShitFramingError: unterminated row") end
        local is_op = false
        if byte(buf, pos) == 0x40 then
          local dp = pos + 1
          while dp <= end_pos and byte(buf, dp) >= 0x30 and byte(buf, dp) <= 0x39 do dp = dp + 1 end
          if dp > pos + 1 and dp <= end_pos and byte(buf, dp) == 0x21 then
            local ol = tonumber(sub(buf, pos + 1, dp - 1))
            if ol > max_bytes then error("ShitFramingError: opaque length exceeds cap") end
            local ps, pe = dp + 1, dp + ol
            if pe > end_pos then error("ShitFramingError: truncated @<BYTES>! cell") end
            local pb = sub(buf, ps, pe)
            if not validate_utf8(pb) then error("ShitDecodeError: invalid UTF-8 in @<BYTES>!") end
            raw_cells[#raw_cells + 1] = { is_opaque = true, raw = pb }
            is_op = true
            pos = pe + 1
            if pos > end_pos then error("ShitFramingError: missing delimiter after @<BYTES>!") end
            if byte(buf, pos) == 0x23 then
              pos = pos + 1
              local st2 = sep_len_at(buf, pos, end_pos)
              if st2 > 0 then
                raw_cells[#raw_cells + 1] = { is_opaque = false, raw = "" }
                row_rs = (st2 == 1); if row_rs then st.used_rs = true end
                pos = pos + st2; done = true
              end
            else
              local sa = sep_len_at(buf, pos, end_pos)
              if sa > 0 then
                row_rs = (sa == 1); if row_rs then st.used_rs = true end
                pos = pos + sa; done = true
              else
                error("ShitFramingError: invalid byte after @<BYTES>!")
              end
            end
          end
        end
        if not is_op then
          local cs = pos
          while true do
            if pos > end_pos then error("ShitFramingError: unterminated row") end
            if byte(buf, pos) == 0x23 then
              raw_cells[#raw_cells + 1] = { is_opaque = false, raw = sub(buf, cs, pos - 1) }
              pos = pos + 1
              local st2 = sep_len_at(buf, pos, end_pos)
              if st2 > 0 then
                raw_cells[#raw_cells + 1] = { is_opaque = false, raw = "" }
                row_rs = (st2 == 1); if row_rs then st.used_rs = true end
                pos = pos + st2; done = true
              end
              break
            end
            local sh2 = sep_len_at(buf, pos, end_pos)
            if sh2 > 0 then
              raw_cells[#raw_cells + 1] = { is_opaque = false, raw = sub(buf, cs, pos - 1) }
              row_rs = (sh2 == 1); if row_rs then st.used_rs = true end
              pos = pos + sh2; done = true; break
            end
            pos = pos + 1
          end
        end
      end

      local is_dir = false
      if leading == 0 and #raw_cells >= 2 and not raw_cells[1].is_opaque and byte(raw_cells[1].raw, 1) == 0x24 and sub(raw_cells[1].raw, 1, 2) ~= "$!" then
        for i = 2, #raw_cells do
          if not raw_cells[i].is_opaque and byte(raw_cells[i].raw, 1) == 0x21 then is_dir = true; break end
        end
      end

      if is_dir then
        local root, ctx, vals, toks = "", {}, {}, {}
        local is_slug = (#raw_cells[1].raw == 1 and not raw_cells[2].is_opaque and byte(raw_cells[2].raw, 1) == 0x21)
        if is_slug then
          local verb = sub(raw_cells[2].raw, 2)
          local v_start = 3
          if verb == "" then
            root = "$#!"
          else
            if strict and not valid_ident(verb) then error("ShitDecodeError: invalid directive ident") end
            if verb == "sym" then
              root = "$sym"
              if #raw_cells >= 4 then
                if raw_cells[3].is_opaque then error("ShitDecodeError: opaque cell in directive context") end
                if strict and not valid_ident(raw_cells[3].raw) then error("ShitDecodeError: invalid directive ident") end
                ctx[1] = raw_cells[3].raw; v_start = 4
              end
            elseif verb == "tab" or verb == "json" or verb == "xml" or verb == "kv" or verb == "storm" or verb == "raw" then
              root = "$shit"; ctx = { "codec", verb }
            elseif verb == "ver" or verb == "boot" or verb == "name" or verb == "req" then
              root = "$shit"; ctx = { verb }
            elseif verb == "codec" or verb == "wire" or verb == "chk" or verb == "delim" or verb == "rule" or verb == "ai" then
              root = "$shit"; ctx = { verb }
              if #raw_cells >= 4 then
                if raw_cells[3].is_opaque then error("ShitDecodeError: opaque cell in directive context") end
                if strict and not valid_ident(raw_cells[3].raw) then error("ShitDecodeError: invalid directive ident") end
                ctx[2] = raw_cells[3].raw; v_start = 4
              end
            else
              root = "$#!"; ctx = { verb }
            end
          end
          if v_start > #raw_cells then
            vals[1] = ""; toks[1] = { value = "", is_opaque = false }
          else
            for i = v_start, #raw_cells do
              local rc = raw_cells[i]
              if rc.is_opaque then
                vals[#vals + 1] = rc.raw; toks[#toks + 1] = { value = rc.raw, is_opaque = true }
              elseif sub(rc.raw, 1, 2) == "$!" then
                vals[#vals + 1] = rc.raw; toks[#toks + 1] = { value = rc.raw, is_opaque = false }
              else
                local sv = M.unescape_cell(rc.raw, strict)
                vals[#vals + 1] = sv; toks[#toks + 1] = { value = sv, is_opaque = false }
              end
            end
          end
        else
          local rname = sub(raw_cells[1].raw, 2)
          if strict and not valid_ident(rname) then error("ShitDecodeError: invalid directive root") end
          root = "$" .. rname
          local b_idx = nil
          for i = 2, #raw_cells do
            local rc = raw_cells[i]
            if not rc.is_opaque and byte(rc.raw, 1) == 0x21 then b_idx = i; break end
            if rc.is_opaque then error("ShitDecodeError: opaque cell in directive context") end
            if strict and not valid_ident(rc.raw) then error("ShitDecodeError: invalid directive ident") end
            ctx[#ctx + 1] = rc.raw
          end
          local v0 = M.unescape_cell(sub(raw_cells[b_idx].raw, 2), strict)
          vals[1] = v0; toks[1] = { value = v0, is_opaque = false }
          for i = b_idx + 1, #raw_cells do
            local rc = raw_cells[i]
            if rc.is_opaque then
              vals[#vals + 1] = rc.raw; toks[#toks + 1] = { value = rc.raw, is_opaque = true }
            else
              local sv = M.unescape_cell(rc.raw, strict)
              vals[#vals + 1] = sv; toks[#toks + 1] = { value = sv, is_opaque = false }
            end
          end
        end
        st.directives[#st.directives + 1] = { root = root, context = ctx, values = vals, raw_values = toks, used_rs = row_rs }
        local handled_framed = false
        if root == "$shit" then
          if #ctx == 1 and ctx[1] == "ver" and vals[1] then st.version = vals[1]
          elseif #ctx == 2 and ctx[1] == "codec" and vals[1] then st.codec = ctx[2]
          elseif #ctx == 1 and ctx[1] == "req" then
            for i = 1, #vals do if not exts[vals[i]] then error("UnsupportedRequirementError: " .. vals[i]) end end
          elseif #ctx == 2 and ctx[1] == "wire" and ctx[2] == "bytes" and vals[1] then
            if not vals[1]:match("^[0-9]+$") then error("ShitFramingError: invalid wire#bytes") end
            local bl = tonumber(vals[1])
            if bl > max_bytes or pos + bl - 1 > end_pos then error("ShitFramingError: invalid or truncated wire#bytes") end
            if bl > 0 then
              local lb = byte(buf, pos + bl - 1)
              if not (lb == 0x1E or (bl >= 2 and byte(buf, pos + bl - 2) == 0xC2 and lb == 0xA4)) then
                error("ShitFramingError: wire#bytes must end on U+00A4 or 0x1E")
              end
            end
            local se, sc = parse_region(buf, pos, pos + bl - 1, st, strict, max_bytes, max_depth, exts)
            pos = se
            if sc then return pos, true end
            if pos <= end_pos and byte(buf, pos) == 0x21 then return pos + 1, true end
            handled_framed = true
          end
        elseif root == "$sym" and #ctx == 1 and ctx[1]:match("^[0-9]+$") and vals[1] then
          st.symbols[tonumber(ctx[1])] = vals[1]
        end
        if not handled_framed and pos <= end_pos and byte(buf, pos) == 0x21 then return pos + 1, true end
      else
        local toks, d = {}, leading
        if (st.codec == "kv" or st.codec == "tab") and leading > 0 then
          for _ = 1, leading do toks[#toks + 1] = { value = "", is_opaque = false } end
          d = 0
        end
        for i = 1, #raw_cells do
          local rc = raw_cells[i]
          if rc.is_opaque then
            toks[#toks + 1] = { value = rc.raw, is_opaque = true }
          else
            if #rc.raw >= 2 and byte(rc.raw, 1) == 0x24 and byte(rc.raw, 2) == 0x21 then
              toks[#toks + 1] = { value = rc.raw, is_opaque = false }
            else
              if strict and i == 1 and d == 0 and byte(rc.raw, 1) == 0x24 then
                error("ShitDecodeError: unescaped leading $")
              end
              toks[#toks + 1] = { value = M.unescape_cell(rc.raw, strict), is_opaque = false }
            end
          end
        end
        st.rows[#st.rows + 1] = { depth = d, cells = toks, used_rs = row_rs }
        if pos <= end_pos and byte(buf, pos) == 0x21 then return pos + 1, true end
      end
    end
  end
  return pos, false
end

function M.parse_stream(wire, opts)
  opts = opts or {}
  local strict = opts.strict ~= false
  local max_bytes = opts.max_frame_bytes or M.DEFAULT_MAX_FRAME_BYTES
  local max_depth = opts.max_depth or M.DEFAULT_MAX_DEPTH
  local exts = {}
  for k, v in pairs(M.SUPPORTED_EXTENSIONS) do exts[k] = v end
  if opts.supported_extensions then
    for i = 1, #opts.supported_extensions do exts[opts.supported_extensions[i]] = true end
  end
  local buf = M.strip_inert_newlines(wire)
  local st = { version = M.VERSION, codec = opts.initial_codec or "raw", directives = {}, rows = {}, symbols = {}, used_rs = false }
  local pos, closed = parse_region(buf, 1, #buf, st, strict, max_bytes, max_depth, exts)
  return {
    version = st.version,
    codec = st.codec,
    directives = st.directives,
    rows = st.rows,
    symbols = st.symbols,
    closed_inline = closed,
    consumed_bytes = pos - 1,
    used_rs = st.used_rs,
  }
end

function M.parse_tree(wire, opts)
  opts = opts or {}
  local max_depth = opts.max_depth or M.DEFAULT_MAX_DEPTH
  local res = M.parse_stream(wire, opts)
  local vroot = { depth = -1, cells = {}, children = {} }
  local stack = { vroot }
  for i = 1, #res.rows do
    local r = res.rows[i]
    if r.depth > max_depth or r.depth > #stack - 1 then
      error("DepthJumpError: invalid depth " .. tostring(r.depth))
    end
    while #stack - 1 > r.depth do stack[#stack] = nil end
    local nd = { depth = r.depth, cells = r.cells, children = {} }
    local parent = stack[#stack]
    parent.children[#parent.children + 1] = nd
    stack[#stack + 1] = nd
  end
  return res, vroot.children
end

function M.encode_directive(root, ctx, values, use_rs)
  local cr = sub(root, 1, 1) == "$" and sub(root, 2) or root
  local parts = { "$" .. cr }
  for i = 1, #ctx do parts[#parts + 1] = ctx[i] end
  parts[#parts + 1] = "!" .. (values[1] and M.escape_cell(values[1]) or "")
  for i = 2, #values do parts[#parts + 1] = M.escape_cell(values[i]) end
  return concat(parts, "#") .. (use_rs and M.ROW_SEP_RS or M.ROW_SEP)
end

function M.encode_row(depth, cells, use_rs)
  local esc = {}
  for i = 1, #cells do esc[i] = M.escape_cell(cells[i]) end
  return string.rep("#", depth) .. concat(esc, "#") .. (use_rs and M.ROW_SEP_RS or M.ROW_SEP)
end

function M.encode_kv(pairs_list, include_header, use_rs)
  if include_header == nil then include_header = true end
  local out = {}
  if include_header then
    out[#out + 1] = M.encode_directive("shit", { "ver" }, { M.VERSION }, use_rs)
    out[#out + 1] = M.encode_directive("shit", { "codec", "kv" }, { M.VERSION }, use_rs)
  end
  for i = 1, #pairs_list do
    out[#out + 1] = M.encode_row(0, { tostring(pairs_list[i][1]), tostring(pairs_list[i][2]) }, use_rs)
  end
  return concat(out)
end

function M.decode_kv(wire, strict)
  local res = M.parse_stream(wire, { strict = strict, initial_codec = "kv" })
  local out = {}
  for i = 1, #res.rows do
    local c = res.rows[i].cells
    if #c > 0 then
      if #c ~= 2 then error("ShitDecodeError: kv row expected 2 cells") end
      out[#out + 1] = { c[1].value, c[2].value }
    end
  end
  return out
end

function M.encode_tab(cols, rows, include_header, use_rs)
  if include_header == nil then include_header = true end
  local out = {}
  if include_header then
    out[#out + 1] = M.encode_directive("shit", { "ver" }, { M.VERSION }, use_rs)
    out[#out + 1] = M.encode_directive("shit", { "codec", "tab" }, { M.VERSION }, use_rs)
  end
  out[#out + 1] = M.encode_row(0, cols, use_rs)
  for i = 1, #rows do
    if #rows[i] ~= #cols then error("ShitDecodeError: tabular width mismatch") end
    out[#out + 1] = M.encode_row(0, rows[i], use_rs)
  end
  return concat(out)
end

function M.decode_tab(wire, strict)
  local res = M.parse_stream(wire, { strict = strict, initial_codec = "tab" })
  local ne = {}
  for i = 1, #res.rows do if #res.rows[i].cells > 0 then ne[#ne + 1] = res.rows[i] end end
  if #ne == 0 then return {}, {} end
  local cols = {}
  for i = 1, #ne[1].cells do cols[i] = ne[1].cells[i].value end
  local rows = {}
  for r = 2, #ne do
    if #ne[r].cells ~= #cols then error("ShitDecodeError: tabular width mismatch") end
    local row = {}
    for c = 1, #cols do row[c] = ne[r].cells[c].value end
    rows[#rows + 1] = row
  end
  return cols, rows
end

-- Bijective JSON Profile
local function json_quote(s)
  local out = { '"' }
  for i = 1, #s do
    local b = byte(s, i)
    if b == 0x22 then out[#out + 1] = '\\"'
    elseif b == 0x5C then out[#out + 1] = '\\\\'
    elseif b == 0x08 then out[#out + 1] = '\\b'
    elseif b == 0x0C then out[#out + 1] = '\\f'
    elseif b == 0x0A then out[#out + 1] = '\\n'
    elseif b == 0x0D then out[#out + 1] = '\\r'
    elseif b == 0x09 then out[#out + 1] = '\\t'
    elseif b < 0x20 then out[#out + 1] = format("\\u%04X", b)
    else out[#out + 1] = sub(s, i, i)
    end
  end
  out[#out + 1] = '"'
  return concat(out)
end

function M.json_str_to_shit(text, include_header, use_rs)
  if include_header == nil then include_header = true end
  local n, pos = #text, 1
  local sep = use_rs and M.ROW_SEP_RS or M.ROW_SEP
  local parts = {}
  if include_header then
    parts[#parts + 1] = M.encode_directive("shit", { "ver" }, { M.VERSION }, use_rs)
    parts[#parts + 1] = M.encode_directive("shit", { "codec", "json" }, { M.VERSION }, use_rs)
  end
  local function skip()
    while pos <= n do
      local b = byte(text, pos)
      if b == 0x20 or b == 0x09 or b == 0x0D or b == 0x0A then pos = pos + 1 else break end
    end
  end
  local function pstr()
    if byte(text, pos) ~= 0x22 then error("ShitDecodeError: expected JSON string") end
    pos = pos + 1
    local out = {}
    while pos <= n do
      local ch = sub(text, pos, pos)
      if ch == '"' then pos = pos + 1; return concat(out) end
      if ch == "\\" then
        pos = pos + 1
        local e = sub(text, pos, pos); pos = pos + 1
        if e == '"' or e == "\\" or e == "/" then out[#out + 1] = e
        elseif e == "b" then out[#out + 1] = "\b"
        elseif e == "f" then out[#out + 1] = "\f"
        elseif e == "n" then out[#out + 1] = "\n"
        elseif e == "r" then out[#out + 1] = "\r"
        elseif e == "t" then out[#out + 1] = "\t"
        elseif e == "u" then
          local cp = tonumber(sub(text, pos, pos + 3), 16); pos = pos + 4
          if cp >= 0xD800 and cp <= 0xDBFF and sub(text, pos, pos + 1) == "\\u" then
            local cp2 = tonumber(sub(text, pos + 2, pos + 5), 16)
            if cp2 and cp2 >= 0xDC00 and cp2 <= 0xDFFF then
              pos = pos + 6
              cp = 0x10000 + (cp - 0xD800) * 0x400 + (cp2 - 0xDC00)
            end
          end
          out[#out + 1] = utf8_encode_cp(cp)
        else error("ShitDecodeError: invalid JSON escape") end
      else
        out[#out + 1] = ch; pos = pos + 1
      end
    end
    error("ShitDecodeError: unterminated JSON string")
  end
  local function emit_val(depth, key)
    skip()
    local pre = string.rep("#", depth) .. (key and ((key == "" and "@0!" or M.escape_cell(key)) .. "#") or "")
    local ch = sub(text, pos, pos)
    if ch == '"' then parts[#parts + 1] = pre .. "s:" .. M.escape_cell(pstr()) .. sep; return end
    if ch == "{" then
      parts[#parts + 1] = pre .. "o:" .. sep; pos = pos + 1; skip()
      if sub(text, pos, pos) == "}" then pos = pos + 1; return end
      while true do
        skip(); local k = pstr(); skip()
        if sub(text, pos, pos) ~= ":" then error("ShitDecodeError: expected ':'") end
        pos = pos + 1; emit_val(depth + 1, k); skip()
        local c2 = sub(text, pos, pos)
        if c2 == "," then pos = pos + 1
        elseif c2 == "}" then pos = pos + 1; return
        else error("ShitDecodeError: expected ',' or '}'") end
      end
    end
    if ch == "[" then
      parts[#parts + 1] = pre .. "a:" .. sep; pos = pos + 1; skip()
      if sub(text, pos, pos) == "]" then pos = pos + 1; return end
      while true do
        emit_val(depth + 1, nil); skip()
        local c2 = sub(text, pos, pos)
        if c2 == "," then pos = pos + 1
        elseif c2 == "]" then pos = pos + 1; return
        else error("ShitDecodeError: expected ',' or ']'") end
      end
    end
    if sub(text, pos, pos + 3) == "true" then pos = pos + 4; parts[#parts + 1] = pre .. "b:1" .. sep; return end
    if sub(text, pos, pos + 4) == "false" then pos = pos + 5; parts[#parts + 1] = pre .. "b:0" .. sep; return end
    if sub(text, pos, pos + 3) == "null" then pos = pos + 4; parts[#parts + 1] = pre .. "0:" .. sep; return end
    local num = text:match("^%-?%d+%.?%d*[eE]?[%+%-]?%d*", pos)
    if num and #num > 0 then pos = pos + #num; parts[#parts + 1] = pre .. "n:" .. num .. sep; return end
    error("ShitDecodeError: invalid JSON token at " .. tostring(pos))
  end
  emit_val(0, nil)
  return concat(parts)
end

function M.shit_to_json_str(wire, strict)
  local _, roots = M.parse_tree(wire, { strict = strict })
  if #roots ~= 1 then error("ShitDecodeError: json profile expects 1 root") end
  local function render(tn, expect_key)
    local pre = expect_key and (json_quote(tn.cells[1].value) .. ":") or ""
    local txt = expect_key and tn.cells[2].value or tn.cells[1].value
    local tag, body = sub(txt, 1, 1), sub(txt, 3)
    if tag == "o" then
      local items = {}
      for i = 1, #tn.children do items[i] = render(tn.children[i], true) end
      return pre .. "{" .. concat(items, ",") .. "}"
    elseif tag == "a" then
      local items = {}
      for i = 1, #tn.children do items[i] = render(tn.children[i], false) end
      return pre .. "[" .. concat(items, ",") .. "]"
    elseif tag == "s" then return pre .. json_quote(body)
    elseif tag == "n" then return pre .. body
    elseif tag == "b" then return pre .. (body == "1" and "true" or "false")
    elseif tag == "0" then return pre .. "null"
    else error("ShitDecodeError: unknown JSON tag " .. tag) end
  end
  return render(roots[1], false)
end

-- Bijective XML Profile
local function xml_unesc(t)
  return (t:gsub("&([^;]+);", function(e)
    if e == "amp" then return "&"
    elseif e == "lt" then return "<"
    elseif e == "gt" then return ">"
    elseif e == "quot" then return '"'
    elseif e == "apos" then return "'"
    elseif sub(e, 1, 2) == "#x" then return utf8_encode_cp(tonumber(sub(e, 3), 16))
    elseif sub(e, 1, 1) == "#" then return utf8_encode_cp(tonumber(sub(e, 2), 10))
    else error("ShitDecodeError: unknown XML entity &" .. e .. ";") end
  end))
end

local function xml_esc_text(t)
  return (t:gsub("&", "&amp;"):gsub("<", "&lt;"):gsub(">", "&gt;"))
end

local function xml_esc_attr(t)
  return (xml_esc_text(t):gsub('"', "&quot;"):gsub("\r", "&#13;"):gsub("\n", "&#10;"):gsub("\t", "&#9;"))
end

function M.xml_to_shit(xml, include_header, use_rs)
  if include_header == nil then include_header = true end
  local n, pos = #xml, 1
  if #xml >= 3 and byte(xml, 1) == 0xEF and byte(xml, 2) == 0xBB and byte(xml, 3) == 0xBF then pos = 4 end
  local roots, stack = {}, {}
  local function add(nd)
    local target = #stack > 0 and stack[#stack].ch or roots
    target[#target + 1] = nd
  end
  while pos <= n do
    if sub(xml, pos, pos) == "<" then
      if sub(xml, pos, pos + 3) == "<!--" then
        local e = find(xml, "-->", pos + 4, true)
        add({ k = "C", txt = sub(xml, pos + 4, e - 1) }); pos = e + 3
      elseif sub(xml, pos, pos + 8) == "<![CDATA[" then
        local e = find(xml, "]]>", pos + 9, true)
        add({ k = "D", txt = sub(xml, pos + 9, e - 1) }); pos = e + 3
      elseif sub(xml, pos, pos + 1) == "<?" then
        local e = find(xml, "?>", pos + 2, true)
        local inn = sub(xml, pos + 2, e - 1)
        local tgt, dat = inn:match("^([^%s]+)%s*(.*)$")
        if tgt:lower() ~= "xml" then add({ k = "P", tgt = tgt, txt = dat or "" }) end
        pos = e + 2
      elseif sub(xml, pos, pos + 1) == "</" then
        local e = find(xml, ">", pos + 2, true); stack[#stack] = nil; pos = e + 1
      else
        pos = pos + 1
        while pos <= n and sub(xml, pos, pos):match("%s") do pos = pos + 1 end
        local ts = pos
        while pos <= n and not sub(xml, pos, pos):match("[%s/>]") do pos = pos + 1 end
        local tag, attrs, sc = sub(xml, ts, pos - 1), {}, false
        while pos <= n do
          while pos <= n and sub(xml, pos, pos):match("%s") do pos = pos + 1 end
          if sub(xml, pos, pos + 1) == "/>" then sc = true; pos = pos + 2; break end
          if sub(xml, pos, pos) == ">" then pos = pos + 1; break end
          local as = pos
          while pos <= n and not sub(xml, pos, pos):match("[=%s/>]") do pos = pos + 1 end
          local an = sub(xml, as, pos - 1)
          while pos <= n and sub(xml, pos, pos):match("%s") do pos = pos + 1 end
          pos = pos + 1
          while pos <= n and sub(xml, pos, pos):match("%s") do pos = pos + 1 end
          local q = sub(xml, pos, pos); pos = pos + 1
          local ve = find(xml, q, pos, true)
          attrs[#attrs + 1] = { an, xml_unesc(sub(xml, pos, ve - 1)) }
          pos = ve + 1
        end
        local el = { k = "E", tag = tag, attrs = attrs, ch = {} }
        add(el)
        if not sc then stack[#stack + 1] = el end
      end
    else
      local nx = find(xml, "<", pos, true) or (n + 1)
      local rt = sub(xml, pos, nx - 1)
      if #stack > 0 or rt:match("%S") then add({ k = "T", txt = xml_unesc(rt) }) end
      pos = nx
    end
  end
  local s2i, i2s = {}, {}
  local function intern(nm) if s2i[nm] == nil then s2i[nm] = #i2s; i2s[#i2s + 1] = nm end end
  local function col(ls)
    for i = 1, #ls do
      local nd = ls[i]
      if nd.k == "E" then
        intern(nd.tag)
        for a = 1, #nd.attrs do intern(nd.attrs[a][1]) end
        col(nd.ch)
      end
    end
  end
  col(roots)
  local sep = use_rs and M.ROW_SEP_RS or M.ROW_SEP
  local out = {}
  if include_header then
    out[#out + 1] = M.encode_directive("shit", { "ver" }, { M.VERSION }, use_rs)
    out[#out + 1] = M.encode_directive("shit", { "codec", "xml" }, { M.VERSION }, use_rs)
  end
  for i = 1, #i2s do out[#out + 1] = M.encode_directive("sym", { tostring(i - 1) }, { i2s[i] }, use_rs) end
  local function em(nd, d)
    local p = string.rep("#", d)
    if nd.k == "E" then
      local cells = { "E", tostring(s2i[nd.tag]) }
      for a = 1, #nd.attrs do cells[#cells + 1] = tostring(s2i[nd.attrs[a][1]]) .. "=" .. M.escape_cell(nd.attrs[a][2]) end
      out[#out + 1] = p .. concat(cells, "#") .. sep
      for c = 1, #nd.ch do em(nd.ch[c], d + 1) end
    elseif nd.k == "P" then
      out[#out + 1] = p .. "P#" .. M.escape_cell(nd.tgt) .. "#" .. M.escape_cell(nd.txt) .. sep
    else
      out[#out + 1] = p .. nd.k .. "#" .. M.escape_cell(nd.txt) .. sep
    end
  end
  for i = 1, #roots do em(roots[i], 0) end
  return concat(out)
end

function M.shit_to_xml(wire, strict)
  local res, roots = M.parse_tree(wire, { strict = strict })
  local syms = res.symbols
  local function render(tn)
    local k = tn.cells[1].value
    if k == "E" then
      local tag = syms[tonumber(tn.cells[2].value)]
      local out = { "<", tag }
      for i = 3, #tn.cells do
        local raw = tn.cells[i].value
        local eq = find(raw, "=", 1, true)
        out[#out + 1] = " " .. syms[tonumber(sub(raw, 1, eq - 1))] .. '="' .. xml_esc_attr(sub(raw, eq + 1)) .. '"'
      end
      if #tn.children == 0 then
        out[#out + 1] = "/>"
      else
        out[#out + 1] = ">"
        for i = 1, #tn.children do out[#out + 1] = render(tn.children[i]) end
        out[#out + 1] = "</" .. tag .. ">"
      end
      return concat(out)
    elseif k == "T" then return xml_esc_text(tn.cells[2].value)
    elseif k == "C" then return "<!--" .. tn.cells[2].value .. "-->"
    elseif k == "D" then return "<![CDATA[" .. tn.cells[2].value .. "]]>"
    elseif k == "P" then return #tn.cells[3].value > 0 and ("<?" .. tn.cells[2].value .. " " .. tn.cells[3].value .. "?>") or ("<?" .. tn.cells[2].value .. "?>")
    else error("ShitDecodeError: unknown XML kind " .. k) end
  end
  local out = {}
  for i = 1, #roots do out[i] = render(roots[i]) end
  return concat(out)
end

function M.self_test()
  local boot = "$shit#ver#!6.9" .. M.ROW_SEP .. "$shit#name#!Shorthand" .. M.VIS_SPACE .. "Implicative" .. M.VIS_SPACE .. "Text" .. M.ROW_SEP .. "$shit#boot#!1" .. M.ROW_SEP .. "$shit#delim#row#!%A4" .. M.ROW_SEP .. "$shit#delim#alias#!0x1E" .. M.ROW_SEP .. "$shit#delim#spc#!%B7" .. M.ROW_SEP .. "$shit#delim#nest#!@BYTES%21" .. M.ROW_SEP .. "$shit#delim#close#!%A4%21" .. M.ROW_SEP .. "$shit#rule#nl#!inert" .. M.ROW_SEP .. "$shit#rule#inline#!preferred" .. M.ROW_SEP .. "$shit#rule#depth#!leading" .. M.VIS_SPACE .. "%23" .. M.ROW_SEP .. "$shit#rule#esc#!%25,%23,%A4,%24,%21,%B7,%0A,%0D,%09,%1E,%40" .. M.ROW_SEP .. "$shit#ai#!no" .. M.VIS_SPACE .. "fences#no" .. M.VIS_SPACE .. "prose#reply" .. M.VIS_SPACE .. "inline" .. M.VIS_SPACE .. "shit" .. M.VIS_SPACE .. "only#ack=ok" .. M.ROW_SEP .. "!"
  assert(#boot == 409, "bootstrap byte length")
  local br = M.parse_stream(boot)
  assert(#br.directives == 13 and br.closed_inline == true, "bootstrap parse")

  local f = M.encode_frame("DOC", "hello" .. M.VIS_SPACE .. "world")
  assert(f == "$DOC#12!hello" .. M.VIS_SPACE .. "world" .. M.ROW_SEP, "compact frame")
  local p, pay, rs = M.decode_frame(f)
  assert(p == "DOC" and pay == ("hello" .. M.VIS_SPACE .. "world") and rs == false, "compact decode")

  assert(M.escape_cell("#msg") == "%23msg" and M.unescape_cell("%23msg") == "#msg", "lua #msg")
  assert(M.escape_cell("@12!x") == "%4012%21x" and M.unescape_cell("%2523") == "%23", "scoped @ & non-recursive %")

  local src_j = '{"service":"gateway","ok":true,"empty":{},"tags":["a b",null,42]}'
  local jw = M.json_str_to_shit(src_j)
  assert(M.shit_to_json_str(jw) == src_j, "json roundtrip")

  local src_x = '<doc lang="en"><p>Hello <b>world</b>!</p></doc>'
  local xw = M.xml_to_shit(src_x)
  assert(M.shit_to_xml(xw) == src_x, "xml roundtrip")

  return true
end

if not pcall(debug.getlocal, 4, 1) then
  assert(M.self_test())
  print("LUA SHIT v6.9 SELF-TEST: PASS")
end

-- LuaJIT FFI byte-scan fast path (optional; pure-Lua fallback on 5.1-5.4)
local ok_ffi, ffi = pcall(require, "ffi")
M.has_ffi = ok_ffi and ffi ~= nil

-- Counts row delimiters (U+00A4 as bytes C2 A4, or 0x1E) in a wire string.
function M.count_rows(wire)
  local n = 0
  if M.has_ffi then
    local len = #wire
    local p = ffi.cast("const uint8_t*", wire)
    local i = 0
    while i < len do
      local c = p[i]
      if c == 0x1E then n = n + 1
      elseif c == 0xC2 and i + 1 < len and p[i + 1] == 0xA4 then n = n + 1; i = i + 1 end
      i = i + 1
    end
    return n
  end
  for _ in string.gmatch(wire, "\194\164") do n = n + 1 end
  for _ in string.gmatch(wire, "\30") do n = n + 1 end
  return n
end

local loadfn = loadstring or load
local ROWD = "\194\164"

local function strip_fence_lines(raw)
  local parts = {}
  for ln in (raw .. "\n"):gmatch("([^\r\n]*)\r?\n") do
    if not ln:match("^%s*```") then parts[#parts + 1] = ln end
  end
  return concat(parts)
end

function M.extract_sheet(raw)
  if not raw or raw == "" then return "" end
  local buf = M.strip_inert_newlines(strip_fence_lines(raw))
  local n = #buf
  if n < 3 then return "" end

  local start_pos, is_slug = 0, false
  local i = 1
  while i <= n do
    if byte(buf, i) == 0x24 then
      if i + 2 <= n and byte(buf, i + 1) == 0x23 and byte(buf, i + 2) == 0x21 then
        start_pos = i; is_slug = true; break
      end
      if i + 5 <= n and sub(buf, i, i + 5) == "$shit#" then
        start_pos = i; is_slug = false; break
      end
      if i + 1 <= n and byte(buf, i + 1) == 0x21 then
        local j = i + 2
        while j <= n do
          if byte(buf, j) == 0x23 and j + 1 <= n and byte(buf, j + 1) == 0x21 then j = j + 2; break end
          local sp = sep_len_at(buf, j, n)
          if sp > 0 then j = j + sp; break end
          if byte(buf, j) == 0x20 or byte(buf, j) == 0x09 then break end
          j = j + 1
        end
        i = j
      else
        i = i + 1
      end
    else
      i = i + 1
    end
  end
  if start_pos == 0 then return "" end

  local bookend = false
  local body_start = start_pos
  if is_slug then
    local bsep = sep_len_at(buf, start_pos + 3, n)
    if bsep > 0 then
      bookend = true
      body_start = start_pos + 3 + bsep
    else
      local p, hash_idx, bang_idx, verb_ok = start_pos + 3, 0, 0, true
      while p <= n do
        if sep_len_at(buf, p, n) > 0 then break end
        local b = byte(buf, p)
        if b == 0x23 and hash_idx == 0 then
          hash_idx = p
          local dp = p + 1
          while dp <= n and byte(buf, dp) >= 0x30 and byte(buf, dp) <= 0x39 do dp = dp + 1 end
          if dp > p + 1 and dp <= n and byte(buf, dp) == 0x21 then bang_idx = dp end
          break
        end
        if b <= 0x20 or b == 0x21 or b == 0x24 or b == 0x7F then verb_ok = false; break end
        p = p + 1
      end
      if verb_ok and hash_idx > start_pos + 3 and bang_idx > hash_idx + 1 then
        local v_str = sub(buf, start_pos + 3, hash_idx - 1)
        local blen = tonumber(sub(buf, hash_idx + 1, bang_idx - 1))
        local bpos = bang_idx + 1
        if bpos + blen - 1 <= n then
          return "$#!" .. v_str .. M.ROW_SEP .. sub(buf, bpos, bpos + blen - 1)
        end
      end
    end
  end

  local pos, at_cell_start, last_sep_end = body_start, true, 0
  while pos <= n do
    if at_cell_start and byte(buf, pos) == 0x40 then
      local dp = pos + 1
      while dp <= n and byte(buf, dp) >= 0x30 and byte(buf, dp) <= 0x39 do dp = dp + 1 end
      if dp > pos + 1 and dp <= n and byte(buf, dp) == 0x21 then
        local ol = tonumber(sub(buf, pos + 1, dp - 1))
        local pend = dp + 1 + ol
        if pend - 1 <= n then pos = pend; at_cell_start = false; goto next_pos end
      end
    end
    if at_cell_start and pos + 1 <= n and byte(buf, pos) == 0x24 and byte(buf, pos + 1) == 0x21 then
      pos = pos + 2
      while pos <= n do
        if byte(buf, pos) == 0x23 and pos + 1 <= n and byte(buf, pos + 1) == 0x21 then
          pos = pos + 2; at_cell_start = false; break
        end
        if sep_len_at(buf, pos, n) > 0 then break end
        pos = pos + 1
      end
      goto next_pos
    end
    if bookend and at_cell_start and pos + 2 <= n and sub(buf, pos, pos + 2) == "$#!" then
      if sep_len_at(buf, pos + 3, n) > 0 then
        return sub(buf, body_start, pos - 1)
      end
    end
    if byte(buf, pos) == 0x23 then
      at_cell_start = true; pos = pos + 1
    else
      local sp = sep_len_at(buf, pos, n)
      if sp > 0 then
        last_sep_end = pos + sp - 1
        if not bookend and pos + sp <= n and byte(buf, pos + sp) == 0x21 then
          return sub(buf, start_pos, pos + sp)
        end
        pos = pos + sp; at_cell_start = true
      else
        at_cell_start = false; pos = pos + 1
      end
    end
    ::next_pos::
  end
  if bookend then
    local end_idx = last_sep_end >= body_start and last_sep_end or n
    return sub(buf, body_start, end_idx)
  end
  local end_idx = last_sep_end >= start_pos and last_sep_end or n
  return sub(buf, start_pos, end_idx)
end

-- Expose codec inside evaluated Lua chunks for PowerShell <-> Lua interop.
_G.shit = M

-- call#<id>#lua.exec#<code_cell>  |  <id>#lua#<code_cell>  ->  ok#<id>#<val>  |  err#<id>#<code>#<msg>
function M.run_wire(wire)
  local clean = wire
  if type(wire) == "string" and (find(wire, "$#!", 1, true) or find(wire, "$shit#", 1, true)) then
    local ex = M.extract_sheet(wire)
    if ex ~= "" then clean = ex end
  end
  local res, roots = M.parse_tree(clean, { strict = false })
  local has_lua_hdr = false
  for _, d in ipairs(res.directives) do
    if d.root == "$#!" and d.context[1] == "lua" then has_lua_hdr = true; break end
  end
  local out = {}
  local function eval_chunk(id, code)
    local fn, cerr = loadfn(code)
    if not fn then
      return "err#" .. M.escape_cell(id) .. "#compile#" .. M.escape_cell(tostring(cerr)) .. ROWD
    end
    local ok, val = pcall(fn)
    if ok then
      return "ok#" .. M.escape_cell(id) .. "#" .. M.escape_cell(val == nil and "" or tostring(val)) .. ROWD
    end
    return "err#" .. M.escape_cell(id) .. "#runtime#" .. M.escape_cell(tostring(val)) .. ROWD
  end
  for idx, tn in ipairs(roots) do
    local c = tn.cells
    local c1 = c[1] and c[1].value or ""
    local c2 = c[2] and c[2].value or ""
    local c3 = c[3] and c[3].value or ""
    if c1 == "call" and c3 == "lua.exec" then
      out[#out + 1] = eval_chunk(c2, c[4] and c[4].value or "")
    elseif c1 ~= "call" and (c2 == "lua" or sub(c2, 1, 4) == "lua:") then
      out[#out + 1] = eval_chunk(c1, c3)
    elseif has_lua_hdr and #c == 1 then
      out[#out + 1] = eval_chunk(#roots == 1 and "lua" or tostring(idx), c1)
    else
      out[#out + 1] = "err#" .. M.escape_cell(c2) .. "#verb#" .. M.escape_cell("expected call#<id>#lua.exec#<code>") .. ROWD
    end
  end
  return table.concat(out)
end

-- Table round-trip (JSON profile). Empty table = object. Arrays are 1..n sequences.
-- M.null is the sentinel for JSON null.
M.null = setmetatable({}, { __tostring = function() return "null" end })

local function is_array(t)
  local n = 0
  for _ in pairs(t) do n = n + 1 end
  if n == 0 then return false end
  for i = 1, n do if t[i] == nil then return false end end
  return true
end

function M.table_to_shit(tbl, include_header)
  local parts = {}
  if include_header ~= false then
    parts[#parts + 1] = M.encode_directive("shit", { "ver" }, { "6.9" })
    parts[#parts + 1] = M.encode_directive("shit", { "codec", "json" }, { "6.9" })
  end
  local function emit(v, depth, key)
    local pre = string.rep("#", depth)
    if key ~= nil then pre = pre .. (key == "" and "@0!" or M.escape_cell(key)) .. "#" end
    local tv = type(v)
    if v == M.null then parts[#parts + 1] = pre .. "0:" .. ROWD
    elseif tv == "string" then parts[#parts + 1] = pre .. "s:" .. M.escape_cell(v) .. ROWD
    elseif tv == "boolean" then parts[#parts + 1] = pre .. "b:" .. (v and "1" or "0") .. ROWD
    elseif tv == "number" then
      if v ~= v or v == math.huge or v == -math.huge then error("ShitEncodeError: non-finite number") end
      local txt
      if v == math.floor(v) and math.abs(v) < 2 ^ 53 then txt = string.format("%d", v) else txt = string.format("%.17g", v) end
      parts[#parts + 1] = pre .. "n:" .. txt .. ROWD
    elseif tv == "table" then
      if is_array(v) then
        parts[#parts + 1] = pre .. "a:" .. ROWD
        for i = 1, #v do emit(v[i], depth + 1, nil) end
      else
        parts[#parts + 1] = pre .. "o:" .. ROWD
        local keys = {}
        for k in pairs(v) do
          if type(k) ~= "string" then error("ShitEncodeError: object keys must be strings") end
          keys[#keys + 1] = k
        end
        table.sort(keys)
        for _, k in ipairs(keys) do emit(v[k], depth + 1, k) end
      end
    else error("ShitEncodeError: unsupported type " .. tv) end
  end
  emit(tbl, 0, nil)
  return table.concat(parts)
end

function M.shit_to_table(wire, strict)
  local _, roots = M.parse_tree(wire, { strict = strict })
  if #roots ~= 1 then error("ShitDecodeError: json profile expects 1 root") end
  local function conv(tn, expect_key)
    local txt = tn.cells[expect_key and 2 or 1].value
    local tag, body = txt:sub(1, 1), txt:sub(3)
    if tag == "o" then
      local o = {}
      for _, ch in ipairs(tn.children) do o[ch.cells[1].value] = conv(ch, true) end
      return o
    elseif tag == "a" then
      local a = {}
      for i, ch in ipairs(tn.children) do a[i] = conv(ch, false) end
      return a
    elseif tag == "s" then return body
    elseif tag == "n" then return math.tointeger and math.tointeger(tonumber(body)) or tonumber(body)
    elseif tag == "b" then return body == "1"
    elseif tag == "0" then return M.null end
    error("ShitDecodeError: bad JSON tag " .. txt)
  end
  return conv(roots[1], false)
end

return M
