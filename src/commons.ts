/**
 * Wikimedia Commons API client.
 *
 * Keyless, over the official MediaWiki Action API on commons.wikimedia.org.
 * Patterns borrowed from iolab-mcp-collection `servers/wikimedia-mcp`
 * (MIT) and yanexr/wikimedia-image-search-mcp (MIT) — see THIRD_PARTY.md.
 * The thumbnail-composite idea from yanexr is intentionally NOT built here:
 * compositing images is not practical inside a Worker.
 */

import type { TtlCache } from "./cache.js";
import {
  parseRetryAfter,
  TransientError,
  withRetry,
  type Sleep,
} from "./retry.js";

export type ExtMetadataValue = {
  value?: string | number | boolean;
  source?: string;
  hidden?: string;
};

export type ExtMetadata = Record<string, ExtMetadataValue>;

export interface Attribution {
  artist?: string;
  credit?: string;
  license?: string;
  license_url?: string;
  usage_terms?: string;
  attribution_required?: boolean;
}

/**
 * Decode one HTML entity (`&...;`) to its character. Unknown entities are
 * left untouched so a bad value degrades to visible text, never a crash.
 */
function decodeEntity(entity: string): string {
  const NAMED: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    "#39": "'",
    nbsp: " ",
    mdash: "—",
    ndash: "–",
    hellip: "…",
    lsquo: "‘",
    rsquo: "’",
    ldquo: "“",
    rdquo: "”",
    copy: "©",
    reg: "®",
  };
  if (entity in NAMED) return NAMED[entity] as string;
  const decimal = /^#(\d+)$/.exec(entity);
  if (decimal) {
    const code = Number(decimal[1]);
    return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  }
  const hex = /^#x([0-9a-fA-F]+)$/.exec(entity);
  if (hex) {
    const code = parseInt(hex[1] as string, 16);
    return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  }
  return `&${entity};`;
}

/** Strip HTML tags from a string, decode its entities, and trim the result. */
export function stripInlineHtml(value: string): string {
  return value
    .replace(/<[^>]*>/g, "")
    .replace(
      /&(#\d+|#x[0-9a-fA-F]+|amp|lt|gt|quot|apos|#39|nbsp|mdash|ndash|hellip|lsquo|rsquo|ldquo|rdquo|copy|reg);/g,
      (_match, entity: string) => decodeEntity(entity),
    )
    .trim();
}

/**
 * Unwrap the `{ value, source, hidden }` envelope every `extmetadata` field
 * is wrapped in, and strip the HTML some of them carry.
 *
 * `Artist` is the reason the stripping is not optional: confirmed live it is
 * sometimes a plain name ("John Gerrard Keulemans") and sometimes a raw
 * anchor (`<a href="...">Alvesgaspar</a>`), so a caller that trusted the
 * field to be text would render markup into a citation.
 */
export function readAttribution(
  extmetadata: ExtMetadata | undefined,
): Attribution {
  const read = (key: string): string | undefined => {
    const raw = extmetadata?.[key]?.value;
    if (raw === undefined || raw === null) return undefined;
    const text = stripInlineHtml(String(raw));
    return text.length > 0 ? text : undefined;
  };

  const artist = read("Artist");
  const credit = read("Credit");
  const license = read("LicenseShortName");
  const licenseUrl = read("LicenseUrl");
  const usageTerms = read("UsageTerms");
  const attributionRequired = read("AttributionRequired");
  return {
    ...(artist !== undefined ? { artist } : {}),
    ...(credit !== undefined ? { credit } : {}),
    ...(license !== undefined ? { license } : {}),
    ...(licenseUrl !== undefined ? { license_url: licenseUrl } : {}),
    ...(usageTerms !== undefined ? { usage_terms: usageTerms } : {}),
    ...(attributionRequired !== undefined
      ? { attribution_required: attributionRequired.toLowerCase() === "true" }
      : {}),
  };
}

/** Display a file title without its `File:`/`Image:` prefix. */
export function displayTitle(title: string): string {
  return title.replace(/^(file|image):/i, "");
}

/**
 * Build a ready-to-paste attribution line for one file.
 * Format: `"Title" by Artist, License — file page URL`
 * (artist and license parts are omitted when unknown; `credit` is the
 * fallback author when `artist` is absent).
 */
export function buildAttributionLine(input: {
  title: string;
  artist?: string;
  credit?: string;
  license?: string;
  filePageUrl: string;
}): string {
  const title = displayTitle(input.title);
  const byline = input.artist ?? input.credit;
  let head = `"${title}"`;
  if (byline) head += ` by ${byline}`;
  if (input.license) head += `, ${input.license}`;
  return `${head} — ${input.filePageUrl}`;
}

// --- Commons search client --------------------------------------------------

export const DEFAULT_COMMONS_API = "https://commons.wikimedia.org/w/api.php";
export const DEFAULT_USER_AGENT =
  "image-search-mcp/0.1.0 (https://github.com/EngDawood/image-search-mcp)";

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 50;
const DEFAULT_THUMBNAIL_WIDTH = 640;
/** Keep extmetadata small: unfiltered it carries ~20 heavy fields per file. */
const EXTMETADATA_FILTER =
  "LicenseShortName|Artist|Credit|LicenseUrl|UsageTerms|AttributionRequired|ImageDescription";

/**
 * Which files a search returns. Default is raster photos — Dawood's
 * design-mcp-server already covers SVG via its Wikimedia provider.
 * - `photos`: `filetype:bitmap` at the API, then a client-side mime filter
 *   keeps only jpg/jpeg/png/webp/gif (bitmap also matches TIFF/BMP).
 * - `svg`: `filetype:drawing` at the API, then filtered to image/svg+xml.
 * - `all`: no filetype filter, no mime filter.
 */
export type FiletypeFilter = "photos" | "svg" | "all";

/** Mimes a `photos` search may return (spec: jpg/jpeg/png/webp/gif). */
const PHOTO_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const SVG_MIME = "image/svg+xml";

function mimeAllowed(
  mime: string | null,
  filetype: FiletypeFilter,
): boolean {
  if (filetype === "all") return true;
  // Unknown mime (no imageinfo) — keep the result with null fields rather
  // than hiding it; only a *known* non-matching mime is dropped.
  if (mime === null) return true;
  if (filetype === "svg") return mime === SVG_MIME;
  return PHOTO_MIMES.has(mime);
}

export interface SearchOptions {
  query: string;
  limit?: number;
  offset?: number;
  filetype?: FiletypeFilter;
  thumbnailWidth?: number;
}

export interface CommonsDeps {
  fetchFn?: typeof fetch;
  apiBase?: string;
  userAgent?: string;
  /** Successful search results, keyed by request URL. Omit for no caching. */
  searchCache?: SearchCache;
  /** Wait between retries; injected by tests. */
  sleep?: Sleep;
}

export interface SearchResults {
  images: ImageResult[];
  total_count: number;
}

export type SearchCache = TtlCache<SearchResults>;

export interface ImageResult {
  title: string;
  /** File page on Commons. Always present — falls back to a constructed wiki URL. */
  file_page_url: string;
  /** Original file URL; null when the API returned no imageinfo. */
  file_url: string | null;
  /** 640px thumbnail URL; null when the API returned no imageinfo. */
  thumbnail_url: string | null;
  pageid?: number;
  description_url?: string;
  width: number | null;
  height: number | null;
  size_bytes?: number;
  mime: string | null;
  license: string | null;
  artist: string | null;
  credit: string | null;
  /** Ready-to-paste attribution line for reuse. */
  attribution: string;
}

interface CommonsImageInfo {
  url?: string;
  descriptionurl?: string;
  thumburl?: string;
  thumbwidth?: number;
  thumbheight?: number;
  size?: number;
  width?: number;
  height?: number;
  mime?: string;
  extmetadata?: ExtMetadata;
}

interface CommonsPage {
  pageid?: number;
  title: string;
  index?: number;
  missing?: boolean | string;
  invalid?: boolean | string;
  imageinfo?: CommonsImageInfo[];
}

function filetypePrefix(filetype: FiletypeFilter): string | undefined {
  if (filetype === "svg") return "filetype:drawing";
  if (filetype === "all") return undefined;
  return "filetype:bitmap";
}

export function buildSearchUrl(
  opts: SearchOptions,
  deps: CommonsDeps = {},
): string {
  const query = opts.query.trim();
  if (!query) throw new Error("query must not be empty");
  const limit = Math.min(Math.max(opts.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const offset = Math.max(opts.offset ?? 0, 0);
  const prefix = filetypePrefix(opts.filetype ?? "photos");
  const gsrsearch = prefix ? `${prefix} ${query}` : query;

  const url = new URL(deps.apiBase ?? DEFAULT_COMMONS_API);
  url.searchParams.set("action", "query");
  url.searchParams.set("format", "json");
  url.searchParams.set("formatversion", "2");
  // Wikimedia etiquette: back off when replica lag exceeds 5s (maxlag
  // errors are retried below, honouring Retry-After).
  url.searchParams.set("maxlag", "5");
  url.searchParams.set("generator", "search");
  url.searchParams.set("gsrsearch", gsrsearch);
  // Namespace 6 is File:. Without it a media search returns Commons project pages too.
  url.searchParams.set("gsrnamespace", "6");
  url.searchParams.set("gsrlimit", String(limit));
  url.searchParams.set("gsroffset", String(offset));
  url.searchParams.set("gsrinfo", "totalhits");
  url.searchParams.set("prop", "imageinfo");
  url.searchParams.set("iiprop", "url|size|mime|extmetadata");
  url.searchParams.set("iiextmetadatafilter", EXTMETADATA_FILTER);
  url.searchParams.set(
    "iiurlwidth",
    String(opts.thumbnailWidth ?? DEFAULT_THUMBNAIL_WIDTH),
  );
  return url.toString();
}

/** MediaWiki error codes, sent with HTTP 200, that mean "try again shortly". */
const TRANSIENT_CODES = new Set([
  "cirrussearch-too-busy-error",
  "ratelimited",
  // Replica lag over our maxlag=5 — MediaWiki sends this with HTTP 200
  // (or 503) plus Retry-After; wait and try again.
  "maxlag",
]);

function queryCommons<T>(url: string, deps: CommonsDeps): Promise<T> {
  return withRetry(() => queryCommonsOnce<T>(url, deps), deps.sleep);
}

async function queryCommonsOnce<T>(
  url: string,
  deps: CommonsDeps,
): Promise<T> {
  const fetchFn = deps.fetchFn ?? globalThis.fetch;
  const signal =
    typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(20_000)
      : undefined;
  const res = await fetchFn(url, {
    headers: {
      "User-Agent": deps.userAgent ?? DEFAULT_USER_AGENT,
      Accept: "application/json",
    },
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    const message = `Commons API request failed: ${res.status} ${res.statusText}`;
    if (res.status === 429 || res.status === 503) {
      throw new TransientError(
        message,
        parseRetryAfter(res.headers.get("Retry-After")),
      );
    }
    throw new Error(message);
  }
  const body: unknown = await res.json();
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new Error("Commons API returned an unexpected response shape");
  }
  // A 200 can still carry a MediaWiki error envelope — never treat it as
  // a successful empty result (search would silently return [] and a
  // get would misreport "File not found").
  const err = (body as { error?: { code?: unknown; info?: unknown } }).error;
  if (err !== undefined) {
    const code = typeof err.code === "string" ? err.code : "unknown";
    const info = typeof err.info === "string" ? `: ${err.info}` : "";
    const message = `Commons API error: ${code}${info}`;
    if (TRANSIENT_CODES.has(code)) {
      throw new TransientError(
        message,
        parseRetryAfter(res.headers.get("Retry-After")),
      );
    }
    throw new Error(message);
  }
  return body as T;
}

/** Map one Commons API page to the public image shape. */
export function mapImage(page: CommonsPage): ImageResult {
  const info = page.imageinfo?.[0] ?? {};
  const credit = readAttribution(info.extmetadata);
  const filePageUrl =
    info.descriptionurl ??
    `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title)}`;
  // The spec'd fields are always present (null when the API gave nothing)
  // so callers can rely on the shape without undefined checks.
  return {
    title: page.title,
    file_page_url: filePageUrl,
    file_url: info.url ?? null,
    thumbnail_url: info.thumburl ?? null,
    ...(page.pageid !== undefined ? { pageid: page.pageid } : {}),
    ...(info.descriptionurl !== undefined
      ? { description_url: info.descriptionurl }
      : {}),
    width: info.width ?? null,
    height: info.height ?? null,
    ...(info.size !== undefined ? { size_bytes: info.size } : {}),
    mime: info.mime ?? null,
    license: credit.license ?? null,
    artist: credit.artist ?? null,
    credit: credit.credit ?? null,
    attribution: buildAttributionLine({
      title: page.title,
      artist: credit.artist,
      credit: credit.credit,
      license: credit.license,
      filePageUrl,
    }),
  };
}

export async function searchImages(
  opts: SearchOptions,
  deps: CommonsDeps = {},
): Promise<SearchResults> {
  const url = buildSearchUrl(opts, deps);
  // The URL carries every option that affects the result, filetype included.
  const cached = deps.searchCache?.get(url);
  if (cached) return cached;
  const body = await queryCommons<{
    query?: {
      searchinfo?: { totalhits?: number };
      pages?: CommonsPage[];
    };
  }>(url, deps);
  const pages = body.query?.pages ?? [];
  // `generator=` returns pages in an arbitrary order with the relevance rank
  // in `index`; restore it so paging yields a consistent sequence.
  const ordered = [...pages].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const filetype = opts.filetype ?? "photos";
  // Mime filter: `filetype:bitmap` also matches TIFF/BMP, `filetype:drawing`
  // also matches other vector art — keep only what the spec promises.
  // Note: total_count is the API total *before* this filter.
  const images = ordered
    .map(mapImage)
    .filter((img) => mimeAllowed(img.mime, filetype));
  const results = {
    images,
    total_count: body.query?.searchinfo?.totalhits ?? 0,
  };
  deps.searchCache?.set(url, results);
  return results;
}

// --- Single-file info -------------------------------------------------------

/** Normalise a caller-supplied file name to the `File:`-prefixed title the API expects. */
export function normaliseFileTitle(title: string): string {
  const trimmed = title.trim();
  return /^(file|image):/i.test(trimmed) ? trimmed : `File:${trimmed}`;
}

export function buildFileUrl(
  title: string,
  deps: CommonsDeps = {},
  thumbnailWidth: number = DEFAULT_THUMBNAIL_WIDTH,
): string {
  const normalised = normaliseFileTitle(title);
  if (normalised === "File:") {
    throw new Error("title must not be empty");
  }
  const url = new URL(deps.apiBase ?? DEFAULT_COMMONS_API);
  url.searchParams.set("action", "query");
  url.searchParams.set("format", "json");
  url.searchParams.set("formatversion", "2");
  // Wikimedia etiquette: back off when replica lag exceeds 5s (maxlag
  // errors are retried below, honouring Retry-After).
  url.searchParams.set("maxlag", "5");
  url.searchParams.set("prop", "imageinfo");
  url.searchParams.set("titles", normalised);
  url.searchParams.set("iiprop", "url|size|mime|extmetadata");
  url.searchParams.set("iiextmetadatafilter", EXTMETADATA_FILTER);
  url.searchParams.set("iiurlwidth", String(thumbnailWidth));
  return url.toString();
}

export interface ImageDetail {
  image: ImageResult;
  /** Plain-text description from the file's ImageDescription field. */
  description?: string;
  /** Full attribution block (artist, credit, licence, terms). */
  credit: Attribution;
}

export async function getImageInfo(
  title: string,
  deps: CommonsDeps = {},
  thumbnailWidth: number = DEFAULT_THUMBNAIL_WIDTH,
): Promise<ImageDetail> {
  const normalised = normaliseFileTitle(title);
  const url = buildFileUrl(normalised, deps, thumbnailWidth);
  const body = await queryCommons<{
    query?: { pages?: CommonsPage[] };
  }>(url, deps);
  const page = body.query?.pages?.[0];
  if (!page || page.missing || page.invalid || !page.imageinfo?.[0]) {
    throw new Error(`File not found: ${normalised}`);
  }
  const info = page.imageinfo[0];
  const credit = readAttribution(info.extmetadata);
  // ImageDescription is free-form HTML written by uploaders — strip it like
  // the credit fields.
  const rawDescription = info.extmetadata?.["ImageDescription"]?.value;
  const description =
    rawDescription === undefined
      ? undefined
      : stripInlineHtml(String(rawDescription)) || undefined;
  return { image: mapImage(page), description, credit };
}
