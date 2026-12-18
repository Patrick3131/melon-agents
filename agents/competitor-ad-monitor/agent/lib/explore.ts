import { compactCopy } from "./evidence";
import type { Exploration, Watch } from "./capabilities";
import type { Runtime } from "./check";
import { reserve, failure } from "./requests";
import { link } from "./discovery";
import type { Store } from "./store";

class LookupGap extends Error {
  constructor(readonly problem: ReturnType<typeof failure>) {
    super(problem.issue);
  }
}

// Count actual requests (including retries) across conversations, independently of scheduled checks.
export async function explore(
  db: Store,
  input: Exploration,
  signal: AbortSignal,
  allowed: () => boolean,
  rt: Runtime,
) {
  const { country, platform, keyword, company, cursor } = input;
  const client = rt.discovery(signal);
  function verify() {
    signal.throwIfAborted();
    if (!allowed()) throw Error("Access revoked");
  }
  async function request<T>(read: () => Promise<T>, cooldown?: (value: T) => number | undefined) {
    for (let attempt = 0; ; attempt++) {
      const result = await db.job(async (job, save) => {
        verify();
        if (!(await reserve(job, save, job.cooldowns[platform] ?? 0, rt, signal, verify, true)))
          throw Error("Network cooling down. Try later.");
        let value: T;
        try {
          value = await read();
        } catch (error) {
          verify();
          const issue = failure(error, cursor);
          if (issue.retry) {
            job.cooldowns[platform] = Date.now() + issue.delay;
            await save();
          }
          return { ok: false as const, issue };
        }
        verify();
        const delay = cooldown?.(value);
        if (delay) {
          job.cooldowns[platform] = Date.now() + delay;
          await save();
        }
        return { ok: true as const, value };
      });
      if (result.ok) return result.value;
      if (
        ["ad_library_page_not_found", "ad_library_page_ambiguous", "ambiguous_linkedin_advertiser"].includes(
          result.issue.code,
        ) ||
        (cursor && result.issue.code === "ad_library_upstream" && !result.issue.retry)
      )
        throw new LookupGap(result.issue);
      if (!result.issue.retry || attempt)
        throw Error(
          result.issue.issue === "check failed"
            ? "Unverified advertiser or mismatched response. Check market and public company identifier."
            : result.issue.issue,
        );
    }
  }
  try {
    const watch: Watch = company
      ? (await request(() => client.resolve({ platform, country, company }))).watch
      : keyword
        ? { kind: "keyword", platform, value: keyword }
        : { kind: "page", platform, value: input.pageId!, name: "", source: "" };
    const page = await request(
      () => client.search(watch, country, cursor, input.includeDates),
      (p) => p.cooldown,
    );
    const selector = watch.kind === "keyword" ? { keyword: watch.value } : { pageId: watch.value };
    return {
      platform,
      country,
      ...selector,
      company,
      resolvedName: watch.kind === "page" ? watch.name || undefined : undefined,
      observedAt: new Date().toISOString(),
      source: link(watch, country),
      receipt: page.receipt,
      reportedTotal: page.reportedTotal,
      coverage:
        page.gap && page.gap !== "sampled" ? "partial" : page.gap || page.cursor ? "sampled" : "complete",
      gap: page.gap,
      next:
        page.cursor && page.cursor !== cursor
          ? { platform, country, ...selector, cursor: page.cursor, includeDates: input.includeDates }
          : undefined,
      ads: page.ads.map(({ fields, ...ad }) => ({
        ...ad,
        copy: compactCopy(fields),
        destination: fields.destination,
      })),
    };
  } catch (error) {
    if (!(error instanceof LookupGap)) throw error;
    return {
      platform,
      country,
      keyword,
      company,
      pageId: input.pageId,
      coverage: cursor ? "partial" : "unresolved",
      issue: error.problem.issue,
      candidates: error.problem.candidates,
      guidance: cursor
        ? "Keep earlier evidence. Do not repeat this cursor."
        : "Advertiser identity is unverified. Try a keyword or corroborate a candidate page ID. Activity is unknown.",
    };
  }
}
