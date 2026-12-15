// MCP endpoint (Streamable HTTP transport, JSON responses only) for the AX Looking Glass server.
// POST /mcp takes one JSON-RPC 2.0 message; requests get an application/json reply, notifications
// and responses get 202. No SSE stream is offered, so GET /mcp answers 405 as the spec allows.
import type { Request, Response } from 'express';

export const MCP_SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;

export interface McpTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations?: Record<string, unknown>;
  /** Returns the tool result payload; throw to report a tool error (isError: true). */
  readonly run: (args: Record<string, unknown>) => unknown | Promise<unknown>;
}

export interface McpServerInfo {
  readonly name: string;
  readonly title: string;
  readonly version: string;
  readonly instructions: string;
}

interface JsonRpcMessage {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: Record<string, unknown>;
}

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

const rpcError = (id: JsonRpcMessage['id'], code: number, message: string) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  error: { code, message },
});

export function createMcpHandlers(info: McpServerInfo, tools: readonly McpTool[], onCall?: (name: string, args: Record<string, unknown>, ok: boolean) => void) {
  const byName = new Map(tools.map((t) => [t.name, t]));

  const handle = async (msg: JsonRpcMessage): Promise<object | null> => {
    if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      // A JSON-RPC response or malformed message. Responses from the client need no reply.
      return msg && 'id' in msg && !('method' in msg) ? null : rpcError(msg?.id, -32600, 'Invalid Request');
    }
    const isNotification = !('id' in msg) || msg.id === undefined;
    if (isNotification) return null;
    const { id, method } = msg;
    const params = msg.params ?? {};

    switch (method) {
      case 'initialize': {
        const asked = String(params.protocolVersion ?? '');
        const protocolVersion = (MCP_SUPPORTED_VERSIONS as readonly string[]).includes(asked) ? asked : MCP_SUPPORTED_VERSIONS[0];
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: info.name, title: info.title, version: info.version },
            instructions: info.instructions,
          },
        };
      }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            tools: tools.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, ...(annotations ? { annotations } : {}) })),
          },
        };
      case 'tools/call': {
        const name = String(params.name ?? '');
        const tool = byName.get(name);
        if (!tool) return rpcError(id, -32602, `Unknown tool: ${name}`);
        const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, unknown>;
        try {
          const out = await tool.run(args);
          onCall?.(name, args, true);
          const text = typeof out === 'string' ? out : JSON.stringify(out, null, 2);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text }],
              ...(out && typeof out === 'object' && !Array.isArray(out) ? { structuredContent: out } : {}),
              isError: false,
            },
          };
        } catch (err) {
          onCall?.(name, args, false);
          return {
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true },
          };
        }
      }
      default:
        return rpcError(id, -32601, `Method not found: ${method}`);
    }
  };

  const post = async (req: Request, res: Response): Promise<void> => {
    // DNS-rebinding guard: browsers send Origin; only local pages may talk to this endpoint.
    const origin = req.headers.origin;
    if (origin && !LOCAL_ORIGIN.test(origin)) {
      res.status(403).json(rpcError(null, -32000, 'Forbidden origin'));
      return;
    }
    const body = req.body as unknown;
    if (!body || typeof body !== 'object') {
      res.status(400).json(rpcError(null, -32700, 'Parse error: expected a JSON-RPC message with Content-Type application/json'));
      return;
    }
    if (Array.isArray(body)) {
      const replies = (await Promise.all(body.map((m) => handle(m as JsonRpcMessage)))).filter((r): r is object => r !== null);
      if (replies.length === 0) res.status(202).end();
      else res.json(replies);
      return;
    }
    const reply = await handle(body as JsonRpcMessage);
    if (reply === null) res.status(202).end();
    else res.json(reply);
  };

  const notAllowed = (_req: Request, res: Response): void => {
    res.setHeader('Allow', 'POST');
    res.status(405).json(rpcError(null, -32000, 'Method not allowed: this server answers POST only (no SSE stream)'));
  };

  return { post, notAllowed };
}
