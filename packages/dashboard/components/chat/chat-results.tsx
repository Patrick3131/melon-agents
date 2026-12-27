import { Finding, resultsPath } from "./result-item";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChatLoading } from "./chat-loading";
import type { ResultCell, ResultColumn, ResultTable, WorkspaceResource } from "@melon/agent-contract";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { downloadCsv, resultUrl } from "../../lib/results-csv";
import { dateRanges, dateWindow } from "../../lib/result-dates";
import styles from "./chat-results.module.css";


function label(cell: ResultCell) {
  return cell && typeof cell === "object" ? cell.label : String(cell ?? "");
}

const shortDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

const isDate = (column: ResultColumn) => column.type === "datetime" || column.type === "date";
function timestamp(value: string) {
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T00:00:00" : value);
}

function display(cell: ResultCell, column: ResultColumn) {
  if (isDate(column) && typeof cell === "string" && Number.isFinite(timestamp(cell))) {
    const time = new Date(timestamp(cell));
    return <time dateTime={cell} title={column.type === "date" ? column.help : time.toLocaleString()}>{shortDate.format(time)}</time>;
  }
  const href = resultUrl(cell);
  if (href) return <a href={href} target="_blank" rel="noopener noreferrer">{label(cell)}</a>;
  return label(cell) || "—";
}

type ViewState = {
  query: string; page: number; filter: string; expanded?: string; ask?: string; top?: number;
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

export function ChatResults({ agent, target, resource, href, draft }: {
  agent: string; resource: WorkspaceResource; target?: string; href: string; draft?: string;
}) {
  const key = JSON.stringify(["result-view", agent, resource.id, target]);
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
  function change(next: Partial<ViewState>) {
    top.current = 0;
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
        const state = JSON.stringify({ ...view, query: needle, top: top.current });
        sessionStorage.setItem(key, state);
        if (ask && needle === view.query) sessionStorage.setItem(JSON.stringify([key, ask]), state);
      }
      catch { /* Navigation still works without storage. */ }
    };
    window.addEventListener("pagehide", save);
    return () => { window.removeEventListener("pagehide", save); save(); };
  }, [view, needle, key, ask]);

  const params = new URLSearchParams();
  if (target !== undefined) params.set("record", target);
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
    if (scroll.current && !pending) scroll.current.scrollTop = top.current;
  }, [pending, path, table]);
  if (!table) return <div role="status">{result.error ?
    <>Collection unavailable. <button className="result-link" onClick={() => void result.refetch()}>Retry</button></> :
    result.isPending ? <ChatLoading>Opening collection…</ChatLoading> : "No results yet."}</div>;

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
  return (
    <section className={styles.results} aria-label={resource.name}>
      {target === undefined && <div className={styles.controls}>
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
          {table.items && <select aria-label="Sort results" value={sort?.column ?? ""}
            onChange={event => sortBy(table.columns.find(c => c.id === event.target.value)!)}>
            {!sort && <option disabled value="">Sort by</option>}
            {table.columns.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>}
          {table.items && sort && <button aria-label={sort.direction === "asc" ? "Sort descending" : "Sort ascending"}
            onClick={() => sortBy(table.columns.find(c => c.id === sort.column)!)}>
            {sort.direction === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
          </button>}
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
      {failed && <p role="alert">Couldn’t export this view. Refresh the collection and try again.</p>}
      {pending ? null : !table.rows.length ?
        <p role="status">{target !== undefined ? "Item unavailable." : filter || needle ? "No matches. Change your search or filters." : "Nothing here yet."}</p> :
        <div ref={scroll} className={styles.scroll} onScroll={event => { top.current = event.currentTarget.scrollTop; }}>
          {table.items ? table.items.map(item => (
            <Finding key={item.id} agent={agent} table={table} item={item} open={expanded === item.id}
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
            <tbody>{table.rows.map((row, i) =>
              <tr key={i}>{row.map((cell, j) => <td key={j}>{display(cell, table.columns[j])}</td>)}</tr>
            )}</tbody>
          </table>}
        </div>}
    </section>
  );
}
