import { describe, it, expect } from "vitest";
import { McpServer, type Tool, type ToolContext } from "../src/mcp-server.js";

const SERVER_INFO = { name: "image-search-mcp", version: "0.1.0" };

function serverWithStubs() {
  const server = new McpServer(SERVER_INFO);
  const echo: Tool = {
    name: "echo_tool",
    description: "Echoes its arguments back.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
    outputSchema: {
      type: "object",
      properties: { echoed: { type: "string" } },
      required: ["echoed"],
    },
    handler: async (args) => ({ echoed: args["text"] }),
  };
  const failing: Tool = {
    name: "failing_tool",
    description: "Always throws.",
    inputSchema: { type: "object", properties: {} },
    handler: async () => {
      throw new Error("File not found: File:Nope.jpg");
    },
  };
  server.register(echo);
  server.register(failing);
  return server;
}

const ctx: ToolContext = { env: {} };

describe("McpServer", () => {
  it("answers initialize with protocol 2025-06-18 and server info", async () => {
    const res = await serverWithStubs().handle(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      ctx,
    );
    expect(res).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
      },
    });
  });

  it("returns null for notifications/initialized", async () => {
    const res = await serverWithStubs().handle(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      ctx,
    );
    expect(res).toBeNull();
  });

  it("lists registered tools with name, description and inputSchema", async () => {
    const res = await serverWithStubs().handle(
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      ctx,
    );
    expect(res?.result?.tools).toEqual([
      {
        name: "echo_tool",
        description: "Echoes its arguments back.",
        inputSchema: {
          type: "object",
          properties: { text: { type: "string" } },
          required: ["text"],
        },
        outputSchema: {
          type: "object",
          properties: { echoed: { type: "string" } },
          required: ["echoed"],
        },
      },
      {
        name: "failing_tool",
        description: "Always throws.",
        inputSchema: { type: "object", properties: {} },
      },
    ]);
  });

  it("dispatches tools/call to the right handler with its arguments", async () => {
    const res = await serverWithStubs().handle(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "echo_tool", arguments: { text: "hello" } },
      },
      ctx,
    );
    expect(res).toEqual({
      jsonrpc: "2.0",
      id: 3,
      result: {
        content: [{ type: "text", text: JSON.stringify({ echoed: "hello" }) }],
        structuredContent: { echoed: "hello" },
        isError: false,
      },
    });
  });

  it("returns -32601 for an unknown tool", async () => {
    const res = await serverWithStubs().handle(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "nope", arguments: {} },
      },
      ctx,
    );
    expect(res?.error).toEqual({ code: -32601, message: "Tool not found: nope" });
  });

  it("turns a handler throw into an isError tool result, not a crash", async () => {
    const res = await serverWithStubs().handle(
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "failing_tool", arguments: {} },
      },
      ctx,
    );
    expect(res?.result?.isError).toBe(true);
    expect(res?.result?.structuredContent).toBeUndefined();
    const content = res?.result?.content;
    expect(content).toBeDefined();
    expect(content![0]!.text).toBe(
      JSON.stringify({ error: "File not found: File:Nope.jpg" }),
    );
  });

  it("answers ping and rejects unknown methods", async () => {
    const server = serverWithStubs();
    const ping = await server.handle({ jsonrpc: "2.0", id: 6, method: "ping" }, ctx);
    expect(ping).toEqual({ jsonrpc: "2.0", id: 6, result: {} });
    const unknown = await server.handle(
      { jsonrpc: "2.0", id: 7, method: "resources/list" },
      ctx,
    );
    expect(unknown?.error).toEqual({
      code: -32601,
      message: "Method not found: resources/list",
    });
  });
});
