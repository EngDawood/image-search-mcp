import { describe, it, expect } from "vitest";
import { McpServer, type ToolContext } from "../src/mcp-server.js";
import { buildTools, SERVER_INFO } from "../src/tools.js";

const filePage = {
  pageid: 123,
  title: "File:Socotra dragon tree.jpg",
  index: 1,
  imageinfo: [
    {
      url: "https://upload.wikimedia.org/wikipedia/commons/1/2/Socotra_dragon_tree.jpg",
      descriptionurl:
        "https://commons.wikimedia.org/wiki/File:Socotra_dragon_tree.jpg",
      thumburl:
        "https://upload.wikimedia.org/wikipedia/commons/thumb/1/2/Socotra_dragon_tree.jpg/640px-Socotra_dragon_tree.jpg",
      thumbwidth: 640,
      thumbheight: 427,
      size: 1234567,
      width: 8256,
      height: 5504,
      mime: "image/jpeg",
      extmetadata: {
        LicenseShortName: { value: "CC BY-SA 4.0" },
        Artist: { value: "Alvesgaspar" },
        LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0/" },
        AttributionRequired: { value: "true" },
        ImageDescription: { value: "<p>A dragon blood tree.</p>" },
      },
    },
  ],
};

function mockFetch(body: unknown, status = 200) {
  const calls: { url: string }[] = [];
  const fetchFn = async (input: string | URL | Request) => {
    calls.push({ url: String(input) });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetchFn: fetchFn as typeof fetch, calls };
}

function serverWithTools(fetchFn: typeof fetch) {
  const server = new McpServer(SERVER_INFO);
  for (const t of buildTools()) server.register(t);
  const ctx: ToolContext = { env: {}, fetchFn };
  return { server, ctx };
}

async function callTool(
  server: McpServer,
  ctx: ToolContext,
  name: string,
  args: Record<string, unknown>,
) {
  const res = await server.handle(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    },
    ctx,
  );
  const text = res?.result?.content?.[0]?.text ?? "";
  return { res, parsed: text ? JSON.parse(text) : null };
}

describe("wikimedia_search_images tool", () => {
  it("searches Commons and returns mapped images with paging info", async () => {
    const { fetchFn } = mockFetch({
      query: { searchinfo: { totalhits: 40 }, pages: [filePage] },
    });
    const { server, ctx } = serverWithTools(fetchFn);
    const { res, parsed } = await callTool(server, ctx, "wikimedia_search_images", {
      query: "Socotra dragon tree",
    });
    expect(res?.result?.isError).toBe(false);
    expect(parsed.images).toHaveLength(1);
    expect(parsed.images[0]).toMatchObject({
      title: "File:Socotra dragon tree.jpg",
      mime: "image/jpeg",
      license: "CC BY-SA 4.0",
      artist: "Alvesgaspar",
    });
    expect(parsed.images[0].attribution).toContain("Alvesgaspar");
    expect(parsed.total_count).toBe(40);
    expect(parsed.has_more).toBe(true);
    // Paging steps by the requested limit (12), not the returned count.
    expect(parsed.next_offset).toBe(12);
  });

  it("defaults to photos (filetype:bitmap) and clamps limit to 50", async () => {
    const { fetchFn, calls } = mockFetch({
      query: { searchinfo: { totalhits: 0 }, pages: [] },
    });
    const { server, ctx } = serverWithTools(fetchFn);
    await callTool(server, ctx, "wikimedia_search_images", {
      query: "tree",
      limit: 100,
    });
    const params = new URL(calls[0]!.url).searchParams;
    expect(params.get("gsrsearch")).toBe("filetype:bitmap tree");
    expect(params.get("gsrlimit")).toBe("50");
  });

  it("passes filetype svg through as filetype:drawing", async () => {
    const { fetchFn, calls } = mockFetch({
      query: { searchinfo: { totalhits: 0 }, pages: [] },
    });
    const { server, ctx } = serverWithTools(fetchFn);
    await callTool(server, ctx, "wikimedia_search_images", {
      query: "tree",
      filetype: "svg",
    });
    expect(new URL(calls[0]!.url).searchParams.get("gsrsearch")).toBe(
      "filetype:drawing tree",
    );
  });

  it("rejects an empty query with an isError result", async () => {
    const { fetchFn } = mockFetch({});
    const { server, ctx } = serverWithTools(fetchFn);
    const { res, parsed } = await callTool(server, ctx, "wikimedia_search_images", {
      query: "  ",
    });
    expect(res?.result?.isError).toBe(true);
    expect(parsed.error).toMatch(/query must not be empty/);
  });

  it("rejects an unknown filetype with an isError result", async () => {
    const { fetchFn } = mockFetch({});
    const { server, ctx } = serverWithTools(fetchFn);
    const { res, parsed } = await callTool(server, ctx, "wikimedia_search_images", {
      query: "tree",
      filetype: "tiff",
    });
    expect(res?.result?.isError).toBe(true);
    expect(parsed.error).toMatch(/filetype must be one of/);
  });
});

describe("wikimedia_get_image tool", () => {
  it("returns full info, description, credit and a reuse notice", async () => {
    const { fetchFn } = mockFetch({ query: { pages: [filePage] } });
    const { server, ctx } = serverWithTools(fetchFn);
    const { res, parsed } = await callTool(server, ctx, "wikimedia_get_image", {
      title: "Socotra dragon tree.jpg",
    });
    expect(res?.result?.isError).toBe(false);
    expect(parsed.image.title).toBe("File:Socotra dragon tree.jpg");
    expect(parsed.description).toBe("A dragon blood tree.");
    expect(parsed.credit.artist).toBe("Alvesgaspar");
    expect(parsed.credit.attribution_required).toBe(true);
    expect(parsed.notice).toContain("Reuse of this file requires attribution");
  });

  it("returns an isError result for a missing file", async () => {
    const { fetchFn } = mockFetch({
      query: { pages: [{ title: "File:Nope.jpg", missing: "" }] },
    });
    const { server, ctx } = serverWithTools(fetchFn);
    const { res, parsed } = await callTool(server, ctx, "wikimedia_get_image", {
      title: "Nope.jpg",
    });
    expect(res?.result?.isError).toBe(true);
    expect(parsed.error).toMatch(/File not found: File:Nope\.jpg/);
  });

  it("tools/list exposes exactly the two tools", async () => {
    const { fetchFn } = mockFetch({});
    const { server, ctx } = serverWithTools(fetchFn);
    const res = await server.handle(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      ctx,
    );
    expect(res?.result?.tools?.map((t) => t.name)).toEqual([
      "wikimedia_search_images",
      "wikimedia_get_image",
    ]);
  });

  it("declares an outputSchema for both tools in tools/list", async () => {
    const { fetchFn } = mockFetch({});
    const { server, ctx } = serverWithTools(fetchFn);
    const res = await server.handle(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      ctx,
    );
    const [search, get] = res?.result?.tools ?? [];
    expect(search?.outputSchema).toMatchObject({
      type: "object",
      required: ["images", "total_count", "has_more", "next_offset"],
    });
    expect(get?.outputSchema).toMatchObject({
      type: "object",
      required: ["image", "credit", "notice"],
    });
  });

  it("returns structuredContent identical to the text JSON for both tools", async () => {
    const searchMock = mockFetch({
      query: { searchinfo: { totalhits: 1 }, pages: [filePage] },
    });
    const searchSide = serverWithTools(searchMock.fetchFn);
    const search = await callTool(
      searchSide.server,
      searchSide.ctx,
      "wikimedia_search_images",
      { query: "Socotra dragon tree" },
    );
    expect(search.res?.result?.structuredContent).toEqual(search.parsed);

    const getMock = mockFetch({ query: { pages: [filePage] } });
    const getSide = serverWithTools(getMock.fetchFn);
    const get = await callTool(
      getSide.server,
      getSide.ctx,
      "wikimedia_get_image",
      { title: "Socotra dragon tree.jpg" },
    );
    expect(get.res?.result?.structuredContent).toEqual(get.parsed);
  });
});
