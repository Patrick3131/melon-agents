import { DatabaseSync } from "node:sqlite";
import type { Query } from "@melon/agent-runtime/host";
import type { Session } from "../agent/extension";
import type { Runtime } from "../agent/lib/check";
import type { Watch } from "../agent/lib/capabilities";
import type { Search } from "../agent/lib/discovery";

export function memory() {
  const db = new DatabaseSync(":memory:");
  const sql: Query = async (query, args = []) => {
    const params: (string | number)[] = [];
    const statement = query.replace(/\$(\d+)/g, (_, n) => {
      params.push(args[Number(n) - 1]);
      return "?";
    });
    return db.prepare(statement).all(...params);
  };
  return sql;
}
export const operator = {
  auth: {
    current: {
      authenticator: "workbench-operator",
      principalId: "local-operator",
      attributes: { melonMount: "adwatch", address: "dashboard" },
    },
  },
} as unknown as Session;
export const watch: Extract<Watch, { kind: "page" }> = {
  platform: "meta",
  kind: "page",
  value: "42",
  name: "Beacon",
  source: "https://beacon.example",
};
export const ad = {
  id: "4",
  owner: "42",
  name: "Beacon",
  url: "https://www.facebook.com/ads/library/?id=4",
  fields: { headline: "Book a demo" },
};
export function runtime(search: Search): Runtime {
  return {
    gap: () => 0,
    pause: async () => {},
    discovery: () => ({
      resolve: async () => ({ watch, receipt: "abc", country: "US" }),
      search,
    }),
  };
}

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { documents } from "@melon/backend/documents";

export function temporaryBrief(t: TestContext) {
  const collectionRoot = mkdtempSync(join(tmpdir(), "adwatch-test-"));
  t.after(() => rmSync(collectionRoot, { recursive: true, force: true }));
  return (check: () => void) =>
    documents(async () => {
      check();
      return { agent: "test", audience: "fixture", author: "test", writable: true, collectionRoot };
    });
}
