import { failure } from "./requests";
import { key, type Watch } from "./capabilities";
import { link, type Ad, type Search } from "./discovery";

export type List = { country: string; watches: Watch[] };
type Saved = Ad & { watch: string; platform: Watch["platform"]; date: string; dates: Record<string, string> };
type Change = { kind: "observed" | "edited"; after: Saved; before?: Saved; fields: string[] };
type Coverage = {
  watch: string;
  link: string;
  ids: string[];
  returned?: number;
  reportedTotal?: number;
  status: "pending" | "complete" | "sampled" | "partial" | "failed";
  issue?: string;
  lastGood?: string;
};
export type Run = {
  id: string;
  country: string;
  date: string;
  calls: number;
  coverage: Coverage[];
  ads: Saved[];
  changes: Change[];
  candidates: Saved[];
  keywordAds?: Saved[];
  alerts: string[];
  baseline: string[];
};
export type History = {
  ads: Record<string, Saved>;
  good: Record<string, string>;
  failures: string[];
  candidates: string[];
};
export const emptyHistory = (): History => ({ ads: {}, good: {}, failures: [], candidates: [] });
type Task = { watch: Watch; cursor?: string; retried?: boolean };
export type Progress = {
  run: Run;
  queue: Task[];
  seen: string[];
  discovered: string[];
  gaps: string[];
};
export function start(id: string, list: List, history: History): Progress {
  const { country, watches } = list;
  const ordered = [...watches].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "page" ? -1 : 1));
  return {
    run: {
      id,
      country,
      date: new Date().toISOString(),
      calls: 0,
      changes: [],
      ads: [],
      candidates: [],
      keywordAds: [],
      alerts: [],
      coverage: ordered.map((w) => ({
        watch: key(w),
        link: link(w, country),
        ids: [],
        status: "pending",
        lastGood: history.good[key(w)],
      })),
      baseline: ordered.map(key).filter((k) => !history.good[k]),
    },
    queue: ordered.map((watch) => ({ watch })),
    seen: [],
    discovered: [],
    gaps: [],
  };
}
function record(p: Progress, h: History, w: Watch, ad: Ad, date: string) {
  const k = key(w);
  const identity = w.platform + ":" + ad.owner + ":" + ad.id;
  const saved: Saved = {
    ...ad,
    watch: k,
    platform: w.platform,
    date,
    dates: Object.fromEntries(Object.keys(ad.fields).map((f) => [f, date])),
  };
  if (w.kind === "keyword") {
    p.run.keywordAds?.push(saved);
    const candidate = w.platform + ":" + (ad.owner || ad.name || ad.id);
    if (
      p.discovered.includes(candidate) ||
      p.run.coverage.some((c) => c.watch === w.platform + ":page:" + ad.owner)
    )
      return;
    p.discovered.push(candidate);
    if (!h.candidates.includes(candidate)) p.run.candidates.push(saved);
    return;
  }
  if (p.seen.includes(identity)) return;
  p.seen.push(identity);
  p.run.ads.push(saved);
  const before = h.ads[identity];
  if (!h.good[k]) return;
  if (!before) {
    p.run.changes.push({ kind: "observed", after: saved, fields: [] });
    return;
  }
  const fields = Object.keys(ad.fields).filter((f) => before.fields[f] && before.fields[f] !== ad.fields[f]);
  if (fields.length) p.run.changes.push({ kind: "edited", fields, before, after: saved });
}

// One durable step per provider call. Put continuations behind all first pages.
export async function step(
  p: Progress,
  h: History,
  search: Search,
  cooldowns: Record<string, number>,
  now: number,
  signal?: AbortSignal,
) {
  const index = p.queue.findIndex((t) => (cooldowns[t.watch.platform] ?? 0) <= now);
  if (index < 0) return false;
  const task = p.queue.splice(index, 1)[0];
  const w = task.watch,
    k = key(w);
  const row = p.run.coverage.find((c) => c.watch === k)!;
  p.run.calls++;
  try {
    const page = await search(w, p.run.country, task.cursor);
    row.ids.push(page.receipt);
    row.reportedTotal ??= page.reportedTotal;
    row.returned = (row.returned ?? 0) + page.ads.length;
    if (!p.gaps.includes(k)) delete row.issue;
    if (page.cooldown) cooldowns[w.platform] = Date.now() + page.cooldown;
    for (const ad of page.ads) record(p, h, w, ad, new Date(now).toISOString());
    if (page.gap) {
      p.gaps.push(k);
      row.issue = page.gap;
    }
    if (page.cursor && row.ids.length < 3 && w.kind === "page" && page.cursor !== task.cursor) {
      p.queue.push({ watch: w, cursor: page.cursor });
    }
    row.status =
      row.issue && row.issue !== "sampled"
        ? "partial"
        : page.cursor || p.gaps.includes(k)
          ? "sampled"
          : "complete";
  } catch (e) {
    signal?.throwIfAborted();
    const { issue, retry, delay } = failure(e, task.cursor);
    if (retry) cooldowns[w.platform] = Date.now() + delay;
    if (retry && !task.retried) p.queue.push({ ...task, retried: true });
    row.status = row.ids.length ? "partial" : "failed";
    row.issue = issue;
  }
  return true;
}

export function finish(p: Progress, h: History) {
  const { run } = p;
  for (const [i, id] of p.seen.entries()) {
    const ad = run.ads[i],
      prior = h.ads[id];
    h.ads[id] = {
      ...ad,
      fields: { ...prior?.fields, ...ad.fields },
      dates: { ...prior?.dates, ...ad.dates },
    };
  }
  h.candidates = [...new Set([...h.candidates, ...p.discovered])];
  for (const c of run.coverage) {
    if (c.status === "pending") {
      c.status = "failed";
      c.issue = "budget exhausted";
    }
    const failed = c.status === "failed" || c.status === "partial";
    if (!failed && c.ids.length) h.good[c.watch] = run.date;
    if (failed && !h.failures.includes(c.watch)) {
      if (
        c.watch.includes(":page:") ||
        run.coverage
          .filter((r) => r.watch.split(":")[0] === c.watch.split(":")[0])
          .every((r) => r.status === "failed" || r.status === "partial" || r.status === "pending")
      )
        run.alerts.push(c.watch);
      h.failures.push(c.watch);
    } else if (!failed) h.failures = h.failures.filter((k) => k !== c.watch);
  }
  return run;
}
