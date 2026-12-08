-- STUB (pseudocode only): mcp_bridge
-- PSEUDO tools/call,resources/read,prompts/get -> call#id#target#@N!json_args
-- PSEUDO  result -> ok#id#@N!json; error -> err#id#code#msg; ping/cancel/hello direct
-- PSEUDO  inverse: parse row cells, rebuild JSON-RPC 2.0 object
-- PSEUDO  ref: skeleton/python/mcp_bridge.py
-- Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
local M = {}
function M.mcp_bridge(...) error("mcp_bridge: not implemented") end
return M
