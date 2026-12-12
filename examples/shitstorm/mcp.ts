// MCP interop (Streamable HTTP, plain JSON responses) for agents that cannot send SHIT themselves.
// The JSON-RPC envelope is required by MCP. Each tool call is turned into a SHITSTORM row, so both doors
// share one set of checks, and the result text is the SHIT reply.
// Copyright 2026 r21d. Apache-2.0, see LICENSE and NOTICE.
import { encodeRow } from "../../codecs/ts/shitCodec.ts";
import { handleStorm, type ParamKind, type Tool } from "./storm.ts";

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

interface RpcMessage {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: { protocolVersion?: unknown; name?: unknown; arguments?: unknown };
}

const schema = (kind: ParamKind): object =>
  kind === "list" ? { type: "array", items: { type: "string" } } : { type: kind === "flag" ? "boolean" : "string" };

const describe = (tool: Tool): object => ({
  name: tool.name,
  description: "Work order ledger. The result is a SHIT v6.9 reply.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: tool.required,
    properties: Object.fromEntries(Object.entries(tool.params).map(([key, kind]) => [key, schema(kind)])),
  },
});

/** key=value cells for a call row, or undefined if an argument is not a string, number, boolean or list of those. */
function argumentCells(args: unknown): string[] | undefined {
  if (args === undefined) {
    return [];
  }
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return undefined;
  }
  const cells: string[] = [];
  for (const [key, value] of Object.entries(args)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (!["string", "number", "boolean"].includes(typeof item)) {
        return undefined;
      }
      cells.push(`${key}=${typeof item === "boolean" ? Number(item) : item}`);
    }
  }
  return cells;
}

function callTool(params: RpcMessage["params"], tools: readonly Tool[]): object {
  const tool = tools.find(candidate => candidate.name === params?.name);
  const cells = argumentCells(params?.arguments);
  if (!tool || !cells) {
    return { content: [{ type: "text", text: tool ? "arguments must be strings, booleans or lists of strings" : "unknown tool" }], isError: true };
  }
  const reply = handleStorm(encodeRow(0, ["call", "mcp", tool.name, ...cells]), tools);
  return { content: [{ type: "text", text: reply }], isError: reply.includes("¤err#mcp#") };
}

/** Returns the response body, or undefined for a notification, which gets none. */
export function handleMcp(body: string, tools: readonly Tool[], serverName = "shit-ledger"): string | undefined {
  const answer = (id: RpcMessage["id"], payload: object): string => JSON.stringify({ jsonrpc: "2.0", id, ...payload });
  let message: RpcMessage;
  try {
    message = JSON.parse(body) as RpcMessage;
  } catch {
    return answer(null, { error: { code: -32700, message: "parse error" } });
  }
  if (typeof message !== "object" || message === null || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return answer(null, { error: { code: -32600, message: "invalid request" } });
  }
  if (message.id === undefined) {
    return undefined;
  }
  switch (message.method) {
    case "initialize": {
      const wanted = String(message.params?.protocolVersion);
      return answer(message.id, {
        result: {
          protocolVersion: PROTOCOL_VERSIONS.includes(wanted) ? wanted : PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: serverName, version: "6.9" },
        },
      });
    }
    case "ping":
      return answer(message.id, { result: {} });
    case "tools/list":
      return answer(message.id, { result: { tools: tools.map(describe) } });
    case "tools/call":
      return answer(message.id, { result: callTool(message.params, tools) });
    default:
      return answer(message.id, { error: { code: -32601, message: "method not found" } });
  }
}
