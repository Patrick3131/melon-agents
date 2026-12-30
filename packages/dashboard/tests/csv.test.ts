import test from "node:test";
import assert from "node:assert/strict";
import {parseCsv} from "../lib/csv";

test("CSV previews preserve identifiers, escaped quotes, separators and line breaks", () => {
  assert.deepEqual(parseCsv('\ufeffid,city,note\r\n001,"Berlin, DE","first\r\n""second"""\r\n'), {
    headers:["id","city","note"],rows:[["001","Berlin, DE",'first\r\n"second"']],
  });
  assert.deepEqual(parseCsv("id;city\n01;München").rows,[["01","München"]]);
  assert.throws(() => parseCsv("id,city\n1,Berlin,DE"), /fields/);
  assert.throws(() => parseCsv('id,city\n1,"unclosed'),/quoted/);
});
