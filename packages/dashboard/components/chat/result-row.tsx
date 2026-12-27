import type { ResultCell, ResultColumn, ResultItem } from "@melon/agent-contract";
import Link from "next/link";
import { resultUrl } from "../../lib/results-csv";

function label(cell: ResultCell) {
  return cell && typeof cell === "object" ? cell.label : String(cell ?? "");
}

const shortDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

export const isDate = (column: ResultColumn) => column.type === "datetime" || column.type === "date";
function timestamp(value: string) {
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T00:00:00" : value);
}

export function display(cell: ResultCell, column: ResultColumn) {
  if (isDate(column) && typeof cell === "string" && Number.isFinite(timestamp(cell))) {
    const time = new Date(timestamp(cell));
    return <time dateTime={cell} title={column.type === "date" ? column.help : time.toLocaleString()}>{shortDate.format(time)}</time>;
  }
  const href = resultUrl(cell);
  if (href) return <a href={href} target="_blank" rel="noopener noreferrer">{label(cell)}</a>;
  return label(cell) || "—";
}

export function ResultRow({ row, columns, item, href, active, onInspect }: {
  row: ResultCell[]; columns: ResultColumn[]; item?: ResultItem; href: string;
  active?: boolean;
  onInspect?: () => void;
}) {
  // An item can supply context for a row without putting its title in any column.
  const title = item?.title ? row.findIndex((cell, i) => columns[i].type === "text" && cell === item.title) : -1;
  const latest = item?.contributors.at(-1);
  const link = item && <Link prefetch={false} scroll={false} href={href + "&" + new URLSearchParams({ record: item.id })}
    aria-label={title < 0 ? "Open " + item.title : undefined}>
    {title < 0 ? "Open" : item.title}
  </Link>;
  return <tr data-selected={active}>{row.map((cell, i) => <td key={i}>
    {i === title ? link : i === 0 && !item && onInspect && !resultUrl(cell) ?
      <button type="button" aria-expanded={active} onClick={onInspect}>{display(cell, columns[i])}</button> :
      display(cell, columns[i])}
    {i === 0 && !item && onInspect && resultUrl(cell) && <> <button type="button" aria-expanded={active} onClick={onInspect}>Open</button></>}
    {i === 0 && title < 0 && link && <> {link}</>}
    {i === 0 && latest && <small data-contributor="">By {latest.name}</small>}
  </td>)}</tr>;
}
