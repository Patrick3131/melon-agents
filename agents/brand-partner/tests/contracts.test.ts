import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { example, input, reply } from "../contracts";
import { importedProfiles, roster, permission, loadProfile } from "../agent/lib/roster";
import { toolsFor, research, mergePackets } from "../agent/lib/research";

test("reject unsafe identifiers and private fields", () => {
  for (const unsafe of [
    { brand: "127.0.0.1" },
    { brand: "brand.com/path" },
    { profile: "https://instagram.com.evil.example/a" },
    { profile: "https://instagram.com/a?token=x" },
    { rates: 123 },
  ])
    assert.equal(input.safeParse({ ...example, ...unsafe }).success, false);
});
test("the model cannot supply its own evidence sections", () => {
  assert.equal(reply.safeParse({ answer: "Example", sections: [{ sources: [] }] }).success, false);
});
test("provider outages return partial coverage", async () => {
  const tool = toolsFor("brand", ["youtube"])[0];
  const result = await research(
    "brand",
    {
      ...tool,
      run: async () => {
        throw Error("offline");
      },
    },
    {},
    new AbortController().signal,
  );
  assert.match(result.gaps[0], /unavailable/);
  assert.equal(
    mergePackets({ role: "brand", target: "test", sources: [], gaps: [] }, [result]).gaps.length,
    1,
  );
});
test("read-only roster imports respect grants, archival and exclusions", (t) => {
  const root = mkdtempSync(join(tmpdir(), "partner-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = {
    root,
    lists: ["outdoor", "travel"],
  };
  const p = {
    id: "river",
    name: "River",
    profile: "https://www.youtube.com/@river",
    rosters: scope.lists,
    aliases: [],
    categories: [],
    markets: ["GB"],
    formats: [],
    proof: [],
    notes: "reviewed",
    archived: false,
  };
  mkdirSync(join(root, "creators"));
  const filePath = join(root, "creators/river.md");
  const write = (archived: boolean) => {
    const { notes, ...fields } = p;
    writeFileSync(filePath, "---\n" + JSON.stringify({ ...fields, archived }) + "\n---\n" + notes);
  };
  write(false);
  assert.equal(roster(scope)[0].profile.notes, "reviewed");
  assert.throws(() => loadProfile(scope, "../outside"));
  assert.deepEqual(roster({ ...scope, lists: ["other"] }), []);
  assert.deepEqual(roster({ ...scope, lists: ["travel"] })[0].profile.rosters, ["travel"]);
  assert.equal(permission(scope, "river", "example.com"), "unknown");
  mkdirSync(join(root, "policies"), { recursive: true });
  const file = join(root, "policies/river.json");
  writeFileSync(file, "invalid");
  assert.equal(permission(scope, "river", "example.com"), "hold");
  writeFileSync(file, JSON.stringify({ excluded: ["example.com"], holds: [] }));
  assert.equal(permission(scope, "river", "shop.example.com"), "blocked");
  assert.deepEqual(importedProfiles(scope, "travel", "example.com").profiles, []);
  writeFileSync(file, JSON.stringify({ excluded: [], holds: ["example.com"] }));
  assert.equal(importedProfiles(scope, "travel", "example.com").profiles[0].status, "hold");
  write(true);
  assert.equal(roster(scope).length, 0);
});

test("parallel specialist calls retain distinct IDs and discard unsafe evidence", async () => {
  const [tool] = toolsFor("creator", ["reddit"]);
  const run = async (title: string) =>
    research(
      "creator",
      {
        ...tool,
        run: async () => ({
          rows: [
            { url: "https://reddit.com/r/photography", title, excerpt: title },
            { url: "https://example.com/?token=secret", title, excerpt: "private" },
          ],
        }),
      },
      {},
      new AbortController().signal,
    );
  const results = await Promise.all([run("first"), run("second"), run("first")]);
  const packet = mergePackets({ role: "creator", target: "test", sources: [], gaps: [] }, results);
  assert.equal(packet.sources.length, 2);
  assert.doesNotMatch(JSON.stringify(packet), /secret|private/);
  assert.equal(toolsFor("contact", ["ads"]).length, 0);
  assert.equal(toolsFor("creator", ["amazon"]).length, 0);
  assert.deepEqual(
    toolsFor("brand", ["ads"]).map((t) => t.name),
    ["ad_library"],
  );
});

test("research preserves full safe results while report evidence stays compact", async () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({
    url: "https://example.org/" + i, title: "Page " + i,
    excerpt: "é".repeat(13000) + "\nlast line https://example.org/?token=hidden",
  }));
  const result = await research("creator", {
    ...toolsFor("creator", ["web"])[0], name: "crawl_read",
    run: async () => ({ rows, next: '{"charOffset":13001}' }),
  }, {}, AbortSignal.timeout(1000));
  assert.equal(result.sources.length, 10);
  assert.ok(result.sources[9].excerpt.includes("\nlast line"));
  assert.ok(!JSON.stringify(result).includes("hidden"));
  assert.equal(result.next, '{"charOffset":13001}');
  const report = mergePackets({ role: "creator", target: "x", sources: [], gaps: [] }, [result]);
  assert.ok(report.sources.every(s => s.excerpt.length <= 700));
  assert.ok(result.sources[0].excerpt.length > 12000);
});

test("oversized tool output gives a recovery option instead of an unbounded inline response", async () => {
  const result = await research("creator", {
    ...toolsFor("creator", ["web"])[0],
    run: async () => ({ rows: [], content: "ü".repeat(5_250_000) }),
  }, {}, AbortSignal.timeout(3000));
  assert.equal(result.content, undefined);
  assert.match(result.gaps[0], /smaller page/);
});
