import { describe, it, expect } from "vitest";
import {
  stripInlineHtml,
  readAttribution,
  buildAttributionLine,
  buildSearchUrl,
  searchImages,
  getImageInfo,
  type ExtMetadata,
} from "../src/commons.js";

// --- Slice 2 fixtures -------------------------------------------------------

const socotraPage = {
  pageid: 123,
  title: "File:Socotra dragon tree.jpg",
  index: 2,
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
        Artist: {
          value:
            '<a href="//commons.wikimedia.org/wiki/User:Alvesgaspar">Alvesgaspar</a>',
        },
        LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0/" },
        AttributionRequired: { value: "true" },
      },
    },
  ],
};

const dracaenaPage = {
  pageid: 122,
  title: "File:Dracaena cinnabari.jpg",
  index: 1,
  imageinfo: [
    {
      url: "https://upload.wikimedia.org/wikipedia/commons/3/4/Dracaena_cinnabari.jpg",
      descriptionurl:
        "https://commons.wikimedia.org/wiki/File:Dracaena_cinnabari.jpg",
      thumburl:
        "https://upload.wikimedia.org/wikipedia/commons/thumb/3/4/Dracaena_cinnabari.jpg/640px-Dracaena_cinnabari.jpg",
      thumbwidth: 640,
      thumbheight: 480,
      size: 765432,
      width: 4000,
      height: 3000,
      mime: "image/jpeg",
      extmetadata: {
        LicenseShortName: { value: "CC BY 2.0" },
        Artist: { value: "John Gerrard Keulemans" },
      },
    },
  ],
};

/** Mock fetch that records the request and answers with `body`. */
function mockFetch(body: unknown, status = 200) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetchFn: fetchFn as typeof fetch, calls };
}

describe("buildSearchUrl", () => {
  it("builds a photo search: filetype:bitmap prefix, namespace 6, imageinfo", () => {
    const url = new URL(
      buildSearchUrl({ query: "Socotra dragon tree" }),
    );
    expect(url.origin + url.pathname).toBe(
      "https://commons.wikimedia.org/w/api.php",
    );
    expect(url.searchParams.get("action")).toBe("query");
    expect(url.searchParams.get("format")).toBe("json");
    expect(url.searchParams.get("formatversion")).toBe("2");
    expect(url.searchParams.get("generator")).toBe("search");
    expect(url.searchParams.get("gsrsearch")).toBe(
      "filetype:bitmap Socotra dragon tree",
    );
    expect(url.searchParams.get("gsrnamespace")).toBe("6");
    expect(url.searchParams.get("gsrlimit")).toBe("12");
    expect(url.searchParams.get("gsroffset")).toBe("0");
    expect(url.searchParams.get("gsrinfo")).toBe("totalhits");
    expect(url.searchParams.get("prop")).toBe("imageinfo");
    expect(url.searchParams.get("iiprop")).toBe("url|size|mime|extmetadata");
    expect(url.searchParams.get("iiurlwidth")).toBe("640");
    expect(url.searchParams.get("iiextmetadatafilter")).toContain(
      "LicenseShortName",
    );
  });

  it("uses filetype:drawing for svg and no prefix for all", () => {
    expect(
      new URL(buildSearchUrl({ query: "tree", filetype: "svg" })).searchParams.get(
        "gsrsearch",
      ),
    ).toBe("filetype:drawing tree");
    expect(
      new URL(buildSearchUrl({ query: "tree", filetype: "all" })).searchParams.get(
        "gsrsearch",
      ),
    ).toBe("tree");
  });

  it("clamps limit to 50 and honours offset", () => {
    const p = new URL(buildSearchUrl({ query: "x", limit: 100, offset: 25 }))
      .searchParams;
    expect(p.get("gsrlimit")).toBe("50");
    expect(p.get("gsroffset")).toBe("25");
  });
});

describe("searchImages", () => {
  it("maps results with full fields and restores relevance order by index", async () => {
    const { fetchFn, calls } = mockFetch({
      query: { searchinfo: { totalhits: 2 }, pages: [socotraPage, dracaenaPage] },
    });
    const { images, total_count } = await searchImages(
      { query: "Socotra dragon tree" },
      { fetchFn },
    );
    expect(total_count).toBe(2);
    // Pages arrive index 2 then 1; results must come back 1 then 2.
    expect(images.map((i) => i.title)).toEqual([
      "File:Dracaena cinnabari.jpg",
      "File:Socotra dragon tree.jpg",
    ]);
    const first = images[1];
    expect(first).toBeDefined();
    expect(first).toMatchObject({
      title: "File:Socotra dragon tree.jpg",
      pageid: 123,
      mime: "image/jpeg",
      width: 8256,
      height: 5504,
      size_bytes: 1234567,
      license: "CC BY-SA 4.0",
      artist: "Alvesgaspar",
      file_url:
        "https://upload.wikimedia.org/wikipedia/commons/1/2/Socotra_dragon_tree.jpg",
      thumbnail_url:
        "https://upload.wikimedia.org/wikipedia/commons/thumb/1/2/Socotra_dragon_tree.jpg/640px-Socotra_dragon_tree.jpg",
      description_url:
        "https://commons.wikimedia.org/wiki/File:Socotra_dragon_tree.jpg",
    });
    expect(first!.attribution).toBe(
      `"Socotra dragon tree.jpg" by Alvesgaspar, CC BY-SA 4.0 — https://commons.wikimedia.org/wiki/File:Socotra_dragon_tree.jpg`,
    );
    // Descriptive User-Agent + JSON accept header on every call.
    const call = calls[0];
    expect(call).toBeDefined();
    expect(call!.init?.headers).toMatchObject({
      "User-Agent": expect.stringContaining("image-search-mcp/"),
      Accept: "application/json",
    });
  });

  it("returns an empty list when nothing matches", async () => {
    const { fetchFn } = mockFetch({ query: { searchinfo: { totalhits: 0 } } });
    const res = await searchImages({ query: "zzz-no-such-photo" }, { fetchFn });
    expect(res).toEqual({ images: [], total_count: 0 });
  });

  it("throws a clear error on a non-200 response, never a crash", async () => {
    const { fetchFn } = mockFetch({ error: "boom" }, 503);
    await expect(
      searchImages({ query: "tree" }, { fetchFn, sleep: async () => {} }),
    ).rejects.toThrow(/Commons API request failed: 503/);
  });

  it("throws on an empty query", async () => {
    const { fetchFn } = mockFetch({});
    await expect(searchImages({ query: "   " }, { fetchFn })).rejects.toThrow(
      /query must not be empty/,
    );
  });

  it("keeps every spec'd field present (null when unknown) even with no imageinfo", async () => {
    const { fetchFn } = mockFetch({
      query: {
        searchinfo: { totalhits: 1 },
        pages: [{ pageid: 9, title: "File:Bare.jpg", index: 0 }],
      },
    });
    const { images } = await searchImages({ query: "bare" }, { fetchFn });
    expect(images).toHaveLength(1);
    expect(images[0]).toEqual({
      title: "File:Bare.jpg",
      file_page_url: "https://commons.wikimedia.org/wiki/File%3ABare.jpg",
      file_url: null,
      thumbnail_url: null,
      pageid: 9,
      width: null,
      height: null,
      mime: null,
      license: null,
      artist: null,
      credit: null,
      attribution:
        '"Bare.jpg" — https://commons.wikimedia.org/wiki/File%3ABare.jpg',
    });
  });

  it("filters mimes to the spec'd set: photos drops TIFF, svg drops PNG", async () => {
    const tiffPage = {
      ...socotraPage,
      title: "File:Scan.tiff",
      index: 0,
      imageinfo: [{ ...socotraPage.imageinfo[0], mime: "image/tiff" }],
    };
    const pngPage = {
      ...dracaenaPage,
      title: "File:Diagram.png",
      index: 1,
      imageinfo: [{ ...dracaenaPage.imageinfo[0], mime: "image/png" }],
    };
    const svgPage = {
      ...dracaenaPage,
      title: "File:Icon.svg",
      index: 2,
      imageinfo: [{ ...dracaenaPage.imageinfo[0], mime: "image/svg+xml" }],
    };
    const body = {
      query: {
        searchinfo: { totalhits: 3 },
        pages: [tiffPage, pngPage, svgPage],
      },
    };
    const { fetchFn } = mockFetch(body);
    const photos = await searchImages(
      { query: "x", filetype: "photos" },
      { fetchFn },
    );
    expect(photos.images.map((i) => i.title)).toEqual(["File:Diagram.png"]);
    const svg = await searchImages(
      { query: "x", filetype: "svg" },
      { fetchFn },
    );
    expect(svg.images.map((i) => i.title)).toEqual(["File:Icon.svg"]);
    const all = await searchImages(
      { query: "x", filetype: "all" },
      { fetchFn },
    );
    expect(all.images).toHaveLength(3);
  });

  it("throws a clear error on a 200 carrying a MediaWiki error envelope", async () => {
    const { fetchFn } = mockFetch({
      error: { code: "badvalue", info: "Unrecognized value for parameter" },
    });
    await expect(searchImages({ query: "tree" }, { fetchFn })).rejects.toThrow(
      /Commons API error: badvalue: Unrecognized value for parameter/,
    );
  });

  it("throws on a non-object JSON body", async () => {
    const { fetchFn } = mockFetch("oops");
    await expect(searchImages({ query: "tree" }, { fetchFn })).rejects.toThrow(
      /unexpected response shape/,
    );
  });
});

// --- Slice 3: getImageInfo --------------------------------------------------

describe("getImageInfo", () => {
  const filePage = {
    pageid: 123,
    title: "File:Socotra dragon tree.jpg",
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
          Credit: { value: "Photo: Alvesgaspar" },
          LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0/" },
          UsageTerms: { value: "Free to use" },
          AttributionRequired: { value: "true" },
          ImageDescription: {
            value: "<p>A dragon blood tree on <b>Socotra</b>.</p>",
          },
        },
      },
    ],
  };

  it("fetches one file by title and returns full info + description", async () => {
    const { fetchFn, calls } = mockFetch({ query: { pages: [filePage] } });
    const res = await getImageInfo("Socotra dragon tree.jpg", { fetchFn });
    const url = new URL(calls[0]!.url);
    expect(url.searchParams.get("action")).toBe("query");
    expect(url.searchParams.get("prop")).toBe("imageinfo");
    expect(url.searchParams.get("titles")).toBe("File:Socotra dragon tree.jpg");
    expect(url.searchParams.get("generator")).toBeNull();
    expect(res.image.title).toBe("File:Socotra dragon tree.jpg");
    expect(res.image.mime).toBe("image/jpeg");
    expect(res.description).toBe("A dragon blood tree on Socotra.");
    expect(res.credit).toEqual({
      artist: "Alvesgaspar",
      credit: "Photo: Alvesgaspar",
      license: "CC BY-SA 4.0",
      license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
      usage_terms: "Free to use",
      attribution_required: true,
    });
    expect(res.image.attribution).toContain("Alvesgaspar");
  });

  it("accepts a title that already has the File: prefix", async () => {
    const { fetchFn, calls } = mockFetch({ query: { pages: [filePage] } });
    await getImageInfo("File:Socotra dragon tree.jpg", { fetchFn });
    expect(new URL(calls[0]!.url).searchParams.get("titles")).toBe(
      "File:Socotra dragon tree.jpg",
    );
  });

  it("throws a clear error for a missing file", async () => {
    const { fetchFn } = mockFetch({
      query: {
        pages: [
          { title: "File:No such file.jpg", missing: "", ns: 6 },
        ],
      },
    });
    await expect(
      getImageInfo("No such file.jpg", { fetchFn }),
    ).rejects.toThrow(/File not found: File:No such file\.jpg/);
  });

  it("throws a clear error for an invalid title", async () => {
    const { fetchFn } = mockFetch({
      query: { pages: [{ title: "File:|bad", invalid: true }] },
    });
    await expect(getImageInfo("|bad", { fetchFn })).rejects.toThrow(
      /File not found/,
    );
  });

  it("throws a clear error on a non-200 response", async () => {
    const { fetchFn } = mockFetch({}, 500);
    await expect(getImageInfo("X.jpg", { fetchFn })).rejects.toThrow(
      /Commons API request failed: 500/,
    );
  });
});


// Slice 1: pure attribution helpers. Fixtures are hand-written to mirror
// real Commons extmetadata shapes (Artist is sometimes a plain name,
// sometimes a raw HTML anchor).

describe("stripInlineHtml", () => {
  it("leaves plain text untouched", () => {
    expect(stripInlineHtml("Alvesgaspar")).toBe("Alvesgaspar");
  });

  it("strips an anchor tag but keeps its text", () => {
    expect(
      stripInlineHtml(
        '<a href="//commons.wikimedia.org/wiki/User:Alvesgaspar" title="User:Alvesgaspar">Alvesgaspar</a>',
      ),
    ).toBe("Alvesgaspar");
  });

  it("strips nested tags and collapses the result", () => {
    expect(stripInlineHtml("<p>A dragon blood tree on <b>Socotra</b>.</p>")).toBe(
      "A dragon blood tree on Socotra.",
    );
  });

  it("returns empty string for empty/whitespace input", () => {
    expect(stripInlineHtml("")).toBe("");
    expect(stripInlineHtml("   ")).toBe("");
  });

  it("decodes numeric, hex and named entities", () => {
    expect(stripInlineHtml("A&#8212;B")).toBe("A—B");
    expect(stripInlineHtml("A&#x2014;B")).toBe("A—B");
    expect(stripInlineHtml("A&nbsp;B")).toBe("A B");
    expect(stripInlineHtml("A&mdash;B&ndash;C&hellip;")).toBe("A—B–C…");
    expect(stripInlineHtml("&ldquo;quoted&rdquo;")).toBe("“quoted”");
  });

  it("leaves unknown entities untouched", () => {
    expect(stripInlineHtml("A&bogus;B")).toBe("A&bogus;B");
  });
});

describe("readAttribution", () => {
  const full: ExtMetadata = {
    LicenseShortName: { value: "CC BY-SA 4.0" },
    Artist: { value: "Alvesgaspar" },
    Credit: { value: "NASA/JPL" },
    LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0/" },
    UsageTerms: { value: "Free to use" },
    AttributionRequired: { value: "true" },
    ImageDescription: { value: "<p>A dragon blood tree.</p>" },
  };

  it("reads every field from a full extmetadata block", () => {
    expect(readAttribution(full)).toEqual({
      artist: "Alvesgaspar",
      credit: "NASA/JPL",
      license: "CC BY-SA 4.0",
      license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
      usage_terms: "Free to use",
      attribution_required: true,
    });
  });

  it("strips HTML from the Artist anchor", () => {
    expect(
      readAttribution({
        Artist: {
          value:
            '<a href="//commons.wikimedia.org/wiki/User:Alvesgaspar">Alvesgaspar</a>',
        },
      }),
    ).toEqual({ artist: "Alvesgaspar" });
  });

  it("parses AttributionRequired=false as false", () => {
    expect(readAttribution({ AttributionRequired: { value: "false" } })).toEqual({
      attribution_required: false,
    });
  });

  it("omits fields that are absent or empty", () => {
    expect(readAttribution(undefined)).toEqual({});
    expect(readAttribution({ Artist: { value: "   " } })).toEqual({});
    expect(readAttribution({ Artist: { value: "" } })).toEqual({});
  });
});

describe("buildAttributionLine", () => {
  const page = "https://commons.wikimedia.org/wiki/File:Socotra_dragon_tree.jpg";

  it("combines title, artist, license and page URL", () => {
    expect(
      buildAttributionLine({
        title: "File:Socotra dragon tree.jpg",
        artist: "Alvesgaspar",
        license: "CC BY-SA 4.0",
        filePageUrl: page,
      }),
    ).toBe(`"Socotra dragon tree.jpg" by Alvesgaspar, CC BY-SA 4.0 — ${page}`);
  });

  it("works without an artist", () => {
    expect(
      buildAttributionLine({
        title: "File:X.jpg",
        license: "CC0",
        filePageUrl: page,
      }),
    ).toBe(`"X.jpg", CC0 — ${page}`);
  });

  it("falls back to credit when the artist is absent", () => {
    expect(
      buildAttributionLine({
        title: "File:X.jpg",
        credit: "Photo: NASA/JPL",
        license: "CC0",
        filePageUrl: page,
      }),
    ).toBe(`"X.jpg" by Photo: NASA/JPL, CC0 — ${page}`);
  });

  it("works with neither artist nor license", () => {
    expect(
      buildAttributionLine({ title: "File:X.jpg", filePageUrl: page }),
    ).toBe(`"X.jpg" — ${page}`);
  });

  it("strips the File: prefix from the displayed title", () => {
    expect(
      buildAttributionLine({
        title: "File:Socotra dragon tree.jpg",
        filePageUrl: page,
      }),
    ).toBe(`"Socotra dragon tree.jpg" — ${page}`);
  });
});
