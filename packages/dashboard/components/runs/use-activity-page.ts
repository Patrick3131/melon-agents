import { useInfiniteQuery, type QueryClient } from "@tanstack/react-query";
import type { ActivityPage } from "@melon/agent-contract";
import { api } from "../../lib/api";

type Filters = { type: "all" | "runs" | "chats"; agent: string; team: string; status: string; q: string };

// History, recent chats and search share the same permission-filtered reader.
export function activityKey(members: string[], filters: Filters) {
  const scope = filters.agent ? members.filter(id => id === filters.agent) : members;
  return ["activity-page", scope, filters] as const;
}

export function refreshHistory(client: QueryClient, agent: string) {
  void client.invalidateQueries({
    queryKey: ["activity-page"],
    predicate: ({ queryKey: [, members] }) => Array.isArray(members) && members.includes(agent),
  });
}

export function useActivityPage(scope: string[], filters: Filters, enabled = true) {
  const page = useInfiniteQuery({
    queryKey: activityKey(scope, filters),
    initialPageParam: "",
    enabled,
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams({ ...filters, status: filters.status || "all" });
      if (pageParam) query.set("cursor", pageParam);
      return api<ActivityPage>("activity?" + query, { signal });
    },
    getNextPageParam: page => page.next,
    refetchInterval: query => {
      const pages = query.state.data?.pages;
      if (!pages || pages.length > 1) return false;
      return pages[0].rows.some(row => row.status === "running" || row.status === "queued") ? 5000 : 60000;
    },
  });
  const denied = page.error && [401, 403, 404].includes((page.error as { status?: number }).status ?? 0);
  const pages = denied ? [] : page.data?.pages ?? [];
  return { page, denied, pages, rows: pages.flatMap(p => p.rows) };
}
