import { z } from "zod";
import { country, destination } from "./input";

export const adReference = z.object({
  advertiser: z.string(),
  ad: z.string(),
  adId: z.string(),
  adLibraryUrl: z.url(),
  cardIndex: z.number().int().nonnegative().nullable(),
  creative: z.object({ ad: z.json(), card: z.json().optional() }).optional(),
  source: z.enum(["provider click field", "model reading of creative"]).optional(),
  activeAtDiscovery: z.boolean().nullable().optional(),
  reconfirmed: z.boolean().optional(),
  reconfirmedCardIndex: z.number().int().nonnegative().nullable().optional(),
});

export const discoveredDestination = destination.extend({
  domain: z.string(),
  references: z.array(adReference).min(1),
});

export const discoveryCoverage = z.object({
  domain: z.string(),
  country: country.optional(),
  status: z.enum(["discovered", "unresolved", "error"]),
  provider: z.string().nullable(),
  observedAt: z.string(),
  receiptId: z.string().nullable(),
  activeAdIds: z.array(z.string()).optional(),
  inactiveAds: z.number().int().nonnegative().optional(),
  adsReturned: z.number().int().nonnegative(),
  adsWithoutDestination: z.number().int().nonnegative(),
  missingCardUrls: z.number().int().nonnegative(),
  truncated: z.boolean(),
  partial: z.boolean(),
  complete: z.boolean().nullable(),
  reasons: z.array(z.string()),
  destinationsSelected: z.number().int().nonnegative(),
  destinationsExcluded: z.number().int().nonnegative().default(0),
  pages: z.array(z.json()).optional(),
  gaps: z.array(z.object({ adId: z.string().nullable(), reason: z.string() })).optional(),
});

export const coverage = discoveryCoverage.extend({
  healthy: z.number().int().nonnegative(),
  confirmedBroken: z.number().int().nonnegative(),
  unverified: z.number().int().nonnegative(),
  destinationsFailed: z.number().int().nonnegative().optional(),
  destinationsPending: z.number().int().nonnegative().optional(),
  destinationsChecked: z.number().int().nonnegative(),
});
