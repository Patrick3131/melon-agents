import { collection, type Page, type Post, type Source } from "@melon/tool-providers/linkedin";

export function assess(page: Page<Post>, now = Date.now()) {
  const cutoff = now - 90 * 86400000;
  const dated = page.items
    .filter((p) => Date.parse(p.published) <= now)
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
  const recent = dated.filter((p) => Date.parse(p.published) >= cutoff);
  const sample = recent.slice(0, 5);
  const counts = sample
    .flatMap((p) => (p.reactions === undefined ? [] : [p.reactions]))
    .sort((a, b) => a - b);
  const middle = Math.floor(counts.length / 2);
  const median = counts.length
    ? (counts[middle] + counts[Math.floor((counts.length - 1) / 2)]) / 2
    : null;
  const status = !page.items.length
    ? "no_posts"
    : !sample.length
      ? dated.length === page.items.length
        ? "inactive"
        : "unknown_dates"
      : counts.length < 3
        ? "small_sample"
        : median !== null && median <= 5
          ? "low_engagement"
          : "active";
  return {
    status,
    latest: dated[0]?.published ?? null,
    recentPostsSeen: recent.length,
    sampleSize: counts.length,
    medianReactions: median,
    partial: page.incomplete || !!page.skipped,
    example: sample[0]?.url ?? dated[0]?.url,
  };
}

// A single post-list call per new account. Reuse its results for the baseline.
export async function screen(
  source: Source,
  profiles: string[],
  authorized: () => boolean,
  override = false,
  now = Date.now(),
) {
  const reads = collection(source);
  const initial = new Map<string, Page<Post>>();
  const checks = [];
  for (const profile of profiles) {
    if (!authorized()) throw Error("Access denied");
    try {
      if (reads.limited) {
        checks.push({ profile, status: "deferred", accepted: false });
        continue;
      }
      const page = await reads.posts(profile);
      const result = assess(page, now);
      const accept =
        result.status === "active" ||
        (result.status === "small_sample" && (result.medianReactions ?? 0) > 5) ||
        (override && page.items.length > 0);
      if (accept) {
        const eligible = page.items
          .filter((p) => {
            const time = Date.parse(p.published);
            return time <= now && time >= now - 90 * 86400000;
          })
          .sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
        initial.set(profile, { ...page, items: eligible.slice(0, 5) });
      }
      checks.push({ profile, ...result, accepted: accept });
    } catch {
      checks.push({
        profile,
        status: reads.limited ? "rate_limited" : "unavailable",
        accepted: false,
      });
    }
  }
  return { checks, initial, calls: reads.calls, limited: reads.limited };
}
