import type { NativeWebTool } from "@melon/tool-providers/web";
import { z } from "zod";

import example from "./input.json";

export const exampleDomain = example.domains[0];
export const exampleAds = [
  { advertiser: "Field Supply", ad: "Spring collection", url: "https://example.invalid/catalog", body: "Spring collection includes the Trail bag at $28." },
  { advertiser: "Field Supply", ad: "Retired collection", url: "https://example.invalid/retired" },
  { advertiser: "North Studio", ad: "Members preview", url: "https://example.invalid/restricted" },
];

// These are synthetic source observations for the three reserved example URLs.
const pages: Record<string, { statusCode: number; title: string; text: string }> = {
  "https://example.invalid/catalog": { statusCode: 200, title: "Spring collection", text: "Spring collection. Trail bag, $28. Add to cart." },
  "https://example.invalid/retired": { statusCode: 410, title: "410 Gone", text: "This collection has been permanently removed." },
  "https://example.invalid/restricted": { statusCode: 403, title: "Members preview", text: "Sign in to see the members preview." },
};
const examplePage = (url: string) => Object.hasOwn(pages, url) ? pages[url] : undefined;

export function withExamplePages(destination: string, tools: NativeWebTool[]): NativeWebTool[] {
  if (!examplePage(destination)) return tools;
  const live = tools.find((tool) => tool.name === "inspect_page");
  const fixture = {
    name: "inspect_page",
    description: "Read a public page. The bundled example URLs return labeled synthetic observations.",
    inputSchema: live?.inputSchema ?? z.toJSONSchema(z.strictObject({ url: z.httpUrl(), screenshot: z.boolean().optional() })),
    async execute(input: Record<string, unknown>) {
      const url = z.httpUrl().parse(input.url);
      const page = examplePage(url);
      if (page) return { source: "bundled example fixture", ...page, finalUrl: url, fresh: true, navigationSucceeded: true };
      if (live) return live.execute(input);
      return { error: "No live page capture provider configured." };
    },
  };
  return [fixture, ...tools.filter((tool) => tool.name !== "inspect_page")];
}
