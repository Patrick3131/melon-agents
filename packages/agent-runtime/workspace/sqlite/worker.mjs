// One short-lived process per operation. A stuck native query can be killed
// without interrupting Eve or committing a partially written staging file.
import { openSync, closeSync, writeFileSync } from "node:fs";
import { DatabaseSync, constants as sql } from "node:sqlite";

const safeReads = new Set([sql.SQLITE_READ, sql.SQLITE_SELECT, sql.SQLITE_RECURSIVE]);
const changes = new Set([
  sql.SQLITE_INSERT, sql.SQLITE_UPDATE, sql.SQLITE_DELETE,
  sql.SQLITE_CREATE_TABLE, sql.SQLITE_CREATE_INDEX, sql.SQLITE_CREATE_VIEW,
  sql.SQLITE_DROP_TABLE, sql.SQLITE_DROP_INDEX, sql.SQLITE_DROP_VIEW,
  sql.SQLITE_ALTER_TABLE, sql.SQLITE_REINDEX,
]);
const blockedFunctions = new Set(["load_extension", "writefile", "readfile", "fts3_tokenizer"]);
function authorize(write) {
  return (action, first, second) => {
    if (action === sql.SQLITE_FUNCTION)
      return blockedFunctions.has(second?.toLowerCase()) ? sql.SQLITE_DENY : sql.SQLITE_OK;
    return safeReads.has(action) || (write && changes.has(action)) ? sql.SQLITE_OK : sql.SQLITE_DENY;
  };
}

function check(db) {
  if (db.prepare("PRAGMA integrity_check(1)").get()?.integrity_check !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").get())
    throw Error("Database integrity check failed");
}

function schema(db) {
  const objects = db.prepare("SELECT name,type,tbl_name AS owner,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name LIMIT 501").all();
  if (objects.length > 500) throw Error("Too many schema objects");
  return objects.map(object => {
    if (object.type !== "table" && object.type !== "view") return object;
    return { ...object,
      columns: db.prepare("SELECT name,type,pk,\x60notnull\x60 AS required,hidden FROM pragma_table_xinfo(?)").all(object.name),
      references: db.prepare("SELECT * FROM pragma_foreign_key_list(?)").all(object.name),
    };
  });
}

const quote = value => '"' + value.replaceAll('"', '""') + '"';

// Only table names leave the worker. Use the same literal substring test as
// the grid, with bound values and quoted names from this snapshot's schema.
function matchingTables(db, text) {
  const relations = schema(db).filter(o => o.type === "table" || o.type === "view");
  db.setAuthorizer(authorize(false));
  const matches = [];
  for (const { name, columns } of relations) {
    const visible = columns.filter(c => c.hidden !== 1);
    // Keep each predicate below SQLite's expression-depth limit.
    for (let i = 0; i < visible.length; i += 64) {
      const fields = visible.slice(i, i + 64);
      const where = fields.map(c => "instr(lower(CAST(" + quote(c.name) + " AS TEXT)),lower(?))>0").join(" OR ");
      const q = db.prepare("SELECT 1 FROM " + quote(name) + " WHERE " + where + " LIMIT 1");
      if (q.get(...fields.map(() => text))) {
        matches.push(name);
        break;
      }
    }
  }
  return { matches };
}

function scalar(value) {
  if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
  if (value instanceof Uint8Array) return { base64: Buffer.from(value).toString("base64") };
  if (typeof value === "number" && !Number.isFinite(value)) throw Error("Non-finite result");
  return value;
}

function statement(db, input) {
  const query = db.prepare(input.sql);
  if (input.sql.slice(query.sourceSQL.length).trim()) throw Error("Supply one SQL statement per entry");
  query.setReadBigInts(true);
  query.setReturnArrays(true);
  return query;
}

function queryPage(db, input) {
  const q = statement(db, input);
  const columns = q.columns().map(c => c.name);
  const rows = [];
  let index = 0, bytes = 0, more = false;
  for (const raw of q.iterate(...input.params)) {
    if (index++ < input.offset) continue;
    if (rows.length === input.limit) { more = true; break; }
    const row = raw.map(scalar);
    bytes += Buffer.byteLength(JSON.stringify(row));
    if (bytes > 1024 * 1024) {
      if (!rows.length) throw Error("Row exceeds result limit");
      more = true;
      break;
    }
    rows.push(row);
  }
  return { columns, rows, ...(more && { next: input.offset + rows.length }) };
}

function exportRows(db, input, workbook) {
  const q = statement(db, input);
  const names = q.columns().map(c => c.name);
  if (!names.length || new Set(names).size !== names.length) throw Error("Use unique result column names");
  let bytes = 0, count = 0, buffer = "";
  const fd = openSync(input.destination, "wx", 0o600);
  function append(text, flush = false) {
    bytes += Buffer.byteLength(text);
    if (bytes > 64 * 1024 * 1024) throw Error("Export exceeds 64 MB. Download SQLite instead.");
    buffer += text;
    if (flush || buffer.length >= 65536) {
      writeFileSync(fd, buffer);
      buffer = "";
    }
  }
  function csv(values) {
    return values.map(value => {
      if (value === null) return "";
      const text = typeof value === "object" ? value.base64 : String(value);
      const prefix = typeof value === "string" && /^[\s]*[=+@-]/.test(text) ? "'" : "";
      return '"' + prefix + text.replaceAll('"', '""') + '"';
    }).join(",") + "\r\n";
  }
  try {
    if (workbook) return workbook(fd,names,q.iterate(...input.params),scalar);
    const json = input.format === "json";
    append(json ? "[" : csv(names));
    for (const raw of q.iterate(...input.params)) {
      const row = raw.map(scalar);
      append(json ? (count ? "," : "") + JSON.stringify(Object.fromEntries(names.map((key,i) => [key, row[i]]))) : csv(row));
      count++;
    }
    append(json ? "]\n" : "", true);
    return { count };
  } finally { closeSync(fd); }
}

// Copy only the installed business columns from one consistent read transaction.
// User queries run in a separate process after the source connection is closed.
function project(file, { source, fields }) {
  const input = new DatabaseSync(source, { readOnly: true, timeout: 500, allowExtension: false,
    enableDoubleQuotedStringLiterals: false, limits: { length: 4194304, column: 512, attach: 0 } });
  try {
    input.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA hard_heap_limit=67108864; BEGIN");
    const output = new DatabaseSync(file);
    try {
      output.exec("PRAGMA max_page_count=65536; BEGIN");
      for (const [table, columns] of Object.entries(fields)) {
        const selected = columns.map(quote).join(",");
        const rows = input.prepare("SELECT " + selected + " FROM " + quote(table));
        rows.setReturnArrays(true);
        rows.setReadBigInts(true);
        // Preserve the key only when every component is already public.
        // Never project a hidden key or turn a partial key into an identity.
        const keys = input.prepare("SELECT name FROM pragma_table_info(?) WHERE pk>0 ORDER BY pk")
          .all(table).map(row => row.name);
        const constraint = keys.length && keys.every(key => columns.includes(key))
          ? ", PRIMARY KEY (" + keys.map(quote).join(",") + ")" : "";
        output.exec("CREATE TABLE " + quote(table) + " (" + selected + constraint + ")");
        const write = output.prepare("INSERT INTO " + quote(table) + " VALUES (" + columns.map(() => "?").join(",") + ")");
        for (const row of rows.iterate()) write.run(...row);
      }
      output.exec("COMMIT");
      return {};
    } finally { output.close(); }
  } finally { input.close(); }
}

function run({ file, request }, workbook) {
  if (request.action === "project") return project(file, request);
  const write = request.action === "write" || request.action === "create";
  const db = new DatabaseSync(file, {
    readOnly: !write, allowExtension: false, enableForeignKeyConstraints: true,
    enableDoubleQuotedStringLiterals: false, timeout: 500,
    limits: { attach: 0, length: 4 * 1024 * 1024, sqlLength: 65536, column: 512,
      compoundSelect: 50, exprDepth: 100, variableNumber: 1000, triggerDepth: 32, vdbeOp: 100000 },
  });
  try {
    db.enableDefensive(true);
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA hard_heap_limit=67108864");
    if (write) {
      db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA max_page_count=65536; BEGIN IMMEDIATE");
      db.setAuthorizer(authorize(true));
      for (const input of request.statements) statement(db, input).run(...input.params);
      db.setAuthorizer(null);
      db.exec("COMMIT");
      check(db);
      return { changes: db.prepare("SELECT total_changes() AS n").get().n };
    }
    db.exec("PRAGMA query_only=ON");
    if (request.action === "findRows") return matchingTables(db, request.text);
    if (request.action === "validate") check(db);
    if (request.action === "export") { db.setAuthorizer(authorize(false)); return exportRows(db, request, workbook); }
    if (request.action !== "query") return { objects: schema(db) };
    db.setAuthorizer(authorize(false));
    return queryPage(db, request);
  } finally { db.close(); }
}

process.once("message", async job => {
  try {
    const excel = job.request.action === "export" && job.request.format === "xlsx";
    const result = run(job, excel ? (await import("./workbook.mjs")).workbook : undefined);
    if (Buffer.byteLength(JSON.stringify(result)) > 2 * 1024 * 1024) throw Error("Response exceeds limit");
    process.send({ result });
  } catch (error) {
    process.send({ error: error.code === "ERR_SQLITE_CANTOPEN" ? "Database unavailable" : error.message.slice(0, 256) });
  } finally { process.disconnect(); }
});
