-- Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
-- Run: lua tests/test_lua_roundtrip.lua   (or luajit)
package.path = "codecs/lua/?.lua;" .. package.path
local M = require("shit_codec")

local function deep_eq(a, b)
  if type(a) ~= type(b) then return false end
  if type(a) ~= "table" then return a == b end
  for k, v in pairs(a) do if not deep_eq(v, b[k]) then return false end end
  for k in pairs(b) do if a[k] == nil then return false end end
  return true
end
local function check(c, msg) if not c then error("FAIL " .. msg, 2) end end

-- complex tables
local t = {
  [""] = 1, ["@0!"] = 2, ["a!b"] = 3, ["x#y"] = 4, ["sp ace"] = 5, ["nl\nkey"] = 6,
  nested = { [""] = true, list = { 1, 2.5, "s", { k = "v" }, { 7, 8 } }, empty = {} },
  str = "100% #1 $5 !ok \n\t@r21d @5!x",
}
local w = M.table_to_shit(t)
check(w:find("#@0!#n:1", 1, true), "empty key encoded as @0!")
check(w:find("#%400%21#n:2", 1, true), "literal @0! key escaped")
check(deep_eq(M.shit_to_table(w), t), "roundtrip complex table")

-- #len operator on decoded arrays
local arr = M.shit_to_table(M.table_to_shit({ "a", "b", "c", "d" }))
check(#arr == 4 and arr[4] == "d", "#len of decoded array")
local nest = M.shit_to_table(M.table_to_shit({ { 1, 2 }, { 3 } }))
check(#nest == 2 and #nest[1] == 2 and #nest[2] == 1, "#len nested")

-- null sentinel
local nn = M.shit_to_table(M.table_to_shit({ a = M.null }))
check(nn.a == M.null, "null roundtrip")

-- run_wire: single, multi-line exec, error paths
local R = "\194\164"
check(M.run_wire("call#1#lua.exec#return%201%2B2" .. R) == "ok#1#3" .. R, "simple exec")
local code = "local s = 0\nfor i = 1, 4 do\n  s = s + i\nend\nreturn s"
local out = M.run_wire("call#2#lua.exec#" .. M.escape_cell(code) .. R)
check(out == "ok#2#10" .. R, "multi-line exec: " .. out)
check(M.run_wire("call#3#lua.exec#error('boom')" .. R):find("^err#3#runtime#"), "runtime err")
check(M.run_wire("call#4#lua.exec#return%20%2B%2B" .. R):find("^err#4#compile#"), "compile err")
check(M.run_wire("call#5#nope#x" .. R):find("^err#5#verb#"), "verb err")

-- ffi / pure parity of row counting
local sample = "a#b" .. R .. "c#d\30e#f" .. R
check(M.count_rows(sample) == 3, "count_rows")

-- mutable $#! header parity & extract_sheet
local slug_json = "$#!ver#6.9" .. R .. "$#!json#6.9" .. R .. "o:" .. R .. "#a#n:1" .. R
local sj = M.shit_to_table(slug_json)
check(type(sj) == "table" and sj.a == 1, "slug json decode")

local noisy = "Path $!foo#bar#! then $#!eat#6.9" .. R .. "p#$!#etc#nginx##!" .. R .. "m#@12!fake" .. R .. "!$#!" .. R .. R .. "! trailing"
local want_ex = "$#!eat#6.9" .. R .. "p#$!#etc#nginx##!" .. R .. "m#@12!fake" .. R .. "!$#!" .. R .. R .. "!"
check(M.extract_sheet(noisy) == want_ex, "extract_sheet Sec12.6 + @N! collision-free")
check(M.extract_sheet("```shit\n$#!" .. R .. "x#1" .. R .. "$#!" .. R .. "\n```") == "x#1" .. R, "extract_sheet bookend")

-- lua interop batch & $#!lua rows + _G.shit
check(_G.shit == M, "_G.shit exposed")
local b_out = M.run_wire("$#!eat#6.9" .. R .. "7#lua#return 40+2" .. R .. "!")
check(b_out == "ok#7#42" .. R, "batch row lua: " .. tostring(b_out))
local s_out = M.run_wire("$#!lua" .. R .. "return 21*2" .. R .. "!")
check(s_out == "ok#lua#42" .. R, "slug lua row: " .. tostring(s_out))

print(M.has_ffi and "ok (luajit ffi)" or "ok (pure lua)")
