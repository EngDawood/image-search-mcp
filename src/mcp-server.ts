/**
 * Minimal hand-rolled JSON-RPC 2.0 MCP server (no SDK).
 *
 * Structure borrowed from wikipedia-recent-changes-mcp `src/mcp-server.ts`
 * (MIT) — see THIRD_PARTY.md. Its tiers/premium/auth machinery is NOT
 * used: this server is public and keyless, so there is no tier concept.
 */

import type { SearchCache } from "./commons.js";
import type { Sleep } from "./retry.js";

export interface Tool {
  name: string;
  description: string;
  inputSchema: object;
  /**
   * Optional JSON Schema for the structured result (MCP 2025-06-18).
   * When declared, a successful object result is also returned as
   * `structuredContent` and MUST conform to this schema.
   */
  outputSchema?: object;
  handler: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}

/** Worker bindings this server reads: Commons endpoint / UA overrides. */
export interface ToolEnv {
  COMMONS_API?: string;
  USER_AGENT?: string;
  [key: string]: unknown;
}

export interface ToolContext {
  env: ToolEnv;
  fetchFn?: typeof fetch;
  searchCache?: SearchCache;
  sleep?: Sleep;
}

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: {
    protocolVersion?: string;
    capabilities?: object;
    serverInfo?: { name: string; version: string };
    tools?: Array<{
      name: string;
      description: string;
      inputSchema: object;
      outputSchema?: object;
    }>;
    content?: Array<{ type: string; text: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
    [key: string]: unknown;
  };
  error?: { code: number; message: string; data?: unknown };
}

const PROTOCOL_VERSION = "2025-06-18";

export class McpServer {
  private tools = new Map<string, Tool>();

  constructor(private serverInfo: { name: string; version: string }) {}

  register(tool: Tool): void {
    this.tools.set(tool.name, tool);
  }

  async handle(
    req: JsonRpcRequest,
    ctx: ToolContext,
  ): Promise<JsonRpcResponse | null> {
    const id = req.id ?? null;
    // Notifications never get a reply, including ones this server ignores.
    if (req.method.startsWith("notifications/")) return null;
    try {
      switch (req.method) {
        case "initialize":
          return {
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: PROTOCOL_VERSION,
              capabilities: { tools: { listChanged: false } },
              serverInfo: this.serverInfo,
            },
          };
        case "tools/list":
          return {
            jsonrpc: "2.0",
            id,
            result: {
              tools: Array.from(this.tools.values()).map((t) => ({
                name: t.name,
                description: t.description,
                inputSchema: t.inputSchema,
                ...(t.outputSchema !== undefined
                  ? { outputSchema: t.outputSchema }
                  : {}),
              })),
            },
          };
        case "tools/call": {
          const name = req.params?.["name"];
          const args = (req.params?.["arguments"] ?? {}) as Record<
            string,
            unknown
          >;
          if (typeof name !== "string") {
            return rpcError(id, -32602, "tools/call requires a tool name");
          }
          const tool = this.tools.get(name);
          if (!tool) return rpcError(id, -32601, `Tool not found: ${name}`);
          try {
            const result = await tool.handler(args, ctx);
            // MCP 2025-06-18 structured content: an object result is
            // returned as `structuredContent` for programmatic clients,
            // with the same JSON serialized in a text block for backwards
            // compatibility. Strings/arrays stay text-only (structured
            // content is an object in this protocol revision), and error
            // results never carry it.
            const structured =
              typeof result === "object" &&
              result !== null &&
              !Array.isArray(result)
                ? (result as Record<string, unknown>)
                : undefined;
            return {
              jsonrpc: "2.0",
              id,
              result: {
                content: [
                  {
                    type: "text",
                    text:
                      typeof result === "string"
                        ? result
                        : JSON.stringify(result),
                  },
                ],
                ...(structured !== undefined
                  ? { structuredContent: structured }
                  : {}),
                isError: false,
              },
            };
          } catch (err) {
            // Expected failures (bad input, file not found, upstream error)
            // are tool results with isError, not protocol errors — the
            // client can read the message and retry with different input.
            return {
              jsonrpc: "2.0",
              id,
              result: {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      error: err instanceof Error ? err.message : String(err),
                    }),
                  },
                ],
                isError: true,
              },
            };
          }
        }
        case "ping":
          return { jsonrpc: "2.0", id, result: {} };
        default:
          return rpcError(id, -32601, `Method not found: ${req.method}`);
      }
    } catch (err) {
      return rpcError(
        id,
        -32603,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}

function rpcError(
  id: number | string | null,
  code: number,
  message: string,
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

export function isJsonRpcRequest(body: unknown): body is JsonRpcRequest {
  return (
    typeof body === "object" &&
    body !== null &&
    (body as { jsonrpc?: unknown }).jsonrpc === "2.0" &&
    typeof (body as { method?: unknown }).method === "string"
  );
}
