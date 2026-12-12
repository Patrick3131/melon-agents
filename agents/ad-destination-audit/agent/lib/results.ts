import { failedReview } from "../../contracts/audit-result";
import type { Json } from "@melon/agent-contract";
import { type AdDiscovery } from "@melon/tool-providers/ad-library";
import type { z } from "zod";
import { discoveryCoverage } from "../../contracts/discovery";
import { finding } from "../../contracts/finding";

type Finding = z.infer<typeof finding>;
type Counts = { healthy: number; confirmedBroken: number; unverified: number };
const emptyCounts = (): Counts => ({ healthy: 0, confirmedBroken: 0, unverified: 0 });

export function recheckReferences(refs: NonNullable<Finding["references"]>, url: string, refresh: AdDiscovery) {
  const positions = new Map<string, Set<number | null>>();
  for (const ad of refresh.destinations) {
    if (ad.active !== true || ad.url !== url) continue;
    if (!positions.has(ad.adId)) positions.set(ad.adId, new Set());
    positions.get(ad.adId)!.add(ad.cardIndex);
  }
  // Reserve exact positions first when several cards share the same click URL.
  const exact = refs.map((ref) => positions.get(ref.adId)?.delete(ref.cardIndex) ? ref.cardIndex : undefined);
  return refs.map((ref, i) => {
    let position = exact[i];
    if (position === undefined && ref.cardIndex !== null) {
      const available = positions.get(ref.adId);
      for (const candidate of available ?? []) {
        if (candidate === null) continue;
        position = candidate;
        available!.delete(candidate);
        break;
      }
    }
    return position === undefined ? { ...ref, reconfirmed: false }
      : { ...ref, reconfirmed: true, reconfirmedCardIndex: position };
  });
}

// Exact click URLs include variants. A second domain has its own inventory.
export function auditItemKey(value: Json): string {
  if (value && typeof value === "object") {
    if ("coverage" in value) {
      const row = value.coverage;
      if (row && typeof row === "object" && "domain" in row)
        return JSON.stringify(["coverage", row.domain]);
    }
    const row = "failedReview" in value ? value.failedReview : value;
    if (row && typeof row === "object" && "url" in row && typeof row.url === "string")
      return JSON.stringify(["destination", "domain" in row ? row.domain : null, row.url]);
  }
  throw new Error("Missing audit item identity.");
}

export function finishAudit(results: Json[]) {
  const identities = new Set<string>();
  const failures: z.infer<typeof failedReview>[] = [];
  const groups = new Map<string, Finding[]>();
  const summaries: z.infer<typeof discoveryCoverage>[] = [];
  const byDomain = new Map<string, Counts>();
  for (const result of results) {
    const key = auditItemKey(result);
    if (identities.has(key)) throw new Error("Duplicate audit result for the same destination or inventory.");
    identities.add(key);
    if (result && typeof result === "object" && "coverage" in result) {
      summaries.push(discoveryCoverage.parse(result.coverage));
      continue;
    }
    if (result && typeof result === "object" && "failedReview" in result) {
      failures.push(failedReview.parse(result.failedReview));
      continue;
    }
    const row = finding.parse(result);
    if (!groups.has(row.advertiser)) groups.set(row.advertiser, []);
    groups.get(row.advertiser)!.push(row);
    if (row.domain) {
      const counts = byDomain.get(row.domain) ?? emptyCounts();
      counts[row.status === "confirmed broken" ? "confirmedBroken" : row.status]++;
      byDomain.set(row.domain, counts);
    }
  }
  const coverage = summaries.map((summary) => {
    const counts = byDomain.get(summary.domain) ?? emptyCounts();
    const destinationsChecked = counts.healthy + counts.confirmedBroken + counts.unverified;
    const destinationsFailed = failures.filter(row => row.domain === summary.domain).length;
    return { ...summary, ...counts, destinationsChecked, destinationsFailed,
      destinationsPending: Math.max(0, summary.destinationsSelected - destinationsChecked - destinationsFailed) };
  });
  return {
    ...(failures.length && { failedReviews: failures }),
    ...(coverage.length ? { coverage } : {}),
    advertisers: Array.from(groups, ([advertiser, findings]) => ({ advertiser, findings })),
  };
}
