import { Finding, resultsPath } from "./result-item";
import { useQueryClient } from "@tanstack/react-query";
import { ChatLoading } from "./chat-loading";
import type { ResultCell, ResultColumn, ResultTable, WorkspaceResource } from "@melon/agent-contract";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download, Table2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useChatRead } from "./chat-queries";
import { downloadCsv, resultUrl } from "../../lib/results-csv";
import { dateRanges, dateWindow } from "../../lib/result-dates";
import styles from "./chat-results.module.css";

const pageSize = 20;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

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
  query: string; page: number; filter: string; expanded: string; top: number;
  sort: { column?: string; direction: number };
};

function ResultsTable({ table, children, agent, target, inChat }: {
  table: ResultTable; children: ReactNode; agent: string; target?: string; inChat?: boolean;
}) {
  const key = ["result-view", agent, table.id].join(":");
  const [saved] = useState<ViewState | undefined>(() => {
    if (target || typeof window === "undefined") return;
    try { return JSON.parse(sessionStorage.getItem(key) ?? "null"); } catch { return; }
  });
  const [expanded, expand] = useState(target ?? saved?.expanded ?? "");
  const [query, search] = useState(saved?.query ?? "");
  const [page, go] = useState(saved?.page ?? 0);
  const [filter, setFilter] = useState(saved?.filter ?? "");
  const [sort, order] = useState(saved?.sort ?? { column: table.defaultSort?.column, direction: table.defaultSort?.direction === "asc" ? 1 : -1 });
  const sortIndex = table.columns.findIndex(c => c.id === sort.column);
  const [range, dateId] = [filter.slice(0, filter.indexOf(":")), filter.slice(filter.indexOf(":") + 1)];
  const index = table.columns.findIndex(c => c.id === dateId && isDate(c));
  const [from, until] = dateWindow(range);
  const scroll = useRef<HTMLDivElement>(null);
  const restore = useRef(saved?.top ?? 0);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = restore.current;
    restore.current = 0;
  }, [page, query, sort, filter]);
  useEffect(() => {
    if (target) return;
    const element = scroll.current;
    const save = () => {
      try {
        sessionStorage.setItem(key, JSON.stringify({
          query, page, filter, expanded, sort, top: element?.scrollTop ?? 0,
        }));
      } catch { /* Storage may be disabled. Keep navigation available. */ }
    };
    // A hard reload can skip React's cleanup.
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [query, page, filter, expanded, sort, key, target]);
  const items = new Map(table.rows.map((row, i) => [row, table.items?.[i]]));
  const needle = query.trim().toLowerCase();
  const rows = table.rows.filter(row => {
    if (target) return items.get(row)?.id === target;
    if (index >= 0) {
      const time = timestamp(label(row[index]));
      if (!(time >= from && time < until)) return false;
    }
    const item = items.get(row);
    return !needle || item?.contributors.some(c => [c.name, c.note].join(" ").toLowerCase().includes(needle)) ||
      item?.details?.some(d => [d.label, d.value].join(" ").toLowerCase().includes(needle)) ||
      item?.id.toLowerCase().includes(needle) || row.some(cell =>
      label(cell).toLowerCase().includes(needle) ||
      (cell && typeof cell === "object" && cell.href.toLowerCase().includes(needle))
    );
  });
  if (sortIndex >= 0) rows.sort((a, b) => {
    const x = a[sortIndex], y = b[sortIndex];
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    if (isDate(table.columns[sortIndex])) return sort.direction * (timestamp(label(x)) - timestamp(label(y)));
    return sort.direction * (typeof x === "number" && typeof y === "number"
      ? x - y : collator.compare(label(x), label(y)));
  });
  const lastPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
  useEffect(() => { if (page > lastPage) go(lastPage); }, [page, lastPage]);
  const start = Math.min(page, lastPage) * pageSize;
  const end = Math.min(start + pageSize, rows.length);
  return (
    <>
      <div className={styles.controls}>
        {children}
        {!target && table.rows.length > 0 && <div className={styles.actions}>
          <input type="search" aria-label={"Search " + table.name} placeholder="Search"
            value={query} onChange={event => { search(event.target.value); go(0); }} />
          {table.columns.some(isDate) && (
            <select aria-label="Filter by date" value={filter}
              onChange={event => { setFilter(event.target.value); go(0); }}>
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
          {table.items && <select aria-label="Sort results" value={sort.column ?? ""}
            onChange={e => { order({ column: e.target.value, direction: isDate(table.columns.find(c => c.id === e.target.value)!) ? -1 : 1 }); go(0); }}>
            {!sort.column && <option disabled value="">Sort by</option>}
            {table.columns.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>}
          {table.items && sort.column && <button aria-label={sort.direction === 1 ? "Sort descending" : "Sort ascending"}
            onClick={() => { order({ ...sort, direction: -sort.direction }); go(0); }}>
            {sort.direction === 1 ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
          </button>}
          <div className={styles.pagination}><span role="status">{rows.length ? (start + 1) + "–" + end + " of " + rows.length : "0 results"}</span>
          {rows.length > pageSize && <>
            <button aria-label="Previous page" disabled={!page} onClick={() => go(page - 1)}><ChevronLeft size={16} /></button>
            <button aria-label="Next page" disabled={end === rows.length} onClick={() => go(page + 1)}><ChevronRight size={16} /></button>
          </>}
          <button aria-label="Export CSV" disabled={!rows.length} title={"Export all " + rows.length + " matching rows"}
            onClick={() => downloadCsv(table, rows)}>
            <Download size={15} aria-hidden /><span>Export CSV</span>
          </button></div>
        </div>}
      </div>
      {!table.rows.length && table.items && table.recipients?.some(recipient => recipient.id === agent) ?
        <p>No shared findings yet. Ask this agent to research a topic and save its findings here.{" "}
          <a className="result-link" href={inChat ? "#conversation" : "/chat/" + encodeURIComponent(agent)}>
            {inChat ? "Return to chat" : "Start a chat"}
          </a>
        </p> :
      !rows.length ? <p>{filter ? "No matches. Change the date filter or search." : needle ? "No matches. Try another search." : "No results saved yet."}</p> :
        <div ref={scroll} className={styles.scroll}>
          {table.items ? rows.slice(start, end).map(row => {
            const item = items.get(row)!;
            return <Finding key={item.id} agent={agent} table={table} item={item} open={expanded === item.id}
              toggle={() => expand(expanded === item.id ? "" : item.id)} />;
          }) : <table aria-label={table.name}>
            <thead><tr>{table.columns.map(column => {
              const active = sort.column === column.id;
              const Icon = !active ? ArrowUpDown : sort.direction === 1 ? ArrowUp : ArrowDown;
              return <th key={column.id} scope="col" aria-sort={!active ? "none" : sort.direction === 1 ? "ascending" : "descending"}>
                <button title={column.help} onClick={() => { order({ column: column.id, direction: active ? -sort.direction : isDate(column) ? -1 : 1 }); go(0); }}>
                  {column.label} <Icon size={13} aria-hidden />
                </button>
              </th>;
            })}</tr></thead>
            <tbody>{rows.slice(start, end).map((row, i) =>
              <tr key={i}>{row.map((cell, j) => <td key={j}>{display(cell, table.columns[j])}</td>)}</tr>
            )}</tbody>
          </table>}
        </div>}
    </>
  );
}

export function ChatResults({ agent, target, inChat, resource }: { agent: string; resource?: WorkspaceResource; target?: string; inChat?: boolean }) {
  const client = useQueryClient();
  const [selected, select] = useState(() => client.getQueryData<string>(["selected-results", agent]) ?? "");
  const { data: tables, error, refetch } = useChatRead<ResultTable[]>(
    resource ? ["results", agent, resource.id] : ["results", agent], resultsPath(agent, resource?.id),
    { refetchInterval: 30000 },
  );
  const pointed = target && tables?.find(t => t.items?.some(i => encodeURIComponent(i.id) === target));
  const current = pointed || tables?.find(t => t.id === selected) || tables?.[0];
  const focus = target && current?.items?.find(i => encodeURIComponent(i.id) === target)?.id;
  const tools = (
    <div className={styles.datasets}>
      {resource ? <details className={styles.access}>
        <summary>{resource.name} · Who has access?</summary>
        <strong>{resource.audience}</strong><p>{resource.actions}</p><small>{resource.storage}</small>
      </details> : <span className={styles.scope} title="Shared across conversations">
        <Table2 size={15} aria-hidden /> {tables?.length === 1 && <strong>{current?.name}</strong>} {current?.audience ?? "Across conversations"}
      </span>}
      {target && tables && <a className="result-link" href={resource ? "#workspace/data/" + resource.id : "#workspace/results"}>
        {focus ? "View all" : "Item unavailable · View all"}
      </a>}
      {!target && tables && tables.length > 1 && tables.map(table => (
        <button key={table.id} aria-pressed={table === current} onClick={() => { select(table.id); client.setQueryData(["selected-results", agent], table.id); }}>
          {table.name} · {table.rows.length}
        </button>
      ))}
      {error && <button onClick={() => void refetch()}>Retry loading results</button>}
    </div>
  );
  return (
    <section className={styles.results} aria-label={resource?.name ?? "Results shared across conversations"}>
      {current && (!target || focus) ? (
        <ResultsTable agent={agent} table={current} target={focus} inChat={inChat} key={agent + current.id + target}>{tools}</ResultsTable>
      ) : (
        <>
          <div className={styles.controls}>{tools}</div>
          {target && tables ? null : !tables && !error ? <ChatLoading>Opening collection…</ChatLoading> :
            <p role="status">{error ? "This collection is unavailable. Try again or open another collection." : "No results saved yet."}</p>}
        </>
      )}
    </section>
  );
}
