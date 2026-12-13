// SHITSTORM dispatcher (SPEC.txt 12.5): tools are listed, called and answered in SHIT v6.9 only.
// Copyright 2026 r21d. Apache-2.0, see LICENSE and NOTICE.
import {
  encodeDirective, encodeOpaqueCell, encodeRow, parse_stream, VERSION, type CellToken,
} from "../../codecs/ts/shitCodec.ts";

export const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_ROWS = 64;

/** One result record: field name and one value, or several for a list field. */
export type Fields = Array<[string, string | string[]]>;
export type ParamKind = "text" | "list" | "flag";
export type Args = Record<string, string | string[] | undefined>;

export interface Tool {
  name: string;
  params: Record<string, ParamKind>;
  required: string[];
  run(args: Args): Fields[];
}

/** A failure that is safe to show the caller. Anything else is reported as a bare 500. */
export class ToolError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

const errRow = (req: string, code: number, message: string): string => encodeRow(0, ["err", req, String(code), message]);

/** Strict length-framed reply (SPEC.txt 12.5 example d). */
function frame(body: string): string {
  return encodeDirective("shit", ["ver"], [VERSION])
    + encodeDirective("shit", ["codec", "storm"], [VERSION])
    + encodeDirective("shit", ["wire", "bytes"], [String(Buffer.byteLength(body, "utf8"))])
    + body;
}

/** A record is a nested SHIT document of field#value rows, carried as one opaque cell. */
function recordCell(fields: Fields): string {
  return encodeOpaqueCell(fields.map(([key, value]) => encodeRow(0, [key, ...(Array.isArray(value) ? value : [value])])).join(""));
}

function parseArgs(tool: Tool, cells: CellToken[]): Args {
  const args: Args = {};
  for (const cell of cells) {
    if (cell.value === "") {
      continue;
    }
    const eq = cell.value.indexOf("=");
    if (cell.isOpaque || eq < 1) {
      throw new ToolError(400, "arguments are key=value cells");
    }
    const key = cell.value.slice(0, eq);
    const value = cell.value.slice(eq + 1);
    if (!Object.hasOwn(tool.params, key)) {
      throw new ToolError(400, `unknown argument ${key.slice(0, 40)}`);
    }
    if (tool.params[key] === "list") {
      args[key] = [...((args[key] as string[] | undefined) ?? []), value];
    } else {
      args[key] = value;
    }
  }
  for (const key of tool.required) {
    if (!args[key]) {
      throw new ToolError(400, `missing argument ${key}`);
    }
  }
  return args;
}

/** cap#tool#<id>#<name>[#<param>:<kind>[*]] where * marks a required parameter. */
function manifest(serverName: string, tools: readonly Tool[]): string {
  return encodeRow(0, ["hello", serverName, VERSION, "tool"]) + tools.map((tool, id) => encodeRow(0, [
    "cap", "tool", String(id), tool.name,
    ...Object.entries(tool.params).map(([key, kind]) => `${key}:${kind}${tool.required.includes(key) ? "*" : ""}`),
  ])).join("");
}

/** Takes one request (any number of rows) and returns one framed reply. Never throws. */
export function handleStorm(wire: string, tools: readonly Tool[], serverName = "shit-ledger"): string {
  if (Buffer.byteLength(wire, "utf8") > MAX_REQUEST_BYTES) {
    return frame(errRow("0", 413, "request too large"));
  }
  let parsed;
  try {
    parsed = parse_stream(wire, true);
  } catch (error) {
    return frame(errRow("0", 400, (error as Error).message.slice(0, 200)));
  }
  if (!parsed.rows.length) {
    return frame(errRow("0", 400, "no rows"));
  }
  if (parsed.rows.length > MAX_ROWS) {
    return frame(errRow("0", 413, `at most ${MAX_ROWS} rows per request`));
  }

  let out = "";
  for (const row of parsed.rows) {
    if (row.depth !== 0 || !row.cells.length) {
      continue;
    }
    const [verb, req = "", target = ""] = row.cells.map(cell => cell.value);
    if (verb === "ping") {
      out += encodeRow(0, ["pong", req]);
    } else if (verb === "hello") {
      out += manifest(serverName, tools);
    } else if (verb === "cancel") {
      continue; // calls finish before the reply is sent
    } else if (verb === "sub" || verb === "unsub") {
      out += errRow(req || "0", 501, "subscriptions are not implemented");
    } else if (verb === "call") {
      // A numeric target is a $sym binding from this request, else a manifest id.
      const name = /^\d+$/.test(target) ? (parsed.symbols.get(Number(target)) ?? tools[Number(target)]?.name) : target;
      const tool = tools.find(candidate => candidate.name === name);
      if (!tool) {
        out += errRow(req, 404, "unknown tool");
        continue;
      }
      try {
        out += encodeRow(0, ["ok", req]).slice(0, -1)
          + tool.run(parseArgs(tool, row.cells.slice(3))).map(fields => `#${recordCell(fields)}`).join("")
          + "¤";
      } catch (error) {
        out += error instanceof ToolError ? errRow(req, error.code, error.message) : errRow(req, 500, "internal error");
      }
    } else {
      out += errRow("0", 400, "unknown verb");
    }
  }
  return frame(out || encodeRow(0, ["ok", "0"]));
}
