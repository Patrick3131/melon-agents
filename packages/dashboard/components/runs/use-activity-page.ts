import { useEffect, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import type { ActivityPage } from "@melon/agent-contract";
import { api } from "../../lib/api";

type Filters = { type: "all" | "runs" | "chats"; agent: string; team: string; status: string; q: string };

export function useActivitySearch(scope: string, team?: string) {
  const client = useQueryClient();
  const key = ["activity-search", scope, team];
  const [search, setSearch] = useState(() => client.getQueryData<string>(key) ?? "");
  const [q, setQ] = useState(search.trim());
  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), search.trim() ? 200 : 0);
    return () => clearTimeout(timer);
  }, [search]);
  function edit(value: string) {
    setSearch(value);
    client.setQueryData(key, value);
  }
  return { search, q, edit };
}

// Activity and the team sidebar use the same permission-filtered, paginated reader.
export function useActivityPage(scope: string, filters: Filters, enabled = true) {
  const page = useInfiniteQuery({
    queryKey: ["activity-page", scope, filters],
    initialPageParam: "",
    enabled,
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams({ ...filters, status: filters.status || "all" });
      if (pageParam) query.set("cursor", pageParam);
      return api<ActivityPage>("activity?" + query, { signal });
    },
    getNextPageParam: page => page.next,
    staleTime: 0,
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
