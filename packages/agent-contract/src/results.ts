/** Safe dashboard metadata. Readers and storage paths stay in the host. */
export interface WorkspaceResource {
  id: string;
  name: string;
  /** Views share an installation-wide destination only by explicit opt-in. */
  collection?: { id: string; name: string; shared?: boolean };
  label?: string;
  folder?: string;
  /** Team-relative path of a connected folder or single file. */
  workspacePath?: string;
  /** Open the sole document directly in the workspace explorer. */
  singleFile?: string;
  /** Display only. The original resource still controls reads and writes. */
  explorer?: { parent: string; directory?: string };
  audience: string;
  actions: string;
  storage: string;
  highlights?: boolean;
}

export type ResultCell = string | number | boolean | null | { label: string; href: string };
export interface ResultColumn {
  optional?: boolean;
  id: string;
  label: string;
  type: "text" | "number" | "boolean" | "date" | "datetime" | "link";
  help?: string;
}
export interface ResultContributor {
  agent: string;
  name: string;
  date: string;
  note?: string;
  conversationId?: string;
  /** The source can be inspected but cannot receive a follow-up from this item. */
  readOnly?: boolean;
  turnId?: string;
}
export interface ResultItem {
  id: string;
  title: string;
  subtitle?: string;
  contributors: ResultContributor[];
  details?: { label: string; value: string; agent?: string }[];
}
export interface ResultTable {
  page?: { index: number; total: number; size: number };
  /** Optional context follows the original row, outside the sortable and exportable cells. */
  items?: ResultItem[];
  audience?: string;
  recipients?: { id: string; name: string }[];
  id: string;
  name: string;
  columns: ResultColumn[];
  defaultSort?: { column: string; direction: "asc" | "desc" };
  rows: ResultCell[][];
}

export interface ResultQuery {
  /** Omit the page for a full filtered export. */
  page?: number;
  search?: string;
  record?: string;
  sort?: ResultTable["defaultSort"];
  date?: { column: string; from?: number; until?: number };
}
export const resultPageSize = 20;

/** Project only declared fields. Database keys and private columns stay on the server. */
export function resultTable(id: string, name: string, columns: ResultColumn[], rows: Record<string, unknown>[]): ResultTable {
  return { id, name, columns, rows: rows.map(row => columns.map(({ id, type }): ResultCell => {
    const value = row[id];
    if (value == null) return null;
    if (type === "number" && Number.isFinite(Number(value))) return Number(value);
    if (type === "boolean" && typeof value === "boolean") return value;
    if (value instanceof Date) return value.toISOString();
    if (type === "link" && typeof value === "object" && "href" in value && "label" in value)
      return { label: String(value.label), href: String(value.href) };
    return String(value);
  })) };
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const cellText = (value: ResultCell) => value && typeof value === "object" ? value.label : String(value ?? "");

/** Server fallback for readers with no native pagination. Item IDs stay paired with the original rows. */
export function resultPage(table: ResultTable, query: ResultQuery): ResultTable {
  const { date, record, page, sort = table.defaultSort } = query;
  const needle = query.search?.trim().toLowerCase();
  const dateIndex = table.columns.findIndex(c => c.id === date?.column && (c.type === "date" || c.type === "datetime"));
  const sortIndex = table.columns.findIndex(c => c.id === sort?.column);
  const indices = table.rows.map((_, i) => i).filter(i => {
    const row = table.rows[i];
    const item = table.items?.[i];
    if (record !== undefined) return item?.id === record;
    if (date && dateIndex >= 0) {
      const time = Date.parse(cellText(row[dateIndex]));
      if (!(time >= (date.from ?? -Infinity) && time < (date.until ?? Infinity))) return false;
    }
    if (!needle) return true;
    const match = (text?: string) => text?.toLowerCase().includes(needle);
    return match(item?.id) || match(item?.title) ||
      item?.contributors.some(c => match(c.name) || match(c.note)) ||
      item?.details?.some(d => match(d.label) || match(d.value)) ||
      row.some(c => match(cellText(c)) || (typeof c === "object" && c && match(c.href)));
  });
  if (sort && sortIndex >= 0) indices.sort((a, b) => {
    const x = table.rows[a][sortIndex], y = table.rows[b][sortIndex];
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    const type = table.columns[sortIndex].type;
    const compare = type === "date" || type === "datetime" ? Date.parse(cellText(x)) - Date.parse(cellText(y))
      : typeof x === "number" && typeof y === "number" ? x - y : collator.compare(cellText(x), cellText(y));
    return sort.direction === "desc" ? -compare : compare;
  });
  const size = resultPageSize, total = indices.length;
  const index = Math.min(page ?? 0, Math.max(Math.ceil(total / size) - 1, 0));
  const selected = page === undefined ? indices : indices.slice(index * size, (index + 1) * size);
  return {
    ...table,
    rows: selected.map(i => table.rows[i]),
    ...(table.items && { items: selected.map(i => table.items![i]) }),
    ...(page !== undefined && { page: { index, total, size } }),
  };
}

export function validateResults(tables: ResultTable[]) {
  const ids = new Set<string>();
  for (const table of tables) {
    const columns = new Set(table.columns.map(c => c.id));
    if (table.items && (table.items.length !== table.rows.length ||
        table.items.some(item => !item.id) || new Set(table.items.map(item => item.id)).size !== table.items.length))
      throw new Error("Result item IDs must identify one row each");
    if (!table.id || ids.has(table.id) || !columns.size || columns.has("") ||
        columns.size !== table.columns.length ||
        (table.defaultSort && !columns.has(table.defaultSort.column)) ||
        table.rows.some(row => row.length !== columns.size))
      throw new Error("Invalid result table");
    ids.add(table.id);
  }
  return tables;
}

// Only include display-safe diagnostics. Keep raw errors and payloads private.
export interface ScheduleIssue {
  message: string;
  source?: { label: string; href: string };
}

export interface ScheduleRun {
  /** Exact registered resources and record IDs visible to this viewer. */
  outputs?: { resource: string; record: string }[];
  managedBy?: string;
  destination?: string;
  workspace?: boolean;
  conversationId?: string;
  scheduleId?: string;
  id: string;
  name: string;
  ranAt: number;
  scheduledAt?: number;
  timezone: string;
  issues?: ScheduleIssue[];
  turnId?: string;
  startedAt?: number;
  durationMs?: number;
  externalUrl?: string;
  outcome: "completed" | "dispatched" | "running" | "waiting" | "failed" | "cancelled" | "refused" | "ignored" | "unavailable";
}

export interface AgentStatus {
  scheduleHistory?: ScheduleRun[];
  tone?: "positive" | "warning" | "error";
  schedules?: Array<{
    name: string;
    state: "active" | "paused" | "blocked";
    destination?: string;
    timezone: string;
    next: number | null;
    last?: number;
  } & ({ cron: string } | { at: string })>;
  title: string;
  state: string;
  detail?: string;
  items: { label: string; href: string; description?: string }[];
}
