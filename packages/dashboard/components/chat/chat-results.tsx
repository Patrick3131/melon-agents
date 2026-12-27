import { RecordDetail, resultsPath, type ResultTeam } from "./result-item";
import { display, isDate, ResultRow } from "./result-row";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChatLoading } from "./chat-loading";
import type { ResultColumn, ResultTable, WorkspaceResource } from "@melon/agent-contract";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { downloadCsv } from "../../lib/results-csv";
import { dateRanges, dateWindow } from "../../lib/result-dates";
import styles from "./chat-results.module.css";

type ViewState = {
  query: string; page: number; filter: string; expanded?: string; ask?: string; top?: number; left?: number;
  sort?: ResultTable["defaultSort"];
};

function initialState(key: string, target?: string, draft?: string): ViewState {
  const empty = { query: "", page: 0, filter: "", expanded: target };
  if (typeof window === "undefined") return empty;
  try {
    const snapshot = draft && sessionStorage.getItem(JSON.stringify([key, draft]));
    return JSON.parse(snapshot || sessionStorage.getItem(key) || "null") ?? empty;
  }
  catch { return empty; }
}

export function ChatResults({ agent, target, resource, href, draft, team }: {
  agent: string; resource: WorkspaceResource; target?: string; href: string; draft?: string;
  team?: ResultTeam;
}) {
  // Keep the team sheet mounted when an item opens, even for an off-page deep link.
  const router = useRouter();
  const key = JSON.stringify(["result-view", agent, resource.id, team ? href : target]);
  const [plain, inspect] = useState<ResultTable["rows"][number]>();
  const [view, update] = useState<ViewState>(() => {
    const saved = initialState(key, target, draft);
    return draft ? { ...saved, expanded: draft, ask: draft } : saved;
  });
  const { expanded, page, query, filter, ask } = view;
  const [needle, search] = useState(query);
  const [exporting, setExporting] = useState(false);
  const [failed, setFailed] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const top = useRef(view.top ?? 0);
  const left = useRef(view.left ?? 0);
  const opener = useRef<HTMLElement | null>(null);
  function close() {
    if (team && target !== undefined) router.replace(href, { scroll: false });
    inspect(undefined);
    opener.current?.focus({ preventScroll: true });
  }
  function change(next: Partial<ViewState>) {
    top.current = 0;
    if (team && (target !== undefined || plain)) close();
    setFailed(false);
    update(previous => ({ ...previous, page: 0, expanded: undefined, ask: undefined, ...next }));
  }
  useEffect(() => {
    if (needle === query) return;
    const timer = setTimeout(() => change({ query: needle }), 200);
    return () => clearTimeout(timer);
  }, [needle, query]);
  useEffect(() => {
    const save = () => {
      try {
        const state = JSON.stringify({ ...view, query: needle, top: top.current, left: left.current });
        sessionStorage.setItem(key, state);
        if (ask && needle === view.query) sessionStorage.setItem(JSON.stringify([key, ask]), state);
      }
      catch { /* Navigation still works without storage. */ }
    };
    window.addEventListener("pagehide", save);
    return () => { window.removeEventListener("pagehide", save); save(); };
  }, [view, needle, key, ask]);

  const params = new URLSearchParams();
  if (!team && target !== undefined) params.set("record", target);
  if (query) params.set("search", query);
  if (view.sort) {
    params.set("sort", view.sort.column);
    params.set("direction", view.sort.direction);
  }
  if (filter) {
    const [range, column] = filter.split(":");
    const [from, until] = dateWindow(range);
    params.set("date", column);
    if (Number.isFinite(from)) params.set("from", String(from));
    if (Number.isFinite(until)) params.set("until", String(until));
  }
  const exportPath = resultsPath(agent, resource.id) + (params.size ? "&" + params : "");
  const path = exportPath + "&page=" + page;
  const result = useQuery({
    queryKey: ["results", agent, resource.id, path],
    queryFn: ({ signal }) => api<ResultTable[]>(path, { signal }),
    placeholderData: keepPreviousData,
    staleTime: 0, gcTime: 0, refetchInterval: 30000,
    retry: false,
  });
  const table = result.error ? undefined : result.data?.[0];
  const pending = result.isPlaceholderData || needle !== query;
  useEffect(() => {
    if (scroll.current && !pending) {
      scroll.current.scrollTop = top.current;
      scroll.current.scrollLeft = left.current;
    }
  }, [pending, path, table]);
  if (!table) return <div role="status">{result.error ?
    <>Table unavailable. <button className="result-link" onClick={() => void result.refetch()}>Retry</button></> :
    result.isPending ? <ChatLoading>Opening table…</ChatLoading> : "No results yet."}</div>;

  const sort = table.columns.some(c => c.id === view.sort?.column) ? view.sort : table.defaultSort;
  const { total, size, index } = table.page ?? { total: table.rows.length, size: table.rows.length, index: 0 };
  const start = index * size;
  const end = start + table.rows.length;
  const sortBy = (column: ResultColumn) => change({ sort: {
    column: column.id,
    direction: sort?.column === column.id ? sort.direction === "asc" ? "desc" : "asc" : isDate(column) ? "desc" : "asc",
  } });
  async function exportAll() {
    setFailed(false);
    setExporting(true);
    try {
      const [all] = await api<ResultTable[]>(exportPath);
      if (!all || all.id !== table?.id || all.page) throw Error();
      downloadCsv(all, all.rows);
    } catch { setFailed(true); }
    finally { setExporting(false); }
  }
  const itemHref = target === undefined ? href : href + "&" + new URLSearchParams({ record: target });
  const showGrid = !!team || target === undefined;
  const selected = team && target === undefined && plain && table.rows.includes(plain) ? plain : undefined;
  return (
    <section className={styles.results} aria-label={resource.name} onKeyDown={event => {
      if (event.key === "Escape" && team && (target !== undefined || selected)) close();
    }}>
      {showGrid && <div className={styles.controls}>
        <div className={styles.actions}>
          <input type="search" aria-label={"Search " + table.name} placeholder="Search"
            value={needle} onChange={event => search(event.target.value)} />
          {table.columns.some(isDate) && (
            <select aria-label="Filter by date" value={filter}
              onChange={event => change({ filter: event.target.value })}>
              <option value="">All dates</option>
              {table.columns.filter(isDate).map(({ id, label: name }) => (
                <optgroup key={id} label={name}>
                  {dateRanges.map(([key, text]) => (
                    <option key={key} value={key + ":" + id}>{name} · {text}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
          <div className={styles.pagination}>
            <span role="status">{pending ? "Searching…" : total > size ? (start + 1) + "–" + end + " of " + total :
              total === 1 ? "1 result" : total + " results"}</span>
            {total > size && <>
              <button aria-label="Previous page" disabled={pending || !index} onClick={() => change({ page: index - 1 })}><ChevronLeft size={16} /></button>
              <button aria-label="Next page" disabled={pending || end >= total} onClick={() => change({ page: index + 1 })}><ChevronRight size={16} /></button>
            </>}
            <button aria-label="Export CSV" disabled={pending || exporting || !total} title={"Export all " + total + " matching rows"}
              onClick={() => void exportAll()}>
              <Download size={15} aria-hidden /><span>{exporting ? "Exporting…" : "Export CSV"}</span>
            </button>
          </div>
        </div>
      </div>}
      {failed && <p role="alert">Couldn’t export this view. Refresh the table and try again.</p>}
      {!pending && !showGrid && !table.rows.length ? <p role="status">Item unavailable.</p> :
        <div ref={scroll} className={styles.scroll}
          onClick={event => {
            const origin = (event.target as Element).closest<HTMLElement>("td a, td button");
            if (origin) opener.current = origin;
          }}
          onScroll={event => { top.current = event.currentTarget.scrollTop; left.current = event.currentTarget.scrollLeft; }}>
          {table.items && !showGrid ? table.items.map(item => (
            <RecordDetail key={item.id} agent={agent} table={table} item={item} open={expanded === item.id}
              asking={ask === item.id} href={itemHref}
              onAsk={() => update({ ...view, expanded: item.id, ask: ask === item.id ? undefined : item.id })}
              toggle={() => update({ ...view, expanded: expanded === item.id ? undefined : item.id, ask: undefined })} />
          )) : <table aria-label={table.name}>
            <thead><tr>{table.columns.map(column => {
              const active = sort?.column === column.id;
              const Icon = !active ? ArrowUpDown : sort.direction === "asc" ? ArrowUp : ArrowDown;
              return <th key={column.id} scope="col" aria-sort={!active ? "none" : sort.direction === "asc" ? "ascending" : "descending"}>
                <button title={column.help} onClick={() => sortBy(column)}>
                  {column.label} <Icon size={13} aria-hidden />
                </button>
              </th>;
            })}</tr></thead>
            <tbody>{pending || !table.rows.length ?
              <tr><td colSpan={table.columns.length} className={styles.empty}>
                {pending ? "Loading…" : filter || needle ? "No matches. Change your search or filters." : "Nothing here yet."}
              </td></tr> :
              table.rows.map((row, i) =>
                <ResultRow key={table.items?.[i]?.id ?? i} row={row} columns={table.columns} item={table.items?.[i]}
                  active={target ? table.items?.[i]?.id === target : selected === row}
                  onInspect={team && !table.items ? () => inspect(selected === row ? undefined : row) : undefined}
                  href={href} />
              )}</tbody>
          </table>}
        </div>}
      {team && !pending && (target !== undefined || selected) && <div className={styles.inspector}>
        <button type="button" className={styles.close} aria-label="Close record" title="Close record" onClick={close}>
          <X size={16} aria-hidden />
        </button>
        {target !== undefined && <SheetRecord key={JSON.stringify([target, draft])} team={team} agent={agent}
          table={table} target={target} draft={draft} href={itemHref} close={close} />}
        {selected && <div className={styles.body}>
          <dl>{table.columns.map((column, i) => <div key={column.id}>
            <dt>{column.label}</dt><dd>{display(selected[i], column)}</dd>
          </div>)}</dl>
        </div>}
      </div>}
    </section>
  );
}

function SheetRecord({ team, agent, table, target, draft, href, close }: {
  team: ResultTeam; agent: string; table: ResultTable; target: string; draft?: string; href: string; close: () => void;
}) {
  const [asking, ask] = useState(draft === target);
  const local = table.items?.find(item => item.id === target);
  const path = resultsPath(agent, table.id) + "&" + new URLSearchParams({ record: target });
  const linked = useQuery({
    queryKey: ["results", agent, table.id, path],
    queryFn: ({ signal }) => api<ResultTable[]>(path, { signal }),
    enabled: !local && !!target,
    staleTime: 0, gcTime: 0, retry: false,
  });
  const source = local ? table : !linked.error && linked.data?.find(t => t.id === table.id);
  const item = source && source.items?.find(row => row.id === target);
  if (!source || !item) return <p role="status">{target && linked.isPending ? "Opening record…" : "Item unavailable."}</p>;
  return <RecordDetail team={team} agent={agent} table={source} item={item} open href={href}
    asking={asking} onAsk={() => ask(!asking)} toggle={close} />;
}
