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
print(M.has_ffi and "ok (luajit ffi)" or "ok (pure lua)")
