// Offline upgrade only. The live backend never reads or writes revision tables.
import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { Client } from "pg";
import { z } from "zod";
import { storage } from "../src/config";
import {
  directoryFor,
  documentInput,
  documents,
} from "../src/workspace/documents";

const apply = process.argv[2] === "--apply";
if (process.argv.length !== (apply ? 3 : 2))
  throw Error("Expected no arguments (preview) or --apply");

const query = `SELECT agent, audience, path, body FROM melon_documents d
  WHERE NOT EXISTS (SELECT 1 FROM melon_documents newer WHERE
    newer.agent=d.agent AND newer.audience=d.audience AND newer.path=d.path AND newer.version>d.version)
  ORDER BY agent, audience, path`;
async function load() {
  if (storage.postgres) {
    if (!storage.url) throw Error("WORKFLOW_POSTGRES_URL is required");
    const client = new Client({ connectionString: storage.url });
    await client.connect();
    try {
      return (await client.query(query)).rows;
    } finally {
      await client.end();
    }
  }
  const db = new DatabaseSync(resolve(storage.directory, "workbench.sqlite"), {
    readOnly: true,
  });
  try {
    return db.prepare(query).all();
  } finally {
    db.close();
  }
}

const record = documentInput.extend({
  agent: z.string().min(1),
  audience: z.string().min(1),
});
const paths = new Set<string>();
const files = (await load()).map((row) => {
  const { agent, audience, ...file } = record.parse({ ...row, parent: null });
  const grant = { agent, audience, author: "migration", writable: true };
  const path = resolve(directoryFor(grant), file.path);
  if (paths.has(path) || Buffer.byteLength(file.body) > 1024 * 1024)
    throw Error("Duplicate or oversized document");
  paths.add(path);
  return { path, file, store: documents(async () => grant) };
});

for (const { path, file, store } of files) {
  if (existsSync(path) && (await store.read(file.path)).body !== file.body)
    throw Error("Destination contains a different file. No changes made.");
}
if (apply) {
  for (const { file, store } of files) {
    const saved = await store.save(file);
    if (saved.body !== file.body) throw Error("Content verification failed");
  }
}
console.log(apply ? "Verified" : "Preview", files.length, "current files");
