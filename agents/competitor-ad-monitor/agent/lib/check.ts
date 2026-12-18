import { reserve, failure } from "./requests";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { key, type Manage, type Watch } from "./capabilities";
import { discovery } from "./discovery";
import { emptyHistory, finish, start, step, type Run } from "./collector";
import type { Settings, Store } from "./store";

export const live = {
  discovery,
  pause: (ms: number, signal: AbortSignal) => sleep(ms, undefined, { signal }),
  gap: () => 5000 + Math.floor(Math.random() * 3001),
};
export type Runtime = typeof live;

// The model supplies public identifiers. Only the provider supplies persisted advertiser IDs.
export async function edit(db: Store, input: Manage, signal: AbortSignal, allowed: () => boolean, rt = live) {
  const prior = await db.settings();
  const country = input.country ?? prior.country;
  if (input.revision !== undefined && input.revision !== prior.revision)
    throw Error("Read current settings first");
  const kept = prior.watches.filter((w) => !input.remove?.includes(key(w)));
  if (prior.watches.length - kept.length !== (input.remove?.length ?? 0))
    throw Error("Unknown or repeated removal key");
  if (kept.length && country !== prior.country)
    throw Error("One market per list. Confirm a replacement before changing countries.");
  const watches = new Map(kept.map((w) => [key(w), w]));
  const unresolved: {
    platform: string;
    company: string;
    reason: string;
    candidates?: ReturnType<typeof failure>["candidates"];
  }[] = [];
  if (input.add?.length)
    await db.job(async (job, save) => {
      const queue = (input.add ?? []).map((entry) => ({ entry, retried: false }));
      while (queue.length) {
        const ready = queue.findIndex(
          (t) => t.entry.keyword || (job.cooldowns[t.entry.platform] ?? 0) <= Date.now(),
        );
        const [{ entry, retried }] = queue.splice(ready < 0 ? 0 : ready, 1);
        const { platform, company, keyword } = entry;
        if (keyword) {
          const w: Watch = { platform, kind: "keyword", value: keyword };
          watches.set(key(w), w);
          continue;
        }
        if (!company) continue;
        const reserved = await reserve(job, save, job.cooldowns[platform] ?? 0, rt, signal, () => {
          if (!allowed()) throw Error("Access revoked");
        });
        if (!reserved) {
          unresolved.push({
            platform,
            company,
            reason: "Provider cooling down. Not saved. Try adding later.",
          });
          continue;
        }
        try {
          const { watch } = await rt.discovery(signal).resolve({ platform, country, company });
          watches.set(key(watch), watch);
        } catch (e) {
          signal.throwIfAborted();
          const issue = failure(e);
          if (issue.retry) job.cooldowns[platform] = Date.now() + issue.delay;
          if (issue.retry && !retried) queue.push({ entry, retried: true });
          else
            unresolved.push({
              platform,
              company,
              candidates: issue.candidates,
              reason:
                issue.issue === "check failed" ? "Could not verify this company in " + country : issue.issue,
            });
          await save();
        }
      }
    });
  signal.throwIfAborted();
  if (!allowed()) throw Error("Access revoked");
  if (watches.size > 16) throw Error("Keep at most 16 watches");
  if (unresolved.length && input.remove?.length) return { settings: prior, unresolved, unchanged: true };
  const list = input.action === "undo" ? prior.previous : { country, watches: [...watches.values()] };
  if (!list) throw Error("No earlier watchlist");
  if (list.country === prior.country && JSON.stringify(list.watches) === JSON.stringify(prior.watches))
    return { settings: prior, unresolved, unchanged: true };
  const settings = await db.change((s) => {
    if (s.revision !== prior.revision) throw Error("Watchlist changed. Read current settings first.");
    s.previous = { country: s.country, watches: s.watches };
    s.country = list.country;
    s.watches = list.watches;
    if (!s.watches.length && s.schedule) s.schedule.next = null;
  });
  return { settings, unresolved, unchanged: false };
}

export async function check(
  db: Store,
  settings: Settings,
  allowed: () => boolean,
  signal: AbortSignal,
  options: { id?: string; retry?: string; fresh?: boolean; runtime?: Runtime } = {},
): Promise<Run> {
  const rt = options.runtime ?? live;
  return db.job(async (job, save) => {
    // Recover an interrupted archive write from the same atomic checkpoint as history.
    if (job.last) await db.add("run:" + job.last.id, job.last);
    const existing = options.id && (await db.run(options.id));
    if (existing) return existing;
    const watches = settings.watches.filter((w) => !options.retry || key(w) === options.retry);
    if (!watches.length)
      throw Error(
        "No matching saved watch. Add unresolved companies with edit. Retry only accepts failedWatches keys.",
      );
    if (job.country !== settings.country) {
      job.history = emptyHistory();
      job.country = settings.country;
    }
    const active = settings.watches.map(key);
    for (const k of Object.keys(job.history.good)) {
      if (!active.includes(k)) {
        delete job.history.good[k];
        const [platform, kind, id] = k.split(":");
        if (kind === "page")
          for (const ad of Object.keys(job.history.ads))
            if (ad.startsWith(platform + ":" + id + ":")) delete job.history.ads[ad];
      }
    }
    job.history.failures = job.history.failures.filter((k) => active.includes(k));
    if (options.retry && !job.history.failures.includes(options.retry)) throw Error("Choose a failed watch");
    if (job.revision !== settings.revision) {
      job.progress = undefined;
      job.revision = settings.revision;
    }
    if (
      job.progress &&
      (options.id !== undefined || job.progress.run.id.startsWith("scheduled-")) &&
      job.progress.run.id !== options.id
    ) {
      if (!options.id) throw Error("A scheduled check is pending");
      job.progress = undefined;
    }
    // A user-requested check starts at page one. Recovery can reuse recent pages
    // of the same occurrence, but never mix yesterday's sample into a new run.
    if (job.progress && (options.fresh || Date.now() - Date.parse(job.progress.run.date) > 15 * 60_000))
      job.progress = undefined;
    if (
      job.progress &&
      job.progress.run.coverage
        .map((c) => c.watch)
        .sort()
        .join("\n") !== watches.map(key).sort().join("\n")
    )
      job.progress = undefined;
    job.progress ??= start(options.id ?? randomUUID(), { ...settings, watches }, job.history);
    const p = job.progress;
    const search = rt.discovery(signal).search;
    const current = async () => {
      signal.throwIfAborted();
      if (!allowed() || (await db.settings()).revision !== settings.revision)
        throw Error("Configuration changed or access revoked");
    };
    while (p.queue.length && p.run.calls < 32) {
      const ready = Math.min(...p.queue.map((t) => job.cooldowns[t.watch.platform] ?? 0));
      if (!(await reserve(job, save, ready, rt, signal, current))) break;
      await step(p, job.history, search, job.cooldowns, Date.now(), signal);
      await save();
    }
    await current();
    const run = finish(p, job.history);
    job.last = run;
    delete job.progress;
    await save();
    await db.add("run:" + run.id, run);
    return run;
  });
}
