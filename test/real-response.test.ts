import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { searchImages, getImageInfo } from "../src/commons.js";

// Golden fixtures: real Commons API responses captured live on 2026-12-04
// (direct curl with the exact URLs this client builds). They prove the
// mapping works on real payload shapes — including Artist fields that are
// raw HTML anchors — not just hand-written fixtures.

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(fixturesDir, name), "utf-8"));
}

function mockFetch(body: unknown) {
  const fetchFn = async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  return fetchFn as typeof fetch;
}

describe("real Commons responses", () => {
  it("maps a live photo search: all raster, with licence + stripped artist", async () => {
    const { images, total_count } = await searchImages(
      { query: "Socotra dragon tree", limit: 5 },
      { fetchFn: mockFetch(loadFixture("search-socotra.json")) },
    );
    expect(total_count).toBe(124);
    expect(images).toHaveLength(5);
    for (const img of images) {
      expect(img.mime).toBe("image/jpeg");
      expect(img.file_url).toMatch(/^https:\/\/upload\.wikimedia\.org\//);
      // Thumbnails are served from thumb.wikimedia.org (older files) or
      // upload.wikimedia.org — both are real Commons hosts.
      expect(img.thumbnail_url).toMatch(
        /^https:\/\/(upload|thumb)\.wikimedia\.org\//,
      );
      expect(img.license).toBeTruthy();
      expect(img.artist).toBeTruthy();
      expect(img.artist).not.toContain("<a");
      expect(img.attribution).toContain(img.title.replace(/^File:/, ""));
    }
    expect(images.map((i) => i.title)).toContain("File:Socotra dragon tree.JPG");
  });

  it("maps a live drawing search: all SVG", async () => {
    const { images } = await searchImages(
      { query: "tree", filetype: "svg", limit: 5 },
      { fetchFn: mockFetch(loadFixture("search-drawing.json")) },
    );
    expect(images).toHaveLength(5);
    for (const img of images) {
      expect(img.mime).toBe("image/svg+xml");
    }
  });

  it("maps a live single-file lookup with description + credit", async () => {
    const res = await getImageInfo("Socotra dragon tree.JPG", {
      fetchFn: mockFetch(loadFixture("file-socotra.json")),
    });
    expect(res.image.title).toBe("File:Socotra dragon tree.JPG");
    expect(res.image.mime).toBe("image/jpeg");
    expect(res.image.width).toBe(1245);
    expect(res.credit.license).toBe("CC BY-SA 4.0");
    expect(res.credit.attribution_required).toBe(true);
    expect(res.image.attribution).toContain("CC BY-SA 4.0");
    expect(res.image.attribution).not.toContain("<a");
  });
});
