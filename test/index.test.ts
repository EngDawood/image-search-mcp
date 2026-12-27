import { describe, it, expect } from "vitest";
import app from "../src/index.js";
import type { ToolEnv } from "../src/mcp-server.js";

const env: ToolEnv = {};

type RpcBody = {
  result?: {
    protocolVersion?: string;
    serverInfo?: { name: string };
    tools?: Array<{ name: string }>;
  };
  error?: { code: number; message: string };
};

async function rpc(res: Response): Promise<RpcBody> {
  return (await res.json()) as RpcBody;
}

async function post(body: unknown, raw?: string) {
  const res = await app.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: raw ?? JSON.stringify(body),
    }),
    env,
  );
  return res;
}

describe("Worker fetch handler", () => {
  it("GET /health returns ok + server info", async () => {
    const res = await app.fetch(new Request("http://localhost/health"), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      server: { name: "image-search-mcp", version: "0.1.0" },
    });
  });

  it("GET / returns a landing page mentioning the server", async () => {
    const res = await app.fetch(new Request("http://localhost/"), env);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("image-search-mcp");
  });

  it("POST /mcp answers initialize", async () => {
    const res = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {},
    });
    expect(res.status).toBe(200);
    const body = await rpc(res);
    expect(body.result?.protocolVersion).toBe("2025-06-18");
    expect(body.result?.serverInfo?.name).toBe("image-search-mcp");
  });

  it("POST /mcp answers tools/list with the two tools", async () => {
    const res = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const body = await rpc(res);
    expect(body.result?.tools?.map((t: { name: string }) => t.name)).toEqual([
      "wikimedia_search_images",
      "wikimedia_get_image",
    ]);
  });

  it("POST /mcp answers ping", async () => {
    const res = await post({ jsonrpc: "2.0", id: 3, method: "ping" });
    expect((await rpc(res)).result).toEqual({});
  });

  it("POST /mcp with a notification returns 202 with no body", async () => {
    const res = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(res.status).toBe(202);
    expect(await res.text()).toBe("");
  });

  it("POST /mcp accepts notifications it does not act on", async () => {
    const res = await post({ jsonrpc: "2.0", method: "notifications/cancelled" });
    expect(res.status).toBe(202);
  });

  it("POST /mcp with invalid JSON returns 400 parse error", async () => {
    const res = await post(null, "{not json");
    expect(res.status).toBe(400);
    expect((await rpc(res)).error?.code).toBe(-32700);
  });

  it("POST /mcp with a non-JSON-RPC body returns 400", async () => {
    const res = await post({ hello: "world" });
    expect(res.status).toBe(400);
    expect((await rpc(res)).error?.code).toBe(-32600);
  });

  it("OPTIONS /mcp returns 204 with CORS headers", async () => {
    const res = await app.fetch(
      new Request("http://localhost/mcp", { method: "OPTIONS" }),
      env,
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
  });

  it("POST responses carry CORS headers", async () => {
    const res = await post({ jsonrpc: "2.0", id: 9, method: "ping" });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("GET /mcp returns 405 and unknown paths return 404", async () => {
    const getMcp = await app.fetch(new Request("http://localhost/mcp"), env);
    expect(getMcp.status).toBe(405);
    const unknown = await app.fetch(
      new Request("http://localhost/nope"),
      env,
    );
    expect(unknown.status).toBe(404);
  });
});
