import { api } from "./api";

export type Column = { name: string; type: string; required: number; pk: number; hidden: number };
export type Relation = { name: string; type: "table" | "view"; columns: Column[]; sql: string;
  references: { from: string; table: string; to: string }[] };
export type DataPage = { columns: string[]; rows: (string | number | null | { base64: string })[][];
  next?: number; revision: string };
export const endpoint = (agent: string) => "workspaces/" + encodeURIComponent(agent) + "?database";
// Connected sources use a separate namespace from user-created databases.
const attached = (name: string) => name.startsWith("@") ? "&attached=" + encodeURIComponent(name.slice(1)) : "";
export const databaseName = (name: string) => name.startsWith("@") ? name.slice(1) : name;
export function database<T>(agent: string, name: string, request: object, signal?: AbortSignal, offset=0) {
  return api<T>(endpoint(agent) + attached(name) + (offset ? "&offset="+offset : ""), { method: "POST", signal, headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...request, name: databaseName(name) }) });
}
export function identifier(name: string) {
  return '"' + name.replaceAll('"', '""') + '"';
}

type Key = [string, string | number][];
function primary(relation: Relation) {
  return relation.type === "table" ? relation.columns.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk) : [];
}
function scalar(value: unknown): value is string | number {
  return typeof value === "string" || (typeof value === "number" && Number.isFinite(value) &&
    (!Number.isInteger(value) || Number.isSafeInteger(value)));
}

// Links carry typed primary-key values, never a page offset or a SQL fragment.
export function recordKey(relation:Relation,columns:string[],row:DataPage["rows"][number]) {
  const keys = primary(relation);
  if (!keys.length) return;
  const pairs: Key = [];
  for (const column of keys) {
    const value = row[columns.indexOf(column.name)];
    if (!scalar(value)) return;
    pairs.push([column.name,value]);
  }
  const key = JSON.stringify(pairs);
  if (key.length <= 2048) return key;
}

export function parseRecordKey(relation:Relation,raw:string): Key | undefined {
  if (!raw || raw.length > 2048) return;
  try {
    const values:unknown = JSON.parse(raw);
    const keys = primary(relation);
    if (keys.length && Array.isArray(values) && values.length === keys.length &&
        values.every((pair,i)=>Array.isArray(pair) && pair.length===2 &&
          pair[0]===keys[i].name && scalar(pair[1]))) return values;
  } catch { return; }
}

export function tableQuery(relation: Relation, search: string, sort: string, descending: boolean, filter = "", match?: { field:string; value:string }, key?: Key) {
  const columns = relation.columns.filter(c => c.hidden !== 1);
  const fields = columns.map(c => c.name);
  const selected = fields.includes(filter) ? [filter] : fields;
  const keys = columns.filter(c => c.pk).sort((a,b) => a.pk-b.pk).map(c => c.name);
  const order = [...new Set([...(fields.includes(sort) ? [sort] : []), ...(keys.length ? keys : fields)])];
  const clauses = [];
  const params: (string|number)[] = [];
  for (const [field,value] of key ?? []) {
    if (!fields.includes(field)) throw Error("Unknown key column");
    clauses.push(identifier(field) + " = ?");
    params.push(value);
  }
  if (match) {
    if (!fields.includes(match.field)) throw Error("Unknown related column");
    clauses.push(identifier(match.field) + " = ?");
    params.push(match.value);
  }
  if (search) {
    // Keep wide tables below the worker's expression depth limit.
    const groups = [];
    for (let i=0; i<selected.length; i+=64) {
      groups.push("(" + selected.slice(i,i+64).map(c =>
        "instr(lower(CAST(" + identifier(c) + " AS TEXT)),lower(?))>0").join(" OR ") + ")");
    }
    clauses.push("(" + groups.join(" OR ") + ")");
    params.push(...selected.map(() => search));
  }
  const where = clauses.length ? " WHERE " + clauses.join(" AND ") : "";
  const from = " FROM " + identifier(relation.name) + where;
  return { sql: "SELECT *" + from + " ORDER BY " + order.map(c =>
    identifier(c) + (descending && c === sort ? " DESC" : "")).join(", "),
    countSql: "SELECT count(*)" + from, params };
}

export function rowChange(relation: Relation, columns: string[], original: DataPage["rows"][number] | null,
  values: Map<string, string | null>) {
  if (relation.type !== "table") throw Error("Views are read only.");
  const keys = relation.columns.filter(c => c.pk);
  const writable = relation.columns.filter(c => !c.hidden && values.has(c.name) && !(original && c.pk));
  const fields = writable.map(c => identifier(c.name));
  const params: (number|string|null)[] = writable.map(c => values.get(c.name)!);
  const target = identifier(relation.name);
  if (!original) return { sql: "INSERT INTO " + target + (fields.length
    ? " (" + fields.join(",") + ") VALUES (" + fields.map(() => "?").join(",") + ")" : " DEFAULT VALUES"), params };
  if (!keys.length || !fields.length) throw Error("Choose an editable field in a record with a primary key.");
  for (const key of keys) {
    const value = original[columns.indexOf(key.name)];
    if (typeof value !== "string" && typeof value !== "number") throw Error("This record has no editable key.");
    params.push(value);
  }
  return { sql: "UPDATE " + target + " SET " + fields.map(f => f + "=?").join(",") +
    " WHERE " + keys.map(k => identifier(k.name) + "=?").join(" AND "), params };
}

export async function exportRows(agent: string, name: string, request: object, format: "csv" | "json" | "xlsx", table: string) {
  const response = await fetch("/api/" + endpoint(agent) + attached(name) + "&download=" + encodeURIComponent(databaseName(name)), {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...request, format }),
  });
  if (!response.ok) throw Error((await response.json()).error ?? "Export failed.");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await response.blob());
  const label = table.replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(0, 100);
  const filename = databaseName(name).split("/").at(-1);
  link.download = (filename === label ? label : filename + "-" + label) + "." + format;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
