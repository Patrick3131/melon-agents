import type { SlackOrigin } from "@melon/agent-runtime/slack-schedules";
import type { Interpretation } from "./capabilities";
import { afterOccurrence, nextOccurrence, occurrenceId, editTiming, type Timing } from "@melon/agent-runtime/schedules";
import { createHash, randomUUID } from "node:crypto";
import type { Query } from "@melon/agent-runtime/host";
import {
  collection,
  linkedinUrl,
  type Post,
  type Source,
  type Engagement,
} from "@melon/tool-providers/linkedin";

export type Settings = Timing & { profiles: string[]; once?: Timing["once"] & { origin?: SlackOrigin } };
export type Run = {
  id: string;
  day: string;
  checkedAt: string;
  timing?: { timezone: string; once: boolean };
  baseline: boolean;
  added: number;
  returning: number;
  events: number;
  posts: number;
  newPosts: string[];
  issues: string[];
  calls: number;
  profiles: string[];
};
type Stored = Post & {
  watch: string;
  first: number;
  pending?: boolean;
  checked?: Partial<Record<Engagement["kind"], { count: number; at: number }>>;
};
type Row = Engagement & {
  post: string;
  watch: string;
  first: number;
  run: string;
};
export const empty: Settings = {
  profiles: [],
};
export const localDay = (now: number) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(now);
const version = (p: Stored, context: string) =>
  createHash("sha256")
    .update(JSON.stringify(["evidence-v1", p.url, p.text, context]))
    .digest("hex");
const dayMs = 86400000;
const eventKey = (post: string, e: Engagement) =>
  createHash("sha256")
    .update(JSON.stringify([post, e.actor, e.kind, e.key]))
    .digest("hex");

function identified(e: Engagement, profiles: Map<string, string>) {
  if (!e.profile) return e;
  const actor = profiles.get(e.profile) ?? e.actor;
  profiles.set(e.profile, actor);
  return { ...e, actor };
}

async function participants(
  source: Source,
  post: string,
  kind: Engagement["kind"],
  issues: string[],
  expected?: number,
) {
  try {
    const page = await source.events(post, kind);
    if (page.incomplete || page.skipped || (expected !== undefined && expected > page.items.length))
      issues.push(
        kind +
          " coverage limited (" +
          page.items.length +
          " observed" +
          (expected === undefined ? "" : ", " + expected + " reported") +
          ", " +
          page.skipped +
          " skipped): " +
          post,
      );
    return page.items;
  } catch (error) {
    const reason =
      error instanceof Error && error.message.includes("HTTP 429")
        ? " rate limited"
        : " read failed";
    issues.push(kind + reason + ": " + post);
    return [];
  }
}

type Observation = Engagement & { post: string; watch: string; first: number };

// Use available evidence to order examples. Topic relevance needs human or model judgment.
function commentEvidence(e: Engagement) {
  return e.kind === "comment" ? 1 + e.evidence.trim().length : 0;
}

function rank(events: Observation[], minProfiles = 1, past = new Map<string, Set<string>>()) {
  const matches = [...Map.groupBy(events, (e) => e.actor)]
    .map(([actor, group]) => {
      const profiles = [...new Set(group.map((e) => e.watch))];
      const posts = [...new Set(group.map((e) => e.post))];
      const previous = [...(past.get(actor) ?? [])];
      // Saved observations arrive newest first. Keep recent profile information
      // even when an older comment is the clearest example.
      const latest = group[0].first;
      const person = {
        profile: group.find((e) => e.profile)?.profile ?? "",
        name: group.find((e) => e.name)?.name ?? "",
        headline: group.find((e) => e.headline)?.headline ?? "",
      };
      group.sort((a, b) => commentEvidence(b) - commentEvidence(a) || b.first - a.first);
      return {
        actor,
        profiles,
        posts,
        previous,
        latest,
        group,
        person,
        breadth: new Set([...profiles, ...previous]).size,
        evidence: commentEvidence(group[0]),
      };
    })
    .filter((m) => m.profiles.length >= minProfiles);
  matches.sort(
    (a, b) =>
      b.breadth - a.breadth ||
      Number(!!b.previous.length) - Number(!!a.previous.length) ||
      b.posts.length - a.posts.length ||
      b.evidence - a.evidence ||
      b.latest - a.latest ||
      a.actor.localeCompare(b.actor),
  );
  // Categories overlap. An actor can have both a comment and a reaction.
  const stats = {
    commenters: matches.filter((m) => m.evidence).length,
    reactors: matches.filter((m) => m.group.some((e) => e.kind === "reaction")).length,
    onMultiplePosts: matches.filter((m) => m.posts.length > 1).length,
    acrossProfiles: matches.filter((m) => m.profiles.length > 1).length,
  };
  return { matches, stats };
}

// Keep one-off previews outside watchlist history.
async function preview(source: Source, target: string, authorized: () => boolean) {
  const post = linkedinUrl(target, "post");
  const watch = linkedinUrl(target, "watch");
  if (!target || (!post && !watch)) throw Error("Invalid preview");
  const observations: Observation[] = [];
  const identities = new Map<string, string>();
  const issues: string[] = [];
  const reads = collection(source);
  const counts = new Map<string, Post>();
  let posts = [post];
  if (watch) {
    if (!authorized()) throw Error("Access denied");
    const list = await reads.posts(watch);
    for (const item of list.items) counts.set(item.url, item);
    if (list.incomplete || list.skipped) issues.push("Limited post coverage: " + watch);
    posts = list.items.slice(0, 5).map((item) => item.url);
  }
  for (const kind of ["comment", "reaction"] as const) {
    for (const url of posts) {
      if (!authorized()) throw Error("Access denied");
      const item = counts.get(url);
      if (reads.limited || (kind === "comment" ? item?.comments : item?.reactions) === 0) continue;
      for (const e of await participants(reads, url, kind, issues)) {
        const person = identified(e, identities);
        observations.push({ ...person, post: url, watch, first: 0 });
      }
    }
  }
  const { matches, stats } = rank(observations);
  return {
    preview: true,
    posts: posts.map((url) => ({ url, text: counts.get(url)?.text })),
    total: matches.length,
    stats,
    people: matches.slice(0, 20).map(({ group, posts, person }) => {
      const { kind, evidence, occurred, post } = group[0];
      return { ...person, kind, evidence, occurred, post, posts };
    }),
    issues,
    calls: reads.calls,
  };
}

export async function init(sql: Query) {
  await sql(
    "CREATE TABLE IF NOT EXISTS tracker_data (scope TEXT, kind TEXT, id TEXT, body TEXT NOT NULL, stamp BIGINT NOT NULL, PRIMARY KEY(scope,kind,id))",
  );
  await sql("CREATE INDEX IF NOT EXISTS tracker_by_time ON tracker_data(scope,kind,stamp)");
}

// The deployment mounts one tracker per installation, independent of chat transport.
export const installationScope = "installation";

export function monitor(
  sql: Query,
  scope: string,
  readFocus = async () => ({ body: "", revision: "" }),
) {
  const query = (q: string, ...args: (string | number)[]) => sql(q, [scope, ...args]);
  async function latestRun(exclude = "") {
    const [row] = await query(
      "SELECT body FROM tracker_data WHERE scope=$1 AND kind='run' AND id<>$2 ORDER BY stamp DESC LIMIT 1",
      exclude,
    );
    return row ? (JSON.parse(String(row.body)) as Run) : undefined;
  }
  async function rows<T>(kind: string, id?: string) {
    const data = await query(
      "SELECT body FROM tracker_data WHERE scope=$1 AND kind=$2" +
        (id === undefined ? "" : " AND id=$3") +
        " ORDER BY stamp DESC",
      kind,
      ...(id === undefined ? [] : [id]),
    );
    return data.map((r) => JSON.parse(String(r.body)) as T);
  }
  async function byIds<T>(kind: string, ids: string[], limit: number) {
    if (!ids.length) return [];
    const params = ids.map((_, i) => "$" + (i + 3)).join(",");
    const data = await query(
      "SELECT body FROM tracker_data WHERE scope=$1 AND kind=$2 AND id IN (" +
        params +
        ") ORDER BY stamp DESC LIMIT " +
        limit,
      kind,
      ...ids,
    );
    return data.map((r) => JSON.parse(String(r.body)) as T);
  }
  async function save(kind: string, id: string, value: unknown, now = Date.now()) {
    await query(
      "INSERT INTO tracker_data VALUES ($1,$2,$3,$4,$5) ON CONFLICT(scope,kind,id) DO UPDATE SET body=excluded.body,stamp=excluded.stamp",
      kind,
      id,
      JSON.stringify(value),
      now,
    );
  }
  let ready: Promise<void> | undefined;
  async function settings() {
    await (ready ??= init(sql));
    return (await rows<Settings>("settings"))[0] ?? { ...empty };
  }
  async function configure(cfg: Settings) {
    await init(sql);
    if (cfg.profiles.length > 10 || cfg.profiles.some((p) => linkedinUrl(p, "watch") !== p))
      throw Error("Invalid watchlist");
    await save("settings", "active", cfg);
  }
  async function changeSchedule(input: Parameters<typeof editTiming>[1], origin?: SlackOrigin) {
    const cfg = await settings();
    if (!cfg.profiles.length && input.action !== "remove") throw Error("Add a watchlist account first.");
    const updated = editTiming(cfg, input, "Europe/Berlin");
    if (updated.once && input.expression && input.expression.type !== "cron") {
      const target = input.action === "update" ? cfg.once?.origin : origin;
      if (target) updated.once.origin = target;
    }
    await configure(updated);
    return updated;
  }
  async function advance(cfg: Settings) {
    const due = nextOccurrence(cfg);
    if (due === undefined) return;
    // A concurrent Slack edit wins over a finishing check.
    await query(
      "UPDATE tracker_data SET body=$2 WHERE scope=$1 AND kind='settings' AND id='active' AND body=$3",
      JSON.stringify(afterOccurrence(cfg, due)),
      JSON.stringify(cfg),
    );
  }
  async function refresh(
    source: Source,
    authorized: () => boolean,
    occurrence?: number,
    now = Date.now(),
    initial?: Map<string, Awaited<ReturnType<Source["posts"]>>>,
    screeningCalls = 0,
  ) {
    const cfg = await settings();
    const day = localDay(now),
      id = occurrence !== undefined ? occurrenceId(occurrence) : randomUUID();
    if (
      !authorized() ||
      !cfg.profiles.length ||
      (occurrence !== undefined && nextOccurrence(cfg) !== occurrence)
    )
      return;
    const lease = randomUUID();
    const claimed = await query(
      "INSERT INTO tracker_data VALUES ($1,'lock','active',$2,$3) ON CONFLICT(scope,kind,id) DO UPDATE SET stamp=excluded.stamp,body=excluded.body WHERE tracker_data.stamp<$4 RETURNING id",
      lease,
      now,
      now - 3600000,
    );
    if (!claimed.length) return;
    try {
      if (occurrence !== undefined && (await rows("run", id)).length) return;
      const profiles = initial ? cfg.profiles.filter((p) => initial.has(p)) : cfg.profiles;
      if (!profiles.length) return;
      const reads = collection(source);
      const existing = (
        await query(
          "SELECT body FROM tracker_data WHERE scope=$1 AND kind='post' AND json(body)->>'watch' IN (" +
            profiles.map((_, i) => "$" + (i + 2)).join(",") +
            ")",
          ...profiles,
        )
      ).map((row) => JSON.parse(String(row.body)) as Stored);
      const byUrl = new Map(existing.map((p) => [p.url, p]));
      const seen = new Set<string>();
      const known = new Set<string>();
      const identities = new Map<string, string>();
      let historyLoaded = false;
      async function loadIdentities() {
        if (historyLoaded) return;
        const people = await query(
          "SELECT DISTINCT json(body)->>'actor' AS actor, json(body)->>'profile' AS profile FROM tracker_data WHERE scope=$1 AND kind='event' AND json(body)->>'run'<>$2",
          id,
        );
        for (const person of people) {
          known.add(String(person.actor));
          if (person.profile) identities.set(String(person.profile), String(person.actor));
        }
        historyLoaded = true;
      }
      const run: Run = {
        id,
        day,
        checkedAt: new Date(now).toISOString(),
        timing: occurrence === undefined ? undefined : {
          once: cfg.once?.next === occurrence,
          timezone: (cfg.once?.next === occurrence ? cfg.once : cfg.schedule)?.timezone ?? "Europe/Berlin",
        },
        baseline: !!initial || !existing.length,
        added: 0,
        returning: 0,
        events: 0,
        posts: 0,
        newPosts: [],
        issues: [],
        calls: 0,
        profiles,
      };
      // A stopped process may have committed some observations before the run summary.
      function count(e: Pick<Engagement, "actor">) {
        run.events++;
        if (seen.has(e.actor)) return;
        seen.add(e.actor);
        if (known.has(e.actor)) run.returning++;
        else run.added++;
      }
      if (occurrence !== undefined) {
        const partial = await query(
          "SELECT json(body)->>'actor' AS actor, json(body)->>'profile' AS profile FROM tracker_data WHERE scope=$1 AND kind='event' AND json(body)->>'run'=$2",
          id,
        );
        if (partial.length) await loadIdentities();
        for (const e of partial) {
          if (e.profile) identities.set(String(e.profile), String(e.actor));
          count({ actor: String(e.actor) });
        }
      }
      async function beforeCall() {
        if (!authorized() || JSON.stringify(await settings()) !== JSON.stringify(cfg))
          throw Error("Access or settings changed");
      }
      const posts = new Map<string, Stored>();
      const fresh = new Set<string>();
      for (const watch of profiles) {
        const previous = existing.filter((p) => p.watch === watch);
        const baseline = previous.reduce((t, p) => Math.min(t, p.first), Infinity);
        for (const p of initial ? [] : previous)
          if (p.pending || now - (Date.parse(p.published) || p.first) <= 3 * dayMs)
            posts.set(p.url, p);
        if (reads.limited) break;
        if (!initial) await beforeCall();
        try {
          const list = initial?.get(watch) ?? (await reads.posts(watch));
          if (list.incomplete || list.skipped) run.issues.push("Limited post coverage: " + watch);
          for (const post of list.items.slice(0, previous.length ? list.items.length : 5)) {
            const old = byUrl.get(post.url);
            if (!old && Date.parse(post.published) < now - 90 * dayMs) continue;
            if (
              !initial &&
              old &&
              !old.pending &&
              now - (Date.parse(post.published) || old?.first || now) > 3 * dayMs
            )
              continue;
            // Do not backfill the rest of the baseline feed on the next poll.
            if (
              !initial &&
              !old &&
              Date.parse(post.published) < baseline &&
              previous.length &&
              Date.parse(post.published) < now - 3 * dayMs
            )
              continue;
            fresh.add(post.url);
            posts.set(post.url, {
              ...post,
              watch,
              first: old?.first ?? now,
              checked: old?.checked,
            });
          }
        } catch {
          run.issues.push("Post list unavailable: " + watch);
        }
      }
      for (const p of posts.values()) {
        if (reads.limited) break;
        if (!byUrl.has(p.url)) {
          run.posts++;
          run.newPosts.push(p.url);
        }
        for (const kind of ["reaction", "comment"] as const) {
          if (reads.limited) break;
          const expected = fresh.has(p.url)
            ? kind === "reaction"
              ? p.reactions
              : p.comments
            : undefined;
          const last = p.checked?.[kind];
          // Reconcile equal totals after two days. Missing or partial data never validates a cache hit.
          if (expected !== undefined && last?.count === expected && now - last.at < 2 * dayMs)
            continue;
          const checked = (p.checked ??= {});
          delete checked[kind];
          if (expected === 0) continue;
          await beforeCall();
          const before = run.issues.length;
          const items = await participants(reads, p.url, kind, run.issues, expected);
          if (expected !== undefined && before === run.issues.length && items.length === expected)
            checked[kind] = { count: expected, at: now };
          if (items.length) await loadIdentities();
          for (const participant of items) {
            const e = identified(participant, identities);
            const key = eventKey(p.url, e);
            const inserted = await query(
              "INSERT INTO tracker_data VALUES ($1,'event',$2,$3,$4) ON CONFLICT(scope,kind,id) DO NOTHING RETURNING id",
              key,
              JSON.stringify({ ...e, post: p.url, watch: p.watch, first: now, run: id }),
              now,
            );
            if (inserted.length) count(e);
          }
        }
        p.pending = reads.limited || undefined;
        await save("post", p.url, p, now);
      }
      run.calls = screeningCalls + reads.calls;
      if (reads.limited)
        run.issues.push("Rate limited (HTTP 429). Remaining reads deferred until the next check.");
      await save("run", id, run, now);
      return run;
    } finally {
      await query("DELETE FROM tracker_data WHERE scope=$1 AND kind='lock' AND body=$2", lease);
    }
  }
  return {
    settings,
    latestRun,
    async scheduledRuns() {
      await (ready ??= init(sql));
      const data = await query(
        "SELECT body FROM tracker_data WHERE scope=$1 AND kind='run' AND id LIKE 'scheduled-%' ORDER BY stamp DESC LIMIT 50",
      );
      return data.map(row => JSON.parse(String(row.body)) as Run);
    },
    async results() {
      await (ready ??= init(sql));
      const events = await rows<Row>("event");
      const { matches } = rank(events);
      return { people: matches, posts: await rows<Stored>("post") };
    },
    async status() {
      const cfg = await settings();
      const focus = await readFocus();
      const run = await latestRun();
      return {
        profiles: cfg.profiles,
        schedule: cfg.schedule ?? null,
        once: cfg.once,
        focus: focus.body,
        focusRevision: focus.revision,
        lastCheck: run?.checkedAt ?? null,
        issues: run?.issues ?? [],
      };
    },
    configure,
    changeSchedule,
    advance,
    refresh,
    preview,
    save,
    rows,
    async readPost(url: string) {
      const post = (await rows<Stored>("post", url))[0];
      if (!post) return null;
      const { body: focus } = await readFocus();
      const revision = version(post, focus);
      const [cached] = await rows<{ analysis: Interpretation }>("analysis", revision);
      return { url, text: post.text, focus, revision, analysis: cached?.analysis };
    },
    async interpret(url: string, revision: string, analysis: Interpretation) {
      const focus = await readFocus();
      const post = (await rows<Stored>("post", url))[0];
      if (!post || version(post, focus.body) !== revision) return false;
      if (!analysis.evidence.trim() || !post.text.includes(analysis.evidence)) return false;
      if (!focus.body.trim() && analysis.relevance !== "unclear") return false;
      await save("analysis", revision, { revision, analysis });
      return true;
    },
    async purge(resetFocus?: () => Promise<unknown>) {
      await init(sql);
      if (
        (
          await query(
            "SELECT id FROM tracker_data WHERE scope=$1 AND kind='lock' AND stamp>$2",
            Date.now() - 3600000,
          )
        ).length
      )
        throw Error("Refresh in progress");
      await resetFocus?.();
      await query("DELETE FROM tracker_data WHERE scope=$1");
    },
    async report(
      filter: {
        run?: string;
        headline?: string;
        minProfiles?: number;
        days?: number;
        offset?: number;
      } = {},
    ) {
      const cfg = await settings();
      const focus = await readFocus();
      const run = filter.run ? (await rows<Run>("run", filter.run))[0] : await latestRun();
      const since = filter.days ? Date.now() - filter.days * dayMs : 0;
      const data = await query(
        "SELECT body FROM tracker_data WHERE scope=$1 AND kind='event' AND stamp >= $2" +
          (filter.run ? " AND json(body)->>'run'=$3" : "") +
          " ORDER BY stamp DESC",
        since,
        ...(filter.run ? [filter.run] : []),
      );
      const events = data.map((r) => JSON.parse(String(r.body)) as Row);
      const headline = filter.headline?.toLowerCase();
      const selected = headline
        ? events.filter((e) => e.headline.toLowerCase().includes(headline))
        : events;
      const past = new Map<string, Set<string>>();
      if (filter.run && run && events.length) {
        const first = events.reduce((t, e) => Math.min(t, e.first), Infinity);
        const previous = await query(
          "SELECT DISTINCT json(body)->>'actor' AS actor, json(body)->>'watch' AS watch FROM tracker_data WHERE scope=$1 AND kind='event' AND stamp<$2",
          first,
        );
        for (const e of previous) {
          const actor = String(e.actor);
          const watches = past.get(actor) ?? new Set<string>();
          watches.add(String(e.watch));
          past.set(actor, watches);
        }
      }
      const posts = filter.run
        ? await byIds<Stored>(
            "post",
            [...new Set([...(run?.newPosts ?? []), ...selected.map((e) => e.post)])],
            10,
          )
        : (
            await query(
              "SELECT body FROM tracker_data WHERE scope=$1 AND kind='post' ORDER BY stamp DESC LIMIT 10",
            )
          ).map((r) => JSON.parse(String(r.body)) as Stored);
      const revisions = posts.map((p) => version(p, focus.body));
      const cache = new Map(
        (await byIds<{ revision: string; analysis: Interpretation }>("analysis", revisions, 10)).map(
          (a) => [a.revision, a.analysis],
        ),
      );
      const { matches, stats } = rank(selected, filter.minProfiles, past);
      const offset = filter.offset ?? 0;
      const people = matches
        .slice(offset, offset + 20)
        .map(({ group, previous, profiles, posts, person }) => {
          return {
            ...person,
            ...(filter.run ? { previouslyObservedOn: previous } : {}),
            profiles,
            posts,
            events: group.slice(0, 5).map(({ kind, post, evidence, occurred, first }) => ({
              kind,
              post,
              evidence,
              occurred,
              observed: new Date(first).toISOString(),
            })),
          };
        });
      return {
        focus: focus.body,
        focusRevision: focus.revision,
        profiles: cfg.profiles,
        schedule: cfg.schedule ?? null,
        run,
        total: matches.length,
        stats,
        people,
        posts: posts.map((p, i) => ({
          ...p,
          text: p.text.slice(0, 1500),
          truncated: p.text.length > 1500,
          revision: revisions[i],
          analysis: cache.get(revisions[i]),
        })),
      };
    },
  };
}
