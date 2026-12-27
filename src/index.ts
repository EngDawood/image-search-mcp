/**
 * Cloudflare Worker entry: plain `fetch` handler, no MCP SDK.
 *
 * - GET /health → { ok: true, server }
 * - GET / → short landing page
 * - POST /mcp → JSON-RPC 2.0 (initialize, tools/list, tools/call, ping)
 * - OPTIONS /mcp → CORS preflight
 *
 * Public and keyless: no auth, no tiers, no usage tracking.
 */
import { TtlCache } from "./cache.js";
import type { SearchResults } from "./commons.js";
import { McpServer, isJsonRpcRequest, type ToolEnv } from "./mcp-server.js";
import { buildTools, SERVER_INFO } from "./tools.js";

const server = new McpServer(SERVER_INFO);
for (const tool of buildTools()) server.register(tool);

/** Repeat searches within 10 minutes are answered without calling Commons. */
const searchCache = new TtlCache<SearchResults>(10 * 60_000, 200);

const LANDING = `<!doctype html><html><head><meta charset="utf-8"><title>image-search-mcp</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:720px;margin:4rem auto;padding:0 1rem}code{background:#f3f3f3;padding:.1em .35em;border-radius:3px}</style>
</head><body><h1>image-search-mcp</h1>
<p>MCP server for Wikimedia Commons photo search — freely-licensed raster images with attribution, no API key.</p>
<p>Tools: <code>wikimedia_search_images</code>, <code>wikimedia_get_image</code></p>
<p><code>POST /mcp</code> — JSON-RPC 2.0, protocol 2025-06-18</p>
<p><code>GET /health</code> — liveness check</p>
</body></html>`;

function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      "Content-Type": "application/json",
    },
  });
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, MCP-Session-Id",
    "Access-Control-Max-Age": "86400",
  };
}

function withCors(r: Response): Response {
  const headers = new Headers(r.headers);
  for (const [key, value] of Object.entries(corsHeaders())) {
    headers.set(key, value);
  }
  return new Response(r.body, {
    status: r.status,
    statusText: r.statusText,
    headers,
  });
}

function rpcErr(
  id: number | string | null,
  code: number,
  message: string,
): Response {
  return json({ jsonrpc: "2.0", id, error: { code, message } }, { status: 400 });
}

export default {
  async fetch(request: Request, env: ToolEnv): Promise<Response> {
    const url = new URL(request.url);

    if (
      (request.method === "GET" || request.method === "HEAD") &&
      url.pathname === "/health"
    ) {
      return json({ ok: true, server: SERVER_INFO });
    }
    if (request.method === "GET" && url.pathname === "/") {
      return new Response(LANDING, { headers: { "Content-Type": "text/html" } });
    }
    if (url.pathname !== "/mcp") {
      return new Response("Not Found", { status: 404 });
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return withCors(rpcErr(null, -32700, "Parse error"));
    }
    if (!isJsonRpcRequest(body)) {
      const id =
        typeof body === "object" &&
        body !== null &&
        "id" in body &&
        (typeof (body as { id: unknown }).id === "number" ||
          typeof (body as { id: unknown }).id === "string")
          ? ((body as { id: number | string }).id ?? null)
          : null;
      return withCors(rpcErr(id, -32600, "Invalid JSON-RPC"));
    }

    const ctx = { env, searchCache };
    const result = await server.handle(body, ctx);
    if (result === null) {
      // The MCP spec requires 202 Accepted for a notification.
      return new Response(null, { status: 202, headers: corsHeaders() });
    }
    return withCors(json(result));
  },
};
