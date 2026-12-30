import { describe, it, expect } from "vitest";
import { TtlCache } from "../src/cache.js";
import {
  buildFileUrl,
  buildSearchUrl,
  getImageInfo,
  searchImages,
  type SearchResults,
} from "../src/commons.js";
import { parseRetryAfter } from "../src/retry.js";

const ok = () =>
  Response.json({
    query: {
      searchinfo: { totalhits: 1 },
      pages: [{ title: "File:A.jpg", index: 1, imageinfo: [{ mime: "image/jpeg" }] }],
    },
  });
const busy = () =>
  Response.json({
    error: { code: "cirrussearch-too-busy-error", info: "Search is currently too busy." },
  });
const limited = (retryAfter?: string) => () =>
  new Response("Too many requests", {
    status: 429,
    headers: retryAfter ? { "Retry-After": retryAfter } : {},
  });

/** Serve the given replies in order, repeating the last one. */
function setup(...replies: Array<() => Response>) {
  const waits: number[] = [];
  let calls = 0;
  const deps = {
    fetchFn: (async () =>
      replies[Math.min(calls++, replies.length - 1)]!()) as typeof fetch,
    sleep: async (ms: number) => {
      waits.push(ms);
    },
  };
  return { deps, waits, calls: () => calls };
}

describe("retry", () => {
  it("recovers when search is busy twice, waiting longer each time", async () => {
    const t = setup(busy, busy, ok);
    const res = await searchImages({ query: "Riyadh" }, t.deps);
    expect(res.images).toHaveLength(1);
    expect(t.calls()).toBe(3);
    expect(t.waits[1]!).toBeGreaterThan(t.waits[0]!);
  });

  it("gives up after 3 retries and reports the Commons error", async () => {
    const t = setup(busy);
    await expect(searchImages({ query: "Riyadh" }, t.deps)).rejects.toThrow(
      /cirrussearch-too-busy-error/,
    );
    expect(t.calls()).toBe(4);
  });

  it("waits at least as long as Retry-After on a 429", async () => {
    const t = setup(limited("5"), ok);
    await searchImages({ query: "Riyadh" }, t.deps);
    expect(t.waits).toHaveLength(1);
    expect(t.waits[0]!).toBeGreaterThanOrEqual(5000);
  });

  it("does not retry early when Retry-After is too long to wait", async () => {
    const t = setup(limited("60"), ok);
    await expect(searchImages({ query: "Riyadh" }, t.deps)).rejects.toThrow(/429/);
    expect(t.calls()).toBe(1);
  });

  it("does not retry permanent errors", async () => {
    const badValue = setup(() => Response.json({ error: { code: "badvalue" } }));
    await expect(searchImages({ query: "x" }, badValue.deps)).rejects.toThrow();
    expect(badValue.calls()).toBe(1);

    const forbidden = setup(() => new Response("", { status: 403 }));
    await expect(searchImages({ query: "x" }, forbidden.deps)).rejects.toThrow();
    expect(forbidden.calls()).toBe(1);
  });

  it("covers single-file lookups too", async () => {
    const t = setup(limited(), ok);
    expect((await getImageInfo("A.jpg", t.deps)).image.title).toBe("File:A.jpg");
  });

  it("sends maxlag=5 on search and single-file requests", () => {
    expect(new URL(buildSearchUrl({ query: "x" })).searchParams.get("maxlag")).toBe("5");
    expect(new URL(buildFileUrl("A.jpg")).searchParams.get("maxlag")).toBe("5");
  });

  it("retries a maxlag error envelope, honouring Retry-After", async () => {
    const lagged = () =>
      Response.json(
        { error: { code: "maxlag", info: "Waiting for db: 9 seconds lagged" } },
        { headers: { "Retry-After": "5" } },
      );
    const t = setup(lagged, ok);
    const res = await searchImages({ query: "Riyadh" }, t.deps);
    expect(res.images).toHaveLength(1);
    expect(t.calls()).toBe(2);
    expect(t.waits[0]!).toBeGreaterThanOrEqual(5000);
  });

  it("recovers from a 503 with Retry-After", async () => {
    const unavailable = () =>
      new Response("Service Unavailable", {
        status: 503,
        headers: { "Retry-After": "2" },
      });
    const t = setup(unavailable, ok);
    await searchImages({ query: "Riyadh" }, t.deps);
    expect(t.calls()).toBe(2);
    expect(t.waits[0]!).toBeGreaterThanOrEqual(2000);
  });

  it("parses Retry-After seconds, dates and junk", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(parseRetryAfter("2", now)).toBe(2000);
    expect(parseRetryAfter("Thu, 01 Jan 2026 00:00:03 GMT", now)).toBe(3000);
    expect(parseRetryAfter("soon", now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
  });
});

describe("search cache", () => {
  it("answers a repeat search without a request, but not a different one", async () => {
    const t = setup(ok);
    const deps = { ...t.deps, searchCache: new TtlCache<SearchResults>(1000, 10) };
    const first = await searchImages({ query: "Riyadh" }, deps);
    expect(await searchImages({ query: "Riyadh" }, deps)).toEqual(first);
    expect(t.calls()).toBe(1);
    await searchImages({ query: "Riyadh", offset: 12 }, deps);
    await searchImages({ query: "Riyadh", filetype: "all" }, deps);
    expect(t.calls()).toBe(3);
  });

  it("does not cache failures", async () => {
    const t = setup(busy, busy, busy, busy, ok);
    const deps = { ...t.deps, searchCache: new TtlCache<SearchResults>(1000, 10) };
    await expect(searchImages({ query: "Riyadh" }, deps)).rejects.toThrow();
    expect((await searchImages({ query: "Riyadh" }, deps)).images).toHaveLength(1);
  });

  it("expires entries and evicts the oldest when full", () => {
    let now = 0;
    const cache = new TtlCache<number>(100, 2, () => now);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBe(2);
    now = 100;
    expect(cache.get("b")).toBeUndefined();
  });
});
