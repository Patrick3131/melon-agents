import { z } from "zod";

export const country = z.string().trim().length(2).regex(/^[A-Za-z]{2}$/, "Use a two-letter country code").toUpperCase();

export const destination = z.strictObject({
  country: country.optional(),
  advertiser: z.string().trim().min(1).max(160),
  ad: z.string().trim().min(1).max(200),
  url: z.httpUrl(),
  offer: z.string().optional().describe("Original ad copy, offer, or discount terms"),
});

const domain = z.string().trim().min(1).max(253)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]+)\.?$/i,
    "Enter an advertiser domain, such as example.com")
  .meta({ format: "hostname" });

export function normalizeDomain(raw: string) {
  return raw.toLowerCase().replace(/\.$/, "").replace(/^www\.(?=[^.]+\.)/, "");
}

export const input = z.strictObject({
  domains: z.array(domain).min(1).describe("Advertiser domains"),
  country: country.optional().meta({ description: "Ad country code (default US)", examples: ["DE"] }),
}).meta({ title: "Advertiser domains" });
