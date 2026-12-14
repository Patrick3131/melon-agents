import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { groupRuns, type RunSummary } from "../../lib/history";

type HistoryPage = {
  rows: RunSummary[];
  total: number;
  pages: number;
  hasChats: boolean;
  hasGroups: boolean;
  active: boolean;
};
const size = 10;

// Studio can supply a plain list. Hosts with server pagination return a page.
export function useRunHistory(enabled: boolean, revision: number, paged: boolean,
  isChat: (run: RunSummary) => boolean, selectedChat: boolean) {
  const [response, setResponse] = useState<{ path: string; data: HistoryPage | RunSummary[] }>();
  const data = response?.data;
  const [listError, setListError] = useState("");
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [flat, setFlat] = useState(false);
  const [includeChats, setIncludeChats] = useState(false);
  const showChats = includeChats || selectedChat;
  const path = paged ? "runs?" + new URLSearchParams({
    page: String(page), size: String(size), q: query.trim(), status: filter,
    chats: showChats ? "1" : "0", flat: flat ? "1" : "0",
  }) : "runs";
  const delaySearch = paged && !!query.trim();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loading = false;
    async function load() {
      if (loading || signal.aborted) return;
      clearTimeout(timer);
      loading = true;
      try {
        const result = await api<HistoryPage | RunSummary[]>(path, { signal });
        if (signal.aborted) return;
        setResponse({ path, data: result });
        setListError("");
        const active = Array.isArray(result)
          ? result.some(row => row.status === "running" || row.status === "queued")
          : result.active;
        if (active) timer = setTimeout(load, 2000);
      } catch {
        if (signal.aborted) return;
        setListError("Couldn’t load run history. Retrying…");
        timer = setTimeout(load, 5000);
      } finally {
        loading = false;
      }
    }
    if (delaySearch) timer = setTimeout(load, 200);
    else void load();
    window.addEventListener("focus", load);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", load);
    };
  }, [enabled, revision, path, delaySearch]);

  const local = Array.isArray(data);
  const runs = local ? data.filter(r =>
    (showChats || !isChat(r)) && (filter === "all" || r.status === filter) &&
    [r.subject, r.agentName, r.id].join(" ").toLowerCase().includes(query.trim().toLowerCase())
  ) : data?.rows;
  const groups = groupRuns(runs ?? [], flat);
  const pages = local ? Math.ceil(groups.length / size) : data?.pages;
  useEffect(() => {
    if (pages !== undefined && page > Math.max(1, pages)) setPage(Math.max(1, pages));
  }, [pages, page]);
  return {
    runs, listError, query, filter, flat, showChats, page, pages, setPage,
    pending: response?.path !== path && !listError,
    total: local ? runs?.length : data?.total,
    hasChats: local ? data.some(isChat) : data?.hasChats,
    hasGroups: local ? runs?.some(r => r.conversationId) : data?.hasGroups,
    groups: local ? groups.slice((page - 1) * size, page * size) : groups,
    search(value: string) { setQuery(value); setPage(1); },
    selectStatus(value: string) { setFilter(value); setPage(1); },
    toggleChats() { setIncludeChats(!includeChats); setPage(1); },
    toggleFlat() { setFlat(!flat); setPage(1); },
  };
}
