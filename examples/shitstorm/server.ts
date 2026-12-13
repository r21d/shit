// SHITSTORM over HTTP (POST /shit) and WebSocket (/shit), plus MCP (POST /mcp) for agents that only speak
// that. Local machine only. Node 24, no dependencies.
//   node examples/shitstorm/server.ts
// Copyright 2026 r21d. Apache-2.0, see LICENSE and NOTICE.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import type { Duplex } from "node:stream";
import { Ledger } from "./ledger.ts";
import { handleMcp } from "./mcp.ts";
import { handleStorm, MAX_REQUEST_BYTES, type Tool } from "./storm.ts";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
/** The console in shithead/, served here so that its requests are same-origin. It is the only file served. */
const CONSOLE_PAGE = new URL("../../shithead/index.html", import.meta.url);

/**
 * Loopback binding alone does not stop web pages: a browser on this machine can reach 127.0.0.1.
 * So the Host header must name loopback (blocks DNS rebinding) and a browser Origin must be allowed.
 */
function allowed(request: IncomingMessage, port: number, origins: ReadonlySet<string>): boolean {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];
  if (!hosts.includes(request.headers.host ?? "")) {
    return false;
  }
  const origin = request.headers.origin;
  return origin === undefined || hosts.some(host => origin === `http://${host}`) || origins.has(origin);
}

function reply(response: ServerResponse, status: number, body: string, origin?: string, type = "text/plain"): void {
  response.writeHead(status, {
    "content-type": `${type}; charset=utf-8`,
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
    ...(origin ? { "access-control-allow-origin": origin, "vary": "origin" } : {}),
  });
  response.end(body);
}

function serveHttp(request: IncomingMessage, response: ServerResponse, tools: Tool[], port: number, origins: ReadonlySet<string>): void {
  if (!allowed(request, port, origins)) {
    return reply(response, 403, "");
  }
  const origin = request.headers.origin;
  if (request.url?.split("?")[0] === "/" && request.method === "GET") {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "x-content-type-options": "nosniff", "x-frame-options": "DENY", "cache-control": "no-store" });
    response.end(readFileSync(CONSOLE_PAGE));
    return;
  }
  const mcp = request.url === "/mcp";
  if (request.url !== "/shit" && !mcp) {
    return reply(response, 404, "", origin);
  }
  if (request.method === "OPTIONS") {
    response.writeHead(204, {
      ...(origin ? { "access-control-allow-origin": origin, "vary": "origin" } : {}),
      "access-control-allow-methods": "POST",
      "access-control-allow-headers": "content-type, mcp-protocol-version, mcp-session-id",
    });
    response.end();
    return;
  }
  if (request.method !== "POST") {
    return reply(response, 405, "", origin);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  request.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size <= MAX_REQUEST_BYTES) {
      chunks.push(chunk);
    }
  });
  request.on("end", () => {
    if (size > MAX_REQUEST_BYTES) {
      return reply(response, 413, "", origin);
    }
    const body = Buffer.concat(chunks).toString("utf8");
    if (!mcp) {
      return reply(response, 200, handleStorm(body, tools), origin);
    }
    const answer = handleMcp(body, tools);
    reply(response, answer === undefined ? 202 : 200, answer ?? "", origin, "application/json");
  });
}

/** A server-to-client frame: single, unmasked. */
function wsFrame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length;
  let head: Buffer;
  if (length < 126) {
    head = Buffer.from([0x80 | opcode, length]);
  } else if (length < 65536) {
    head = Buffer.from([0x80 | opcode, 126, length >> 8, length & 0xff]);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([head, payload]);
}

/** Minimal RFC 6455 server side: one unfragmented text message per request frame. */
function serveSocket(socket: Duplex, tools: Tool[]): void {
  let buffer = Buffer.alloc(0);
  const close = (code: number): void => {
    socket.end(wsFrame(0x8, Buffer.from([code >> 8, code & 0xff])));
  };
  socket.on("error", () => socket.destroy());
  socket.on("data", (data: Buffer) => {
    buffer = Buffer.concat([buffer, data]);
    while (buffer.length >= 2 && !socket.writableEnded) {
      const final = (buffer[0] & 0x80) !== 0;
      const opcode = buffer[0] & 0x0f;
      const masked = (buffer[1] & 0x80) !== 0;
      let length = buffer[1] & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (buffer.length < 4) {
          return;
        }
        length = buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        return close(1009);
      }
      if (!masked) {
        return close(1002);
      }
      if (length > MAX_REQUEST_BYTES) {
        return close(1009);
      }
      if (buffer.length < offset + 4 + length) {
        return;
      }
      const mask = buffer.subarray(offset, offset + 4);
      const payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length));
      for (let i = 0; i < payload.length; i++) {
        payload[i] ^= mask[i % 4];
      }
      buffer = buffer.subarray(offset + 4 + length);

      if (opcode === 0x8) {
        return close(1000);
      } else if (opcode === 0x9) {
        socket.write(wsFrame(0xa, payload));
      } else if (opcode === 0x1 && final) {
        let message: string;
        try {
          message = new TextDecoder("utf-8", { fatal: true }).decode(payload);
        } catch {
          return close(1007);
        }
        socket.write(wsFrame(0x1, Buffer.from(handleStorm(message, tools), "utf8")));
      } else if (opcode !== 0xa) {
        return close(1003);
      }
    }
  });
}

export function startServer(options: { port: number; database?: string; origins?: string[] }): Promise<{ server: Server; port: number; stop: () => Promise<void> }> {
  const ledger = new Ledger(options.database);
  const tools = ledger.tools();
  const origins = new Set(options.origins ?? []);
  const sockets = new Set<Duplex>();
  let port = options.port;
  const server = createServer((request, response) => serveHttp(request, response, tools, port, origins));

  server.on("upgrade", (request: IncomingMessage, socket: Duplex) => {
    const key = request.headers["sec-websocket-key"];
    if (request.url !== "/shit" || !key || !allowed(request, port, origins)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    const accept = createHash("sha1").update(key + WS_GUID).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    serveSocket(socket, tools);
  });

  const stop = (): Promise<void> => new Promise(resolve => {
    sockets.forEach(socket => socket.destroy());
    server.closeAllConnections();
    server.close(() => {
      ledger.close();
      resolve();
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      port = (server.address() as { port: number }).port;
      resolve({ server, port, stop });
    });
  });
}

if (import.meta.main) {
  const { port } = await startServer({
    port: Number(process.env.SHIT_PORT ?? 8748),
    database: process.env.SHIT_DB ?? fileURLToPath(new URL("./ledger.db", import.meta.url)),
    origins: process.env.SHIT_ORIGINS?.split(",").filter(Boolean),
  });
  console.log(`shit-ledger on http://127.0.0.1:${port}/shit and ws://127.0.0.1:${port}/shit (MCP at /mcp, console at http://127.0.0.1:${port}/)`);
}
