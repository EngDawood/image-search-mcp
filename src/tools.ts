/**
 * The two MCP tools, wired onto the Commons client.
 *
 * `wikimedia_search_images` defaults to raster photos — Dawood's
 * design-mcp-server already covers SVG via its Wikimedia provider, so SVG
 * is opt-in here (`filetype: "svg"`) rather than the default.
 */
import {
  searchImages,
  getImageInfo,
  type CommonsDeps,
  type FiletypeFilter,
} from "./commons.js";
import type { Tool, ToolContext } from "./mcp-server.js";

export const SERVER_INFO = { name: "image-search-mcp", version: "0.1.0" };

function stringArg(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${name} must not be empty`);
  }
  return value;
}

function intArg(
  args: Record<string, unknown>,
  name: string,
  fallback: number,
): number {
  const value = args[name];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`${name} must be an integer`);
  }
  return value;
}

function filetypeArg(args: Record<string, unknown>): FiletypeFilter {
  const value = args["filetype"];
  if (value === undefined) return "photos";
  if (value === "photos" || value === "svg" || value === "all") return value;
  throw new Error('filetype must be one of "photos", "svg", "all"');
}

function depsFrom(ctx: ToolContext): CommonsDeps {
  const env = ctx.env;
  return {
    fetchFn: ctx.fetchFn,
    searchCache: ctx.searchCache,
    sleep: ctx.sleep,
    apiBase:
      typeof env["COMMONS_API"] === "string" ? env["COMMONS_API"] : undefined,
    userAgent:
      typeof env["USER_AGENT"] === "string" ? env["USER_AGENT"] : undefined,
  };
}

export function buildTools(): Tool[] {
  return [
    {
      name: "wikimedia_search_images",
      description:
        "Search Wikimedia Commons for freely-licensed photos (raster images: jpg, png, webp, gif). Each result carries the file URL, a thumbnail, dimensions, licence, author, and a ready attribution line. SVG icons are excluded by default — use filetype \"svg\" for vector art, or \"all\" for everything.",
      inputSchema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description:
              "What the photos should depict, e.g. 'Socotra dragon tree'.",
          },
          limit: {
            type: "integer",
            description: "Results per page, default 12, max 50.",
            default: 12,
          },
          offset: {
            type: "integer",
            description: "Results to skip for paging, default 0.",
            default: 0,
          },
          filetype: {
            type: "string",
            enum: ["photos", "svg", "all"],
            description: 'Default "photos" (raster images only).',
            default: "photos",
          },
        },
        required: ["query"],
      },
      handler: async (args, ctx) => {
        const query = stringArg(args, "query");
        const limit = intArg(args, "limit", 12);
        const offset = intArg(args, "offset", 0);
        const filetype = filetypeArg(args);
        const { images, total_count } = await searchImages(
          { query, limit, offset, filetype },
          depsFrom(ctx),
        );
        // Step paging by the requested limit, not the returned count: the
        // mime filter can drop items, so images.length may be < limit.
        const has_more = offset + limit < total_count;
        return {
          images,
          total_count,
          has_more,
          next_offset: has_more ? offset + limit : null,
        };
      },
    },
    {
      name: "wikimedia_get_image",
      description:
        "Full info for one Wikimedia Commons file by title (with or without the 'File:' prefix): URLs, dimensions, description, and the complete attribution block (artist, credit, licence, usage terms).",
      inputSchema: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description: "File name, e.g. 'Socotra dragon tree.jpg'.",
          },
          thumbnail_width: {
            type: "integer",
            description: "Requested thumbnail width in pixels, default 640.",
            default: 640,
          },
        },
        required: ["title"],
      },
      handler: async (args, ctx) => {
        const title = stringArg(args, "title");
        const thumbnailWidth = intArg(args, "thumbnail_width", 640);
        const detail = await getImageInfo(title, depsFrom(ctx), thumbnailWidth);
        return {
          ...detail,
          notice:
            detail.credit.attribution_required === true
              ? `Reuse of this file requires attribution: credit ${detail.credit.artist ?? detail.credit.credit ?? "the author named on the file page"} under ${detail.credit.license ?? "its stated licence"}.`
              : "",
        };
      },
    },
  ];
}
