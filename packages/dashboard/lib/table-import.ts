import { parseCsv } from "./csv";
import { identifier } from "./database";

type Cell = string | number | null;
const simple = /^[a-z][a-z0-9_-]{0,62}$/;
export function importTarget(folder:string, file:string) {
  const parts = file.split("/");
  const stem = parts.pop()!.replace(/\.(json|csv)$/i, "").toLowerCase().replace(/[^a-z0-9_-]+/g,"_");
  const table = simple.test(stem) && !stem.startsWith("sqlite_") ? stem : "records";
  const prefix = parts.length && simple.test(folder) && parts.every(p => /^[A-Za-z0-9_][A-Za-z0-9_ -]{0,95}$/.test(p))
    ? [folder,...parts,""].join("/") : "";
  return { prefix: prefix.length + table.length <= 220 ? prefix : "", table };
}

function jsonData(text:string) {
  let fields = 0;
  const data = JSON.parse(text, (_, value) => {
    if (value && typeof value === "object" && !Array.isArray(value)) fields += Object.keys(value).length;
    if (typeof value === "number" && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))))
      throw Error("Quote large identifiers in JSON to keep every digit.");
    return value;
  });
  // JSON.parse collapses repeated keys. Count separators outside quoted strings
  // in the validated JSON so a duplicate cannot silently lose a value.
  if (text.replace(/"(?:[^"\\]|\\.)*"/g,"").split(":").length - 1 !== fields)
    throw Error("Duplicate JSON field. Give each field a unique name.");
  const items = Array.isArray(data) ? data : [data];
  if (!items.length || items.some(item => !item || Array.isArray(item) || typeof item !== "object"))
    throw Error("Choose a JSON object or a non-empty array of objects.");
  const headers = [...new Set(items.flatMap(item => Object.keys(item)))];
  if (headers.length > 200 || headers.length * items.length > 400000) throw Error("Too many fields to import.");
  const rows: Cell[][] = items.map(item => headers.map(key => {
    const value = Object.hasOwn(item,key) ? item[key] : null;
    return value === null || typeof value === "number" || typeof value === "string" ? value : JSON.stringify(value);
  }));
  return { headers, rows };
}

// Retain CSV strings verbatim. SQLite affinity would otherwise alter codes like 001.
export function previewImport(file:string, text:string) {
  const {headers,rows} = /\.csv$/i.test(file) ? parseCsv(text) : jsonData(text);
  if (!headers.length || headers.some(key => !key.trim() || key.includes("\0") || key.length > 128))
    throw Error("Use non-empty field names up to 128 characters.");
  const names = new Set(headers.map(key => key.toLowerCase()));
  if (names.size !== headers.length) throw Error("Each field needs a unique name, ignoring case.");
  if (!rows.length) throw Error("There are no records to import.");
  if (rows.some(row => row.some(value => typeof value === "string" && (value.length > 65536 || value.includes("\0")))))
    throw Error("A value is too long or contains a null character.");
  let key = "record_id";
  while (names.has(key)) key = "_" + key;
  const fields = headers.map((name,i) => {
    const values = rows.map(row => row[i]).filter(value => value !== null);
    const numeric = values.some(v => typeof v === "number");
    const type = !numeric ? "TEXT" : values.some(v => typeof v !== "number") ? "BLOB" :
      values.every(Number.isInteger) ? "INTEGER" : "REAL";
    return {name,type};
  });
  return {key,fields,rows};
}

export function importStatements(table:string, data:ReturnType<typeof previewImport>) {
  if (!simple.test(table) || table.startsWith("sqlite_")) throw Error("Start with a lowercase letter. Use letters, digits, hyphens or underscores.");
  const {fields,key,rows} = data;
  const declarations = fields.map(f => identifier(f.name) + " " + f.type);
  const target = identifier(table);
  const statements: {sql:string; params:Cell[]}[] = [{
    sql:"CREATE TABLE " + target + " (" + identifier(key) + " INTEGER PRIMARY KEY," + declarations.join(",") + ")",params:[],
  }];
  const batch = Math.floor(1000/fields.length);
  const tuple = "(" + fields.map(() => "?").join(",") + ")";
  const insert = "INSERT INTO " + target + " (" + fields.map(f => identifier(f.name)).join(",") + ") VALUES ";
  for (let i=0; i<rows.length; i+=batch) {
    const part = rows.slice(i,i+batch);
    statements.push({sql:insert + part.map(() => tuple).join(","), params:part.flat()});
  }
  if (statements.length > 500 || new TextEncoder().encode(JSON.stringify(statements)).length > 950000)
    throw Error("This import is too large for one transaction. Split the source into smaller files.");
  return statements;
}
