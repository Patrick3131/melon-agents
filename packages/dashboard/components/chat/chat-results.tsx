import { ChatLoading } from "./chat-loading";
import type { ResultCell, ResultColumn, ResultTable } from "@melon/agent-contract";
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

function ResultsTable({ table, children }: { table: ResultTable; children: ReactNode }) {
  const [query, search] = useState("");
  const [page, go] = useState(0);
  const [filter, setFilter] = useState("");
  const [sort, order] = useState({ column: table.defaultSort?.column, direction: table.defaultSort?.direction === "asc" ? 1 : -1 });
  const sortIndex = table.columns.findIndex(c => c.id === sort.column);
  const [range, dateId] = [filter.slice(0, filter.indexOf(":")), filter.slice(filter.indexOf(":") + 1)];
  const index = table.columns.findIndex(c => c.id === dateId && isDate(c));
  const [from, until] = dateWindow(range);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [page, query, sort, filter]);
  const needle = query.trim().toLowerCase();
  const rows = table.rows.filter(row => {
    if (index >= 0) {
      const time = timestamp(label(row[index]));
      if (!(time >= from && time < until)) return false;
    }
    return !needle || row.some(cell =>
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
        <div className={styles.actions}>
          <input type="search" aria-label={"Search " + table.name} placeholder={"Search " + table.name.toLowerCase()}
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
          <span role="status">{rows.length ? (start + 1) + "–" + end + " of " + rows.length : "0 results"}</span>
          {rows.length > pageSize && <>
            <button aria-label="Previous page" disabled={!page} onClick={() => go(page - 1)}><ChevronLeft size={16} /></button>
            <button aria-label="Next page" disabled={end === rows.length} onClick={() => go(page + 1)}><ChevronRight size={16} /></button>
          </>}
          <button aria-label="Export CSV" disabled={!rows.length} title={"Export all " + rows.length + " matching rows"}
            onClick={() => downloadCsv(table, rows)}>
            <Download size={15} aria-hidden /><span>Export CSV</span>
          </button>
        </div>
      </div>
      {!rows.length ? <p>{filter ? "No matches. Change the date filter or search." : needle ? "No matches. Try another search." : "No results saved yet."}</p> :
        <div ref={scroll} className={styles.scroll}>
          <table aria-label={table.name}>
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
          </table>
        </div>}
    </>
  );
}

export function ChatResults({ agent }: { agent: string }) {
  const [selected, select] = useState("");
  const { data: tables, error, refetch } = useChatRead<ResultTable[]>(
    ["results", agent], "conversations?agent=" + encodeURIComponent(agent) + "&results=1",
    { refetchInterval: 30000 },
  );
  const current = tables?.find(t => t.id === selected) ?? tables?.[0];
  const tools = (
    <div className={styles.datasets}>
      <span className={styles.scope} title="Shared across conversations">
        <Table2 size={15} aria-hidden /> Shared
      </span>
      {tables && tables.length > 1 && tables.map(table => (
        <button key={table.id} aria-pressed={table === current} onClick={() => select(table.id)}>
          {table.name} · {table.rows.length}
        </button>
      ))}
      {error && <button onClick={() => void refetch()}>Retry loading results</button>}
    </div>
  );
  return (
    <section className={styles.results} aria-label="Results shared across conversations">
      {current ? (
        <ResultsTable table={current} key={current.id}>{tools}</ResultsTable>
      ) : (
        <>
          <div className={styles.controls}>{tools}</div>
          {!tables && !error ? <ChatLoading>Loading results…</ChatLoading> :
            <p role="status">{error ? "Couldn’t load results." : "No results saved yet."}</p>}
        </>
      )}
    </section>
  );
}
