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

function display(cell: ResultCell, column: ResultColumn) {
  if (isDate(column) && typeof cell === "string" && Number.isFinite(timestamp(cell))) {
    const time = new Date(timestamp(cell));
    return <time dateTime={cell} title={column.type === "date" ? column.help : time.toLocaleString()}>{shortDate.format(time)}</time>;
  }
  const href = resultUrl(cell);
  if (href) return <a href={href} target="_blank" rel="noopener noreferrer">{label(cell)}</a>;
  return label(cell) || "—";
}

export function ResultRow({ row, columns, item, href }: {
  row: ResultCell[]; columns: ResultColumn[]; item?: ResultItem; href: string;
}) {
  // An item can supply context for a row without putting its title in any column.
  const title = item?.title ? row.findIndex((cell, i) => columns[i].type === "text" && cell === item.title) : -1;
  const link = item && <Link prefetch={false} href={href + "&" + new URLSearchParams({ record: item.id })}
    aria-label={title < 0 ? "Open " + item.title : undefined}>
    {title < 0 ? "Open" : item.title}
  </Link>;
  return <tr>{row.map((cell, i) => <td key={i}>
    {i === title ? link : display(cell, columns[i])}
    {i === 0 && title < 0 && link && <> {link}</>}
  </td>)}</tr>;
}
