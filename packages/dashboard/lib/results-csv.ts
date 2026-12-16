import type { ResultCell, ResultTable } from "@melon/agent-contract";

export function resultUrl(cell: ResultCell) {
  if (!cell || typeof cell !== "object") return "";
  const url = URL.parse(cell.href);
  return url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
    ? url.href : "";
}

function field(cell: ResultCell) {
  if (typeof cell === "number" || typeof cell === "boolean") return String(cell);
  const text = typeof cell === "string" ? cell : cell?.label ?? "";
  // Treat formula-like text from external sources as literal spreadsheet values.
  const prefix = /^\s*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(text) ? "'" : "";
  return '"' + prefix + text.replaceAll('"', '""') + '"';
}

export function resultsCsv(table: ResultTable, rows: ResultCell[][]) {
  // Keep the same columns even when a search hides every linked row.
  const links = table.columns.map(column => column.type === "link");
  const header = table.columns.flatMap(({ label: name }, i) => links[i] ? [name, name + " URL"] : [name]);
  const lines = rows.map(row => table.columns.flatMap((_, i) =>
    links[i] ? [field(row[i]), field(resultUrl(row[i]))] : [field(row[i])]
  ).join(","));
  return "\uFEFF" + [header.map(field).join(","), ...lines].join("\r\n") + "\r\n";
}

export function downloadCsv(table: ResultTable, rows: ResultCell[][]) {
  const blob = new Blob([resultsCsv(table, rows)], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = (table.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-") || "results") + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
