import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readStudy, studyMessage, example, input, validateResearch, type Packet } from "../contracts";
import { roster, permission, updateProfile, loadProfile } from "../agent/lib/roster";
import { publicTarget, toolsFor, research, mergePackets } from "../agent/lib/research";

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
test("findings are bound to their actual packet", () => {
  const data: Packet = {
    role: "brand",
    target: "example.com",
    sources: [
      {
        id: "brand-1",
        url: "https://example.com",
        title: "t",
        excerpt: "content",
        provider: "web",
        observed: "today",
        published: null,
      },
    ],
    gaps: [],
  };
  const submit = (id: string) =>
    validateResearch(data, {
      findings: [{ claim: "brand", evidence: [id] }],
      concerns: [],
    });
  assert.equal(submit("brand-1").findings.length, 1);
  assert.throws(() => submit("brand-2"));
  assert.throws(() => submit("brand-1 with invented note"));
});
test("brand search excludes the private brief and creator profile, with partial coverage on outage", async () => {
  const target = publicTarget("brand", example);
  assert.doesNotMatch(JSON.stringify(target), /Popsys|travel photography/);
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
test("roster grants, stale revisions, archive and fail-closed policy", (t) => {
  const root = mkdtempSync(join(tmpdir(), "partner-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = {
    root,
    editor: true,
    actor: "manager",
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
  const change = { previous: "new", profile: p };
  assert.throws(() => updateProfile({ ...scope, editor: false }, change));
  const saved = updateProfile(scope, change);
  assert.throws(() => updateProfile(scope, change));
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
  updateProfile(scope, {
    previous: saved.revision,
    profile: { ...p, archived: true },
  });
  assert.equal(roster(scope).length, 0);
});

import { creator, privateContext } from "../agent/lib/roster";
test("minimal creator, reviewed imports, expiry and DM-only commercial context", (t) => {
  const root = mkdtempSync(join(tmpdir(), "partner-private-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scope = { root, actor: "manager", editor: true, lists: ["main"] };
  updateProfile(scope, {
    previous: "new",
    profile: creator.parse({
      id: "ivy",
      name: "Ivy",
      rosters: ["main"],
      notes: "A travel diary.",
    }),
  });
  assert.equal(roster(scope)[0].profile.notes, "A travel diary.");
  for (const d of ["policies", "private"]) mkdirSync(join(root, d));
  writeFileSync(
    join(root, "policies/ivy.json"),
    JSON.stringify({ holds: [], excluded: ["blocked.example"] }),
  );
  const item = { asOf: "2026-01-01", notes: "internal", source: "manager" };
  writeFileSync(
    join(root, "private/ivy.json"),
    JSON.stringify({
      rates: { ...item, approvedUntil: "2026-12-01" },
      insights: { ...item, consentUntil: "2026-12-01" },
      relationships: [{ ...item, domain: "client.example", owner: "Alex" }],
    }),
  );
  const read = (domain: string, date = "2026-09-01") =>
    privateContext(scope, "ivy", domain, new Date(date));
  assert.throws(() => privateContext({ ...scope, editor: false }, "ivy"));
  assert.equal(read("client.example").insights?.stale, true);
  assert.equal(read("client.example").rates?.notes, "internal");
  assert.equal(read("client.example").checkWithOwner, true);
  assert.equal(read("other.example").history?.length, 0);
  assert.equal(read("blocked.example").rates, null);
  assert.equal(read("client.example", "2026-12-02").insights, null);
  assert.equal(read("client.example", "2026-12-02").rates, null);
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

test("study scope survives Eve context and rejects malformed groups", () => {
  const id = crypto.randomUUID();
  const text = studyMessage(
    { assignment: id, groups: ["youtube"] },
    { focus: "Check a channel", groups: ["web"] },
  );
  assert.deepEqual(readStudy("Eve subagent context\n" + text), { assignment: id, groups: ["youtube"] });
  assert.equal(readStudy(text.replace("youtube", "unknown")), undefined);
  assert.equal(readStudy("Research assignment invalid"), undefined);
});
