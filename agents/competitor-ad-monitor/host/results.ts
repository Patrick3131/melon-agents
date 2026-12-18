import type { AgentStatus, ResultTable } from "@melon/agent-contract";
import type { Query } from "@melon/agent-runtime/host";
import type { Job } from "../agent/lib/store";
import { installationDB, status } from "./service";

export async function monitorStatus(sql: Query): Promise<AgentStatus> {
  const { watches, schedule, active, country } = status(await installationDB(sql).settings());
  const state = !schedule ? "Unscheduled" : schedule.next === null ? "Paused" : active ? "Active" : "Blocked";
  return {
    title: "Daily ad check",
    state,
    items: [],
    detail:
      state === "Blocked"
        ? "Check watches, Discovery and the Slack destination."
        : watches.length + " watches · " + country,
    schedules: schedule
      ? [
          {
            ...schedule,
            name: "Daily ad check",
            state: active ? "active" : schedule.next === null ? "paused" : "blocked",
            next: active ? schedule.next : null,
          },
        ]
      : [],
  };
}

export async function results(sql: Query): Promise<ResultTable[]> {
  const db = installationDB(sql);
  const { country, watches } = status(await db.settings());
  const job = await db.get<Job>("collector");
  const checks = await db.history(0);
  const latest = job?.last ?? (checks.length ? await db.run(checks[0].id) : undefined);
  return [
    {
      id: "watches",
      name: "Watches",
      columns: [
        { id: "watch", label: "Advertiser or phrase", type: "text" },
        { id: "network", label: "Network", type: "text" },
        { id: "country", label: "Market", type: "text" },
        { id: "key", label: "Watch ID", type: "text" },
        { id: "good", label: "Last usable", type: "datetime" },
        { id: "status", label: "Latest coverage", type: "text" },
      ],
      rows: watches.map((w) => {
        const c = latest?.country === country ? latest.coverage.find((x) => x.watch === w.key) : undefined;
        return [
          w.kind === "page" ? w.name : w.value,
          w.platform,
          country,
          w.key,
          job?.country === country ? (job.history.good[w.key] ?? null) : null,
          c ? [c.status, c.issue?.split(" ")[0]].filter(Boolean).join(" · ") : "Awaiting check",
        ];
      }),
    },
    {
      id: "checks",
      name: "Recent checks",
      columns: [
        { id: "date", label: "Checked", type: "datetime" },
        { id: "id", label: "Run", type: "text" },
        { id: "coverage", label: "Coverage", type: "text" },
        { id: "changes", label: "Changes observed", type: "number" },
        { id: "handoff", label: "Slack handoff", type: "text" },
      ],
      rows: checks.map((r) => [
        r.date,
        r.id,
        r.coverage.map((c) => c.watch + " · " + c.status).join(", "),
        r.changes,
        r.handoff?.state ?? null,
      ]),
    },
    {
      id: "changes",
      name: "Latest check changes",
      columns: [
        { id: "date", label: "Observed", type: "datetime" },
        { id: "kind", label: "Change", type: "text" },
        { id: "watch", label: "Watch", type: "text" },
        { id: "source", label: "Ad", type: "link" },
        { id: "fields", label: "Fields", type: "text" },
      ],
      rows: (latest?.changes ?? [])
        .slice(0, 100)
        .map(({ after, kind, fields }) => [
          after.date,
          kind,
          after.watch,
          { label: after.name + " · " + after.id, href: after.url },
          fields.join(", "),
        ]),
    },
  ];
}
