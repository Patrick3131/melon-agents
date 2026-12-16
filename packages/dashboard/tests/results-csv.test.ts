import test from "node:test";
import assert from "node:assert/strict";
import type { ResultTable } from "@melon/agent-contract";
import { resultsCsv } from "../lib/results-csv";

test("exports selected rows in order with stable link columns and escaped text", () => {
  const rows = [
    [{ label: "Zoë, \"Z\"", href: "https://example.org/z" }, 0],
    ["Multiple\nlines", null],
    ["Hidden", 1],
  ];
  const table: ResultTable = { id: "items", name: "Items", columns: [{ id: "name", label: "Name", type: "link" }, { id: "count", label: "Count", type: "number" }], rows };
  assert.equal(resultsCsv(table, [rows[1], rows[0]]),
    '\uFEFF"Name","Name URL","Count"\r\n"Multiple\nlines","",""\r\n"Zoë, ""Z""","https://example.org/z",0\r\n');
  assert.match(resultsCsv(table, [rows[1]]), /"Name URL"/);
});

test("keeps numbers numeric, guards formulas and omits unsafe URLs", () => {
  const rows = [[{ label: " =1+1", href: "javascript:alert(1)" }, -5]];
  assert.equal(resultsCsv({ id: "items", name: "Items", columns: [{ id: "name", label: "@Name", type: "link" }, { id: "value", label: "Value", type: "number" }], rows }, rows),
    "\uFEFF\"'@Name\",\"'@Name URL\",\"Value\"\r\n\"' =1+1\",\"\",-5\r\n");
});

test("export uses display labels while references survive a rename", async () => {
  const { validateResults } = await import("@melon/agent-contract");
  const table: ResultTable = {
    id: "stock", name: "Stock", columns: [
      { id: "count", label: "Anzahl", type: "number" },
      { id: "available", label: "Verfügbar", type: "boolean" },
    ], defaultSort: { column: "count", direction: "desc" }, rows: [[0, false]],
  };
  assert.equal(resultsCsv(validateResults([table])[0], table.rows), '\uFEFF"Anzahl","Verfügbar"\r\n0,false\r\n');
  assert.throws(() => validateResults([table, table]));
  assert.throws(() => validateResults([{ ...table, columns: [table.columns[0], table.columns[0]] }]));
  assert.throws(() => validateResults([{ ...table, rows: [[1]] }]));
  assert.throws(() => validateResults([{ ...table, defaultSort: { column: "Anzahl", direction: "asc" } }]));
});
