"use client";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";
import { parseCsv } from "../../lib/csv";
import s from "./data-preview.module.css";

const size = 50;
function CsvGrid({ text }: { text: string }) {
  const data = useMemo(() => {
    try { return parseCsv(text); }
    catch (error) { return error instanceof Error ? error.message : "Unable to parse CSV."; }
  }, [text]);
  const [query, search] = useState("");
  const [page, go] = useState(0);
  const [order, sort] = useState({ column:-1, desc:false });
  const rows = useMemo(() => {
    if (typeof data === "string") return [];
    const term = query.toLowerCase();
    const found = data.rows.filter(row => !term || row.some(value => value.toLowerCase().includes(term)));
    const collator = new Intl.Collator(undefined, {numeric:true});
    const { column, desc } = order;
    return column < 0 ? found : found.sort((a,b) => (desc ? -1 : 1) * collator.compare(a[column], b[column]));
  }, [data, query, order]);
  if (typeof data === "string") return <><p role="status">{data} Showing source.</p><pre>{text}</pre></>;
  const start = Math.min(page, Math.max(0, Math.ceil(rows.length/size)-1)) * size;
  const Arrow = order.desc ? ArrowDown : ArrowUp;
  return <section className={s.csv} aria-label="CSV preview">
    <header>
      <input type="search" aria-label="Search rows" placeholder="Search rows" value={query}
        onChange={event => { search(event.target.value); go(0); }}/>
      <span>{rows.length ? start+1 : 0}–{Math.min(rows.length,start+size)} of {rows.length}</span>
      {rows.length > size && <>
        <button aria-label="Previous page" disabled={!start} onClick={() => go(start/size-1)}><ChevronLeft size={16}/></button>
        <button aria-label="Next page" disabled={start+size >= rows.length} onClick={() => go(start/size+1)}><ChevronRight size={16}/></button>
      </>}
    </header>
    <div tabIndex={0} role="region" aria-label="CSV rows">
      <table><thead><tr>{data.headers.map((value,i) =>
        <th key={i} aria-sort={order.column !== i ? "none" : order.desc ? "descending" : "ascending"}>
          <button onClick={() => { sort({column:i, desc:order.column === i && !order.desc}); go(0); }}>
            {value || "Column " + (i+1)}{i === order.column && <Arrow size={14} aria-hidden/>}
          </button>
        </th>)}</tr></thead>
        <tbody>{rows.slice(start,start+size).map((row,i) => <tr key={i}>
          {row.map((value,j) => <td key={j}>{value}</td>)}
        </tr>)}</tbody>
      </table>
      {!rows.length && <p>{query ? "No matching rows." : "No rows yet."}</p>}
    </div>
  </section>;
}

function JsonNode({ name, value, root = false }: { name:string; value:unknown; root?:boolean }) {
  const [open, toggle] = useState(root);
  const [count, more] = useState(size);
  if (!value || typeof value !== "object") return <div><strong>{name}</strong> {JSON.stringify(value)}</div>;
  const keys = Object.keys(value);
  return <details open={open} onToggle={event => toggle(event.currentTarget.open)}>
    <summary>{name} <small>{Array.isArray(value) ? "[" + keys.length + "]" : "{" + keys.length + "}"}</small></summary>
    {open && <div>{keys.slice(0,count).map(key =>
      <JsonNode key={key} name={key} value={(value as Record<string,unknown>)[key]}/>)}
      {count < keys.length && <button onClick={() => more(count+size)}>Show more</button>}
    </div>}
  </details>;
}

export default function DataPreview({name,text}:{name:string;text:string}) {
  if (/\.csv$/i.test(name)) return <CsvGrid text={text}/>;
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { return <><p role="status">Invalid JSON. Showing source.</p><pre>{text}</pre></>; }
  return <div className={s.json}><JsonNode name="JSON" value={value} root /></div>;
}
