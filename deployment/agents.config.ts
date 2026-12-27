import { installation as adwatch } from "../agents/competitor-ad-monitor/host";
import { installation as tracker } from "../agents/linkedin-competitor-tracker/host";
import { installation as audit } from "../agents/ad-destination-audit/host";
import { install as partner } from "../agents/brand-partner/host";
import type { Installation, Query } from "@melon/agent-runtime/host";

export function install(query: Query): Installation[] {
  // These examples expose several views over a single authorized snapshot.
  // Describe them here so the directory needs no data access or agent-specific rendering.
  function reports(entry: Installation, name: string, views: Record<string, string>): Installation {
    const { results, ...rest } = entry;
    if (!results) throw Error("Missing report reader for " + name);
    return {
      ...rest,
      resources: Object.entries(views).map(([id, label]) => ({
        id, name: label, collection: { id: "reports", name },
        audience: entry.agent.definition.name + " · Dashboard operator",
        actions: "Read and export", storage: "Installation database",
        async read() {
          const table = (await results(query)).find(item => item.id === id);
          if (!table) throw Error("Report unavailable");
          return table;
        },
      })),
    };
  }
  return [
    audit, partner(query),
    reports(tracker, "LinkedIn tracking", { people: "People", posts: "Posts", watchlist: "Watchlist" }),
    reports(adwatch, "Ad monitoring", { watches: "Watches", checks: "Recent checks", changes: "Latest check changes" }),
  ];
}
