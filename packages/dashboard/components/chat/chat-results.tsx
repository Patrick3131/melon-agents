import { RecordDetail, resultsPath, useLinkedRecord, type ResultTeam } from "./result-item";
import { display, isDate, ResultRow } from "./result-row";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { IconAction } from "../ui/icon-action";
import { ChatLoading } from "./chat-loading";
import type { ResultColumn, ResultTable, WorkspaceResource } from "@melon/agent-contract";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download, LoaderCircle, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { downloadCsv } from "../../lib/results-csv";
import { dateRanges, dateWindow } from "../../lib/result-dates";
import styles from "./chat-results.module.css";

type ViewState = {
  fields?: string[];
  query: string; page: number; filter: string; top?: number; left?: number;
  sort?: ResultTable["defaultSort"];
};

function initialState(key: string, draft?: string): ViewState {
  const empty = { query: "", page: 0, filter: "" };
  if (typeof window === "undefined") return empty;
  try {
    const snapshot = draft && sessionStorage.getItem(JSON.stringify([key, draft]));
    return JSON.parse(snapshot || sessionStorage.getItem(key) || "null") ?? empty;
  }
  catch { return empty; }
}

export function ChatResults({ agent, target, resource, href, draft, team }: {
  agent: string; resource: WorkspaceResource; target?: string; href: string; draft?: string;
  team: ResultTeam;
}) {
  // Keep the team sheet mounted when an item opens, even for an off-page deep link.
  const router = useRouter();
  const key = JSON.stringify(["result-view", agent, resource.id, href]);
  const [plain, inspect] = useState<ResultTable["rows"][number]>();
  const [view, update] = useState<ViewState>(() => initialState(key, draft));
  const { page, query, filter } = view;
  const [needle, search] = useState(query);
  const [exporting, setExporting] = useState(false);
  const [failed, setFailed] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const top = useRef(view.top ?? 0);
  const left = useRef(view.left ?? 0);
  const opener = useRef<HTMLElement | null>(null);
  function close() {
    if (target !== undefined) router.replace(href, { scroll: false });
    inspect(undefined);
    opener.current?.focus({ preventScroll: true });
  }
  function change(next: Partial<ViewState>) {
    top.current = 0;
    if (target !== undefined || plain) close();
    setFailed(false);
    update(previous => ({ ...previous, page: 0, ...next }));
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
        if (draft && needle === view.query) sessionStorage.setItem(JSON.stringify([key, draft]), state);
      }
      catch { /* Navigation still works without storage. */ }
    };
    window.addEventListener("pagehide", save);
    return () => { window.removeEventListener("pagehide", save); save(); };
  }, [view, needle, key, draft]);

  const params = new URLSearchParams();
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
    refetchInterval: 30000,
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
  useEffect(() => {
    const frame = scroll.current;
    const grid = frame?.querySelector("table");
    if (!frame || !grid) return;
    const updateEdge = () => frame.toggleAttribute("data-more", frame.scrollWidth - frame.clientWidth - frame.scrollLeft > 1);
    const observer = new ResizeObserver(updateEdge);
    observer.observe(frame);
    observer.observe(grid);
    frame.addEventListener("scroll", updateEdge);
    return () => { observer.disconnect(); frame.removeEventListener("scroll", updateEdge); };
  }, [table]);
  if (!table) return <div role="status">{result.error ?
    <>Table unavailable. <button className="result-link" onClick={() => void result.refetch()}>Retry</button></> :
    result.isPending ? <ChatLoading>Opening table…</ChatLoading> : "No results yet."}</div>;

  const optional = table.columns.filter(c => c.optional);
  const fields = view.fields ?? [];
  const visible = table.columns.flatMap((c,i) => !c.optional || fields.includes(c.id) ? [i] : []);
  const columns = visible.map(i => table.columns[i]);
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
  const selected = target === undefined && plain && table.rows.includes(plain) ? plain : undefined;
  return (
    <section className={styles.results} aria-label={resource.name} onKeyDown={event => {
      if (!event.defaultPrevented && event.key === "Escape" && (target !== undefined || selected)) close();
    }}>
      <div className={styles.controls}>
        <div className={styles.filters}>
          <input type="search" aria-label={"Search " + table.name} placeholder="Search"
            value={needle} onChange={event => search(event.target.value)} />
          {!!optional.length && <details className={styles.fields}>
            <summary>Fields{fields.length ? " (" + fields.length + ")" : ""}</summary>
            <div>{optional.map(c => <label key={c.id}>
              <input type="checkbox" checked={fields.includes(c.id)} onChange={event => {
                const checked = event.target.checked;
                update(previous => ({ ...previous,
                  fields: checked ? [...fields, c.id] : fields.filter(id => id !== c.id),
                  sort: !checked && previous.sort?.column === c.id ? undefined : previous.sort,
                }));
              }} />{c.label}
            </label>)}</div>
          </details>}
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
        </div>
        <div className={styles.pagination}>
          <span role="status">{exporting ? "Exporting CSV…" : pending ? "Searching…" :
            total > size ? (start + 1) + "–" + end + " of " + total :
            total === 1 ? "1 result" : total + " results"}</span>
          {total > size && <>
            <IconAction label="Previous page">
              <button disabled={pending || !index} onClick={() => change({ page: index - 1 })}>
                <ChevronLeft size={16} aria-hidden />
              </button>
            </IconAction>
            <IconAction label="Next page">
              <button disabled={pending || end >= total} onClick={() => change({ page: index + 1 })}>
                <ChevronRight size={16} aria-hidden />
              </button>
            </IconAction>
          </>}
          <IconAction label="Export CSV" hint={total === 1 ? "Export 1 matching row as CSV" : "Export all " + total + " matching rows as CSV"}>
            <button disabled={pending || exporting || !total} aria-busy={exporting} onClick={() => void exportAll()}>
              {exporting ? <LoaderCircle className={styles.spinner} size={16} aria-hidden /> : <Download size={16} aria-hidden />}
              <span className={styles.format} aria-hidden>CSV</span>
            </button>
          </IconAction>
        </div>
      </div>
      {failed && <p role="alert">Couldn’t export this view. Refresh the table and try again.</p>}
        <div ref={scroll} className={styles.scroll}
          onClick={event => {
            const origin = (event.target as Element).closest<HTMLElement>("td a, td button");
            if (origin) opener.current = origin;
          }}
          onScroll={event => { top.current = event.currentTarget.scrollTop; left.current = event.currentTarget.scrollLeft; }}>
          <table aria-label={table.name}>
            <thead><tr>{columns.map(column => {
              const active = sort?.column === column.id;
              const Icon = !active ? ArrowUpDown : sort.direction === "asc" ? ArrowUp : ArrowDown;
              return <th key={column.id} scope="col" aria-sort={!active ? "none" : sort.direction === "asc" ? "ascending" : "descending"}>
                <button title={column.help} onClick={() => sortBy(column)}>
                  {column.label} <Icon size={13} aria-hidden />
                </button>
              </th>;
            })}</tr></thead>
            <tbody>{pending || !table.rows.length ?
              <tr><td colSpan={columns.length} className={styles.empty}>
                {pending ? "Loading…" : filter || needle ? "No matches. Change your search or filters." : "Nothing here yet."}
              </td></tr> :
              table.rows.map((row, i) =>
                <ResultRow key={table.items?.[i]?.id ?? i} row={visible.map(index => row[index])} columns={columns} item={table.items?.[i]}
                  active={target ? table.items?.[i]?.id === target : selected === row}
                  onInspect={!table.items ? () => inspect(selected === row ? undefined : row) : undefined}
                  href={href} />
              )}</tbody>
          </table>
        </div>
      {!pending && (target !== undefined || selected) && <div className={styles.inspector}>
        <IconAction label="Close record">
          <button type="button" className={styles.close} onClick={close}>
            <X size={16} aria-hidden />
          </button>
        </IconAction>
        {target !== undefined && <SheetRecord key={JSON.stringify([target, draft])} team={team} agent={agent}
          table={table} target={target} draft={draft} href={itemHref} />}
        {selected && <div className={styles.body}>
          <dl>{table.columns.map((column, i) => <div key={column.id}>
            <dt>{column.label}</dt><dd>{display(selected[i], column)}</dd>
          </div>)}</dl>
        </div>}
      </div>}
    </section>
  );
}

function SheetRecord({ team, agent, table, target, draft, href }: {
  team: ResultTeam; agent: string; table: ResultTable; target: string; draft?: string; href: string;
}) {
  const router = useRouter();
  const asking = draft === target;
  const local = table.items?.find(item => item.id === target);
  const linked = useLinkedRecord(agent, table.id, local ? undefined : target);
  const source = local ? table : linked.table;
  const item = source && source.items?.find(row => row.id === target);
  if (!source || !item) return <p role="status">{target && linked.pending ? "Opening record…" : "Item unavailable."}</p>;
  return <RecordDetail team={team} agent={agent} table={source} item={item} href={href}
    asking={asking} onAsk={() => router.replace(asking ? href : href + "&" + new URLSearchParams({ draft: target }), {scroll:false})} />;
}
