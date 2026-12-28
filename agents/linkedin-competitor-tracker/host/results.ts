import { linkedinUrl } from "@melon/tool-providers/linkedin";
import type { AgentStatus, ResultTable, ScheduleIssue } from "@melon/agent-contract";
import type { Query } from "@melon/agent-runtime/host";
import { installationScope, monitor } from "../agent/lib/monitor";
import { monitoring } from "../agent/lib/monitoring";
import { trackerConfig } from "../config";

function link(href: string, label: string) {
  return href ? { label, href } : label;
}

async function watchlist(db: ReturnType<typeof monitor>) {
  const { enabled, notify } = trackerConfig();
  const { profiles, schedule, once } = await db.settings();
  const lastCheck = (await db.latestRun())?.checkedAt ?? null;
  const info = monitoring({ profiles, once, schedule: schedule ?? null, lastCheck }, { enabled, notificationChannel: notify });
  const items = profiles.map(href => ({
    href,
    label: href.split("/").filter(Boolean).at(-1) || href,
    description: href.includes("/company/") ? "Company" : "Person",
  }));
  return { info, items, schedule };
}

// Stored checks can lack structured diagnostics. Keep their format local to the tracker.
function scheduleIssue(text: string): ScheduleIssue {
  const match = /^(.*): (https?:\/\/\S+)$/.exec(text);
  if (!match) return { message: text };
  const [, detail, url] = match;
  const post = linkedinUrl(url, "post");
  const href = post || linkedinUrl(url, "watch");
  const message = detail.charAt(0).toUpperCase() + detail.slice(1);
  if (!href) return { message };
  const slug = href.split("/").at(-1)!;
  const topic = post && slug.match(/^[^_]+_(.+?)-activity-\d+/)?.[1]?.replaceAll("-", " ");
  const label = post ? (topic ? "Post · " + topic : "Open post") : slug;
  return { message, source: { href, label } };
}

export async function status(sql: Query): Promise<AgentStatus> {
  const db = monitor(sql, installationScope);
  const { info, items, schedule } = await watchlist(db);
  const checked = info.lastCheck ? Date.parse(info.lastCheck) : undefined;
  const time = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin",
  });
  const hint = info.issue ?? (!items.length || info.status === "active" ? undefined
    : info.status === "paused" ? "Your schedule is saved. Ask in chat to resume it or run a one-time check."
    : "Profiles are saved. Ask in chat for a one-time check or set a schedule.");
  const schedules: NonNullable<AgentStatus["schedules"]> = [];
  const destination = info.notificationChannel ? "Slack · " + info.notificationChannel : undefined;
  const blocked = !!info.issue || !items.length;
  if (schedule) schedules.push({
    name: "Check watchlist", destination, ...schedule, last: checked,
    state: schedule.next === null ? "paused" : blocked ? "blocked" : "active",
    next: blocked ? null : schedule.next,
  });
  if (info.once) schedules.push({
    name: "One-time watchlist check", destination, ...info.once,
    state: blocked ? "blocked" : "active", next: blocked ? null : info.once.next,
  });
  return {
    title: "Shared watchlist",
    state: info.label,
    tone: !items.length ? undefined : info.issue ? "error" : (info.once || info.status === "active") ? "positive" : "warning",
    schedules,
    scheduleHistory: (await db.scheduledRuns()).map(run => ({
      id: run.id,
      name: run.timing?.once ? "One-time watchlist check" : "Check watchlist",
      scheduledAt: Number(run.id.slice("scheduled-".length)),
      ranAt: Date.parse(run.checkedAt),
      timezone: run.timing?.timezone ?? "Europe/Berlin",
      issues: run.issues.map(scheduleIssue),
      outcome: "completed",
    })),
    detail: schedules.length ? info.issue ?? undefined : [
      hint, checked ? "Last check " + time.format(checked) + " Berlin time" : "No checks yet",
    ].filter(Boolean).join("\n"),
    items,
  };
}

export async function results(sql: Query): Promise<ResultTable[]> {
  const db = monitor(sql, installationScope);
  const { people, posts } = await db.results();
  const { info, items } = await watchlist(db);
  return [
    {
      id: "people",
      name: "People",
      columns: [
        { id: "name", label: "Name", type: "link" },
        { id: "headline", label: "Headline", type: "text" },
        { id: "engagement", label: "Engagement", type: "text" },
        { id: "posts", label: "Posts", type: "number" },
        { id: "firstSeen", label: "First seen", type: "datetime", help: "When the tracker first discovered this person" },
        { id: "lastSeen", label: "Last seen", type: "datetime", help: "When the tracker last found a new engagement by this person" },
        { id: "source", label: "Source", type: "link" },
      ],
      defaultSort: { column: "lastSeen", direction: "desc" },
      rows: people.map(({ person, group, posts }) => {
        const best = group[0];
        // The group is ordered by evidence quality, not observation time.
        let first = Infinity, last = -Infinity;
        for (const event of group) {
          if (!Number.isFinite(event.first) || event.first <= 0) continue;
          first = Math.min(first, event.first);
          last = Math.max(last, event.first);
        }
        const kinds = new Set(group.map(event => event.kind));
        return [
          link(person.profile, person.name || "Unknown"),
          person.headline || null,
          kinds.size > 1 ? "Comment and reaction" : best.kind === "comment" ? "Comment" : "Reaction",
          posts.length,
          Number.isFinite(first) ? new Date(first).toISOString() : null,
          Number.isFinite(last) ? new Date(last).toISOString() : null,
          link(best.post, "View post"),
        ];
      }),
    },
    {
      id: "posts",
      name: "Posts",
      columns: [
        { id: "post", label: "Post", type: "link" },
        { id: "account", label: "Account", type: "link" },
        { id: "published", label: "Published", type: "date" },
        { id: "reactions", label: "Reactions", type: "number" },
        { id: "comments", label: "Comments", type: "number" },
      ],
      rows: posts.map(post => {
        const text = post.text.trim().replace(/\s+/g, " ");
        return [
          link(post.url, text.length > 140 ? text.slice(0, 139) + "…" : text || "View post"),
          link(post.watch, post.watch.split("/").filter(Boolean).at(-1) || "View account"),
          post.published?.slice(0, 10) || null,
          post.reactions ?? null,
          post.comments ?? null,
        ];
      }),
    },
    {
      id: "watchlist",
      name: "Watchlist",
      columns: [
        { id: "account", label: "Account", type: "link" },
        { id: "type", label: "Type", type: "text" },
        { id: "status", label: "Status", type: "text" },
        { id: "lastCheck", label: "Last watchlist check", type: "datetime", help: "Most recent check across the shared watchlist" },
      ],
      rows: items.map(({ href, label, description }) => [link(href, label), description, info.label, info.lastCheck]),
    },
  ];
}
